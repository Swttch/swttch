import { expandElementTokens, getPendingElements, restorePendingElements, type PendingElement } from '@/utils/composerElements';
import { expandReplyCards, getPendingReplies, restorePendingReplies, type PendingReply } from '@/utils/composerReplies';
import { createContext, useContext, ReactNode, useEffect, useCallback, useState, useRef, useMemo } from 'react';
import { useChatStream, type PromptSuggestion } from '../hooks/useChatStream';
import { useDiffs } from '../hooks/useDiffs';
import { useTools } from '../hooks/useTools';
import { useBridgeContext } from './BridgeContext';
import { takePendingTranscriptView } from '@/utils/pendingTranscriptView';
import { findLastRecordedRun } from '@/utils/lastRecordedRun';
import { useSessionContext } from './SessionContext';
import { useOptionalAllowAllCommands } from './AllowAllCommandsContext';
import { useCliConfig } from './CliConfigContext';
import { useClaudeSettings } from './ClaudeSettingsContext';
import { useSettings } from './SettingsContext';
import { useSessionViewOrNull } from './SessionViewContext';
import { LoadedMessageDto, Context, Attachment, SessionState } from '../types';
import { InputMode, InputModeValues, CLI_FLAG_TO_INPUT_MODE } from '../types/chatInput';
import { isAutoModeAvailable, modelToSpawn, reconcileSessionModel, resolveCurrentModel, resolveModelInfo } from '../types/models';
import { useModelCatalog } from '../hooks/useModelCatalog';
import { firstUuidOf, type WindowConfig, type WindowGap, type WindowState } from '../utils/transcriptWindow';
import {
  MessageType,
  matchControlRequestCommand,
  FollowUpBehavior,
  resolveFollowUpBehavior,
  invertFollowUpBehavior,
  type QueuedMessage,
  type ControlRequestCommand,
} from '@/shared';
import { useControlRequestCommand, buildControlRequestId } from '../hooks/useControlRequestCommand';
import {
  useOptionalSideQuestions,
  SideQuestionStatus,
  SIDE_QUESTION_SUBTYPE,
} from './SideQuestionContext';
import type { IdeSelectionPayload } from '../hooks/useIdeSelection';
import { injectIdeContext, InjectedSelectionKey } from '../hooks/ideContextTag';
import { matchesUsageCommand } from '@/commandPalette/sections/slashCommands/UsageCommand';
import { OPEN_ACCOUNT_USAGE_EVENT } from '@/commandPalette/sections/model/AccountUsageItem';

/** SEND_MESSAGE bridge payload */
interface SendMessagePayload {
  [key: string]: unknown;
  sessionId: string;
  isNewSession: boolean;
  content: string;
  attachments?: Array<Record<string, unknown>>;
  context: Context[];
  workingDir: string;
  // The mode to ask a spawning CLI for, via `--permission-mode`. Omitted when
  // nothing has established a mode for this session yet: the backend then passes
  // no flag at all, so the CLI reads its own `permissions.defaultMode`. Handing it
  // the composer's placeholder instead would override that setting, since
  // `--permission-mode default` names the ask-before-edits mode rather than
  // meaning "follow the configured default".
  inputMode?: InputMode;
  // The user-selected model, sent so the backend can spawn the CLI with
  // `--model`. This makes a model change take effect even when the previous
  // process has exited (set_model can't reach a dead process). Omitted when no
  // explicit model is selected (CLI uses its default).
  model?: string;
  accountId?: string;
}

/** A message sent while a turn was running, waiting for that turn to end before it enters the chat. */
export interface SentWhileRunning {
  id: string;
  /** The id the message was written to the CLI under: "send now" and "cancel" name it. */
  uuid: string;
  /** What the message box held when it was sent, so a message withdrawn puts it there as it was. */
  restore?: HeldRestore;
  content: string;
  context?: Context[];
  attachments?: Attachment[];
}

/** What the message box held for one send: the text as typed, and the chips and cards that were in its row. */
export interface HeldRestore {
  input: string;
  elements: PendingElement[];
  replies: PendingReply[];
  pathTokens: string[];
}

/** What the message box takes back from a message the CLI had not read, withdrawn before it did. */
export interface ComposerRestore {
  id: string;
  attachments: Attachment[];
  pathTokens: string[];
}

/** What only the message box knows about a send, which a message taken back needs to put it there as it was. */
export interface ComposerSnapshot {
  pathTokens: string[];
}

/** A message written while a permission card holds the turn, not yet sent (see ChatStreamContextType.heldMessages). */
export interface HeldMessage {
  id: string;
  content: string;
  inputMode: InputMode;
  attachments?: Attachment[];
  /** Already handed to the CLI (at an allow), still drawn here until the call it waited for has finished. */
  released?: boolean;
  /** The id it was handed to the CLI under, once released. */
  sentUuid?: string;
}

interface ChatStreamContextType {
  // From useChatStream
  messages: LoadedMessageDto[];
  isStreaming: boolean;
  streamingMessageId: string | null;
  error: Error | null;
  authDiagnosis: { envApiKeys: string[]; message: string } | null;
  /** The CLI's guess at the next message, tagged with the session it is for. */
  promptSuggestion: PromptSuggestion | null;

  // Actions
  sendMessage: (content: string, inputMode: InputMode, context?: Context[], attachments?: Attachment[], accountId?: string, inChatNow?: boolean, skipEcho?: boolean) => Promise<void>;
  /**
   * `invertFollowUp` does the opposite of the configured follow-up behavior for
   * this one message — the derived key described in {@link invertedOf}. The
   * setting is not touched, so the next message follows it again.
   */
  /**
   * Answers with the delivery of the message when it goes to the CLI at once, so that what has to follow the message
   * (turning down a question card that the message replaces) can wait until the CLI has been handed it.
   */
  handleSubmit: (e: React.FormEvent | undefined, inputMode: InputMode, attachments?: Attachment[], invertFollowUp?: boolean, forceQueue?: boolean, composer?: ComposerSnapshot) => Promise<void> | void;
  /** Run a slash command the CLI only accepts as a control_request (#270). */
  runControlRequestCommand: (command: string, inputMode: InputMode) => void;
  stop: () => void;
  continue: () => void;
  retry: (messageId: string) => void;

