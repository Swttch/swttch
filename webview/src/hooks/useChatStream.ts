import { useCallback, useMemo, useState, useRef, useEffect, startTransition } from 'react';
import { Context, getTextContent, LoadedMessageDto, Attachment, isImageAttachment, FileAttachment, FolderAttachment, ContextType } from '../types';
import type { TextBlockDto, ToolUseBlockDto, ThinkingBlockDto, ImageBlockDto, ImageSourceDto, AnyContentBlockDto } from '../dto/message/ContentBlockDto';
import { ContentBlockType } from '../dto/message/ContentBlockDto';
import { toInstance, LoadedMessageType, MessageRole } from '../dto/common';
import { parsePartialJson } from '../utils/parsePartialJson';
import { mergeMessageUsage, totalMessageTokens } from '../utils/messageUsage';
import type { MessageUsage } from '../utils/messageUsage';
import { MessageType } from '@/shared';
import { i18n } from '@/i18n';
import { WorkingDirMissingError } from './WorkingDirMissingError';
import { parseControlRequestResult } from './controlRequestResult';
import { moveCompactNoticesAfter, placePromptSubmitNotice, placeSessionStartNotice, repeatsSessionStartNotice, sessionStartNotice } from './sessionStartNotice';
import { SIDE_QUESTION_SUBTYPE } from '../contexts/SideQuestionContext';
import { isCompactBoundary } from '../pages/ChatPage/transcript/compact';
import {
  appendNewer,
  dropPage,
  EMPTY_WINDOW_STATE,
  jumpTo,
  loadInitial,
  normalizeState,
  prependOlder,
  prependToLatest,
  type WindowConfig,
  type WindowResult,
  type WindowState,
} from '../utils/transcriptWindow';
import type { ControlRequestResult, ControlResponseEvent } from './controlRequestResult';
import { isCoveredByHost, subscribeShowing } from '@/utils/pageShowing';

/** Re-export for backwards compatibility */
export type { LoadedMessageDto as LoadedMessage } from '../types';

interface ModelUsageEntry {
  contextWindow?: number;
  maxOutputTokens?: number;
}

/**
 * Whether a CLI `user` entry will occupy a row of its own in the transcript.
 *
 * Most `user` entries the CLI streams mid-turn are plumbing: a `tool_result`
 * belongs to the tool call that requested it, and a skill-expanded prompt
 * belongs to the Skill invocation — `mergeToolResults` folds both into the
 * tool_use above and drops the standalone bubble. What is left is a plain text
 * entry the CLI authored on its own behalf, such as a Stop hook's feedback,
 * which does get its own bubble.
 *
 * Used to decide whether inserting the entry should close off the streaming
 * assistant message above it; splitting that bubble for an entry that renders
 * nothing would leave a visible seam for no reason.
 */
/** `{ pre_tokens: 1 }` as `{ preTokens: 1 }`: the names a saved session gives the same fields. Values are left alone. */
function snakeKeysToCamel(source: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    result[key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase())] = value;
  }
  return result;
}

/** Two content blocks that are the same one written twice: a call by its id, text and thinking by their words. */
function isSameBlock(a: AnyContentBlockDto, b: AnyContentBlockDto): boolean {
  if (a.type !== b.type) return false;
  if (a.type === ContentBlockType.ToolUse) return (a as ToolUseBlockDto).id === (b as ToolUseBlockDto).id;
  if (a.type === ContentBlockType.Text) return (a as { text: string }).text !== '' && (a as { text: string }).text === (b as { text: string }).text;
  if (a.type === ContentBlockType.Thinking) {
    const x = (a as { thinking: string }).thinking;
    return x !== '' && x === (b as { thinking: string }).thinking;
  }
  return false;
}

/**
 * How many blocks at the start of `incoming` are the blocks the kept ones end with. An `assistant` entry usually holds
 * the one block it was written for, but one that holds the response so far starts with blocks that are kept already,
 * and adding it as it is would put them in twice.
 */
function leadingOverlap(kept: AnyContentBlockDto[], incoming: AnyContentBlockDto[]): number {
  for (let k = Math.min(kept.length, incoming.length); k >= 1; k -= 1) {
    if (incoming.slice(0, k).every((block, i) => isSameBlock(kept[kept.length - k + i], block))) return k;
  }
  return 0;
}

function rendersAsOwnBubble(message: LoadedMessageDto): boolean {
  // Folded into its Skill tool_use by mergeToolResults.
  if (message.sourceToolUseID) return false;

  const content = message.message?.content;
  if (typeof content === 'string') return content.trim().length > 0;
  if (!Array.isArray(content)) return false;

  // A tool_result block is folded into the tool call that requested it.
  if (content.some(b => b.type === ContentBlockType.ToolResult)) return false;

  return content.some(
    b => (b.type === ContentBlockType.Text && (b as TextBlockDto).text?.trim())
      || b.type === ContentBlockType.Image,
  );
}

/**
 * Resolve modelUsage entry for the currently running model.
 * The CLI's modelUsage dict may be keyed by a form that differs slightly
 * from the `model` string in the same result event (e.g. `claude-opus-4-7`
 * vs `claude-opus-4-7[1m]`), so we try direct match, variant-suffix strip,
 * alias contains, and a single-key fallback before giving up.
 */
function pickModelUsage(
  modelUsage: Record<string, ModelUsageEntry> | null | undefined,
  model: string | null | undefined,
): ModelUsageEntry | null {
  if (!modelUsage) return null;
  if (model && modelUsage[model]) return modelUsage[model];
  if (model) {
    const stripped = model.replace(/\[.*\]$/, '');
    if (stripped !== model && modelUsage[stripped]) return modelUsage[stripped];
    const lowered = model.toLowerCase();
    for (const alias of ['opus', 'sonnet', 'haiku']) {
      if (lowered.includes(alias) && modelUsage[alias]) return modelUsage[alias];
    }
    // Last chance: any key of modelUsage that shares a common stem with model
    for (const key of Object.keys(modelUsage)) {
      if (key && (model.startsWith(key) || key.startsWith(stripped))) return modelUsage[key];
    }
  }
  const keys = Object.keys(modelUsage);
  if (keys.length === 1) return modelUsage[keys[0]];
  return null;
}

export interface UseChatStreamOptions {
  /** BridgeContext에서 가져온 bridge. subscribe/send/isConnected 포함. */
  bridge: {
    isConnected: boolean;
    send: (type: string, payload: Record<string, unknown>) => Promise<any>;
    subscribe: (type: string, handler: (message: IPCMessage) => void) => () => void;
  };
  /** 스트림 시작 시 콜백 (SessionContext 상태 변경용) */
  onStreamStart?: (messageId: string) => void;
  /** 스트림 종료 시 콜백 */
  onStreamEnd?: (messageId: string) => void;
  /**
   * Hand over the messages the user sent while this turn was running, once the CLI has taken them up (#693).
   *
   * The CLI reads what is waiting on its input at the next tool-result boundary, not at the end of the turn,
   * and answers it from there. The stream carries no event for that read, so the first main-thread
   * `tool_result` after the send is the moment: the bubble belongs right after it, and what Claude writes
   * next belongs below it — the place a reload draws it. Returns the messages (and forgets them), or nothing.
   */
  takeSentWhileRunning?: () => Array<{ uuid?: string; content: string; context?: Context[]; attachments?: Attachment[] }>;
  /** 에러 발생 시 콜백 */
  onError?: (error: Error) => void;
  /** 시스템 메시지 수신 시 콜백 */
  onSystemMessage?: (data: Record<string, unknown>) => void;
  /** tool_use 블록 시작 시 콜백 (tool name 전달) */
  onToolUseStart?: (toolName: string) => void;
  /** control_request로 실행한 슬래시 커맨드의 결과 수신 시 콜백 (#270) */
  onControlRequestResult?: (result: ControlRequestResult) => void;
}

/** How often a reply is written into a page the host covers (see `isCoveredByHost`). */
export const COVERED_FLUSH_MS = 1_000;

/**
 * Past this many characters a streaming reply is written at most once in `LONG_REPLY_FLUSH_MS` instead of on every
 * frame: each write parses and lays out the reply so far, so its cost grows with it (#768).
 */
export const LONG_REPLY_CHARS = 4_000;
export const LONG_REPLY_FLUSH_MS = 50;

/**
 * How long a running turn survives a dropped connection before the view gives up
 * on it.
 *
 * Not instant, because the socket drops briefly and comes back on its own often
 * enough that reacting at once would end healthy turns. The connection banner can
 * afford to be instant — it describes the connection. The spinner describes the
 * turn, and the turn usually survives a blink.
 */
export const DISCONNECT_GRACE_SECONDS = 10;

/** What the CLI guesses the user will send next, for one session. */
export interface PromptSuggestion {
  sessionId: string;
  text: string;
}

export interface UseChatStreamReturn {
  promptSuggestion: PromptSuggestion | null;
  messages: LoadedMessageDto[];
  isStreaming: boolean;
  streamingMessageId: string | null;
  /** Seconds left before a dropped connection ends the turn; null while connected. */
  disconnectCountdown: number | null;
  /** The CLI's retry progress while it re-sends a failed request; null when not retrying. */
  apiRetry: { attempt: number; max: number } | null;
  error: Error | null;
  authDiagnosis: { envApiKeys: string[]; message: string } | null;

  // 로컬 메시지 조작 (전송은 하지 않음)
  /** `sentUuid` is the id the message is sent under. */
  addUserMessage: (content: string, context?: Context[], attachments?: Attachment[], sentUuid?: string) => void;
  /** Put a message sent while a turn was running into the chat, without beginning a turn. */
  appendSentMessage: (content: string, context?: Context[], attachments?: Attachment[], sentUuid?: string) => void;
  /**
   * Put a message handed to the backend of another IDE window into the chat, without beginning a turn: the turn that
   * answers it is that backend's, and this screen only reads it from the transcript. The bubble stays, through the
   * transcript being read again, until the transcript holds the message under `uuid` (the id the CLI records it by).
   */
  appendEchoMessage: (content: string, uuid: string, context?: Context[], attachments?: Attachment[]) => void;
  /** Take back the echoes the transcript does not hold yet: the message was not taken by the backend that holds the session. */
  dropUnconfirmedEchoes: () => void;
  /** Count the running turn's time and written tokens from now: what follows an answered permission card is a new stretch of work. */
  restartTurnClock: () => void;
  /** Echo a command with no assistant turn — for control_request commands (#270). */
  addCommandEcho: (content: string) => void;
  clearMessages: () => void;
  /** The newest page of a session: replaces what is held. `hasOlder` is whether the backend has entries before it. */
  loadMessages: (msgs: LoadedMessageDto[], hasOlder?: boolean) => void;
  /**
   * The newest page again, read because the transcript changed on disk under a program this screen does not run.
   * What is the same as before keeps its object, so only what changed is drawn again (see `loadMessages`, which
   * replaces everything).
   */
  refreshMessages: (msgs: LoadedMessageDto[], hasOlder?: boolean) => void;
  /** The backend has entries older than the first one held. */
  hasMoreOlder: boolean;
  /** The hole between the recycler and the pages after it, or null when what is held is one run. */
  windowGap: WindowState['gap'];
  /** The window's bookkeeping: the gap, whether older entries exist, and where each held page begins. */
  windowState: WindowState;
  /**
   * Take up a turn that was already running when this screen attached (a reload, a tab opened again): the
   * composer and the working indicators say so from `startedAt` on, and the turn's own events (which keep
   * arriving) carry it from there to its `result`.
   */
  resumeTurn: (startedAt: number) => void;
  /**
   * An older page. `beforeUuid` is the cursor it was asked for with, which says which side of the gap it belongs to;
   * `reached` is the backend's word that it ends exactly where what is held on the far side begins.
   */
  prependOlderMessages: (msgs: LoadedMessageDto[], hasOlder?: boolean, beforeUuid?: string, reached?: boolean) => void;
  /** The page after the recycler, where the gap is. `reached` is the backend's word that it ends exactly where the next pages begin. */
  appendNewerMessages: (msgs: LoadedMessageDto[], reached?: boolean) => void;
  /** A page centred on an entry the reader is going to; takes the recycler's place. */
  jumpToMessages: (msgs: LoadedMessageDto[], hasOlder: boolean, config: WindowConfig) => void;
  /** Let go of the page that begins with `start`: a recycler page that is out of the reader's reach. */
  dropWindowPage: (start: string, config: WindowConfig) => void;
  appendMessage: (message: LoadedMessageDto) => void;
  updateMessage: (id: string, updates: Partial<LoadedMessageDto>) => void;

