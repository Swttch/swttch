/**
 * The "queue" composer follow-up-behavior path — feature B of the follow-up
 * message spec (feature A, "steer", is the plain stdin send `chat-
 * streaming.integration.test.tsx` already covers via handleSubmit → sendMessage).
 *
 * Mirrors that file's mocking style (mocked Bridge/Session/CliConfig/
 * ClaudeSettings contexts around a real ChatStreamProvider), with SettingsContext
 * additionally mocked here since this is the behavior that reads it.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { act } from 'react';
import React from 'react';
import { ChatStreamProvider, useChatStreamContext } from '../contexts/ChatStreamContext';
import { ChatInputStateProvider, useChatInputState } from '../contexts/ChatInputStateContext';
import { FollowUpBehavior, MessageType } from '@/shared';

// Mock requestAnimationFrame/cancelAnimationFrame (RichInput-adjacent code paths
// used elsewhere in this provider tree expect these to exist under jsdom).
globalThis.requestAnimationFrame = vi.fn((cb) => {
  cb(0);
  return 0;
});
globalThis.cancelAnimationFrame = vi.fn();

const mockBridge = {
  isConnected: true,
  send: vi.fn().mockResolvedValue({ status: 'ok', queue: [] }),
  subscribe: vi.fn(),
  lastMessage: null,
  connectionStatus: 'connected' as const,
};

vi.mock('../contexts/BridgeContext', () => ({
  useBridgeContext: () => mockBridge,
  BridgeProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const mockSession = {
  currentSessionId: 'queue-session',
  sessions: [],
  sessionState: 'idle' as const,
  isLoading: false,
  workingDirectory: '/test',
  inputMode: 'ask_before_edit' as const,
  requestedInputMode: 'ask_before_edit' as string | null,
  autoModeAvailable: false,
  autoFallbackNotice: false,
  loadSessions: vi.fn(),
  resetToNewSession: vi.fn(),
  newTab: vi.fn(),
  openSettings: vi.fn(),
  switchSession: vi.fn(),
  deleteSession: vi.fn(),
  renameSession: vi.fn(),
  setSessionState: vi.fn(),
  setWorkingDirectory: vi.fn(),
  navigateToSession: vi.fn(),
  navigateToNewSession: vi.fn(),
  addNewSession: vi.fn(),
  setInputMode: vi.fn(),
  cycleInputMode: vi.fn(),
  syncEffectiveMode: vi.fn(),
  setAutoModeAvailable: vi.fn(),
  notifyAutoFallback: vi.fn(),
  dismissAutoFallback: vi.fn(),
  isNewlyCreatedSession: vi.fn().mockReturnValue(false),
};

vi.mock('../contexts/SessionContext', () => ({
  useSessionContext: () => mockSession,
  SessionProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

// The provider reads the model list through this hook (#789); these tests do not exercise models.
vi.mock('../hooks/useModelCatalog', () => ({ useModelCatalog: () => [] }));
vi.mock('../contexts/CliConfigContext', () => ({
  useCliConfig: () => ({ controlResponse: null, isLoading: false, refresh: vi.fn() }),
  CliConfigProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('../contexts/ClaudeSettingsContext', () => ({
  useClaudeSettings: () => ({ settings: { permissions: {} } }),
  ClaudeSettingsProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

// The setting under test: composerFollowUpBehavior, read by resolveFollowUpBehavior.
let composerFollowUpBehavior: FollowUpBehavior | null = FollowUpBehavior.Queue;
vi.mock('../contexts/SettingsContext', () => ({
  useSettings: () => ({ settings: { get composerFollowUpBehavior() { return composerFollowUpBehavior; } } }),
}));

function TestWrapper({ children }: { children: React.ReactNode }) {
  const inputRef = React.useRef('');
  const setInputCallbackRef = React.useRef<(value: string) => void>(() => {});
  const setInput = React.useCallback((value: string) => {
    setInputCallbackRef.current(value);
  }, []);
  return (
    <MemoryRouter>
      <ChatStreamProvider setInput={setInput} inputRef={inputRef}>
        <ChatInputStateProvider inputRef={inputRef} setInputCallbackRef={setInputCallbackRef}>
          {children}
        </ChatInputStateProvider>
      </ChatStreamProvider>
    </MemoryRouter>
  );
}

function TestChatComponent() {
  const ctx = useChatStreamContext();
  const { input, setInput } = useChatInputState();
  return (
    <div>
      <div data-testid="is-streaming">{String(ctx.isStreaming)}</div>
      <div data-testid="queue-count">{ctx.queuedMessages.length}</div>
      <div data-testid="queue-contents">{ctx.queuedMessages.map(m => m.content).join('|')}</div>
      <input data-testid="input" value={input} onChange={(e) => setInput(e.target.value)} />
      <button data-testid="submit" onClick={() => ctx.handleSubmit(undefined, 'ask_before_edit')}>
        Send
      </button>
      {/* What the key derived from the send shortcut does: same send, with the
          follow-up behavior flipped for this one message. */}
      <button
        data-testid="submit-inverted"
        onClick={() => ctx.handleSubmit(undefined, 'ask_before_edit', undefined, true)}
      >
        Send inverted
      </button>
      {/* A turn held by a permission card: the message cannot be read until the card is answered. */}
      <button
        data-testid="submit-held"
        onClick={() => ctx.handleSubmit(undefined, 'ask_before_edit', undefined, false, true)}
      >
        Send held
      </button>
      <div data-testid="held-count">{ctx.heldMessages.length}</div>
      <div data-testid="sent-pending">{ctx.sentWhileRunning.map(m => m.content).join('|')}</div>
      <div data-testid="user-texts">
        {ctx.messages
          .filter(m => m.type === 'user')
          .map(m => (typeof m.message?.content === 'string' ? m.message.content : ''))
          .join('|')}
      </div>
      <div data-testid="tool-use-ids">
        {ctx.messages
          .flatMap(m => (m.type === 'assistant' && Array.isArray(m.message?.content) ? m.message.content : []))
          .filter((b: any) => b.type === 'tool_use')
          .map((b: any) => b.id)
          .join('|')}
      </div>
      <div data-testid="thinking-texts">
        {ctx.messages
          .flatMap(m => (m.type === 'assistant' && Array.isArray(m.message?.content) ? m.message.content : []))
          .filter((b: any) => b.type === 'thinking' && b.thinking)
          .map((b: any) => b.thinking)
          .join('|')}
      </div>
      <div data-testid="order">
        {ctx.messages
          .map(m => (m.type === 'user' ? (typeof m.message?.content === 'string' ? `user:${m.message.content}` : 'tool_result') : m.type))
          .join('|')}
      </div>
      <button data-testid="release-held" onClick={() => ctx.releaseHeldMessages()}>
        Release held
      </button>
      {ctx.queuedMessages.map(m => (
        <button key={m.id} data-testid={`cancel-${m.id}`} onClick={() => ctx.cancelQueuedMessage(m.id)}>
          Cancel {m.content}
        </button>
      ))}
      {ctx.queuedMessages.map(m => (
        <React.Fragment key={`actions-${m.id}`}>
          <button data-testid={`merge-${m.id}`} onClick={() => ctx.mergeQueuedMessages(m.id, 'target-id')}>
            Merge {m.content}
          </button>
          <button data-testid={`move-${m.id}`} onClick={() => ctx.moveQueuedMessage(m.id, 2)}>
            Move {m.content}
          </button>
          <button data-testid={`steer-${m.id}`} onClick={() => ctx.steerQueuedMessage(m.id)}>
            Steer {m.content}
          </button>
        </React.Fragment>
      ))}
    </div>
  );
}