  /**
   * The session's backend-owned queue of held follow-up messages (the "queue"
   * composer follow-up-behavior setting). Never written to directly — it only
   * ever reflects what QUEUED_MESSAGES_CHANGED and GET_QUEUED_MESSAGES last
   * told this connection, per CLAUDE.md's rule that the backend owns this state.
   */
  queuedMessages: QueuedMessage[];
  /** Hold [content] in the backend queue instead of sending it now. */
  queueMessage: (content: string, attachments?: Attachment[]) => void;
  /** Remove one held message from the backend queue by id, before it is sent. */
  cancelQueuedMessage: (id: string) => void;
  /** Merge the dragged held message into another one, its text after the target's. */
  mergeQueuedMessages: (sourceId: string, targetId: string) => void;
  /** Move one held message to another position in the queue. */
  moveQueuedMessage: (id: string, toIndex: number) => void;
  /** Take one held message out of the queue and send it to the CLI now. */
  steerQueuedMessage: (id: string) => void;
  /**
   * Messages written while a permission card holds the running turn (#673). They are kept here, in this view only,
   * never in the backend queue: the CLI cannot read them before the card is answered, and they go out as ordinary
   * messages the moment it is.
   */
  heldMessages: HeldMessage[];
  /**
   * The running turn is the one a question was answered in, by a message typed in the chat. The working line carries
   * the time of the turn from the moment of the answer, before the CLI has said anything (the desktop app's does).
   * Over when the turn is.
   */
  questionRepliedTurn: boolean;
  /** A message typed in the chat has just taken the place of the answer to a question card. */
  markQuestionReplied: () => void;
  /**
   * Messages sent while a turn was running, shown after what that turn has written until it ends (#673): the
   * CLI answers them after the turn, so a bubble put into the chat at the moment of sending would stand above
   * the answer to the message sent before it.
   */
  sentWhileRunning: SentWhileRunning[];
  /** Count the running turn's time and written tokens from now (after a permission card was answered). */
  restartTurnClock: () => void;
  /** Send every held message now, in the order they were written; settles when the backend has all of them. */
  /** `keepShown`: hand them to the CLI now but keep drawing them until dropReleasedHeldMessages. */
  releaseHeldMessages: (keepShown?: boolean) => Promise<void>;
  /** Enter the messages released with keepShown into the chat, where they stand above what the turn writes next. */
  dropReleasedHeldMessages: () => void;
  /** Send one held message now, ahead of the card's answer. */
  sendHeldMessage: (id: string) => void;
  /** Take one message the CLI has not read back: its bubble goes and its text, attachments and chips return to the message box. */
  cancelPendingMessage: (id: string) => void;
  /** False once a CLI has said it does not know how to take a message back, so the cross is no longer offered. */
  pendingCancelSupported: boolean;
  /** What the message box has yet to take back from {@link cancelPendingMessage}; it takes it and calls {@link takeComposerRestore}. */
  composerRestore: ComposerRestore | null;
  takeComposerRestore: (id: string) => void;

  resetStreamState: () => void;
  // From useChatStream (message manipulation)
  clearMessages: () => void;
  loadMessages: (msgs: LoadedMessageDto[], hasOlder?: boolean) => void;
  /** The newest page read again after the transcript changed on disk under another program; unchanged entries keep their objects. */
  refreshMessages: (msgs: LoadedMessageDto[], hasOlder?: boolean) => void;
  /** Take up a turn that was already running when this screen attached (see UseChatStreamReturn.resumeTurn). */
  resumeTurn: (startedAt: number) => void;
  prependOlderMessages: (msgs: LoadedMessageDto[], hasOlder?: boolean, beforeUuid?: string, reached?: boolean) => void;
  appendNewerMessages: (msgs: LoadedMessageDto[], reached?: boolean) => void;
  jumpToMessages: (msgs: LoadedMessageDto[], hasOlder: boolean, config: WindowConfig) => void;
  dropWindowPage: (start: string, config: WindowConfig) => void;
  appendMessage: (message: LoadedMessageDto) => void;
  updateMessage: (id: string, updates: Partial<LoadedMessageDto>) => void;

  // Subsystems (preserved)
  tools: ReturnType<typeof useTools>;
  diffs: ReturnType<typeof useDiffs>;

  // Thinking block global expand/collapse state
  isThinkingExpanded: boolean;
  toggleThinkingExpanded: () => void;

  // Session lifecycle
  systemInit: Record<string, unknown> | null;
  /** Seconds left before a dropped connection ends the turn; null while connected. */
  disconnectCountdown: number | null;
  /** The CLI's retry progress while it re-sends a failed request; null when not retrying. */
  apiRetry: { attempt: number; max: number } | null;
  sessionModel: string | null;
  setSessionModel: (model: string | null) => void;
  /** The model a send asks the CLI for: the one the model slot shows, and no other (#789). Undefined where no model can be named. */
  requestModel: string | undefined;
  resetForSessionSwitch: () => void;

  // Context window usage
  contextWindowUsage: { totalTokens: number; contextWindow: number; maxOutputTokens: number } | null;
  /** Output tokens of the API messages of the running turn that have ended. */
  turnOutputTokens: number;
  /** When the running turn began, in ms since the epoch; null before any send. */
  turnStartedAt: number | null;
  applyContextWindow: (contextWindow: number) => void;

  // The effort level the CLI reported running the current session's last turn at
  // (EFFORT_APPLIED). Null before the first reply, after the user moves the slider,
  // and after switching sessions. The stored setting is what the user asked for;
  // this is what the model actually ran at.
  appliedEffort: string | null;
  clearAppliedEffort: () => void;
  // A level the user picked that the settings file cannot hold (`max`, or any level for a model whose
  // concrete name is unknown). The backend keeps it for this session only, so the slider has to remember
  // it too, or it falls back to the stored level the moment the pick is acknowledged (#616).
  effortPick: { model: string | null; level: string } | null;
  rememberEffortPick: (model: string | null, level: string) => void;

  // The transcript window (#680): what of the session is held, and what is not.
  /** The backend has entries older than the first one held. */
  hasMoreOlder: boolean;
  /** The first held entry that has a uuid, which the next older page is asked for with. */
  oldestLoadedUuid: string | null;
  /** The hole between the recycler and the pages after it; null when what is held is one run. */
  windowGap: WindowGap | null;
  /** The window's bookkeeping: the gap, whether older entries exist, and where each held page begins. */
  windowState: WindowState;
}

const ChatStreamContext = createContext<ChatStreamContextType | undefined>(undefined);

export function useChatStreamContext() {
  const context = useContext(ChatStreamContext);
  if (!context) {
    throw new Error('useChatStreamContext must be used within a ChatStreamProvider');
  }
  return context;
}

/**
 * Like `useChatStreamContext`, but returns null outside a ChatStreamProvider.
 * For tool cards that are also rendered on their own (tests, the side question
 * window) and only use the transcript as a fallback.
 */
export function useChatStreamContextOrNull() {
  return useContext(ChatStreamContext) ?? null;
}

interface ChatStreamProviderProps {
  children: ReactNode;
  setInput: (value: string) => void;
  inputRef: React.MutableRefObject<string>;
  /**
   * Live IDE selection + include toggle, fed by IdeSelectionProvider (a sibling
   * nested below). Read inside sendMessage to prepend the IDE-context tag
   * without re-rendering this provider's consumers on every selection change.
   */
  currentSelectionRef?: React.MutableRefObject<IdeSelectionPayload | null>;
  includeSelectionRef?: React.MutableRefObject<boolean>;
  /**
   * Mirror of the native `respectGitignore` setting. Kept as a ref so sendMessage
   * stays stable across settings changes (no re-render of ChatStream consumers).
   */
  respectGitignoreRef?: React.MutableRefObject<boolean>;
}

/**
 * ChatStreamProvider receives setInput and inputRef from a sibling provider
 * (ChatInputStateProvider via ChatProviderBridge) so that it does NOT consume
 * ChatInputStateContext. This prevents every keystroke from re-rendering all
 * ChatStreamContext subscribers (e.g. MessageBubble, ChatMessageArea).
 */