  // 재시도
  retry: (messageId: string) => void;

  // 스트리밍 제어
  /** isStreaming = false 설정. bridge 전송은 ChatStreamContext가 담당. */
  stop: () => void;
  /** 스트림 관련 모든 내부 상태를 초기화 (clear conversation 등에서 사용) */
  resetStreamState: () => void;
  systemInit: Record<string, unknown> | null;
  contextWindowUsage: { totalTokens: number; contextWindow: number; maxOutputTokens: number } | null;
  /** What the model has written so far in the turn running now, in tokens: the output of every API message that has ended. 0 before the first one ends. */
  turnOutputTokens: number;
  /** When the turn running now began (the moment its message was sent), in ms since the epoch; null before any send. */
  turnStartedAt: number | null;
  /** Fills in a window size learned outside a turn (the `/context` report). Never overwrites one the CLI already reported. */
  applyContextWindow: (contextWindow: number) => void;
}



/** The transcript and the window's bookkeeping about it. See utils/transcriptWindow. */
interface ChatStore {
  messages: LoadedMessageDto[];
  window: WindowState;
}

const EMPTY_CHAT_STORE: ChatStore = { messages: [], window: EMPTY_WINDOW_STATE };

/** The bookkeeping as it applies to these messages: a gap or a page start naming an entry that is not held describes nothing. */
function windowOf(store: ChatStore): WindowState {
  return normalizeState(store.messages, store.window);
}

function storeFrom(result: WindowResult<LoadedMessageDto>): ChatStore {
  return { messages: result.messages, window: result.state };
}

/** The words of the content of a transcript line: a string, or the text blocks of a list. */
function textOfRawContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map(block => (block && typeof block === 'object' && (block as { type?: string }).type === 'text' ? String((block as { text?: unknown }).text ?? '') : '')).join('');
  }
  return '';
}