describe('queued follow-up message integration', () => {
  const bridgeHandlers = new Map<string, Set<(msg: IPCMessage) => void>>();

  function emitBridgeEvent(type: string, payload: Record<string, unknown>) {
    const msg: IPCMessage = { type, payload, timestamp: Date.now() };
    bridgeHandlers.get(type)?.forEach((h) => h(msg));
  }

  beforeEach(() => {
    vi.clearAllMocks();
    bridgeHandlers.clear();
    composerFollowUpBehavior = FollowUpBehavior.Queue;
    mockSession.currentSessionId = 'queue-session';

    mockBridge.subscribe.mockImplementation((type: string, handler: (msg: IPCMessage) => void) => {
      if (!bridgeHandlers.has(type)) bridgeHandlers.set(type, new Set());
      bridgeHandlers.get(type)!.add(handler);
      return () => { bridgeHandlers.get(type)?.delete(handler); };
    });
    mockBridge.send.mockResolvedValue({ status: 'ok', queue: [] });
  });

  async function startStreaming() {
    await act(async () => {
      emitBridgeEvent(MessageType.CLI_EVENT, {
        type: 'stream_event',
        event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'working...' } },
      });
    });
    await waitFor(() => expect(screen.getByTestId('is-streaming')).toHaveTextContent('true'));
  }

  it('sends QUEUE_MESSAGE instead of SEND_MESSAGE when submitting mid-stream in queue mode', async () => {
    render(<TestWrapper><TestChatComponent /></TestWrapper>);
    await startStreaming();

    await act(async () => {
      fireEvent.change(screen.getByTestId('input'), { target: { value: 'follow-up while busy' } });
      fireEvent.click(screen.getByTestId('submit'));
    });

    await waitFor(() => {
      expect(mockBridge.send).toHaveBeenCalledWith(MessageType.QUEUE_MESSAGE, expect.objectContaining({
        sessionId: 'queue-session',
        content: 'follow-up while busy',
        workingDir: '/test',
      }));
    });
    expect(mockBridge.send.mock.calls.some(call => call[0] === MessageType.SEND_MESSAGE)).toBe(false);
    // The composer clears immediately, same as an ordinary send — the message
    // moved from "being typed" to "queued", not to nowhere.
    expect(screen.getByTestId('input')).toHaveValue('');
  });

  // #547: a user who never opened the setting must not find their mid-turn
  // messages waiting for the turn to end. The terminal CLI takes them at once,
  // and so did this app before the setting existed.
  it('sends SEND_MESSAGE mid-stream when the user never chose a follow-up behavior', async () => {
    composerFollowUpBehavior = null;
    render(<TestWrapper><TestChatComponent /></TestWrapper>);
    await startStreaming();

    await act(async () => {
      fireEvent.change(screen.getByTestId('input'), { target: { value: 'quick send' } });
      fireEvent.click(screen.getByTestId('submit'));
    });

    await waitFor(() => {
      expect(mockBridge.send).toHaveBeenCalledWith(MessageType.SEND_MESSAGE, expect.objectContaining({
        sessionId: 'queue-session',
        content: 'quick send',
      }));
    });
    expect(mockBridge.send.mock.calls.some(call => call[0] === MessageType.QUEUE_MESSAGE)).toBe(false);
    expect(screen.getByTestId('queue-count')).toHaveTextContent('0');
  });

  // #673: while a permission card holds the running turn, the CLI cannot read what is sent, so the message is held in
  // the view (never in the backend queue, so it never shows in the stack above the composer) and goes out as an
  // ordinary message when the card is answered.
  it('holds a mid-turn message in the view while a permission card holds the turn, and sends it on release', async () => {
    composerFollowUpBehavior = null;
    render(<TestWrapper><TestChatComponent /></TestWrapper>);
    await startStreaming();

    await act(async () => {
      fireEvent.change(screen.getByTestId('input'), { target: { value: 'while waiting' } });
      fireEvent.click(screen.getByTestId('submit-held'));
    });

    expect(screen.getByTestId('held-count')).toHaveTextContent('1');
    expect(screen.getByTestId('queue-count')).toHaveTextContent('0');
    expect(mockBridge.send.mock.calls.some(call => call[0] === MessageType.QUEUE_MESSAGE)).toBe(false);
    expect(mockBridge.send.mock.calls.some(call => call[0] === MessageType.SEND_MESSAGE && call[1]?.content === 'while waiting')).toBe(false);

    await act(async () => {
      fireEvent.click(screen.getByTestId('release-held'));
    });

    await waitFor(() => {
      expect(mockBridge.send).toHaveBeenCalledWith(MessageType.SEND_MESSAGE, expect.objectContaining({
        sessionId: 'queue-session',
        content: 'while waiting',
      }));
    });
    expect(screen.getByTestId('held-count')).toHaveTextContent('0');
    expect(mockBridge.send.mock.calls.some(call => call[0] === MessageType.QUEUE_MESSAGE)).toBe(false);
  });

  // #673: a message sent while a turn runs is answered after that turn, so its bubble waits after what the turn has
  // written and enters the chat when the turn ends. Put in at once, it stood above the answer to the message
  // sent before it.
  it('keeps a message sent mid-turn after the turn until the turn ends, then puts it in the chat', async () => {
    composerFollowUpBehavior = null;
    render(<TestWrapper><TestChatComponent /></TestWrapper>);
    await startStreaming();

    await act(async () => {
      fireEvent.change(screen.getByTestId('input'), { target: { value: 'sent mid-turn' } });
      fireEvent.click(screen.getByTestId('submit'));
    });

    // Written to the CLI at once, but not yet part of the chat.
    await waitFor(() => {
      expect(mockBridge.send).toHaveBeenCalledWith(MessageType.SEND_MESSAGE, expect.objectContaining({ content: 'sent mid-turn' }));
    });
    expect(screen.getByTestId('sent-pending')).toHaveTextContent('sent mid-turn');
    expect(screen.getByTestId('user-texts')).not.toHaveTextContent('sent mid-turn');

    await act(async () => {
      emitBridgeEvent(MessageType.CLI_EVENT, { type: 'result', is_error: false });
    });

    await waitFor(() => expect(screen.getByTestId('is-streaming')).toHaveTextContent('false'));
    await waitFor(() => expect(screen.getByTestId('user-texts')).toHaveTextContent('sent mid-turn'));
    expect(screen.getByTestId('sent-pending')).toHaveTextContent('');
  });

  // #693: the CLI reads what was sent mid-turn right after a tool call finishes and answers it from there, so the bubble
  // goes right after that tool result, and what Claude writes next goes below it. Waiting for the end of the turn put
  // it under the whole answer; a reload put it after the call, and the two screens disagreed.
  it('puts a message sent mid-turn right after the next finished tool call, with the reply below it', async () => {
    composerFollowUpBehavior = null;
    render(<TestWrapper><TestChatComponent /></TestWrapper>);
    await startStreaming();

    await act(async () => {
      fireEvent.change(screen.getByTestId('input'), { target: { value: 'sent mid-turn' } });
      fireEvent.click(screen.getByTestId('submit'));
    });
    expect(screen.getByTestId('sent-pending')).toHaveTextContent('sent mid-turn');

    await act(async () => {
      emitBridgeEvent(MessageType.CLI_EVENT, {
        type: 'user',
        uuid: 'tool-result-1',
        timestamp: new Date().toISOString(),
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'ok' }] },
      });
    });

    // The turn is still running, and the bubble is already in the chat, under the finished call.
    expect(screen.getByTestId('is-streaming')).toHaveTextContent('true');
    expect(screen.getByTestId('sent-pending')).toHaveTextContent('');
    expect(screen.getByTestId('order')).toHaveTextContent('assistant|tool_result|user:sent mid-turn');

    await act(async () => {
      emitBridgeEvent(MessageType.CLI_EVENT, { type: 'stream_event', event: { type: 'message_start', message: { id: 'msg-2' } } });
      emitBridgeEvent(MessageType.CLI_EVENT, {
        type: 'stream_event',
        event: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
      });
      emitBridgeEvent(MessageType.CLI_EVENT, {
        type: 'stream_event',
        event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'the answer' } },
      });
    });

    // What Claude writes after reading it starts a new bubble below, never inside the one above.
    await waitFor(() => {
      expect(screen.getByTestId('order')).toHaveTextContent('assistant|tool_result|user:sent mid-turn|assistant');
    });
  });

  // The reply the CLI writes after reading the message may open with a thinking summary: an empty thinking block, then
  // one with the text, then the tool call, each arriving as its own `assistant` entry of one response. The summary
  // must still be in the chat once the bubble has closed off the message above it (#693).
  it('keeps the thinking summary of the reply that follows a mid-turn message', async () => {
    composerFollowUpBehavior = null;
    render(<TestWrapper><TestChatComponent /></TestWrapper>);
    await startStreaming();

    await act(async () => {
      fireEvent.change(screen.getByTestId('input'), { target: { value: 'sent mid-turn' } });
      fireEvent.click(screen.getByTestId('submit'));
    });
    await act(async () => {
      emitBridgeEvent(MessageType.CLI_EVENT, {
        type: 'user',
        uuid: 'tool-result-1',
        timestamp: new Date().toISOString(),
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'ok' }] },
      });
    });

    const stream = (event: Record<string, unknown>) => emitBridgeEvent(MessageType.CLI_EVENT, { type: 'stream_event', event });
    const assistant = (block: Record<string, unknown>) => emitBridgeEvent(MessageType.CLI_EVENT, {
      type: 'assistant',
      uuid: `a-${Math.random()}`,
      timestamp: new Date().toISOString(),
      message: { id: 'msg-2', role: 'assistant', content: [block] },
    });
    await act(async () => { stream({ type: 'message_start', message: { id: 'msg-2' } }); });
    await act(async () => { stream({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } }); });
    await act(async () => { assistant({ type: 'thinking', thinking: '' }); });
    await act(async () => { stream({ type: 'content_block_stop', index: 0 }); });
    await act(async () => { stream({ type: 'content_block_start', index: 1, content_block: { type: 'thinking', thinking: '' } }); });
    await act(async () => { stream({ type: 'content_block_delta', index: 1, delta: { type: 'thinking_delta', thinking: 'summary of the plan' } }); });
    await act(async () => { assistant({ type: 'thinking', thinking: 'summary of the plan' }); });
    await act(async () => { stream({ type: 'content_block_stop', index: 1 }); });
    await act(async () => { stream({ type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'toolu_2', name: 'Bash', input: {} } }); });
    await act(async () => { assistant({ type: 'tool_use', id: 'toolu_2', name: 'Bash', input: { command: 'ls' } }); });

    await waitFor(() => expect(screen.getByTestId('thinking-texts')).toHaveTextContent('summary of the plan'));
    expect(screen.getByTestId('order')).toHaveTextContent('assistant|tool_result|user:sent mid-turn|assistant');
  });

  // The calls of one parallel tool use are written as entries of their own a few milliseconds apart, so more than one
  // reaches the chat before the state update of the first has run. Each one then read the count of blocks already
  // written from before the others and replaced them: only the last call stayed on screen, and the results of the
  // others were drawn as bare boxes with the file's or the command's raw output.
  it('keeps every call of a parallel tool use when their entries arrive together', async () => {
    render(<TestWrapper><TestChatComponent /></TestWrapper>);
    await startStreaming();

    const assistant = (block: Record<string, unknown>) => emitBridgeEvent(MessageType.CLI_EVENT, {
      type: 'assistant',
      uuid: `a-${Math.random()}`,
      timestamp: new Date().toISOString(),
      message: { id: 'msg-parallel', role: 'assistant', content: [block] },
    });
    await act(async () => {
      assistant({ type: 'tool_use', id: 'toolu_a', name: 'Bash', input: { command: 'git branch' } });
      assistant({ type: 'tool_use', id: 'toolu_b', name: 'Read', input: { file_path: '/x/CLAUDE.md' } });
      assistant({ type: 'tool_use', id: 'toolu_c', name: 'Bash', input: { command: 'git stash list' } });
    });

    await waitFor(() => expect(screen.getByTestId('tool-use-ids')).toHaveTextContent('toolu_a|toolu_b|toolu_c'));
  });

  // The setting's description promises a key that does the opposite for one
  // message. These two cover both directions of that promise; without them the
  // description can go on saying it while the key quietly sends as usual.
  it('sends straight through when the derived key inverts queue mode for one message', async () => {
    render(<TestWrapper><TestChatComponent /></TestWrapper>);
    await startStreaming();

    await act(async () => {
      fireEvent.change(screen.getByTestId('input'), { target: { value: 'jump the queue' } });
      fireEvent.click(screen.getByTestId('submit-inverted'));
    });

    await waitFor(() => {
      expect(mockBridge.send).toHaveBeenCalledWith(MessageType.SEND_MESSAGE, expect.objectContaining({
        sessionId: 'queue-session',
        content: 'jump the queue',
      }));
    });
    expect(mockBridge.send.mock.calls.some(call => call[0] === MessageType.QUEUE_MESSAGE)).toBe(false);
  });

  it('queues when the derived key inverts steer mode for one message', async () => {
    composerFollowUpBehavior = FollowUpBehavior.Steer;
    render(<TestWrapper><TestChatComponent /></TestWrapper>);
    await startStreaming();

    await act(async () => {
      fireEvent.change(screen.getByTestId('input'), { target: { value: 'hold this one' } });
      fireEvent.click(screen.getByTestId('submit-inverted'));
    });

    await waitFor(() => {
      expect(mockBridge.send).toHaveBeenCalledWith(MessageType.QUEUE_MESSAGE, expect.objectContaining({
        sessionId: 'queue-session',
        content: 'hold this one',
      }));
    });
  });

  it('leaves the setting alone, so the next message follows it again', async () => {
    render(<TestWrapper><TestChatComponent /></TestWrapper>);
    await startStreaming();

    await act(async () => {
      fireEvent.change(screen.getByTestId('input'), { target: { value: 'jump the queue' } });
      fireEvent.click(screen.getByTestId('submit-inverted'));
    });
    await waitFor(() => {
      expect(mockBridge.send.mock.calls.some(call => call[0] === MessageType.SEND_MESSAGE)).toBe(true);
    });

    // Same composer, plain send this time: queue mode is still in force.
    await act(async () => {
      fireEvent.change(screen.getByTestId('input'), { target: { value: 'back to queueing' } });
      fireEvent.click(screen.getByTestId('submit'));
    });

    await waitFor(() => {
      expect(mockBridge.send).toHaveBeenCalledWith(MessageType.QUEUE_MESSAGE, expect.objectContaining({
        content: 'back to queueing',
      }));
    });
  });

  it('still sends SEND_MESSAGE while idle even with queue mode selected (feature A unchanged)', async () => {
    render(<TestWrapper><TestChatComponent /></TestWrapper>);
    // Not streaming — the "queue" setting only ever applies mid-turn.
    expect(screen.getByTestId('is-streaming')).toHaveTextContent('false');

    await act(async () => {
      fireEvent.change(screen.getByTestId('input'), { target: { value: 'first message' } });
      fireEvent.click(screen.getByTestId('submit'));
    });

    await waitFor(() => {
      expect(mockBridge.send).toHaveBeenCalledWith(MessageType.SEND_MESSAGE, expect.objectContaining({
        content: 'first message',
      }));
    });
    expect(mockBridge.send.mock.calls.some(call => call[0] === MessageType.QUEUE_MESSAGE)).toBe(false);
  });

  it('reflects the queue exactly as QUEUED_MESSAGES_CHANGED reports it', async () => {
    render(<TestWrapper><TestChatComponent /></TestWrapper>);

    await act(async () => {
      emitBridgeEvent(MessageType.QUEUED_MESSAGES_CHANGED, {
        sessionId: 'queue-session',
        queue: [
          { id: 'q-1', content: 'first queued', queuedAt: 1 },
          { id: 'q-2', content: 'second queued', queuedAt: 2 },
        ],
      });
    });

    expect(screen.getByTestId('queue-count')).toHaveTextContent('2');
    expect(screen.getByTestId('queue-contents')).toHaveTextContent('first queued|second queued');
  });

  it('ignores a QUEUED_MESSAGES_CHANGED push for a different session', async () => {
    render(<TestWrapper><TestChatComponent /></TestWrapper>);

    await act(async () => {
      emitBridgeEvent(MessageType.QUEUED_MESSAGES_CHANGED, {
        sessionId: 'some-other-session',
        queue: [{ id: 'q-x', content: 'not for us', queuedAt: 1 }],
      });
    });

    expect(screen.getByTestId('queue-count')).toHaveTextContent('0');
  });

  it('sends CANCEL_QUEUED_MESSAGE with the matching id when the cancel button is clicked', async () => {
    render(<TestWrapper><TestChatComponent /></TestWrapper>);

    await act(async () => {
      emitBridgeEvent(MessageType.QUEUED_MESSAGES_CHANGED, {
        sessionId: 'queue-session',
        queue: [{ id: 'q-1', content: 'cancel me', queuedAt: 1 }],
      });
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId('cancel-q-1'));
    });

    expect(mockBridge.send).toHaveBeenCalledWith(MessageType.CANCEL_QUEUED_MESSAGE, {
      sessionId: 'queue-session',
      id: 'q-1',
    });

    // The backend, not this click, is what actually empties the list — the
    // click only asks. Simulate its follow-up push to confirm the round trip.
    await act(async () => {
      emitBridgeEvent(MessageType.QUEUED_MESSAGES_CHANGED, { sessionId: 'queue-session', queue: [] });
    });
    expect(screen.getByTestId('queue-count')).toHaveTextContent('0');
  });

  it('sends MERGE_QUEUED_MESSAGES with the dragged and target ids', async () => {
    render(<TestWrapper><TestChatComponent /></TestWrapper>);

    await act(async () => {
      emitBridgeEvent(MessageType.QUEUED_MESSAGES_CHANGED, {
        sessionId: 'queue-session',
        queue: [{ id: 'q1', content: 'merge me', queuedAt: 1 }],
      });
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId('merge-q1'));
    });

    expect(mockBridge.send).toHaveBeenCalledWith(MessageType.MERGE_QUEUED_MESSAGES, {
      sessionId: 'queue-session',
      sourceId: 'q1',
      targetId: 'target-id',
    });
    // The list changes only when the backend broadcasts it, never from the click.
    expect(screen.getByTestId('queue-count')).toHaveTextContent('1');
  });

  it('sends MOVE_QUEUED_MESSAGE with the matching id and target index when the move button is clicked', async () => {
    render(<TestWrapper><TestChatComponent /></TestWrapper>);

    await act(async () => {
      emitBridgeEvent(MessageType.QUEUED_MESSAGES_CHANGED, {
        sessionId: 'queue-session',
        queue: [{ id: 'q1', content: 'move me', queuedAt: 1 }],
      });
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId('move-q1'));
    });

    expect(mockBridge.send).toHaveBeenCalledWith(MessageType.MOVE_QUEUED_MESSAGE, { sessionId: 'queue-session', id: 'q1', toIndex: 2 });
    expect(screen.getByTestId('queue-contents')).toHaveTextContent('move me');
  });

  it('sends STEER_QUEUED_MESSAGE with the matching id when the steer button is clicked', async () => {
    render(<TestWrapper><TestChatComponent /></TestWrapper>);

    await act(async () => {
      emitBridgeEvent(MessageType.QUEUED_MESSAGES_CHANGED, {
        sessionId: 'queue-session',
        queue: [{ id: 'q1', content: 'steer me', queuedAt: 1 }],
      });
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId('steer-q1'));
    });

    expect(mockBridge.send).toHaveBeenCalledWith(MessageType.STEER_QUEUED_MESSAGE, { sessionId: 'queue-session', id: 'q1' });
    expect(screen.getByTestId('queue-count')).toHaveTextContent('1');
  });
});