export function ChatStreamProvider(props: ChatStreamProviderProps) {
  const { children, setInput, inputRef, currentSelectionRef, includeSelectionRef, respectGitignoreRef } = props;
  const bridge = useBridgeContext();
  const session = useSessionContext();
  // The function, not the context value: the value is a new object every render and
  // would invalidate the send callbacks below on each one.
  const adoptAllowAllDraft = useOptionalAllowAllCommands()?.adoptDraft;
  const { controlResponse, refresh: refreshCliConfig } = useCliConfig();
  const { settings: claudeSettings } = useClaudeSettings();
  const { settings: appSettings } = useSettings();
  const setSessionView = useSessionViewOrNull()?.setSessionView;
  /**
   * The view picked in this chat before it had a session is kept under the id the first message just gave it, so
   * the session starts in that view and stays in it. Resolves once the backend has it, which is before the CLI is
   * spawned and reads it (the thinking views ask for thinking summaries). Null when nothing was picked.
   */
  const adoptPendingView = useCallback(
    (sessionId: string): Promise<void> | null => {
      const choice = takePendingTranscriptView();
      if (!choice || !setSessionView) return null;
      return setSessionView(sessionId, choice);
    },
    [setSessionView],
  );
  const tools = useTools();
  const diffs = useDiffs();

  const [isThinkingExpanded, setIsThinkingExpanded] = useState(false);
  const toggleThinkingExpanded = useCallback(() => setIsThinkingExpanded(prev => !prev), []);
  const [sessionModel, setSessionModel] = useState<string | null>(null);
  // A send runs the model the model slot shows (#789). The slot shows the row of `resolveCurrentModel(...)` in the
  // model list (`useCurrentModel`, `ModelTag`), so this is derived the same way and from the same list, and nothing
  // else reaches the CLI as a model: not a name the CLI reported, not a name written on a saved reply.
  const modelCatalog = useModelCatalog();
  const requestModel = useMemo(
    () => modelToSpawn(resolveModelInfo(modelCatalog, resolveCurrentModel(sessionModel, claudeSettings.model))),
    [modelCatalog, sessionModel, claudeSettings.model],
  );
  // The session's backend-owned queue (see messageQueue.ts on the backend).
  // Only ever set from what the backend says — QUEUED_MESSAGES_CHANGED pushes
  // and the GET_QUEUED_MESSAGES fetch below — never derived locally.
  const [queuedMessages, setQueuedMessages] = useState<QueuedMessage[]>([]);

  // EnterPlanMode 진입 전의 모드를 저장 (ExitPlanMode 시 복원용)
  const prePlanModeRef = useRef<InputMode | null>(null);
  // 마지막으로 전송한 inputMode. CLI가 통보한 실제 적용 모드와 비교해 auto 강등을 감지한다.
  const lastSentModeRef = useRef<InputMode | null>(null);

  // The IDE selection injected on the previous send, so an unchanged context is
  // not re-prepended to every consecutive message (duplicate gate).
  const lastInjectedSelectionRef = useRef<InjectedSelectionKey | null>(null);

  // Side questions (`/btw`) are shown in their own window rather than in this
  // stream. Optional so this provider still renders in isolation (tests); the
  // ref keeps the answer callback below from going stale.
  const sideQuestions = useOptionalSideQuestions();
  const sideQuestionsRef = useRef(sideQuestions);
  sideQuestionsRef.current = sideQuestions;

  // Initialize useChatStream with bridge and callbacks
  const chatStream = useChatStream({
    bridge: {
      isConnected: bridge.isConnected,
      send: bridge.send,
      subscribe: bridge.subscribe,
    },
    onStreamStart: (messageId: string) => {
      console.debug('[ChatStreamContext] Stream started:', messageId);
      session.setSessionState(SessionState.Streaming);
    },
    onStreamEnd: (messageId: string) => {
      console.debug('[ChatStreamContext] Stream ended:', messageId);
      session.setSessionState(SessionState.Idle);
    },
    // The CLI reads what was sent mid-turn right after a tool call finishes, so that is where its bubble goes (#693).
    // Drawn below the chat until then, and from the turn's end if no tool call ever finishes.
    takeSentWhileRunning: () => {
      const pending = sentWhileRunningRef.current;
      if (pending.length === 0) return [];
      sentWhileRunningRef.current = [];
      setSentWhileRunning([]);
      return pending;
    },
    onError: (error: Error) => {
      console.error('[ChatStreamContext] Stream error:', error);
      session.setSessionState(SessionState.Error);
    },
    onSystemMessage: (data: Record<string, unknown>) => {
      // Kind only, at DEBUG. Logging the whole message wrote a single 6.5 MB line
      // every time a session started, because a SessionStart hook's entire stdout
      // arrives inside it — measured while verifying the fix for issue #477. The
      // identifying fields are what a reader of the log actually needs; the body
      // is available through the transcript.
      console.debug(
        '[ChatStreamContext] System message:',
        data.subtype ?? data.type,
        data.hook_name ?? '',
      );
    },
    onControlRequestResult: (result) => {
      if (result.subtype === SIDE_QUESTION_SUBTYPE) {
        sideQuestionsRef.current?.settleQuestion(result.requestId, {
          status: result.isError ? SideQuestionStatus.Failed : SideQuestionStatus.Answered,
          answer: result.text,
        });
        return;
      }
      // Reloading plugins changes which slash commands and agents exist, so pull
      // the CLI config again — otherwise the palette keeps offering the old set
      // until the next spawn (#270).
      if (result.subtype === 'reload_plugins' && !result.isError) {
        refreshCliConfig().catch((error) => {
          console.error('[ChatStreamContext] Failed to refresh CLI config:', error);
        });
      }
    },
    onToolUseStart: (toolName: string) => {
      if (toolName === 'EnterPlanMode') {
        // 현재 모드가 이미 plan이 아닌 경우에만 저장
        if (session.inputMode !== InputModeValues.PLAN) {
          prePlanModeRef.current = session.inputMode;
        }
        session.setInputMode(InputModeValues.PLAN);
      }
      // ExitPlanMode는 여기서 처리하지 않음.
      // 사용자가 AcceptPlanPanel에서 승인/거부를 선택하는 시점에 ChatPanel에서 모드를 변경한다.
    },
  });

  // Destructure stable callbacks out of chatStream so downstream useCallbacks
  // don't depend on the plain-object chatStream reference (new every render).
  const {
    addUserMessage,
    appendSentMessage,
    appendEchoMessage,
    restartTurnClock,
    addCommandEcho,
    clearMessages: chatStreamClearMessages,
    loadMessages: chatStreamLoadMessages,
    refreshMessages: chatStreamRefreshMessages,
    resumeTurn: chatStreamResumeTurn,
    prependOlderMessages: chatStreamPrependOlderMessages,
    appendNewerMessages: chatStreamAppendNewerMessages,
    jumpToMessages: chatStreamJumpToMessages,
    dropWindowPage: chatStreamDropWindowPage,
    appendMessage: chatStreamAppendMessage,
    updateMessage: chatStreamUpdateMessage,
    resetStreamState: chatStreamResetStreamState,
    retry: chatStreamRetry,
  } = chatStream;

  // Runs the slash commands the CLI won't accept as text over stream-json (#270).
  const dispatchControlRequestCommand = useControlRequestCommand(bridge);

  // Auto mode 가용성: CLI가 모델 메타로 내려주는 supportsAutoMode + 관리자 정책
  // (disableAutoMode)로 결정한다. 모델 이름을 하드코딩하지 않는다 — 서버가 모델·버전·
  // 플랜·제공자를 종합 판정한 결과가 supportsAutoMode 한 플래그에 담겨 온다.
  const autoModeAvailable = useMemo(() => {
    const models = controlResponse?.response?.response?.models ?? [];
    // 실행 중인 모델(sessionModel, systemInit 통보)을 우선하되, 메시지 전송 전(새 세션)에는
    // 사용자가 고른 모델(claudeSettings.model)로 예측한다 — 전송 전 haiku 선택도 즉시 반영.
    const currentModel = sessionModel ?? claudeSettings.model;
    return isAutoModeAvailable(models, currentModel, claudeSettings.permissions?.disableAutoMode);
  }, [controlResponse, sessionModel, claudeSettings.model, claudeSettings.permissions?.disableAutoMode]);

  useEffect(() => {
    session.setAutoModeAvailable(autoModeAvailable);
  }, [autoModeAvailable, session.setAutoModeAvailable]);

  // systemInit이 통보한 실제 모델/권한모드를 반영한다(진실원).
  // - model: 카탈로그에서 식별되면 원본 그대로 채택한다(원본 보존). 식별하지 못하면
  //   기존 선택을 덮어쓰지 않는다 — "못 알아봤다"를 "기본값이다"로 해석하면 사용자가
  //   고른 모델이 조용히 버려진다(#217). 판단은 reconcileSessionModel이 담당.
  //
  //   Each report is judged once, with a model list in hand (#840). The list is fetched again every time the
  //   slash panel opens, and judging the same report again then would put the model this report named back
  //   over one the user picked since: the slot showed the old model, and a CLI started afterwards ran it.
  //   A report that arrives before the list is still judged when the list arrives.
  const judgedModelInitRef = useRef<unknown>(null);
  useEffect(() => {
    if (!chatStream.systemInit) return;
    if (judgedModelInitRef.current === chatStream.systemInit) return;
    const init = chatStream.systemInit as Record<string, unknown>;

    const rawModel = (init.model as string | null) ?? null;
    const catalog = controlResponse?.response?.response?.models ?? [];
    if (catalog.length > 0) judgedModelInitRef.current = chatStream.systemInit;
    setSessionModel((prev) => reconcileSessionModel(rawModel, prev, catalog));
  }, [chatStream.systemInit, controlResponse]);

  // - permissionMode: CLI가 실제 적용한 모드. auto를 요청했어도 미지원이면 CLI가
  //   default로 강등하고 그 결과를 여기로 통보한다. 화면 모드를 진실에 맞추고,
  //   강등이면 인풋배너로 안내한다.
  //
  //   Kept apart from the model effect above on purpose (#497): this report is a fact
  //   about the moment systemInit arrived. Running it again when controlResponse
  //   changes (opening the slash panel re-fetches it) would overwrite a mode the user
  //   picked since, and has not sent yet, with that stale report.
  useEffect(() => {
    if (!chatStream.systemInit) return;
    const init = chatStream.systemInit as Record<string, unknown>;

    const pm = init.permissionMode as string | undefined;
    const effectiveMode = pm ? CLI_FLAG_TO_INPUT_MODE[pm] : undefined;
    if (effectiveMode) {
      session.syncEffectiveMode(effectiveMode);
      if (lastSentModeRef.current === InputModeValues.AUTO && effectiveMode !== InputModeValues.AUTO) {
        session.notifyAutoFallback();
      }
    }
  }, [chatStream.systemInit, session.syncEffectiveMode, session.notifyAutoFallback]);


  // 모든 세션별 상태를 한 번에 리셋하는 통합 함수
  const resetForSessionSwitch = useCallback(() => {
    chatStreamClearMessages();
    chatStreamResetStreamState();
    setIsThinkingExpanded(false);
    setSessionModel(null);
    tools.clearToolUses();
    diffs.clearDiffs();
    prePlanModeRef.current = null;
    // The queue belongs to the session being left, not the one arriving — the
    // GET_QUEUED_MESSAGES fetch below fills in whatever the new session already has.
    setQueuedMessages([]);
  }, [chatStreamClearMessages, chatStreamResetStreamState, tools.clearToolUses, diffs.clearDiffs]);

  // resetForSessionSwitch is called directly by SessionLoader
  // when currentSessionId changes (URL-driven reactive pattern)

  // ref로 안정화 (useEffect 의존성 churn 방지)
  const toolsRef = useRef(tools);
  const diffsRef = useRef(diffs);
  const sessionRef = useRef(session);
  toolsRef.current = tools;
  diffsRef.current = diffs;
  sessionRef.current = session;

  // Subscribe to bridge events for tools and diffs
  useEffect(() => {
    if (!bridge.isConnected) return;

    const unsubscribeToolUse = bridge.subscribe(MessageType.TOOL_USE, (message: IPCMessage) => {
      console.debug('[ChatStreamContext] TOOL_USE received:', message.payload);
      toolsRef.current.addToolUse(message.payload as any);
      sessionRef.current.setSessionState(SessionState.WaitingPermission);
    });

    const unsubscribeDiff = bridge.subscribe(MessageType.DIFF_PROPOSED, (message: IPCMessage) => {
      console.debug('[ChatStreamContext] DIFF_PROPOSED received:', message.payload);
      diffsRef.current.addDiff(message.payload as any);
      sessionRef.current.setSessionState(SessionState.HasDiff);
    });

    return () => {
      unsubscribeToolUse();
      unsubscribeDiff();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge.isConnected, bridge.subscribe]);

  // The backend sends STREAM_END only when the CLI process ends or fails to
  // start, never after a normal turn. A side question still waiting would have
  // been answered by that process, so it never will be — fail it, the same way
  // the main chat stops its spinner on this event.
  //
  // A deliberate restart (permission mode, effort, account) skips that
  // STREAM_END; the replacement only announces itself with STREAM_START, sent
  // once per spawn. The questions the old process received are lost with it.
  useEffect(() => {
    if (!bridge.isConnected) return;

    const unsubscribeEnd = bridge.subscribe(MessageType.STREAM_END, () => {
      const sessionId = sessionRef.current.currentSessionId;
      if (sessionId) sideQuestionsRef.current?.failPending(sessionId);
    });
    const unsubscribeStart = bridge.subscribe(MessageType.STREAM_START, () => {
      const sessionId = sessionRef.current.currentSessionId;
      if (sessionId) sideQuestionsRef.current?.failDelivered(sessionId);
    });

    return () => {
      unsubscribeEnd();
      unsubscribeStart();
    };
  }, [bridge.isConnected, bridge.subscribe]);

  // The effort level the CLI says the last reply ran at. The slider moves optimistically
  // when the user changes it; when a reply arrives, this is what it really ran at, and
  // that wins over what was asked for until the user moves the slider again.
  const [appliedEffort, setAppliedEffort] = useState<string | null>(null);
  const [effortPick, setEffortPick] = useState<{ model: string | null; level: string } | null>(null);
  // Moving the slider again retires both: the reply's level and the pick that was only held for the session.
  const clearAppliedEffort = useCallback(() => {
    setAppliedEffort(null);
    setEffortPick(null);
  }, []);
  const rememberEffortPick = useCallback(
    (model: string | null, level: string) => setEffortPick({ model, level }),
    [],
  );

  // The newest page of a session that was just opened. Beside showing the messages, it says which model answered last
  // and at what effort, and those two are put back on the screen: leaving a session empties them (the model tag then
  // showed the saved default, the slider nothing) and no running CLI is there to report them until the next send.
  // What the screen already holds stays: a pick made on this screen is newer than the transcript.
  const loadMessages = useCallback(
    (msgs: LoadedMessageDto[], hasOlder?: boolean) => {
      chatStreamLoadMessages(msgs, hasOlder);
      const recorded = findLastRecordedRun(msgs);
      if (recorded.model) setSessionModel((prev) => prev ?? recorded.model);
      if (recorded.effort) setAppliedEffort((prev) => prev ?? recorded.effort);
    },
    [chatStreamLoadMessages],
  );

  // Matched on sessionId, since a push for a session this connection has left must not
  // repaint the one it is showing now.
  useEffect(() => {
    if (!bridge.isConnected) return;

    return bridge.subscribe(MessageType.EFFORT_APPLIED, (message: IPCMessage) => {
      const payload = message.payload as { sessionId?: string; effort?: string | null } | undefined;
      if (!payload?.sessionId || payload.sessionId !== sessionRef.current.currentSessionId) return;
      setAppliedEffort(typeof payload.effort === 'string' ? payload.effort : null);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge.isConnected, bridge.subscribe]);

  // Another session's last reply says nothing about this one.
  useEffect(() => {
    setAppliedEffort(null);
  }, [session.currentSessionId]);

  // The pick lives as long as the session it was made in. A chat that has sent nothing has no session, and
  // its first message creates one (null to an id): that is the same chat, so the pick stays. Leaving for
  // another session ends it.
  const lastEffortSessionIdRef = useRef<string | null>(session.currentSessionId ?? null);
  useEffect(() => {
    const previous = lastEffortSessionIdRef.current;
    lastEffortSessionIdRef.current = session.currentSessionId ?? null;
    if (previous !== null) setEffortPick(null);
  }, [session.currentSessionId]);

  // Whether a live QUEUED_MESSAGES_CHANGED push has already landed for the
  // fetch below's session since that fetch started. GET_QUEUED_MESSAGES asks
  // "what is queued right now", but its answer describes the moment the
  // request was made, not the moment the response arrives — a push that
  // arrives while it is still in flight is strictly newer information, and
  // applying the fetch's answer after that would overwrite it with the past.
  const queueHydratedFromPushRef = useRef(false);

  // The session's backend-owned queue: live pushes from every change
  // (QUEUED_MESSAGES_CHANGED), matching by sessionId since a stale push from a
  // session this connection has since left must not repaint the new one.
  useEffect(() => {
    if (!bridge.isConnected) return;

    return bridge.subscribe(MessageType.QUEUED_MESSAGES_CHANGED, (message: IPCMessage) => {
      const payload = message.payload as { sessionId?: string; queue?: QueuedMessage[] } | undefined;
      if (!payload?.sessionId || payload.sessionId !== sessionRef.current.currentSessionId) return;
      queueHydratedFromPushRef.current = true;
      setQueuedMessages(payload.queue ?? []);
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge.isConnected, bridge.subscribe]);

  // The queue this session already has, for a tab that opens or reconnects to
  // it after messages were queued from elsewhere — live changes after this
  // moment arrive through the subscription above instead.
  useEffect(() => {
    if (!bridge.isConnected || !session.currentSessionId) return;
    const sessionId = session.currentSessionId;
    queueHydratedFromPushRef.current = false;
    bridge.send(MessageType.GET_QUEUED_MESSAGES, { sessionId }).then((response) => {
      // Guard against a slow reply landing after the user has moved to another
      // session — the same staleness the live subscription above guards against.
      if (sessionRef.current.currentSessionId !== sessionId) return;
      if (queueHydratedFromPushRef.current) return;
      const queue = (response?.queue as QueuedMessage[] | undefined) ?? [];
      setQueuedMessages(queue);
    }).catch((error) => {
      console.error('[ChatStreamContext] Failed to fetch queued messages:', error);
    });
  }, [bridge.isConnected, bridge, session.currentSessionId]);

  // sendMessage: add to local state + send to backend (or queue if streaming)

  // Sessions whose CLI the backend of another IDE window holds: this screen does not run their turns. Read when a
  // message is sent, so it is kept in a ref: a change of it draws nothing.
  const heldElsewhereRef = useRef<ReadonlySet<string>>(new Set());
  useEffect(() => {
    let cancelled = false;
    // What it is now (a screen that attached midway never saw the announcement), and every change after.
    Promise.resolve(bridge.send(MessageType.GET_SESSION_ACTIVITY, {}))
      .then((res: { status?: string; heldElsewhere?: string[] } | undefined) => {
        if (!cancelled && res?.status === 'ok') heldElsewhereRef.current = new Set(res.heldElsewhere ?? []);
      })
      .catch(() => undefined);
    const unsubscribe = bridge.subscribe(MessageType.SESSION_ACTIVITY_CHANGED, (message) => {
      heldElsewhereRef.current = new Set((message.payload?.heldElsewhere as string[] | undefined) ?? []);
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [bridge]);

  const [sentWhileRunning, setSentWhileRunning] = useState<SentWhileRunning[]>([]);
  const isStreamingRef = useRef(chatStream.isStreaming);
  isStreamingRef.current = chatStream.isStreaming;
  const sentWhileRunningRef = useRef<SentWhileRunning[]>([]);
  sentWhileRunningRef.current = sentWhileRunning;

  // A message waiting for its turn to end belongs to the session it was sent in.
  useEffect(() => {
    setSentWhileRunning([]);
  }, [session.currentSessionId]);

  // When the turn ends, what was sent during it enters the chat, in the order it was sent.
  useEffect(() => {
    if (chatStream.isStreaming) return;
    const pending = sentWhileRunningRef.current;
    if (pending.length === 0) return;
    setSentWhileRunning([]);
    pending.forEach((sent) => appendSentMessage(sent.content, sent.context, sent.attachments, sent.uuid));
  }, [chatStream.isStreaming, appendSentMessage]);

  const sendMessage = useCallback(
    (content: string, inputMode: InputMode, context?: Context[], attachments?: Attachment[], accountId?: string, inChatNow = false, skipEcho = false, restore?: HeldRestore, messageUuid: string = crypto.randomUUID()) => {
      // The CLI records the message under `messageUuid`, which is how a request about it (send now, cancel) names it
      // and how the bubble is tied to the saved message.
      // Prepend the IDE-context tag (open file / selection) when the toggle is on
      // and a selection is available. parseUserContent() turns the tag back into a
      // context chip in the UI bubble, while the CLI sees the same hint. Gated on
      // slash commands and duplicate selections inside injectIdeContext.
      const { content: injectedContent, injected } = injectIdeContext({
        content,
        selection: currentSelectionRef?.current ?? null,
        // Absent ref → treat as excluded, mirroring the pre-settings chip state.
        includeSelection: includeSelectionRef?.current ?? false,
        lastInjected: lastInjectedSelectionRef.current,
        respectGitignore: respectGitignoreRef?.current ?? false,
      });
      if (injected) {
        lastInjectedSelectionRef.current = injected;
      }
      content = injectedContent;

      // Resolve session ID: use existing or generate new one
      let sessionId = session.currentSessionId;
      const isNewSession = !sessionId;
      let pendingViewSaved: Promise<void> | null = null;
      if (!sessionId) {
        sessionId = crypto.randomUUID();
        session.addNewSession(sessionId, content);
        adoptAllowAllDraft?.(sessionId);
        pendingViewSaved = adoptPendingView(sessionId);
        console.log('[ChatStreamContext] New session created:', sessionId);
      }

      // Add to local chat state (항상 — UI에는 즉시 표시).
      // Sent while a turn is running, it waits after what that turn has written until the CLI takes it up: the
      // CLI reads it right after the tool call that is running finishes (takeSentWhileRunning, #693), or answers
      // it after the turn when no call finishes before then, which is when it enters the chat instead. A bubble
      // put in now would stand above the answer to the message sent before it (#673).
      if (skipEcho) {
        // Drawn by the held list until the call has finished; entered into the chat then.
      } else if (!isStreamingRef.current && !isNewSession && heldElsewhereRef.current.has(sessionId)) {
        // The session's CLI belongs to the backend of another IDE window, which this screen only watches: the message
        // is handed to that backend and the turn that answers it is read from the transcript. No turn is begun here
        // (nothing here would ever end it), and the bubble stays until the transcript holds the message.
        appendEchoMessage(content, messageUuid, context, attachments);
      } else if (inChatNow && isStreamingRef.current && !isNewSession) {
        // Written under a permission card and handed over with its answer: it is read before the turn goes on, so
        // it stands here, above whatever the turn writes next, without beginning a turn of its own.
        appendSentMessage(content, context, attachments, messageUuid);
      } else if (isStreamingRef.current && !isNewSession) {
        // The ref moves with the state, not after the next render: a tool call can finish before this one.
        sentWhileRunningRef.current = [...sentWhileRunningRef.current, { id: crypto.randomUUID(), uuid: messageUuid, restore, content, context, attachments }];
        setSentWhileRunning(sentWhileRunningRef.current);
      } else {
        addUserMessage(content, context, attachments, messageUuid);
      }

      // 강등 감지를 위해 이번에 요청한 모드를 기록한다(systemInit 수신 시 비교).
      lastSentModeRef.current = inputMode;

      const payload: SendMessagePayload = {
        sessionId,
        isNewSession,
        content,
        messageUuid,
        attachments: attachments?.map(a => ({ ...a.toPayload() })),
        context: context || [],
        workingDir: session.workingDirectory ?? '',
        // The mode to ask the CLI for — omitted while nothing has established one,
        // so the CLI reads its own settings instead of being handed the composer's
        // placeholder. `--permission-mode default` means "ask before edits", not
        // "follow settings", so passing it would override the user's configured
        // default with the strictest mode.
        inputMode: session.requestedInputMode ?? undefined,
        model: requestModel,
        ...(accountId ? { accountId } : {}),
      };

      // Send straight through, even mid-turn. The CLI buffers its stdin and picks
      // the message up at the next point it accepts user input, which is how the
      // terminal CLI and the VS Code extension behave. Holding it in a frontend
      // queue until `result` instead made the user wait out the whole turn (or
      // interrupt manually) before their message reached Claude (#220).
      // The backend reuses the running process, so this never respawns the CLI.
      // A view picked before the session existed goes to the backend first: the spawn reads it.
      return (pendingViewSaved ?? Promise.resolve()).catch(() => undefined).then(() => bridge.send(MessageType.SEND_MESSAGE, payload)).then((response) => {
        if (response?.status === 'error') {
          console.error('[ChatStreamContext] Backend error:', response.error);
        }
      }).catch((error) => {
        console.error('[ChatStreamContext] Failed to send message to bridge:', error);
      });
    },
    [addUserMessage, appendSentMessage, appendEchoMessage, adoptAllowAllDraft, adoptPendingView, bridge, session, requestModel]
  );

  /**
   * Hold [content] in the backend's per-session queue (messageQueue.ts)
   * instead of writing it to the CLI's stdin now — the "queue" composer
   * follow-up-behavior setting, chosen by handleSubmit below.
   *
   * No local bubble is added here, unlike sendMessage: this message has not
   * gone anywhere yet, so it is not a chat message — it is drawn from
   * `queuedMessages` as a stacked bubble above the composer instead. It
   * becomes an ordinary chat message (via USER_MESSAGE_BROADCAST, reaching
   * every connection including this one) only once the backend actually
   * releases it to the CLI.
   *
   * Requires an existing session: queueing only ever happens mid-turn, and a
   * turn cannot be running on a session that has not been created yet.
   */
  const queueMessage = useCallback(
    (content: string, attachments?: Attachment[]) => {
      const sessionId = session.currentSessionId;
      if (!sessionId) return;

      bridge.send(MessageType.QUEUE_MESSAGE, {
        sessionId,
        content,
        attachments: attachments?.map(a => ({ ...a.toPayload() })),
        workingDir: session.workingDirectory ?? '',
      }).catch((error) => {
        console.error('[ChatStreamContext] Failed to queue message:', error);
      });
    },
    [bridge, session]
  );

  /** Remove one held message from the backend queue by id, before it is sent. */
  const cancelQueuedMessage = useCallback(
    (id: string) => {
      const sessionId = session.currentSessionId;
      if (!sessionId) return;

      bridge.send(MessageType.CANCEL_QUEUED_MESSAGE, { sessionId, id }).catch((error) => {
        console.error('[ChatStreamContext] Failed to cancel queued message:', error);
      });
    },
    [bridge, session]
  );

  /** Merge the held message [sourceId] into [targetId]; the backend broadcasts the result. */
  const mergeQueuedMessages = useCallback(
    (sourceId: string, targetId: string) => {
      const sessionId = session.currentSessionId;
      if (!sessionId) return;

      bridge.send(MessageType.MERGE_QUEUED_MESSAGES, { sessionId, sourceId, targetId }).catch((error) => {
        console.error('[ChatStreamContext] Failed to merge queued messages:', error);
      });
    },
    [bridge, session]
  );

  /** Move one held message to [toIndex]; the backend broadcasts the new order. */
  const moveQueuedMessage = useCallback(
    (id: string, toIndex: number) => {
      const sessionId = session.currentSessionId;
      if (!sessionId) return;

      bridge.send(MessageType.MOVE_QUEUED_MESSAGE, { sessionId, id, toIndex }).catch((error) => {
        console.error('[ChatStreamContext] Failed to move queued message:', error);
      });
    },
    [bridge, session]
  );

  /** Send one held message to the CLI now instead of after the current turn. */
  const steerQueuedMessage = useCallback(
    (id: string) => {
      const sessionId = session.currentSessionId;
      if (!sessionId) return;

      bridge.send(MessageType.STEER_QUEUED_MESSAGE, { sessionId, id }).catch((error) => {
        console.error('[ChatStreamContext] Failed to steer queued message:', error);
      });
    },
    [bridge, session]
  );

  // Ask a side question (`/btw`) and show it in the side-question window.
  //
  // A bare `/btw` only opens the window, where the question is then typed: the
  // CLI would answer an empty side question with its usage line, which tells
  // the user nothing the window's own placeholder doesn't.
  const runSideQuestion = useCallback(
    (command: ControlRequestCommand, question: string, rawInput: string, inputMode: InputMode) => {
      sideQuestionsRef.current?.open();
      if (!question) return;

      // Same session resolution as every other command — asking first thing in
      // an empty chat starts a CLI rather than falling back to text.
      let sessionId = session.currentSessionId;
      if (!sessionId) {
        sessionId = crypto.randomUUID();
        session.addNewSession(sessionId, rawInput);
        adoptAllowAllDraft?.(sessionId);
        void adoptPendingView(sessionId);
      }

      // Recorded before the request goes out: the answer travels on the CLI
      // event stream and can land before the send's own acknowledgement does.
      const requestId = buildControlRequestId(command, crypto.randomUUID());
      sideQuestionsRef.current?.addQuestion({ requestId, sessionId, question });

      dispatchControlRequestCommand(
        rawInput.trim(),
        {
          sessionId,
          workingDir: session.workingDirectory ?? '',
          inputMode,
          model: requestModel,
        },
        requestId,
      ).then(
        (result) => {
          // Unlike the other commands, no fallback to text: `/btw ...` sent to the
          // chat would put the side question into the very conversation it is
          // meant to stay out of, and the CLI refuses it there anyway (#270).
          if (result?.sent) {
            sideQuestionsRef.current?.markDelivered(requestId);
          } else if (result) {
            sideQuestionsRef.current?.settleQuestion(requestId, { status: SideQuestionStatus.Failed });
          }
        },
        () => sideQuestionsRef.current?.settleQuestion(requestId, { status: SideQuestionStatus.Failed }),
      );
    },
    [adoptAllowAllDraft, adoptPendingView, dispatchControlRequestCommand, session, requestModel]
  );

  // Run one of the slash commands the CLI won't take as text over stream-json.
  // Shared by the composer (typed) and the command palette (picked), so both
  // routes press the same button rather than drifting apart.
  const runControlRequestCommand = useCallback(
    (command: string, inputMode: InputMode) => {
      // `/btw` belongs to its own window, not to the conversation: nothing is
      // echoed into the chat and the main spinner is left alone, so the
      // question can be asked — and answered — while the agent keeps working.
      const matched = matchControlRequestCommand(command.trim());
      if (matched && matched.command.subtype === SIDE_QUESTION_SUBTYPE) {
        runSideQuestion(matched.command, matched.args, command, inputMode);
        return;
      }

      // Echo the command, but without opening an assistant turn: the CLI answers
      // a control_request with a single control_response and never sends the
      // `result` that ends a turn, so a streaming placeholder would spin forever.
      addCommandEcho(command);

      // Resolve the session the same way sendMessage does, so running a command
      // as the first action in an empty chat starts a CLI instead of finding no
      // stdin and falling back to the text the CLI refuses.
      let sessionId = session.currentSessionId;
      if (!sessionId) {
        sessionId = crypto.randomUUID();
        session.addNewSession(sessionId, command);
        adoptAllowAllDraft?.(sessionId);
        void adoptPendingView(sessionId);
      }

      // Undeliverable request → send as text after all, so the user gets the
      // CLI's own answer rather than nothing at all.
      dispatchControlRequestCommand(command, {
        sessionId,
        workingDir: session.workingDirectory ?? '',
        inputMode,
        model: requestModel,
      }).then((result) => {
        if (result && !result.sent) sendMessage(command, inputMode);
      });
    },
    [addCommandEcho, adoptAllowAllDraft, adoptPendingView, dispatchControlRequestCommand, runSideQuestion, sendMessage, session, requestModel]
  );

  const [questionRepliedTurn, setQuestionRepliedTurn] = useState(false);
  const markQuestionReplied = useCallback(() => setQuestionRepliedTurn(true), []);
  // The turn the question was replied in is over when the turn is.
  useEffect(() => {
    if (!chatStream.isStreaming) setQuestionRepliedTurn(false);
  }, [chatStream.isStreaming]);

  const [heldMessages, setHeldMessages] = useState<HeldMessage[]>([]);
  const heldMessagesRef = useRef<HeldMessage[]>([]);
  heldMessagesRef.current = heldMessages;

  const sendHeldMessage = useCallback(
    (id: string) => {
      const held = heldMessagesRef.current.find((message) => message.id === id);
      // One already handed to the CLI at an allow is on its way; there is nothing more to send.
      if (!held || held.released) return;
      setHeldMessages((all) => all.filter((message) => message.id !== id));
      sendMessage(held.content, held.inputMode, undefined, held.attachments);
    },
    [sendMessage]
  );

  const [composerRestore, setComposerRestore] = useState<ComposerRestore | null>(null);
  const takeComposerRestore = useCallback((id: string) => {
    setComposerRestore((current) => (current?.id === id ? null : current));
  }, []);

  const [pendingCancelSupported, setPendingCancelSupported] = useState(true);

  // Taking a message back before the CLI read it: it is the CLI that withdraws it from its input, and only when that
  // answers `cancelled` does the bubble go and the message box have what it had, the text as typed (ahead of whatever
  // was typed since), the attachments, the chips and the cards. Anything else leaves the bubble where it is.
  const cancelPendingMessage = useCallback(
    (id: string) => {
      const sessionId = session.currentSessionId;
      const sent = sentWhileRunningRef.current.find((entry) => entry.id === id);
      if (!sessionId || !sent) return;
      bridge
        .send(MessageType.CANCEL_PENDING_MESSAGE, { sessionId, messageUuid: sent.uuid })
        .then((response: { result?: string } | undefined) => {
          const result = response?.result;
          if (result === 'unsupported') setPendingCancelSupported(false);
          if (result !== 'cancelled') return;
          sentWhileRunningRef.current = sentWhileRunningRef.current.filter((entry) => entry.id !== id);
          setSentWhileRunning(sentWhileRunningRef.current);
          const restore = sent.restore;
          const typed = restore?.input ?? sent.content;
          const current = inputRef.current;
          setInput(current.trim() ? `${typed}\n${current}` : typed);
          if (restore) {
            restorePendingElements(restore.elements);
            restorePendingReplies(restore.replies);
          }
          setComposerRestore({ id, attachments: sent.attachments ?? [], pathTokens: restore?.pathTokens ?? [] });
        })
        .catch((error) => {
          console.error('[ChatStreamContext] Failed to take a waiting message back:', error);
        });
    },
    [bridge, inputRef, session, setInput]
  );

  const releaseHeldMessages = useCallback(
    async (keepShown = false) => {
      const all = heldMessagesRef.current.filter((held) => !held.released);
      if (all.length === 0) return;
      const ids = new Set(all.map((held) => held.id));
      setHeldMessages((rest) =>
        keepShown ? rest.map((held) => (ids.has(held.id) ? { ...held, released: true } : held)) : rest.filter((held) => !ids.has(held.id)),
      );
      // In order, each one handed over before the next: the CLI reads its input in the order it arrives.
      for (const held of all) {
        const sentUuid = crypto.randomUUID();
        if (keepShown) setHeldMessages((rest) => rest.map((other) => (other.id === held.id ? { ...other, sentUuid } : other)));
        await sendMessage(held.content, held.inputMode, undefined, held.attachments, undefined, true, keepShown, undefined, sentUuid);
      }
    },
    [sendMessage]
  );

  const dropReleasedHeldMessages = useCallback(() => {
    const released = heldMessagesRef.current.filter((held) => held.released);
    if (released.length === 0) return;
    setHeldMessages((rest) => rest.filter((held) => !held.released));
    released.forEach((held) => appendSentMessage(held.content, undefined, held.attachments, held.sentUuid));
  }, [appendSentMessage]);

  // handleSubmit: convenience wrapper for form submission.
  // Reads input via inputRef so this callback stays stable across keystrokes
  // — otherwise every key press would invalidate contextValue.
  const handleSubmit = useCallback(
    (e: React.FormEvent | undefined, inputMode: InputMode, attachments?: Attachment[], invertFollowUp = false, forceQueue = false, composer?: ComposerSnapshot) => {
      if (e) e.preventDefault();
      const typedInput = inputRef.current.trim();
      if (!typedInput && (!attachments || attachments.length === 0) && getPendingElements().length === 0 && getPendingReplies().length === 0) return;
      // What the message box holds, before the chips and cards are written out and emptied: a message taken back
      // before the CLI read it puts all of it where it was.
      const restore: HeldRestore = {
        input: inputRef.current,
        elements: [...getPendingElements()],
        replies: [...getPendingReplies()],
        pathTokens: composer?.pathTokens ?? [],
      };
      const trimmedInput = expandReplyCards(expandElementTokens(typedInput));
      // `/usage` (alone, or followed by a space and anything) opens the usage
      // modal instead of being sent to the CLI, matching the /usage slash-command
      // override. Sending it to the CLI just echoed the raw usage text back as a
      // prompt reply (issue #148). `/usageX` (no space) is a different word and
      // is sent normally.
      if (matchesUsageCommand(trimmedInput)) {
        window.dispatchEvent(new CustomEvent(OPEN_ACCOUNT_USAGE_EVENT));
        setInput('');
        return;
      }
      // `/reload-plugins` and `/btw` are missing from the CLI's command list in a
      // stream-json session and are answered with "isn't available in this
      // environment" when sent as text, so run them over the control_request the
      // CLI accepts for the same work instead (#270). Anything else — including
      // `/context` and `/usage`, which the CLI does list for us — falls through
      // to normal delivery untouched.
      if (matchControlRequestCommand(trimmedInput)) {
        runControlRequestCommand(trimmedInput, inputMode);
        setInput('');
        return;
      }
      // A turn is already running and the setting says queue rather than steer —
      // hold this one in the backend's queue instead of writing it to stdin now.
      // Idle sends and steer-mode sends both fall through to the plain
      // sendMessage below unchanged.
      //
      // `invertFollowUp` is the derived key doing the opposite for this one
      // message (see invertedOf): the setting itself is left alone, so the next
      // message goes back to whichever behavior is configured.
      const chosen = resolveFollowUpBehavior(appSettings);
      const behavior = invertFollowUp ? invertFollowUpBehavior(chosen) : chosen;
      // A permission card holds the turn: keep the message in this view until the card is answered (#673).
      if (chatStream.isStreaming && forceQueue) {
        setHeldMessages((all) => [
          ...all,
          { id: crypto.randomUUID(), content: trimmedInput, inputMode, attachments },
        ]);
        setInput('');
        return;
      }
      if (chatStream.isStreaming && behavior === FollowUpBehavior.Queue) {
        queueMessage(trimmedInput, attachments);
        setInput('');
        return;
      }
      const delivery = sendMessage(trimmedInput, inputMode, undefined, attachments, undefined, false, false, restore);
      setInput('');
      return delivery;
    },
    [inputRef, runControlRequestCommand, sendMessage, setInput, chatStream.isStreaming, appSettings, queueMessage]
  );

  // stop: stdin interrupt를 백엔드에 전송.
  // CLI가 현재 턴을 중단하고, 큐잉된 메시지가 있으면 그것을 이어서 처리한다.
  // 로컬 상태(streaming, sessionState)는 CLI의 스트림 이벤트에 의해 자연스럽게 갱신된다.
  const stop = useCallback(() => {
    console.debug('[ChatStreamContext] Sending interrupt to backend');

    // Send interrupt signal to backend (stdin control_request)
    bridge.send(MessageType.STOP_SESSION, {}).catch((error) => {
      console.error('[ChatStreamContext] Failed to send interrupt:', error);
    });
  }, [bridge]);

  // continue: send auto-continue message via --resume
  const continueGeneration = useCallback(() => {
    console.debug('[ChatStreamContext] Continuing generation via sendMessage');

    // Auto-send continue message — triggers ensureClaudeProcess(--resume) in backend
    sendMessage('Please continue from where you left off.', sessionRef.current.inputMode);
  }, [sendMessage]);

  // retry: delegate to chatStream
  const retry = useCallback(
    (messageId: string) => {
      console.debug('[ChatStreamContext] Retrying message:', messageId);
      chatStreamRetry(messageId);
    },
    [chatStreamRetry]
  );

  // Memoize contextValue so consumers don't re-render unless one of the
  // tracked dependencies actually changes. Input/setInput are no longer
  // part of this context — they live in ChatInputStateContext.
  // The cursor the next older page is asked for with. It moves whenever the top of
  // the window does: an older page lands in front of it, and a trim takes entries
  // off it. Read off the held messages so it cannot drift from them.
  const oldestLoadedUuid = useMemo(() => firstUuidOf(chatStream.messages), [chatStream.messages]);

  const contextValue: ChatStreamContextType = useMemo(() => ({
    // From useChatStream
    messages: chatStream.messages,
    isStreaming: chatStream.isStreaming,
    streamingMessageId: chatStream.streamingMessageId,
    error: chatStream.error,
    authDiagnosis: chatStream.authDiagnosis,
    promptSuggestion: chatStream.promptSuggestion,

    // Actions
    sendMessage,
    handleSubmit,
    runControlRequestCommand,
    stop,
    continue: continueGeneration,
    retry,

    queuedMessages,
    queueMessage,
    cancelQueuedMessage,
    mergeQueuedMessages,
    moveQueuedMessage,
    steerQueuedMessage,
    heldMessages,
    questionRepliedTurn,
    markQuestionReplied,
    sentWhileRunning,
    releaseHeldMessages,
    dropReleasedHeldMessages,
    sendHeldMessage,
    cancelPendingMessage,
    pendingCancelSupported,
    composerRestore,
    takeComposerRestore,
    restartTurnClock,

    resetStreamState: chatStreamResetStreamState,

    // Message manipulation
    clearMessages: chatStreamClearMessages,
    loadMessages,
    refreshMessages: chatStreamRefreshMessages,
    resumeTurn: chatStreamResumeTurn,
    prependOlderMessages: chatStreamPrependOlderMessages,
    appendNewerMessages: chatStreamAppendNewerMessages,
    jumpToMessages: chatStreamJumpToMessages,
    dropWindowPage: chatStreamDropWindowPage,
    appendMessage: chatStreamAppendMessage,
    updateMessage: chatStreamUpdateMessage,

    // Subsystems
    tools,
    diffs,

    // Thinking block global expand/collapse state
    isThinkingExpanded,
    toggleThinkingExpanded,

    // Session lifecycle
    systemInit: chatStream.systemInit,
    disconnectCountdown: chatStream.disconnectCountdown,
    apiRetry: chatStream.apiRetry,
    sessionModel,
    setSessionModel,
    requestModel,
    resetForSessionSwitch,

    // Context window usage
    contextWindowUsage: chatStream.contextWindowUsage,
    turnOutputTokens: chatStream.turnOutputTokens,
    turnStartedAt: chatStream.turnStartedAt,
    applyContextWindow: chatStream.applyContextWindow,
    appliedEffort,
    clearAppliedEffort,
    effortPick,
    rememberEffortPick,

    // The transcript window
    hasMoreOlder: chatStream.hasMoreOlder,
    oldestLoadedUuid,
    windowGap: chatStream.windowGap,
    windowState: chatStream.windowState,
  }), [
    chatStream.messages,
    chatStream.isStreaming,
    chatStream.hasMoreOlder,
    chatStream.windowGap,
    chatStream.windowState,
    oldestLoadedUuid,
    chatStreamAppendNewerMessages,
    chatStreamJumpToMessages,
    chatStreamDropWindowPage,
    chatStream.streamingMessageId,
    chatStream.error,
    chatStream.authDiagnosis,
    chatStream.promptSuggestion,
    chatStream.systemInit,
    chatStream.disconnectCountdown,
    chatStream.apiRetry,
    chatStream.contextWindowUsage,
    chatStream.turnOutputTokens,
    chatStream.turnStartedAt,
    chatStream.applyContextWindow,
    appliedEffort,
    clearAppliedEffort,
    effortPick,
    rememberEffortPick,
    chatStreamResetStreamState,
    chatStreamClearMessages,
    loadMessages,
    chatStreamRefreshMessages,
    chatStreamResumeTurn,
    chatStreamPrependOlderMessages,
    chatStreamAppendMessage,
    chatStreamUpdateMessage,
    sendMessage,
    handleSubmit,
    runControlRequestCommand,
    stop,
    continueGeneration,
    retry,
    queuedMessages,
    queueMessage,
    cancelQueuedMessage,
    mergeQueuedMessages,
    moveQueuedMessage,
    steerQueuedMessage,
    heldMessages,
    questionRepliedTurn,
    markQuestionReplied,
    sentWhileRunning,
    releaseHeldMessages,
    dropReleasedHeldMessages,
    sendHeldMessage,
    cancelPendingMessage,
    pendingCancelSupported,
    composerRestore,
    takeComposerRestore,
    restartTurnClock,
    tools,
    diffs,
    isThinkingExpanded,
    toggleThinkingExpanded,
    sessionModel,
    requestModel,
    resetForSessionSwitch,
  ]);

  return (
    <ChatStreamContext.Provider value={contextValue}>
      {children}
    </ChatStreamContext.Provider>
  );
}