export function useChatStream(options: UseChatStreamOptions): UseChatStreamReturn {
  const { bridge, onStreamStart, onStreamEnd, onError, onSystemMessage, onToolUseStart, onControlRequestResult, takeSentWhileRunning } = options;

  /*
    The transcript and what is known about the rest of it (#680). Held as one
    value so a page arriving, or a window being trimmed, changes the messages and
    the bookkeeping in a single step: a state of messages with a gap that is not
    the one they have must never be seen.

    `setMessages` keeps the shape every call site below was written for: it
    changes the messages and leaves the bookkeeping alone. Only the window
    operations (loadMessages, prependOlderMessages, appendNewerMessages,
    jumpToMessages, dropWindowPage) change both.
  */
  const [store, setStore] = useState<ChatStore>(EMPTY_CHAT_STORE);
  const messages = store.messages;
  // The bookkeeping as it applies to these messages: a gap naming an entry that is
  // not held any more (a retry cut the tail off, say) describes nothing.
  const windowState = useMemo(() => windowOf(store), [store]);
  const setMessages = useCallback((update: LoadedMessageDto[] | ((prev: LoadedMessageDto[]) => LoadedMessageDto[])) => {
    setStore(prev => {
      const next = typeof update === 'function' ? update(prev.messages) : update;
      return next === prev.messages ? prev : { ...prev, messages: next };
    });
  }, []);
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingMessageId, setStreamingMessageId] = useState<string | null>(null);
  // Seconds left before a dropped connection ends the turn. Null whenever the
  // connection is up or no turn is running. See the disconnect effect below.
  const [disconnectCountdown, setDisconnectCountdown] = useState<number | null>(null);
  // The CLI retries a failed request up to ten times with a widening backoff, which
  // can run for minutes. It reports every attempt; nothing was listening, so the
  // screen showed an unchanging spinner and read as frozen (#446).
  const [apiRetry, setApiRetry] = useState<{ attempt: number; max: number } | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [authDiagnosis, setAuthDiagnosis] = useState<{ envApiKeys: string[]; message: string } | null>(null);
  const [systemInit, setSystemInit] = useState<Record<string, unknown> | null>(null);
  // The CLI's latest `prompt_suggestion`, with the session it was made for.
  const [promptSuggestion, setPromptSuggestion] = useState<PromptSuggestion | null>(null);
  // It guesses what follows the answer on screen: once another turn runs it is about the past.
  useEffect(() => {
    if (isStreaming) setPromptSuggestion(null);
  }, [isStreaming]);
  const [contextWindowUsage, setContextWindowUsage] = useState<{
    totalTokens: number;
    contextWindow: number;
    maxOutputTokens: number;
  } | null>(null);
  const [turnOutputTokens, setTurnOutputTokens] = useState(0);
  const [turnStartedAt, setTurnStartedAt] = useState<number | null>(null);
  // A turn that runs here without this screen having started it or been told when it began (it went on from a question
  // answered in the chat, or the screen was opened onto it) has no clock, and its line would say 0 seconds all the way.
  // It counts from the moment it is seen to run.
  useEffect(() => {
    if (isStreaming && turnStartedAt === null) setTurnStartedAt(Date.now());
  }, [isStreaming, turnStartedAt]);

  // Usage of the API message now streaming, built from its `message_start` and
  // `message_delta`. The `assistant` frame repeats only the `message_start`
  // numbers, which read zero behind a gateway that sends the real ones last (#585).
  const streamingMessageUsageRef = useRef<MessageUsage | null>(null);

  // RAF 스로틀링 관련 refs
  const pendingTextRef = useRef<string>('');
  const pendingThinkingRef = useRef<string>('');
  const pendingInputJsonRef = useRef<string>('');              // RAF 프레임 간 input_json_delta 축적용
  const accumulatedInputJsonRef = useRef<string>('');          // 현재 tool_use 블록의 전체 누적 input JSON 문자열
  // id of the tool_use block the buffered input JSON belongs to. Deltas are
  // applied a frame later, by which time the `assistant` event for the same turn
  // may already have reset the active-block index — so the flush resolves its
  // target by id instead of by index (issue #232).
  const pendingInputJsonToolIdRef = useRef<string | null>(null);
  const pendingThinkingTokensRef = useRef<number | null>(null); // system/thinking_tokens의 누적 추정치 (RAF flush에서 반영)
  const thinkingStartAtRef = useRef<number | null>(null);      // 활성 thinking 블록의 시작 시각 (duration 측정용)
  const rafIdRef = useRef<number | null>(null);
  // The same flush waiting on a timer first: for a page the host covers, or the pause of a long reply.
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // How much of the streaming reply has been written, and when it last was.
  const writtenCharsRef = useRef(0);
  const lastFlushAtRef = useRef(0);
  const streamingMessageIdRef = useRef<string | null>(null); // setState 비동기 대응
  const activeBlockIndexRef = useRef<number>(-1);             // 현재 스트리밍 중인 content block의 stream index
  const activeTextBlockIndexRef = useRef<number>(-1);         // content 배열 내 현재 활성 text 블록 인덱스
  const activeThinkingBlockIndexRef = useRef<number>(-1);     // content 배열 내 현재 활성 thinking 블록 인덱스
  const activeToolUseBlockIndexRef = useRef<number>(-1);      // content 배열 내 현재 활성 tool_use 블록 인덱스
  const turnStartBlockCountRef = useRef<number>(0);           // 현재 턴 시작 시 content 배열의 길이 (병합 기준점)
  // CLI `message.id` the streaming placeholder currently stands for. The CLI
  // starts a NEW assistant message per turn while the placeholder lives until
  // `result`, so without this the second turn's payload overwrote the first
  // one's blocks — taking its tool_use with it, and stranding the tool_result
  // that referenced it as an empty bubble (issue #232).
  const streamingApiMessageIdRef = useRef<string | null>(null);
  const devModeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const devModeIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastSkillToolUseIdRef = useRef<string | null>(null);    // Skill tool_result의 tool_use_id 추적 (isSynthetic 매칭용)
  const currentModelRef = useRef<string | null>(null);          // system/init의 model 문자열. result 이벤트엔 top-level model이 없어, modelUsage 조회 키로 이 값을 쓴다.

  // 콜백을 ref로 안정화 (useEffect 의존성 churn 방지)
  const onStreamStartRef = useRef(onStreamStart);
  const onStreamEndRef = useRef(onStreamEnd);
  const onErrorRef = useRef(onError);
  /** What SessionStart:compact hooks said before their compaction boundary arrived (#808). */
  const earlyCompactNoticesRef = useRef<string[]>([]);
  const onSystemMessageRef = useRef(onSystemMessage);
  const onControlRequestResultRef = useRef(onControlRequestResult);
  // A control_request command is in flight. It ends on its control_response,
  // not on `result` — the CLI never sends `result` for one (#270).
  const controlRequestPendingRef = useRef(false);
  onStreamStartRef.current = onStreamStart;
  onStreamEndRef.current = onStreamEnd;
  const takeSentWhileRunningRef = useRef(takeSentWhileRunning);
  takeSentWhileRunningRef.current = takeSentWhileRunning;
  onErrorRef.current = onError;
  onSystemMessageRef.current = onSystemMessage;
  onControlRequestResultRef.current = onControlRequestResult;

  // Generate unique message ID
  const generateMessageId = useCallback(() => {
    return `msg-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  }, []);

  // Append a new message, inserting by timestamp order.
  // During streaming, CLI-internal messages (compact summaries, skill prompts, etc.)
  // may arrive after later messages. Timestamp-based insertion keeps correct order.
  //
  // `atEnd` opts out of that ordering for entries that belong wherever they
  // arrive: messages the user just composed here, and locally created assistant
  // placeholders. Their position is "after everything currently on screen",
  // which is a statement about arrival, not about the clock.
  const appendMessage = useCallback((message: LoadedMessageDto, atEnd = false) => {
    setMessages(prev => {
      if (atEnd) return [...prev, message];
      const ts = message.timestamp ? new Date(message.timestamp).getTime() : Infinity;
      // The summary of a compaction goes right after the boundary that announced it, as the saved session has them.
      // Its own time cannot say that: a compaction the CLI prepared while the user was away (automatic or idle)
      // carries the time the summary was written, an hour or more before the boundary, which would put it among
      // the replies the compaction already dropped (#722).
      if (message.isCompactSummary) {
        for (let i = prev.length - 1; i >= 0; i--) {
          if (!isCompactBoundary(prev[i])) continue;
          const next = [...prev];
          next.splice(i + 1, 0, message);
          return next;
        }
      }
      // Fast path: most messages arrive in order (timestamp >= last message)
      const lastTs = prev.length > 0 && prev[prev.length - 1].timestamp
        ? new Date(prev[prev.length - 1].timestamp!).getTime()
        : 0;
      if (ts >= lastTs) {
        return [...prev, message];
      }
      // Out-of-order: find insertion point via binary search
      let lo = 0, hi = prev.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        const midTs = prev[mid].timestamp ? new Date(prev[mid].timestamp!).getTime() : 0;
        if (midTs <= ts) lo = mid + 1;
        else hi = mid;
      }
      const next = [...prev];
      next.splice(lo, 0, message);
      return next;
    });
  }, []);

  // Drop whatever flush is waiting, on a frame or on a timer
  const cancelScheduledFlush = useCallback(() => {
    if (rafIdRef.current) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    if (flushTimerRef.current !== null) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
  }, []);

  // Update an existing message
  const updateMessage = useCallback((id: string, updates: Partial<LoadedMessageDto>) => {
    setMessages(prev => prev.map(msg =>
      msg.uuid === id ? { ...msg, ...updates } : msg
    ));
  }, []);

  // RAF flush - batch update for delta accumulation
  const flushPendingDeltas = useCallback(() => {
    cancelScheduledFlush();
    const msgId = streamingMessageIdRef.current;
    if (!msgId) return;

    const textDelta = pendingTextRef.current;
    const thinkingDelta = pendingThinkingRef.current;
    const inputJsonDelta = pendingInputJsonRef.current;
    const thinkingTokens = pendingThinkingTokensRef.current;
    if (!textDelta && !thinkingDelta && !inputJsonDelta && thinkingTokens === null) return;

    pendingTextRef.current = '';
    pendingThinkingRef.current = '';
    pendingInputJsonRef.current = '';
    pendingThinkingTokensRef.current = null;
    writtenCharsRef.current += textDelta.length + thinkingDelta.length + inputJsonDelta.length;
    lastFlushAtRef.current = Date.now();

    // The blocks this text belongs to, read now: the updater below may run after the end of the reply has cleared
    // the indices, and would then start a new block in the middle of a sentence.
    const thinkingAt = activeThinkingBlockIndexRef.current;
    const textAt = activeTextBlockIndexRef.current;

    setMessages(prev => prev.map(msg => {
      if (msg.uuid !== msgId) return msg;

      const currentBlocks: AnyContentBlockDto[] = Array.isArray(msg.message?.content)
        ? [...msg.message!.content]
        : [];

      // Append thinking delta to the active thinking block (index-based),
      // and fold in the latest live token estimate when present.
      if (thinkingDelta || thinkingTokens !== null) {
        const idx = thinkingAt >= 0 ? thinkingAt : activeThinkingBlockIndexRef.current;
        if (idx >= 0 && idx < currentBlocks.length && currentBlocks[idx].type === ContentBlockType.Thinking) {
          const block = currentBlocks[idx] as ThinkingBlockDto;
          currentBlocks[idx] = {
            ...block,
            thinking: thinkingDelta ? block.thinking + thinkingDelta : block.thinking,
            ...(thinkingTokens !== null ? { estimatedTokens: thinkingTokens } : {}),
          };
        } else if (thinkingDelta) {
          // Fallback: no active thinking block yet, create one
          currentBlocks.push({
            type: ContentBlockType.Thinking,
            thinking: thinkingDelta,
            ...(thinkingTokens !== null ? { estimatedTokens: thinkingTokens } : {}),
          } as ThinkingBlockDto);
          activeThinkingBlockIndexRef.current = currentBlocks.length - 1;
        }
      }

      // Append text delta to the active text block (index-based)
      if (textDelta) {
        const idx = textAt >= 0 ? textAt : activeTextBlockIndexRef.current;
        if (idx >= 0 && idx < currentBlocks.length && currentBlocks[idx].type === ContentBlockType.Text) {
          const block = currentBlocks[idx] as TextBlockDto;
          currentBlocks[idx] = { ...block, text: block.text + textDelta };
        } else {
          // Fallback: no active text block yet, create one
          currentBlocks.push({ type: ContentBlockType.Text, text: textDelta } as TextBlockDto);
          activeTextBlockIndexRef.current = currentBlocks.length - 1;
        }
      }

      // Append input JSON delta to the active tool_use block
      // Resolve the target by the id captured when the delta was buffered, and
      // only fall back to the active index when no id is known. Resolving by
      // index alone dropped the delta whenever the `assistant` event reset the
      // index before this frame ran (issue #232).
      if (inputJsonDelta) {
        const pendingToolId = pendingInputJsonToolIdRef.current;
        let idx = pendingToolId
          ? currentBlocks.findIndex(
              b => b.type === ContentBlockType.ToolUse && (b as ToolUseBlockDto).id === pendingToolId,
            )
          : -1;
        if (idx < 0) idx = activeToolUseBlockIndexRef.current;

        if (idx >= 0 && idx < currentBlocks.length && currentBlocks[idx].type === ContentBlockType.ToolUse) {
          const block = currentBlocks[idx] as ToolUseBlockDto;
          // accumulatedInputJsonRef holds the full JSON string across all RAF frames
          accumulatedInputJsonRef.current += inputJsonDelta;
          const parsedInput = parsePartialJson(accumulatedInputJsonRef.current) ?? block.input;
          currentBlocks[idx] = { ...block, input: parsedInput };
        }
        // The buffered JSON has been applied (or had nowhere to go); either way it
        // must not leak into the next tool_use.
        pendingInputJsonToolIdRef.current = null;
      }

      return { ...msg, message: { ...msg.message!, content: currentBlocks } };
    }));
  }, []);

  // Schedule RAF flush. A page the host covers is seen by nobody, so it is written to far less often, and a long
  // reply waits out a pause between writes (#768).
  const scheduleFlush = useCallback(() => {
    if (rafIdRef.current || flushTimerRef.current !== null) return;
    if (isCoveredByHost()) {
      flushTimerRef.current = setTimeout(flushPendingDeltas, COVERED_FLUSH_MS);
      return;
    }
    const pause = writtenCharsRef.current > LONG_REPLY_CHARS
      ? LONG_REPLY_FLUSH_MS - (Date.now() - lastFlushAtRef.current)
      : 0;
    if (pause > 0) {
      flushTimerRef.current = setTimeout(() => {
        flushTimerRef.current = null;
        rafIdRef.current = requestAnimationFrame(flushPendingDeltas);
      }, pause);
      return;
    }
    rafIdRef.current = requestAnimationFrame(flushPendingDeltas);
  }, [flushPendingDeltas]);

  // Shown again, what is waiting on a timer is written at once.
  useEffect(() => subscribeShowing(() => {
    if (flushTimerRef.current !== null && !isCoveredByHost()) flushPendingDeltas();
  }), [flushPendingDeltas]);

  // Start streaming helper - initializes all streaming refs
  const startStreaming = useCallback((messageId: string) => {
    // Content is arriving, so whatever retrying happened is over.
    setApiRetry(null);
    setIsStreaming(true);
    setStreamingMessageId(messageId);
    streamingMessageIdRef.current = messageId;
    pendingTextRef.current = '';
    pendingThinkingRef.current = '';
    pendingInputJsonRef.current = '';
    accumulatedInputJsonRef.current = '';
    pendingThinkingTokensRef.current = null;
    writtenCharsRef.current = 0;
    thinkingStartAtRef.current = null;
    activeBlockIndexRef.current = -1;
    activeTextBlockIndexRef.current = -1;
    activeThinkingBlockIndexRef.current = -1;
    activeToolUseBlockIndexRef.current = -1;
    turnStartBlockCountRef.current = 0;
    onStreamStartRef.current?.(messageId);
  }, []);

  /**
   * Echo a command run over `control_request`, and show it working.
   *
   * This is `addUserMessage` minus the assistant placeholder. Both show the
   * command and both spin while the CLI works, but they end differently: a
   * normal turn ends on the `result` event, which a control_request never
   * emits — it is answered once by a `control_response` instead. So the
   * placeholder is created without an id to end on `result`, and the
   * control_response handler is what stops the spinner (#270). Wiring it to
   * `result` is what left it spinning forever.
   */
  const addCommandEcho = useCallback((content: string) => {
    const trimmed = content.trim();
    if (!trimmed) return;
    appendMessage({
      type: LoadedMessageType.User,
      uuid: generateMessageId(),
      timestamp: new Date().toISOString(),
      message: { role: MessageRole.User, content: trimmed } as LoadedMessageDto['message'],
    }, true);
    // Spin until the control_response lands. Nothing streams into this message,
    // so it stays an empty "working" row and is replaced by the answer.
    setIsStreaming(true);
    controlRequestPendingRef.current = true;
  }, [appendMessage, generateMessageId]);

  // Ensure a streaming placeholder assistant message exists.
  // Returns the current streamingMessageId (creating one if needed).
  const ensureStreamingPlaceholder = useCallback((): string => {
    if (streamingMessageIdRef.current) {
      return streamingMessageIdRef.current;
    }
    const assistantMessageId = generateMessageId();
    const assistantMessage: LoadedMessageDto = {
      type: LoadedMessageType.Assistant,
      uuid: assistantMessageId,
      timestamp: new Date().toISOString(),
      message: { role: MessageRole.Assistant, content: [] } as LoadedMessageDto['message'],
      isStreaming: true,
    };
    // Locally created placeholder for the reply starting now — always last.
    appendMessage(assistantMessage, true);
    startStreaming(assistantMessageId);
    return assistantMessageId;
  }, [generateMessageId, appendMessage, startStreaming]);

  // Close off the assistant message that is currently streaming, so whatever we
  // insert next lands *below* it and stays put.
  //
  // An assistant turn renders as a single element. While it is still open every
  // delta makes it taller, which pushes anything already sitting beneath it
  // further down the screen — the message appears to slide away from where it
  // belongs (#220 for a message the user typed, #211 for a Stop hook's feedback
  // arriving mid-turn). Sealing here means later deltas open a fresh assistant
  // bubble underneath, leaving the inserted message anchored where it landed.
  //
  // No-op when nothing is streaming, so callers can seal unconditionally.
  const sealStreamingAssistant = useCallback(() => {
    const streamingId = streamingMessageIdRef.current;
    if (!streamingId) return;
    if (pendingTextRef.current || pendingThinkingRef.current || pendingInputJsonRef.current) {
      flushPendingDeltas();
    }
    updateMessage(streamingId, { isStreaming: false });
    streamingMessageIdRef.current = null;
    setStreamingMessageId(null);
    activeBlockIndexRef.current = -1;
    activeTextBlockIndexRef.current = -1;
    activeThinkingBlockIndexRef.current = -1;
    activeToolUseBlockIndexRef.current = -1;
    turnStartBlockCountRef.current = 0;
    accumulatedInputJsonRef.current = '';
    streamingApiMessageIdRef.current = null;
  }, [flushPendingDeltas, updateMessage, setStreamingMessageId]);

  // End streaming helper
  const endStreaming = useCallback(() => {
    // Flush any remaining delta (including input JSON)
    if ((pendingTextRef.current || pendingThinkingRef.current || pendingInputJsonRef.current) && streamingMessageIdRef.current) {
      flushPendingDeltas();
    }
    cancelScheduledFlush();

    const msgId = streamingMessageIdRef.current;
    if (msgId) {
      updateMessage(msgId, { isStreaming: false });
      onStreamEndRef.current?.(msgId);
    }

    setIsStreaming(false);
    setApiRetry(null);
    setStreamingMessageId(null);
    streamingMessageIdRef.current = null;
    activeBlockIndexRef.current = -1;
    activeTextBlockIndexRef.current = -1;
    activeThinkingBlockIndexRef.current = -1;
    activeToolUseBlockIndexRef.current = -1;
    turnStartBlockCountRef.current = 0;
    accumulatedInputJsonRef.current = '';
    streamingApiMessageIdRef.current = null;
  }, [flushPendingDeltas, updateMessage]);

  /*
   * A dropped connection ends the stream too — after a grace period.
   *
   * The spinner promises "the CLI is working on this". A lost socket breaks that
   * promise in the worst way: every signal that would have ended the turn — the
   * CLI's `result`, the backend's STREAM_END, SERVICE_ERROR — travels over the
   * socket that just went away. If the backend process itself died, nothing is
   * left alive to send them, so nothing will ever stop the spinner and it runs
   * until the user reloads. That is what the reporter of #446 hit: their backend
   * took a SIGTERM mid-turn and the turn simply never ended.
   *
   * The grace period is why this does not just call endStreaming(). The socket
   * drops briefly and comes back on its own often enough that reacting at once
   * would end healthy turns — the connection banner can afford to be instant
   * because it is describing the connection, but the spinner is describing the
   * TURN, and the turn usually survives a blink.
   *
   * The countdown is published so the indicator can show it. A spinner that goes
   * on spinning tells the user nothing; one that reads "Brewing... (7s)" says
   * both that we noticed and how long we will wait.
   *
   * Reads the same `isConnected` the connection banner does (both come from
   * BridgeContext), but deliberately NOT the `navigator.onLine` the banner also
   * checks. The backend is on localhost: losing internet leaves both it and the
   * running turn untouched, so reacting to that would kill healthy turns. When
   * the view is reached through a tunnel, losing internet drops the socket too
   * and `isConnected` catches it anyway.
   */
  useEffect(() => {
    if (bridge.isConnected || !isStreaming) {
      setDisconnectCountdown(null);
      return;
    }

    let secondsLeft = DISCONNECT_GRACE_SECONDS;
    setDisconnectCountdown(secondsLeft);

    const timer = setInterval(() => {
      secondsLeft -= 1;
      if (secondsLeft > 0) {
        setDisconnectCountdown(secondsLeft);
        return;
      }
      clearInterval(timer);
      setDisconnectCountdown(null);
      endStreaming();
    }, 1000);

    return () => clearInterval(timer);
  }, [bridge.isConnected, isStreaming, endStreaming]);

  // The message a send puts in the chat, built from what was typed and attached.
  const buildUserMessage = useCallback((content: string, context?: Context[], attachments?: Attachment[], sentUuid?: string): LoadedMessageDto => {
    // 파일/폴더 첨부를 context로 변환
    const fileContexts: Context[] = (attachments ?? [])
      .filter(att => !isImageAttachment(att))
      .map(att => ({
        type: ContextType.File,
        path: (att as FileAttachment | FolderAttachment).absolutePath,
        content: att.displayLabel,
      }));
    const allContexts = [...(context ?? []), ...fileContexts];

    // 이미지만 ImageBlockDto로 변환
    // isContentBlockArray() type guard는 duck-typing이므로 plain object도 통과한다.
    // ImageAttachments 컴포넌트도 속성 접근만 하므로 plain object로 충분하다.
    let messageContent: string | AnyContentBlockDto[];
    const imageAttachments = (attachments ?? []).filter(isImageAttachment);
    if (imageAttachments.length > 0) {
      const blocks: AnyContentBlockDto[] = [];
      if (content.trim()) {
        blocks.push({ type: ContentBlockType.Text, text: content.trim() } as TextBlockDto);
      }
      for (const att of imageAttachments) {
        blocks.push({
          type: ContentBlockType.Image,
          source: {
            type: 'base64',
            media_type: att.mimeType,
            data: att.base64,
          } as ImageSourceDto,
        } as ImageBlockDto);
      }
      messageContent = blocks;
    } else {
      messageContent = content.trim();
    }

    // Create user message in JSONL structure
    const userMessage: LoadedMessageDto = {
      type: LoadedMessageType.User,
      uuid: generateMessageId(),
      sentUuid,
      timestamp: new Date().toISOString(),
      message: { role: MessageRole.User, content: messageContent } as any,
      context: allContexts,
    };
    return userMessage;
  }, [generateMessageId]);

  // A message sent while a turn was running goes into the chat only now, where the CLI took it up (#673):
  // no new turn is begun here, the turn that answers it begins by itself when the CLI starts it.
  const restartTurnClock = useCallback(() => {
    setTurnOutputTokens(0);
    setTurnStartedAt(Date.now());
  }, []);

  const appendSentMessage = useCallback((content: string, context?: Context[], attachments?: Attachment[], sentUuid?: string) => {
    if (!content.trim() && (!attachments || attachments.length === 0)) return;
    appendMessage(buildUserMessage(content, context, attachments, sentUuid), true);
  }, [appendMessage, buildUserMessage]);

  // Messages this screen put in the chat for another backend's session that the transcript does not hold yet, by the
  // id the CLI will record them under. The transcript is read again whenever it grows; without these the bubble went
  // away at the first read and came back where the CLI took the message up, seconds later.
  const unconfirmedEchoes = useRef(new Map<string, { message: LoadedMessageDto; text: string; sentAt: number }>());

  const appendEchoMessage = useCallback((content: string, uuid: string, context?: Context[], attachments?: Attachment[]) => {
    if (!content.trim() && (!attachments || attachments.length === 0)) return;
    const message = buildUserMessage(content, context, attachments);
    message.uuid = uuid;
    unconfirmedEchoes.current.set(uuid, { message, text: content.trim(), sentAt: Date.now() });
    appendMessage(message, true);
  }, [appendMessage, buildUserMessage]);

  const dropUnconfirmedEchoes = useCallback(() => {
    const echoes = unconfirmedEchoes.current;
    if (echoes.size === 0) return;
    const gone = new Set(echoes.keys());
    echoes.clear();
    setMessages(prev => prev.filter(message => !message.uuid || !gone.has(message.uuid)));
  }, [setMessages]);
  const dropUnconfirmedEchoesRef = useRef(dropUnconfirmedEchoes);
  dropUnconfirmedEchoesRef.current = dropUnconfirmedEchoes;

  // addUserMessage - 로컬 상태 조작만 (bridge.send 하지 않음)
  const addUserMessage = useCallback((content: string, context?: Context[], attachments?: Attachment[], sentUuid?: string) => {
    if (!content.trim() && (!attachments || attachments.length === 0)) return;

    setTurnOutputTokens(0);
    setTurnStartedAt(Date.now());
    setError(null);
    setAuthDiagnosis(null);

    const userMessage = buildUserMessage(content, context, attachments, sentUuid);
    appendMessage(userMessage, true);

    // 스트리밍 중이면 사용자 메시지만 추가 (assistant placeholder 생성 스킵).
    // 백엔드 전송은 ChatStreamContext가 담당한다.
    // A pending control_request command is the exception: it spins without a
    // placeholder of its own, so a real turn started underneath it still needs
    // one — otherwise the reply would have nowhere to stream (#270).
    if (isStreaming && !controlRequestPendingRef.current) {
      sealStreamingAssistant();
      return;
    }

    // Create assistant placeholder
    const assistantMessageId = generateMessageId();
    const assistantMessage: LoadedMessageDto = {
      type: LoadedMessageType.Assistant,
      uuid: assistantMessageId,
      timestamp: new Date().toISOString(),
      message: { role: MessageRole.Assistant, content: [] } as any,
      isStreaming: true,
    };
    appendMessage(assistantMessage, true);
    startStreaming(assistantMessageId);

    // Dev mode fallback
    if (!bridge.isConnected) {
      console.log('[useChatStream] Dev mode: simulating mock response');
      const mockResponse = 'This is a mock response from dev mode. Bridge not connected.';

      devModeTimeoutRef.current = setTimeout(() => {
        let charIndex = 0;
        devModeIntervalRef.current = setInterval(() => {
          if (charIndex < mockResponse.length) {
            pendingTextRef.current += mockResponse[charIndex];
            scheduleFlush();
            charIndex++;
          } else {
            if (devModeIntervalRef.current) {
              clearInterval(devModeIntervalRef.current);
              devModeIntervalRef.current = null;
            }
            endStreaming();
          }
        }, 30);
      }, 2000);
    }
  }, [isStreaming, bridge.isConnected, generateMessageId, appendMessage, buildUserMessage, startStreaming, scheduleFlush, endStreaming, flushPendingDeltas, updateMessage]);

  const applyContextWindow = useCallback((contextWindow: number) => {
    if (!(contextWindow > 0)) return;
    setContextWindowUsage(prev => (prev && prev.contextWindow <= 0 ? { ...prev, contextWindow } : prev));
  }, []);

  // Clear messages
  const clearMessages = useCallback(() => {
    unconfirmedEchoes.current.clear();
    setStore(EMPTY_CHAT_STORE);
    setError(null);
    setAuthDiagnosis(null);
  }, []);

  // Load messages from raw JSONL entries.
  // LoadedMessageDto's @Type/@Transform decorators handle nested transformation automatically.
  const loadMessages = useCallback((msgs: LoadedMessageDto[], hasOlder = false) => {
    const convertedMessages = msgs
      // .filter(raw => raw.type === LoadedMessageType.User || raw.type === LoadedMessageType.Assistant)
      .map(raw => {
        const made = toInstance(LoadedMessageDto, raw);
        rawSignatures.current.set(made, JSON.stringify(raw));
        return made;
      });

    // The newest page: everything the backend sent is the newest pages, with no gap. A session opened again holds no echo.
    unconfirmedEchoes.current.clear();
    setStore(storeFrom(loadInitial(convertedMessages, hasOlder)));
    setError(null);
    setAuthDiagnosis(null);
    console.log('[useChatStream] Loaded messages:', convertedMessages.length);

    // 마지막 assistant 메시지에서 usage 복원. 합계가 0인 항목은 건너뛴다 — 아직 오지 않은
    // 보고일 뿐 컨텍스트가 비었다는 뜻이 아니다(#585).
    for (let i = convertedMessages.length - 1; i >= 0; i--) {
      const msg = convertedMessages[i];
      if (msg.type === LoadedMessageType.Assistant && msg.message?.usage) {
        const usage = msg.message.usage as MessageUsage;
        const restoredTotalTokens = totalMessageTokens(usage);
        if (typeof usage.input_tokens === 'number' && restoredTotalTokens > 0) {
          setContextWindowUsage({
            totalTokens: restoredTotalTokens,
            // 세션 로드 시엔 modelUsage(result 전용)에 접근할 수 없어 실제 contextWindow를
            // 모른다. 0으로 두면 게이지는 첫 result 이후 정확한 값으로 표시된다. 임의의 200k로
            // 넣으면 1M 모델에서 5배 부풀려진 사용률을 보이므로 금지.
            contextWindow: 0,
            maxOutputTokens: 0,
          });
          break;
        }
      }
    }
  }, []);

  // What each held message was made from, so that a page read again can leave alone the entries that did not change.
  const rawSignatures = useRef(new WeakMap<object, string>());

  const refreshMessages = useCallback((msgs: LoadedMessageDto[], hasOlder = false) => {
    // A message the transcript holds now is no longer an echo; the ones it does not hold yet stay at the end.
    // The CLI records a message under the id it was sent with: as a `user` line when it takes it up between turns, and
    // as the `source_uuid` of a `queued_command` attachment when it absorbs it in the middle of a turn. The same words
    // written just after the bubble was drawn count too, for a CLI that records it under another id.
    const inTranscript = new Set<unknown>();
    const written: Array<{ text: string; at: number }> = [];
    for (const raw of msgs) {
      inTranscript.add(raw.uuid);
      const attachment = (raw as { attachment?: { type?: string; source_uuid?: string; prompt?: unknown } }).attachment;
      if (attachment?.source_uuid) inTranscript.add(attachment.source_uuid);
      const text = attachment?.type === 'queued_command' && typeof attachment.prompt === 'string'
        ? attachment.prompt
        : raw.type === LoadedMessageType.User ? textOfRawContent((raw.message as { content?: unknown } | undefined)?.content) : '';
      if (text) written.push({ text: text.trim(), at: Date.parse(raw.timestamp ?? '') });
    }
    for (const [uuid, echo] of [...unconfirmedEchoes.current]) {
      const sameWords = written.some(entry => entry.text === echo.text && entry.at >= echo.sentAt - 5000);
      if (inTranscript.has(uuid) || sameWords) unconfirmedEchoes.current.delete(uuid);
    }
    const echoes = [...unconfirmedEchoes.current.values()].map(echo => echo.message);
    setStore(prev => {
      const held = new Map<string, LoadedMessageDto>();
      for (const message of prev.messages) if (message.uuid) held.set(message.uuid, message);
      const next = msgs.map(raw => {
        const signature = JSON.stringify(raw);
        const before = raw.uuid ? held.get(raw.uuid) : undefined;
        if (before && rawSignatures.current.get(before) === signature) return before;
        const made = toInstance(LoadedMessageDto, raw);
        rawSignatures.current.set(made, signature);
        return made;
      });
      // The page begins at an entry already held: it takes the place of everything from there on, and the pages
      // before it, and what the window knows about them, stay as they are. Anything else starts over.
      const first = next[0]?.uuid;
      const at = first ? prev.messages.findIndex(message => message.uuid === first) : -1;
      if (at === -1) return storeFrom(loadInitial([...next, ...echoes], hasOlder));
      return storeFrom({ messages: [...prev.messages.slice(0, at), ...next, ...echoes], state: windowOf(prev) });
    });
  }, []);

  // A page the reader scrolls towards is drawn as a transition: React draws its messages a few milliseconds at a
  // time and lets the screen scroll in between, where drawing fifty of them in one go stops it for a moment at every
  // page (#747). Not while a reply is streaming: every word of it starts the drawing over, and the page would wait
  // until React gave up and drew it in one go after all.
  const isStreamingRef = useRef(isStreaming);
  isStreamingRef.current = isStreaming;
  const drawPage = useCallback((apply: () => void) => {
    if (isStreamingRef.current) apply();
    else startTransition(apply);
  }, []);

  // The window operations below turn a page the backend sent into the next state of
  // the transcript. Each one reads the state it is applied to inside the updater, so
  // a stream delta that lands between the request and the page is never lost.

  /**
   * An older page. It goes in front of everything held, unless it was asked for with
   * the first entry after the gap as its cursor: then it fills the gap from that side.
   * Whether to hold more or less is not decided here: the page that arrives is held, and
   * the window is brought back to what the reader's page calls for by stepping it (see
   * `nextStep`), which drops what is out of reach before it asks for anything else.
   */
  const prependOlderMessages = useCallback((msgs: LoadedMessageDto[], hasOlder = false, beforeUuid?: string, reached = false) => {
    const page = msgs.map(raw => toInstance(LoadedMessageDto, raw));
    drawPage(() => setStore(prev => {
      const state = windowOf(prev);
      const fillsGap = state.gap !== null && beforeUuid !== undefined && beforeUuid === state.gap.beforeUuid;
      return storeFrom(fillsGap ? prependToLatest(prev.messages, state, page, reached) : prependOlder(prev.messages, state, page, hasOlder));
    }));
  }, [drawPage]);

  /** A newer page: goes where the gap is, after the recycler. */
  const appendNewerMessages = useCallback((msgs: LoadedMessageDto[], reached = false) => {
    const page = msgs.map(raw => toInstance(LoadedMessageDto, raw));
    drawPage(() => setStore(prev => storeFrom(appendNewer(prev.messages, windowOf(prev), page, reached))));
  }, [drawPage]);

  /** A page centred on an entry the reader is going to: takes the recycler's place, the newest pages stay. */
  const jumpToMessages = useCallback((msgs: LoadedMessageDto[], hasOlder: boolean, config: WindowConfig) => {
    const page = msgs.map(raw => toInstance(LoadedMessageDto, raw));
    setStore(prev => storeFrom(jumpTo(prev.messages, windowOf(prev), page, hasOlder, config)));
  }, []);

  /** Let go of the page that begins with `start`. It is named by its first entry, not by a position, so a change between asking and doing cannot make it another page. */
  const dropWindowPage = useCallback((start: string, config: WindowConfig) => {
    setStore(prev => {
      const result = dropPage(prev.messages, windowOf(prev), config, start);
      return result.messages.length === prev.messages.length ? prev : storeFrom(result);
    });
  }, []);

  // Retry
  // The messages are read when a retry is asked for, not closed over: every row of the transcript is handed this
  // function, and one that changed with the messages made every row draw again for each word of a streaming reply (#680).
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const addUserMessageRef = useRef(addUserMessage);
  addUserMessageRef.current = addUserMessage;
  const endStreamingRef = useRef(endStreaming);
  endStreamingRef.current = endStreaming;
  const bridgeRef = useRef(bridge);
  bridgeRef.current = bridge;
  const retry = useCallback((messageId: string) => {
    const messages = messagesRef.current;
    const addUserMessage = addUserMessageRef.current;
    const endStreaming = endStreamingRef.current;
    const bridge = bridgeRef.current;
    const messageIndex = messages.findIndex(m => m.uuid === messageId);
    if (messageIndex === -1) return;

    // Find the last user message before this message
    let userMessage: LoadedMessageDto | null = null;
    for (let i = messageIndex; i >= 0; i--) {
      if (messages[i].type === LoadedMessageType.User) {
        userMessage = messages[i];
        break;
      }
    }

    if (userMessage) {
      // Remove messages from the failed one onwards
      setMessages(prev => prev.slice(0, messageIndex));
      // Re-add user message and trigger send
      const content = getTextContent(userMessage);
      const messageUuid = crypto.randomUUID();
      addUserMessage(content, userMessage.context, undefined, messageUuid);
      // Also send via bridge
      bridge.send(MessageType.SEND_MESSAGE, {
        content,
        messageUuid,
        context: userMessage.context || [],
      }).catch((err) => {
        console.error('[useChatStream] Error retrying message:', err);
        setError(err);
        endStreaming();
      });
    }
  }, []);

  // A turn that began before this screen did (see UseChatStreamReturn.resumeTurn). The streaming state is
  // what the CLI's own events then carry to the end: the first delta opens its message as usual and the
  // `result` ends it.
  const resumeTurn = useCallback((startedAt: number) => {
    setTurnStartedAt(startedAt);
    setIsStreaming(true);
  }, []);

  // Stop
  const stop = useCallback(() => {
    endStreaming();
  }, [endStreaming]);

  // Reset all stream-related internal state (for clear conversation)
  const resetStreamState = useCallback(() => {
    // NOTE: systemInit is NOT reset here — it is process-level state,
    // not session-level. system/init fires only once per CLI spawn.
    setContextWindowUsage(null);
    setIsStreaming(false);
    setStreamingMessageId(null);
    streamingMessageIdRef.current = null;
    streamingApiMessageIdRef.current = null;
    controlRequestPendingRef.current = false;
    pendingTextRef.current = '';
    pendingThinkingRef.current = '';
    pendingInputJsonRef.current = '';
    accumulatedInputJsonRef.current = '';
    activeBlockIndexRef.current = -1;
    activeTextBlockIndexRef.current = -1;
    activeThinkingBlockIndexRef.current = -1;
    activeToolUseBlockIndexRef.current = -1;
    turnStartBlockCountRef.current = 0;
    cancelScheduledFlush();
    if (devModeTimeoutRef.current) {
      clearTimeout(devModeTimeoutRef.current);
      devModeTimeoutRef.current = null;
    }
    if (devModeIntervalRef.current) {
      clearInterval(devModeIntervalRef.current);
      devModeIntervalRef.current = null;
    }
  }, []);

  // Subscribe to backend events
  useEffect(() => {
    // CLI_EVENT handler — 백엔드가 CLI 이벤트를 통합 전달
    const unsubscribeCliEvent = bridge.subscribe(MessageType.CLI_EVENT, (message) => {
      const cliEvent = message.payload as Record<string, unknown> | undefined;
      if (!cliEvent) return;

      const eventType = cliEvent.type as string | undefined;

      // ── control_response ──
      // Answers to the slash commands the CLI only accepts as a control_request
      // (`/reload-plugins`, `/btw` — #270). The CLI replies with structured data
      // instead of the report a terminal user would see, so render it as an
      // ordinary assistant turn — except `/btw`, whose answer goes to the
      // side-question window. Responses to anyone else's control traffic
      // (permission prompts and the like) are matched out by request id.
      if (eventType === 'control_response') {
        const result = parseControlRequestResult(cliEvent as ControlResponseEvent);
        // A side question (`/btw`) is answered in its own window, not in the
        // conversation: it was never echoed here and never started the
        // spinner, so there is nothing in the chat for it to settle.
        if (result && result.subtype === SIDE_QUESTION_SUBTYPE) {
          onControlRequestResultRef.current?.(result);
          return;
        }
        if (result) {
          appendMessage({
            type: LoadedMessageType.Assistant,
            uuid: generateMessageId(),
            timestamp: new Date().toISOString(),
            message: {
              role: MessageRole.Assistant,
              content: [{ type: ContentBlockType.Text, text: result.text }],
            } as LoadedMessageDto['message'],
            isStreaming: false,
          }, true);
          // The answer is in — this is the end of a control_request command, so
          // stop the spinner here. No `result` event is coming to do it.
          controlRequestPendingRef.current = false;
          setIsStreaming(false);
          onControlRequestResultRef.current?.(result);
        }
        return;
      }

      // ── system ──
      if (eventType === 'system') {
        if (cliEvent.subtype === 'init') {
          setSystemInit(cliEvent as Record<string, unknown>);
          // system/init은 CLI spawn당 한 번만 오며 정확한 모델 키(예: `claude-opus-4-8[1m]`)를
          // 담는다. result의 modelUsage 조회 키로 재사용한다.
          if (typeof cliEvent.model === 'string') currentModelRef.current = cliEvent.model;
        }
        // Live thinking-token estimate: the CLI emits cumulative counts on a
        // dedicated `system/thinking_tokens` event (no block index — always the
        // currently active thinking block). Stash it for the next RAF flush so
        // it lands on the same frame as the thinking text deltas.
        if (cliEvent.subtype === 'api_retry') {
          const attempt = cliEvent.attempt;
          const max = cliEvent.max_retries;
          if (typeof attempt === 'number' && typeof max === 'number') {
            setApiRetry({ attempt, max });
          }
        }
        if (cliEvent.subtype === 'thinking_tokens') {
          const estimate = cliEvent.estimated_tokens;
          if (typeof estimate === 'number') {
            pendingThinkingTokensRef.current = estimate;
            scheduleFlush();
          }
        }
        // The divider the CLI draws where a conversation was compacted (#722). It is a transcript entry, not a
        // status: a reopened session reads it back from the saved file, so it has to be an entry on the live
        // screen too, or it shows up only after a reload. The saved entry names its metadata in camelCase
        // (`compactMetadata`), the live event in snake_case (`compact_metadata`); the saved names are the ones
        // the screen reads.
        if (cliEvent.subtype === 'compact_boundary') {
          const metadata = cliEvent.compact_metadata;
          const boundaryUuid = typeof cliEvent.uuid === 'string' ? cliEvent.uuid : crypto.randomUUID();
          appendMessage({
            type: 'system',
            subtype: 'compact_boundary',
            uuid: boundaryUuid,
            timestamp: typeof cliEvent.timestamp === 'string' ? cliEvent.timestamp : undefined,
            logicalParentUuid: cliEvent.logical_parent_uuid as string | undefined,
            compactMetadata: metadata && typeof metadata === 'object' ? snakeKeysToCamel(metadata as Record<string, unknown>) : undefined,
          } as LoadedMessageDto);
          const early = earlyCompactNoticesRef.current.splice(0);
          setMessages((prev) => moveCompactNoticesAfter(prev, boundaryUuid, early));
        }
        // A notice the CLI raises about the session ("Compacted using a summary written while you were away …"):
        // a reopened session draws it as "Claude Code 알림", so the live screen keeps it as an entry as well.
        if (cliEvent.subtype === 'informational' && typeof cliEvent.content === 'string' && cliEvent.content.trim() && !repeatsSessionStartNotice(cliEvent.content)) {
          const notice = {
            type: 'system',
            subtype: 'informational',
            content: cliEvent.content,
            level: typeof cliEvent.level === 'string' ? cliEvent.level : undefined,
            uuid: typeof cliEvent.uuid === 'string' ? cliEvent.uuid : crypto.randomUUID(),
            timestamp: typeof cliEvent.timestamp === 'string' ? cliEvent.timestamp : undefined,
          } as LoadedMessageDto;
          if (cliEvent.content.startsWith('UserPromptSubmit says: ')) {
            setMessages((prev) => placePromptSubmitNotice(prev, notice));
          } else {
            appendMessage(notice);
          }
        }
        const hookNotice = sessionStartNotice(cliEvent as Record<string, unknown>);
        if (hookNotice) {
          if (cliEvent.hook_name === 'SessionStart:compact') earlyCompactNoticesRef.current.push(hookNotice.uuid as string);
          setMessages((prev) => placeSessionStartNotice(prev, hookNotice));
        }
        onSystemMessageRef.current?.(cliEvent as Record<string, unknown>);
        return;
      }

      // ── stream_event ──
      if (eventType === 'stream_event') {
        const innerEvent = cliEvent.event as Record<string, unknown> | undefined;
        if (!innerEvent) return;

        const streamEventType = innerEvent.type as string | undefined;
        const delta = innerEvent.delta as Record<string, unknown> | undefined;

        // message_start: the CLI begins a NEW assistant message.
        //
        // A turn that runs tools does not stop at one message — the CLI keeps
        // going and starts another for each continuation. The placeholder,
        // though, lives until `result`, so every message resolved to the same
        // entry and each payload replaced the previous message's blocks instead
        // of following them. What that dropped was the finished message's
        // `tool_use`; its `tool_result` still arrived, found no tool call to
        // fold into, and was left as a bubble with nothing in it — one per
        // overwritten message, which is why they appeared in runs (issue #232).
        //
        // Sealing belongs here and not on the `assistant` payload: this event
        // arrives before any of the new message's deltas, so the entry closes on
        // exactly the content that belongs to it. Sealing on the payload instead
        // let the following deltas keep flowing into the entry that was just
        // closed, which both corrupted it and re-rendered the same text under
        // the next one.
        if (streamEventType === 'message_start') {
          const startedApiMessageId = (innerEvent.message as { id?: string } | undefined)?.id;
          if (
            startedApiMessageId
            && streamingApiMessageIdRef.current
            && startedApiMessageId !== streamingApiMessageIdRef.current
          ) {
            sealStreamingAssistant();
          }
          if (startedApiMessageId) streamingApiMessageIdRef.current = startedApiMessageId;
          if (!cliEvent.parent_tool_use_id) {
            streamingMessageUsageRef.current = (innerEvent.message as { usage?: MessageUsage } | undefined)?.usage ?? null;
          }
          // Falls through: the event carries no delta, so the handlers below are
          // no-ops for it, and returning here would be a behaviour change beyond
          // the seal.
        }

        // message_delta: the final usage of the message that just ended. It, not
        // the `assistant` frame, holds the real counts behind a gateway (#585).
        // A sub-agent's message is not this conversation's context.
        if (streamEventType === 'message_delta' && !cliEvent.parent_tool_use_id) {
          const finalUsage = mergeMessageUsage(
            streamingMessageUsageRef.current,
            innerEvent.usage as MessageUsage | undefined,
          );
          streamingMessageUsageRef.current = finalUsage;
          // Each API message ends once: its output is added to what the turn has written so far.
          const outputOfMessage = (innerEvent.usage as MessageUsage | undefined)?.output_tokens;
          if (typeof outputOfMessage === 'number' && outputOfMessage > 0) setTurnOutputTokens((sum) => sum + outputOfMessage);
          const finalTotalTokens = totalMessageTokens(finalUsage);
          if (finalTotalTokens > 0) {
            setContextWindowUsage(prev => ({
              totalTokens: finalTotalTokens,
              contextWindow: prev?.contextWindow ?? 0,
              maxOutputTokens: prev?.maxOutputTokens ?? 0,
            }));
          }
          return;
        }

        // content_block_start: 새로운 content block 시작
        if (streamEventType === 'content_block_start') {
          ensureStreamingPlaceholder();

          const contentBlock = innerEvent.content_block as { type: ContentBlockType; id?: string; name?: string; text?: string; thinking?: string; input?: Record<string, unknown> } | undefined;
          const blockIndex = innerEvent.index as number | undefined;
          if (!contentBlock) return;

          // Remember which tool_use the following input_json deltas belong to, so
          // a delayed flush can still find it after the index has been reset.
          if (contentBlock.type === ContentBlockType.ToolUse) {
            pendingInputJsonToolIdRef.current = contentBlock.id ?? null;
          }

          if (blockIndex !== undefined) {
            activeBlockIndexRef.current = blockIndex;
          }

          // content 배열에 새 블록을 push하고 활성 인덱스를 기록
          setMessages(prev => prev.map(msg => {
            if (msg.uuid !== streamingMessageIdRef.current) return msg;

            const currentBlocks: AnyContentBlockDto[] = Array.isArray(msg.message?.content)
              ? [...msg.message!.content]
              : [];

            if (contentBlock.type === ContentBlockType.Text) {
              const newBlock: TextBlockDto = { type: ContentBlockType.Text, text: contentBlock.text ?? '' } as TextBlockDto;
              currentBlocks.push(newBlock);
              activeTextBlockIndexRef.current = currentBlocks.length - 1;
            } else if (contentBlock.type === ContentBlockType.ToolUse) {
              const newBlock: ToolUseBlockDto = {
                type: ContentBlockType.ToolUse,
                id: contentBlock.id ?? '',
                name: contentBlock.name ?? '',
                input: contentBlock.input ?? {},
              } as ToolUseBlockDto;
              currentBlocks.push(newBlock);
              activeToolUseBlockIndexRef.current = currentBlocks.length - 1;
              // Reset accumulated input JSON for new tool_use block
              accumulatedInputJsonRef.current = '';
              // Notify tool_use start (for Plan Mode detection etc.)
              if (contentBlock.name) {
                onToolUseStart?.(contentBlock.name);
              }
            } else if (contentBlock.type === ContentBlockType.Thinking) {
              const newBlock: ThinkingBlockDto = { type: ContentBlockType.Thinking, thinking: contentBlock.thinking ?? '' } as ThinkingBlockDto;
              currentBlocks.push(newBlock);
              activeThinkingBlockIndexRef.current = currentBlocks.length - 1;
              // Mark the start so we can report "Thought for Ns" when the block stops.
              thinkingStartAtRef.current = Date.now();
            }

            return { ...msg, message: { ...msg.message!, content: currentBlocks } };
          }));
          return;
        }

        // content_block_stop: 현재 블록 종료
        if (streamEventType === 'content_block_stop') {
          activeBlockIndexRef.current = -1;
          // Flush any remaining delta for the completed block
          if (pendingTextRef.current || pendingThinkingRef.current || pendingInputJsonRef.current || pendingThinkingTokensRef.current !== null) {
            flushPendingDeltas();
          }
          // Stamp the thinking block's duration once it closes. We key off
          // thinkingStartAtRef (set at the thinking content_block_start) rather
          // than activeThinkingBlockIndexRef, because the `assistant` event
          // arrives *before* this content_block_stop and resets the index ref —
          // so we instead find the latest not-yet-stamped thinking block.
          const startedAt = thinkingStartAtRef.current;
          if (startedAt !== null) {
            const durationMillis = Date.now() - startedAt;
            const msgId = streamingMessageIdRef.current;
            thinkingStartAtRef.current = null;
            activeThinkingBlockIndexRef.current = -1;
            if (msgId) {
              setMessages(prev => prev.map(msg => {
                if (msg.uuid !== msgId) return msg;
                const blocks = Array.isArray(msg.message?.content) ? [...msg.message!.content] : [];
                for (let i = blocks.length - 1; i >= 0; i--) {
                  const block = blocks[i];
                  if (block.type === ContentBlockType.Thinking && (block as ThinkingBlockDto).durationMillis === undefined) {
                    blocks[i] = { ...(block as ThinkingBlockDto), durationMillis };
                    return { ...msg, message: { ...msg.message!, content: blocks } };
                  }
                }
                return msg;
              }));
            }
          }
          return;
        }

        // content_block_delta 처리
        if (!delta) return;

        // text_delta 처리
        if (delta.type === 'text_delta' && delta.text) {
          ensureStreamingPlaceholder();
          pendingTextRef.current += delta.text as string;
          scheduleFlush();
        }

        // thinking_delta 처리
        if (delta.type === 'thinking_delta' && delta.thinking) {
          ensureStreamingPlaceholder();
          pendingThinkingRef.current += delta.thinking as string;
          scheduleFlush();
        }

        // input_json_delta 처리 (tool_use의 input 축적)
        if (delta.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
          ensureStreamingPlaceholder();
          pendingInputJsonRef.current += delta.partial_json;
          scheduleFlush();
        }

        // tool_use_delta 처리 (일부 백엔드에서 이 타입으로 올 수 있음)
        if (delta.type === 'tool_use_delta') {
          if (typeof delta.partial_json === 'string') {
            ensureStreamingPlaceholder();
            pendingInputJsonRef.current += delta.partial_json;
            scheduleFlush();
          }
        }
        return;
      }

      // ── assistant ──
      // 에이전트 루프에서 각 턴마다 해당 턴의 content만 포함하여 발생.
      // 이전 턴의 블록을 보존하면서 현재 턴의 스트리밍 블록을 최종 버전으로 교체.
      if (eventType === 'assistant') {
        // Sub-agent assistant events → progress로 변환 (히스토리 로드와 동일한 형태)
        if ((cliEvent as any).parent_tool_use_id) {
          const progressEntry: LoadedMessageDto = {
            type: LoadedMessageType.Progress,
            uuid: (cliEvent as any).uuid || generateMessageId(),
            parentToolUseID: (cliEvent as any).parent_tool_use_id as string,
            data: {
              type: 'agent_progress',
              message: {
                type: 'assistant',
                message: cliEvent.message as any,
                uuid: (cliEvent as any).uuid,
                timestamp: (cliEvent as any).timestamp,
              },
            },
            timestamp: (cliEvent as any).timestamp ?? new Date().toISOString(),
          };
          appendMessage(progressEntry);
          return;
        }

        const assistantMessage = cliEvent.message as Record<string, unknown> | undefined;
        if (!assistantMessage) return;

        // Preserve top-level API-error metadata. Rate limits and auth failures
        // arrive as a synthetic assistant entry carrying the markers next to
        // `message` (not inside it), which the renderers use to show the
        // auto-resume action / login CTA.
        //
        // The CLI spells these two ways for the SAME entry: the live stdout event
        // uses snake_case (`is_api_error_message`), while the JSONL it writes for
        // the same uuid uses camelCase (`isApiErrorMessage`). Reading only
        // camelCase dropped the marker on the live path, so a usage-limit notice
        // rendered as ordinary text with no auto-resume button — and then appeared
        // correctly after a reload, because that path re-reads the JSONL.
        const apiErrorFields = {
          isApiErrorMessage: (cliEvent.isApiErrorMessage ?? cliEvent.is_api_error_message) as boolean | undefined,
          apiErrorStatus: (cliEvent.apiErrorStatus ?? cliEvent.api_error_status) as number | undefined,
          error: cliEvent.error as string | undefined,
        };

        // The live notice and its JSONL entry must have the same identity.
        // A temporary UI id makes a reload look like a second limit response.
        const entryUuid = typeof cliEvent.uuid === 'string' ? cliEvent.uuid : undefined;
        const entryTimestamp = typeof cliEvent.timestamp === 'string' ? cliEvent.timestamp : undefined;
        const messageId = assistantMessage.id as string;
        const incomingContent = assistantMessage.content;
        // The frame's own usage is the `message_start` one; joined with what the
        // stream has said since, it is whole. A total of zero is a report that has
        // not arrived yet, never a context that emptied, so it leaves the badge be.
        const assistantUsage = mergeMessageUsage(
          assistantMessage.usage as MessageUsage | null,
          streamingMessageUsageRef.current,
        );
        const assistantTotalTokens = totalMessageTokens(assistantUsage);
        if (assistantTotalTokens > 0) {
          setContextWindowUsage(prev => ({
            totalTokens: assistantTotalTokens,
            contextWindow: prev?.contextWindow ?? 0,
            maxOutputTokens: prev?.maxOutputTokens ?? 0,
          }));
        }

        if (!incomingContent || !Array.isArray(incomingContent)) return;
        const finalTurnBlocks = incomingContent as AnyContentBlockDto[];

        // Capture the streaming placeholder id BEFORE calling setMessages. React may
        // flush the updater callback after this handler returns, and for local slash
        // commands like /context — where `assistant` and `result` arrive back-to-back
        // with no partial stream_events — result's endStreaming() nulls
        // streamingMessageIdRef.current in between. Reading the ref inside the callback
        // would then match nothing and drop the finished content (#196).
        // A turn that runs tools does not end at `result` — the CLI keeps going,
        // and every continuation is a NEW assistant message with its own
        // `message.id`. The placeholder, though, lives until `result`, so both
        // messages resolved to the same `streamingId` and the second payload
        // replaced the first one's blocks instead of following them.
        //
        // What was lost that way was the earlier turn's `tool_use`. Its
        // `tool_result` still arrived, found no tool call to fold into, and was
        // left as a bubble with nothing in it — one per overwritten turn, which
        // is why they came in runs (issue #232). Reloading the session fixed it,
        // because the JSONL keeps each assistant message as its own entry.
        //
        // So a new `message.id` seals the placeholder and starts a fresh entry:
        // the same shape the reload path produces, arrived at live.
        if (
          messageId
          && streamingMessageIdRef.current
          && streamingApiMessageIdRef.current
          && messageId !== streamingApiMessageIdRef.current
        ) {
          sealStreamingAssistant();
          ensureStreamingPlaceholder();
          streamingApiMessageIdRef.current = messageId;
        }

        const streamingId = streamingMessageIdRef.current;
        if (streamingId) {
          // Flush any pending deltas before replacing
          if (pendingTextRef.current || pendingThinkingRef.current || pendingInputJsonRef.current) {
            flushPendingDeltas();
          }

          // Replace current turn's streaming blocks with final blocks.
          // Blocks before turnStartBlockCountRef are from previous turns and must be preserved.
          const turnStart = turnStartBlockCountRef.current;

          setMessages(prev => prev.map(msg => {
            if (msg.uuid !== streamingId) return msg;

            const existingBlocks: AnyContentBlockDto[] = Array.isArray(msg.message?.content)
              ? [...msg.message!.content]
              : [];

            // Preserve blocks from previous turns, replace current turn's blocks. The count the reply itself carries
            // is read first: `turnStart` above was read before any update of an entry that came a moment earlier had
            // run, so on its own it kept too few blocks and dropped that entry's (see `finalizedBlockCount`).
            const preservedBlocks = existingBlocks.slice(0, msg.finalizedBlockCount ?? turnStart);
            // A tool_use in the final payload can carry an empty `input` while the
            // streamed input_json deltas already assembled the real arguments —
            // the CLI emits this event mid-turn, before the tool call is complete.
            // Replacing blindly would blank the tool card (issue #232), so keep
            // whichever side actually has arguments.
            const finalBlocks = finalTurnBlocks.map(block => {
              if (block.type !== ContentBlockType.ToolUse) return block;
              const incoming = block as ToolUseBlockDto;
              if (incoming.input && Object.keys(incoming.input).length > 0) return block;
              const streamed = existingBlocks.find(
                b => b.type === ContentBlockType.ToolUse && (b as ToolUseBlockDto).id === incoming.id,
              ) as ToolUseBlockDto | undefined;
              if (!streamed?.input || Object.keys(streamed.input).length === 0) return block;
              return { ...incoming, input: streamed.input };
            });
            // A payload that carries the blocks written before it as well (the whole content of the response so far)
            // starts with blocks that are already kept above; they are not added a second time.
            const mergedBlocks = [...preservedBlocks, ...finalBlocks.slice(leadingOverlap(preservedBlocks, finalBlocks))];

            // Update turnStartBlockCount for the next turn
            turnStartBlockCountRef.current = mergedBlocks.length;

            return {
              ...msg,
              uuid: entryUuid ?? msg.uuid,
              // The uuid changes with every finished block; the row it is drawn in must not.
              rowKey: msg.rowKey ?? msg.uuid,
              timestamp: entryTimestamp ?? msg.timestamp,
              message: { ...msg.message!, content: mergedBlocks },
              finalizedBlockCount: mergedBlocks.length,
              isStreaming: false,
              message_id: messageId,
              ...apiErrorFields,
            };
          }));

          if (entryUuid) {
            streamingMessageIdRef.current = entryUuid;
            setStreamingMessageId(entryUuid);
          }

          // Reset active block indices (this turn is done, next turn may start new blocks)
          activeBlockIndexRef.current = -1;
          activeTextBlockIndexRef.current = -1;
          activeThinkingBlockIndexRef.current = -1;
          activeToolUseBlockIndexRef.current = -1;
          accumulatedInputJsonRef.current = '';
          // NOTE: streamingMessageIdRef is NOT reset here - next turn's stream_event
          // may continue with the same message. Only result resets it.
        } else {
          // 새 메시지 추가 (스트리밍 없이 바로 온 경우)
          const newAssistantMessage: LoadedMessageDto = {
            type: LoadedMessageType.Assistant,
            uuid: entryUuid ?? generateMessageId(),
            timestamp: entryTimestamp ?? new Date().toISOString(),
            message: { role: MessageRole.Assistant, content: finalTurnBlocks } as LoadedMessageDto['message'],
            isStreaming: false,
            message_id: messageId,
            ...apiErrorFields,
          };
          appendMessage(newAssistantMessage);
        }
        return;
      }

      // ── result ──
      if (eventType === 'result') {
        const errorData = cliEvent.error as { code?: string; message?: string; details?: string } | null;

        // Flush 잔여 buffer
        if ((pendingTextRef.current || pendingThinkingRef.current || pendingInputJsonRef.current) && streamingMessageIdRef.current) {
          flushPendingDeltas();
        }

        // 에러 처리
        if (errorData) {
          const err = new Error(errorData.message || 'Unknown error');
          setError(err);
          onErrorRef.current?.(err);
        }
        // A turn the CLI could not run at all (a resume whose conversation file is gone, say) ends in a result of this
        // subtype with the reasons in `errors`, and nothing else reports it: without this the turn just stops.
        else if (cliEvent.subtype === 'error_during_execution') {
          // The CLI also writes its own diagnostic lines here (`[ede_diagnostic] …`): they describe how the turn ended,
          // for a person reading logs, and a turn the user stopped carries one. They are not errors to show.
          const reasons = (Array.isArray(cliEvent.errors) ? (cliEvent.errors as unknown[]) : [])
            .filter((r): r is string => typeof r === 'string')
            .filter((r) => !r.trimStart().startsWith('[ede_diagnostic]'));
          const detail = reasons.join('\n') || (typeof cliEvent.result === 'string' && !cliEvent.result.trimStart().startsWith('[ede_diagnostic]') ? cliEvent.result : '');
          // Nothing left to say means the turn ended some way that is not a failure (it was stopped, say).
          const stoppedByUser = Array.isArray(cliEvent.errors) && (cliEvent.errors as unknown[]).length > 0 && reasons.length === 0;
          if (!stoppedByUser) {
            const err = new Error(detail || 'The turn failed before it could run');
            setError(err);
            onErrorRef.current?.(err);
          }
        }

        // result 이벤트에서 modelUsage를 통해 contextWindow/maxOutputTokens 업데이트.
        // result 이벤트엔 top-level model이 없으므로 조회 키는 system/init에서 저장한
        // currentModelRef를 1순위로 쓴다. modelUsage 키는 init model과 정확히 일치한다
        // (예: 둘 다 `claude-opus-4-8[1m]`). 혹시 모를 값에 대비해 퍼지 매칭도 유지.
        const modelUsage = cliEvent.modelUsage as Record<string, { contextWindow?: number; maxOutputTokens?: number }> | null;
        const currentModel = (cliEvent.model as string | null) ?? currentModelRef.current;
        const modelData = pickModelUsage(modelUsage, currentModel);
        if (modelData) {
          setContextWindowUsage(prev => ({
            totalTokens: prev?.totalTokens ?? 0,
            contextWindow: modelData.contextWindow ?? prev?.contextWindow ?? 0,
            maxOutputTokens: modelData.maxOutputTokens ?? prev?.maxOutputTokens ?? 0,
          }));
        } else if (modelUsage && currentModel) {
          console.warn('[useChatStream] modelUsage key miss for', currentModel, 'keys:', Object.keys(modelUsage));
        }

        // A peer Claude session's message reaches the live view only here.
        //
        // The CLI records it in the transcript as a `user` entry the moment it
        // arrives, but never echoes that entry on stdout — measured across 270
        // streamed `user` events in the backend's RAW stdout logs, every one of
        // which was a tool_result and none of which carried `origin`. What it
        // does emit is this `result`, with the same `origin` attached, body and
        // all. Read nowhere, the message stayed invisible until the session was
        // reopened and the transcript re-read from disk (#423).
        //
        // Only `kind === 'peer'` is materialized. `origin` also arrives with
        // `kind: 'task-notification'` and no body, which has no card to show and
        // would fall through to the plain user-text path as an empty bubble.
        const origin = cliEvent.origin as LoadedMessageDto['origin'] | undefined;
        if (origin?.kind === 'peer' && origin.body?.trim()) {
          // It belongs at the START of the turn it triggered, not at the end
          // where we happen to hear of it. Appended by arrival it would sit
          // under the reply it caused and then jump above it on the next
          // reload, so the live view and the reloaded view would disagree about
          // the order of the same two entries. The result event dates its own
          // turn, so that instant is derived here rather than tracked in a ref.
          const durationMs = cliEvent.duration_ms as number | undefined;
          const turnStart = typeof durationMs === 'number' && durationMs >= 0
            ? new Date(Date.now() - durationMs).toISOString()
            : undefined;
          appendMessage({
            type: LoadedMessageType.User,
            uuid: generateMessageId(),
            timestamp: turnStart ?? new Date().toISOString(),
            // The CLI's own entry wraps this body in a `<cross-session-message>`
            // tag plus boilerplate explaining it did not come from the user.
            // That wrapper is the CLI's prose, not ours to reproduce from a
            // guess, so the entry carries the unwrapped body `origin` handed us.
            // Every renderer of a peer entry reads `origin.body` anyway (#383).
            message: { role: 'user', content: origin.body } as LoadedMessageDto['message'],
            origin,
          }, !turnStart);
          // Its own bubble mid-transcript, so the assistant message above it has
          // to be closed off the way any other own-bubble entry does (#211).
          sealStreamingAssistant();
        }

        // 스트리밍 종료
        endStreaming();
        return;
      }

      // ── progress ──
      if (eventType === 'progress') {
        const progressEntry: LoadedMessageDto = {
          type: LoadedMessageType.Progress,
          uuid: (cliEvent.uuid as string) || generateMessageId(),
          parentToolUseID: cliEvent.parentToolUseID as string,
          data: cliEvent.data as any,
          timestamp: (cliEvent.timestamp as string) ?? new Date().toISOString(),
        };
        appendMessage(progressEntry);
        return;
      }

      // ── user (NEW — 다른 탭/소스에서 보낸 user 메시지) ──
      if (eventType === 'user') {
        // Sub-agent user events → progress로 변환 (히스토리 로드와 동일한 형태)
        if ((cliEvent as any).parent_tool_use_id) {
          const progressEntry: LoadedMessageDto = {
            type: LoadedMessageType.Progress,
            uuid: (cliEvent as any).uuid || generateMessageId(),
            parentToolUseID: (cliEvent as any).parent_tool_use_id as string,
            data: {
              type: 'agent_progress',
              message: {
                type: 'user',
                message: cliEvent.message as any,
                uuid: (cliEvent as any).uuid,
                timestamp: (cliEvent as any).timestamp,
              },
            },
            timestamp: (cliEvent as any).timestamp ?? new Date().toISOString(),
          };
          appendMessage(progressEntry);
          return;
        }

        const userMsg = cliEvent.message as Record<string, unknown> | undefined;
        if (userMsg) {
          // Derive sourceToolUseID for isSynthetic skill-expanded prompts.
          // CLI streaming doesn't include sourceToolUseID, but sends events in order:
          //   1. user (tool_result for Skill, with tool_use_result.commandName)
          //   2. user (isSynthetic=true, the expanded skill prompt)
          // We track the tool_use_id from step 1 and apply it in step 2.
          let sourceToolUseID = (cliEvent as any).sourceToolUseID as string | undefined;

          const toolUseResult = (cliEvent as any).tool_use_result as { commandName?: string } | undefined;
          const msgContent = userMsg.content;
          if (toolUseResult?.commandName && Array.isArray(msgContent)) {
            // Step 1: tool_result for a Skill call — remember its tool_use_id
            const toolResultBlock = (msgContent as Array<Record<string, unknown>>).find(b => b.type === 'tool_result');
            if (toolResultBlock?.tool_use_id) {
              lastSkillToolUseIdRef.current = toolResultBlock.tool_use_id as string;
            }
          } else if ((cliEvent as any).isSynthetic && lastSkillToolUseIdRef.current) {
            // Step 2: isSynthetic user message right after — link to the Skill tool_use
            sourceToolUseID = lastSkillToolUseIdRef.current;
            lastSkillToolUseIdRef.current = null;
          } else {
            lastSkillToolUseIdRef.current = null;
          }

          // Keep the CLI's own timestamp. appendMessage inserts by timestamp, so
          // stamping the arrival time here would strand late-arriving CLI-internal
          // entries — notably the compact summary, which the CLI emits after the
          // assistant messages that follow it — at the end of the list (#220).
          const cliTimestamp = (cliEvent as any).timestamp as string | undefined;
          const userMessage: LoadedMessageDto = {
            type: LoadedMessageType.User,
            uuid: (cliEvent as any).uuid || generateMessageId(),
            timestamp: cliTimestamp ?? new Date().toISOString(),
            message: userMsg as unknown as LoadedMessageDto['message'],
            // The stream names it `tool_use_result`, the saved session `toolUseResult`.
            // The renderers read the saved name, so a live tool card carries what a
            // reloaded one does (the Edit card's line numbers come from it, #508).
            toolUseResult: (cliEvent as any).tool_use_result,
            sourceToolUseID,
            isSynthetic: (cliEvent as any).isSynthetic === true ? true : undefined,
            isCompactSummary: (cliEvent as any).isCompactSummary === true ? true : undefined,
            isVisibleInTranscriptOnly: (cliEvent as any).isVisibleInTranscriptOnly === true ? true : undefined,
            origin: (cliEvent as any).origin,
          };
          // Anything the CLI stamped belongs where its clock says, not where it
          // happened to arrive. The compact summary was the first case we hit
          // (#220), but it is not the only one: a Stop hook's feedback is emitted
          // as a synthetic `user` entry when the hook fires, yet reaches us after
          // the next turn has already started, so arrival order pins it to the
          // bottom and it accumulates there over repeated cycles (#211). Sorting
          // on the CLI timestamp covers both, and every future CLI-internal entry
          // that arrives late, without needing a flag per kind.
          //
          // Entries with no CLI timestamp are ours, not the CLI's — they have no
          // clock to sort by, so they keep arrival order (see appendMessage).
          appendMessage(userMessage, !cliTimestamp);

          // A CLI entry that renders as its own bubble mid-turn needs the open
          // assistant message closed off, or every following delta pushes it
          // down the screen (#211). Tool results and skill prompts are folded
          // into the tool call above by mergeToolResults, so they never occupy
          // a row of their own and must not split the bubble.
          if (rendersAsOwnBubble(userMessage)) {
            sealStreamingAssistant();
          }

          // The CLI has just finished a tool call, which is where it reads what the user sent while the
          // turn ran (#693). Put those messages in now, under the call that was running, and close off the
          // open assistant message so the answer to them starts below the bubble instead of above it.
          const readsQueuedInput = Array.isArray(msgContent)
            && (msgContent as Array<Record<string, unknown>>).some(block => block.type === 'tool_result');
          if (readsQueuedInput) {
            const taken = takeSentWhileRunningRef.current?.() ?? [];
            if (taken.length > 0) {
              sealStreamingAssistant();
              taken.forEach(sent => appendMessage(buildUserMessage(sent.content, sent.context, sent.attachments, sent.uuid), true));
            }
          }
        }
        return;
      }

      // ── prompt_suggestion ──
      // Sent after a turn's `result`, when the CLI has a guess at the next message.
      if (eventType === 'prompt_suggestion') {
        const text = cliEvent.suggestion;
        const sessionId = cliEvent.session_id;
        if (typeof text === 'string' && text !== '' && typeof sessionId === 'string') {
          setPromptSuggestion({ sessionId, text });
        }
        return;
      }

      // ── 미지원 타입 — crash 방지 ──
      console.log('[useChatStream] Unhandled CLI_EVENT type:', eventType, cliEvent);
    });

    // SERVICE_ERROR handler — 프로세스 spawn/close 에러 (CLI 이벤트가 아닌 백엔드 자체 이벤트)
    const unsubscribeServiceError = bridge.subscribe(MessageType.SERVICE_ERROR, (message) => {
      const payload = message.payload;
      const errorType = payload?.type as string | undefined;
      const reason = payload?.reason as string | undefined;
      const errorField = payload?.error as string | undefined;

      // 두 가지 페이로드 형식 지원:
      // 형식 1 (close handler): { type: 'CLI_EXIT_ERROR', reason: '...', error: '...' }
      // 형식 2 (spawn error):   { error: '...' }
      const errorMessage = reason || errorField || 'Unknown service error';
      const err =
        errorType === MessageType.WORKING_DIR_MISSING
          ? new WorkingDirMissingError(String(payload?.workingDir ?? ''), errorMessage)
          : errorType === MessageType.ANSWER_NOT_DELIVERED
            // Written for the user, in the user's language: the backend names the cause
            // and its own English sentence is only the fallback for a cause this build
            // has no translation for. No "Service error: TYPE -" prefix in front of it.
            ? new Error(
                i18n.t(`chat:answerNotDelivered.${String(payload?.cause ?? '')}`, {
                  defaultValue: errorMessage,
                }),
              )
            : payload?.cause === 'heldElsewhere'
              // The backend of another window holds this session and did not take the message: a notice, in the
              // user's language, not a failure of the session.
              ? new Error(i18n.t('chat:messageNotDelivered.heldElsewhere', { defaultValue: errorMessage }))
              : new Error(
                errorType
                  ? `Service error: ${errorType} - ${errorMessage}`
                  : `Service error: ${errorMessage}`
              );
      setError(err);
      // A notice that something was not delivered is told and nothing more: the session is fine, and putting it in
      // the Error state locked the composer, so the person could neither send the message again nor answer elsewhere.
      if (errorType !== MessageType.ANSWER_NOT_DELIVERED && payload?.cause !== 'heldElsewhere') {
        onErrorRef.current?.(err);
      }
      // The backend that holds the session did not take the message: the bubble put in for it says it was sent.
      if (payload?.cause === 'heldElsewhere') dropUnconfirmedEchoesRef.current();
      endStreaming();
    });

    // AUTH_ERROR_DIAGNOSIS handler — 인증 에러 시 env API 키 진단 정보
    const unsubscribeAuthDiagnosis = bridge.subscribe(MessageType.AUTH_ERROR_DIAGNOSIS, (message) => {
      const payload = message.payload as { envApiKeys: string[]; message: string } | undefined;
      if (payload?.envApiKeys?.length) {
        setAuthDiagnosis(payload);
      }
    });

    // USER_MESSAGE_BROADCAST handler — 다른 탭에서 보낸 사용자 메시지 수신
    const unsubscribeUserBroadcast = bridge.subscribe(MessageType.USER_MESSAGE_BROADCAST, (message: IPCMessage) => {
      const content = message.payload?.content as string;
      if (!content) return;

      const userMessage: LoadedMessageDto = {
        type: LoadedMessageType.User,
        uuid: generateMessageId(),
        sentUuid: message.payload?.messageUuid as string | undefined,
        timestamp: new Date().toISOString(),
        message: { role: MessageRole.User, content } as any,
      };
      appendMessage(userMessage);
    });

    // STREAM_END handler — 스트림 종료 안전망
    // result나 SERVICE_ERROR가 도착하지 않은 경우에도 스트리밍 상태를 정리
    //
    // Unconditional on purpose. The backend emits STREAM_END when the CLI process
    // dies without a `result`, which is precisely the case this net exists for — and
    // a turn that dies that way usually has NO assistant message yet. Gating on
    // `streamingMessageIdRef` therefore skipped the net exactly when it was needed:
    // a turn killed while retrying a 401, or one whose spawn failed, never started a
    // message, so the spinner kept running with nothing left to stop it (#446).
    //
    // endStreaming() is idempotent — with no streaming message it only clears the
    // flags — so calling it on a STREAM_END that arrives after a clean turn costs
    // nothing.
    const unsubscribeStreamEnd = bridge.subscribe(MessageType.STREAM_END, () => {
      endStreaming();
    });

    /*
     * The uuid the CLI recorded for the send whose turn just ended (#356).
     *
     * The CLI never echoes user messages back, so a send shown from this app's
     * own copy carries an id it minted here — and no CLI command accepts that
     * id. Attaching the real one lets the per-send actions work on the message
     * the user is looking at, instead of only after the session is reopened.
     *
     * Attached rather than substituted: replacing `uuid` would change the React
     * key and the section identity mid-session, which would reset things like a
     * collapsed reply under the user for no visible reason.
     */
    const unsubscribeSendRecorded = bridge.subscribe(MessageType.SEND_RECORDED, (message: IPCMessage) => {
      const payload = message.payload as
        | { uuid?: string; canRewind?: boolean; text?: string }
        | undefined;
      if (!payload?.uuid) return;
      setMessages(prev => {
        /*
         * Matched on the prompt text, not on position.
         *
         * "The last send" is not the send this turn belongs to: a `/model`
         * switch during the turn writes three more entries that read as sends,
         * and matching by position attached the uuid to one of those, leaving
         * the actual message without one — its menu then showed only "collapse".
         *
         * Only messages the webview is still holding under a locally minted id
         * are candidates: anything read from the transcript already carries the
         * CLI's own uuid and must not be relabelled.
         */
        const wanted = (payload.text ?? '').trim();
        if (!wanted) return prev;
        for (let i = prev.length - 1; i >= 0; i--) {
          const candidate = prev[i];
          if (candidate.type !== LoadedMessageType.User) continue;
          if (candidate.cliUuid) continue;
          if (!candidate.uuid?.startsWith('msg-')) continue;
          if (getTextContent(candidate).trim() !== wanted) continue;
          const updated = [...prev];
          updated[i] = { ...candidate, cliUuid: payload.uuid, canRewind: payload.canRewind };
          return updated;
        }
        return prev;
      });
    });

    // Cleanup
    return () => {
      unsubscribeCliEvent();
      unsubscribeServiceError();
      unsubscribeAuthDiagnosis();
      unsubscribeUserBroadcast();
      unsubscribeStreamEnd();
      unsubscribeSendRecorded();
    };
  // bridge.subscribe는 useBridge의 useCallback([], [])이므로 안정적.
  // 나머지 콜백들은 ref로 안정화했으므로 의존성에서 제외.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge.subscribe]);

  // Cleanup dev mode timers on unmount
  useEffect(() => {
    return () => {
      cancelScheduledFlush();
      if (devModeTimeoutRef.current) {
        clearTimeout(devModeTimeoutRef.current);
      }
      if (devModeIntervalRef.current) {
        clearInterval(devModeIntervalRef.current);
      }
    };
  }, []);

  return {
    promptSuggestion,
    messages,
    isStreaming,
    streamingMessageId,
    disconnectCountdown,
    apiRetry,
    error,
    authDiagnosis,
    addUserMessage,
    appendSentMessage,
    appendEchoMessage,
    dropUnconfirmedEchoes,
    restartTurnClock,
    addCommandEcho,
    clearMessages,
    loadMessages,
    refreshMessages,
    hasMoreOlder: windowState.hasOlder,
    windowGap: windowState.gap,
    windowState,
    resumeTurn,
    prependOlderMessages,
    appendNewerMessages,
    jumpToMessages,
    dropWindowPage,
    appendMessage,
    updateMessage,
    retry,
    stop,
    resetStreamState,
    systemInit,
    contextWindowUsage,
    turnOutputTokens,
    turnStartedAt,
    applyContextWindow,
  };
}
