import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render } from '@testing-library/react';
import { InputModeValues } from '@/types/chatInput';
import { ModelInfo } from '@/types/ModelInfo';
import { resolveCurrentModel, resolveModelInfo } from '@/types/models';
import { chipLabel } from '@/pages/ChatPage/ChatInput/ModelTag';

/**
 * #789: a send runs the model the model slot shows, and no other. What the slot shows is the row of the current model
 * in the model list, or the default row where the list has none. What a send asks the CLI for is read off that same
 * row, from that same list.
 *
 * The provider is mounted for real; only what it reads from is stubbed.
 */

const sessionState = {
  currentSessionId: 's1' as string | null,
  workingDirectory: '/w',
  requestedInputMode: null,
  inputMode: InputModeValues.ASK_BEFORE_EDIT as string,
  syncEffectiveMode: vi.fn(),
  notifyAutoFallback: vi.fn(),
  setAutoModeAvailable: vi.fn(),
  setSessionState: vi.fn(),
  setInputMode: vi.fn(),
  addNewSession: vi.fn(),
};

const bridgeState = {
  isConnected: true,
  send: vi.fn((_type: string, _payload?: Record<string, unknown>) => Promise.resolve({})),
  subscribe: vi.fn(() => () => {}),
};

// The account of the report: the CLI maps the Fable slot onto the gateway's public name, and the Default row stands for Opus.
const CATALOG = ModelInfo.fromList([
  { value: 'default', displayName: 'Default (recommended)', resolvedModel: 'claude-opus-5-5' },
  { value: 'opus', displayName: 'Opus', resolvedModel: 'claude-opus-5-5' },
  { value: 'sonnet', displayName: 'Sonnet', resolvedModel: 'claude-sonnet-5-5' },
  { value: 'fable', displayName: 'EB-DeepSeek-Flash', resolvedModel: 'EB-DeepSeek-Flash[1M]' },
]);
const NO_RESOLVED = ModelInfo.fromList([{ value: 'default', displayName: 'Default (recommended)' }, { value: 'sonnet', displayName: 'Sonnet' }]);

const stream = { systemInit: null as Record<string, unknown> | null };
const settings = { model: undefined as string | undefined };
let models: ModelInfo[] = CATALOG;
const dispatch = vi.fn((_input: string, _session: Record<string, unknown>) => Promise.resolve({ sent: true }));

vi.mock('react-router-dom', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-router-dom')>()),
  useLocation: () => ({ state: null }),
}));
vi.mock('../BridgeContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../BridgeContext')>()),
  useBridgeContext: () => bridgeState,
}));
vi.mock('../SessionContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../SessionContext')>()),
  useSessionContext: () => sessionState,
}));
vi.mock('../CliConfigContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../CliConfigContext')>()),
  useCliConfig: () => ({ controlResponse: null, refresh: vi.fn() }),
}));
vi.mock('../../hooks/useModelCatalog', () => ({ useModelCatalog: () => models }));
vi.mock('../ClaudeSettingsContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../ClaudeSettingsContext')>()),
  useClaudeSettings: () => ({ settings }),
}));
vi.mock('../SettingsContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../SettingsContext')>()),
  useSettings: () => ({ settings: {} }),
}));
vi.mock('../../hooks/useTools', () => ({ useTools: () => ({ clearToolUses: vi.fn() }) }));
vi.mock('../../hooks/useDiffs', () => ({ useDiffs: () => ({ clearDiffs: vi.fn() }) }));
vi.mock('../../hooks/useControlRequestCommand', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../hooks/useControlRequestCommand')>()),
  useControlRequestCommand: () => dispatch,
}));
vi.mock('../../hooks/useChatStream', () => ({
  useChatStream: () => ({
    messages: [],
    isStreaming: false,
    streamingMessageId: null,
    error: null,
    authDiagnosis: null,
    systemInit: stream.systemInit,
    disconnectCountdown: null,
    apiRetry: null,
    contextWindowUsage: null,
    applyContextWindow: vi.fn(),
    addUserMessage: vi.fn(),
    addCommandEcho: vi.fn(),
    clearMessages: vi.fn(),
    loadMessages: vi.fn(),
    prependOlderMessages: vi.fn(),
    appendMessage: vi.fn(),
    appendSentMessage: vi.fn(),
    appendEchoMessage: vi.fn(),
    updateMessage: vi.fn(),
    resetStreamState: vi.fn(),
    retry: vi.fn(),
  }),
}));

import { ChatStreamProvider, useChatStreamContext } from '../ChatStreamContext';
import { SideQuestionProvider } from '../SideQuestionContext';

let chat: ReturnType<typeof useChatStreamContext>;
function Probe() {
  chat = useChatStreamContext();
  return null;
}

const tree = () => (
  <SideQuestionProvider currentSessionId="s1">
    <ChatStreamProvider setInput={vi.fn()} inputRef={{ current: '' }}>
      <Probe />
    </ChatStreamProvider>
  </SideQuestionProvider>
);

/** The model a send puts on its SEND_MESSAGE. */
const sentModel = async () => {
  bridgeState.send.mockClear();
  await act(async () => { chat.sendMessage('hello', InputModeValues.ASK_BEFORE_EDIT); });
  const call = bridgeState.send.mock.calls.find(([type]) => type === 'SEND_MESSAGE');
  if (!call) throw new Error('no SEND_MESSAGE was sent');
  return call[1]?.model;
};

/** The row the slot is drawn from: the same two steps ModelTag takes (`useCurrentModel`, then `resolveModelInfo`). */
const shownRow = () => resolveModelInfo(models, resolveCurrentModel(chat.sessionModel, settings.model));

beforeEach(() => {
  vi.clearAllMocks();
  stream.systemInit = null;
  settings.model = undefined;
  models = CATALOG;
  sessionState.currentSessionId = 's1';
});

describe('the model a send runs is the model the slot shows', () => {
  it('asks for the row the user picked, by its value', async () => {
    render(tree());
    await act(async () => { chat.setSessionModel('fable'); });

    expect(await sentModel()).toBe('fable');
    expect(chipLabel(shownRow()!)).toBe('EB DeepSeek Flash (1M)');
  });

  it('asks for the same row after the CLI reports the name it resolved to', async () => {
    const view = render(tree());
    await act(async () => { chat.setSessionModel('fable'); });
    stream.systemInit = { model: 'EB-DeepSeek-Flash[1M]' };
    await act(async () => { view.rerender(tree()); });

    expect(await sentModel()).toBe('fable');
  });

  it('asks for the row a reopened conversation’s last request names, which is what the slot shows for it', async () => {
    render(tree());
    // The last request of the saved conversation, as `findLastRecordedRun` reads it (`requestedModel`).
    await act(async () => { chat.setSessionModel('EB-DeepSeek-Flash[1M]'); });

    expect(shownRow()?.value).toBe('fable');
    expect(await sentModel()).toBe('fable');
  });

  it('shows the default row, and asks for the model behind it, for a name the list does not know', async () => {
    render(tree());
    await act(async () => { chat.setSessionModel('deepseek-v4-1-flash-261017'); });

    expect(shownRow()?.isDefaultRow).toBe(true);
    expect(chipLabel(shownRow()!)).toBe('Opus 5.5');
    expect(await sentModel()).toBe('claude-opus-5-5');
  });

  it('asks for the model behind the default row when nothing was picked, never for the word "default"', async () => {
    render(tree());

    expect(await sentModel()).toBe('claude-opus-5-5');
  });

  it('follows the saved default model while nothing was picked', async () => {
    settings.model = 'sonnet';
    render(tree());

    expect(await sentModel()).toBe('sonnet');
  });

  it('asks for the same model with a slash command run by control request', async () => {
    render(tree());
    await act(async () => { chat.setSessionModel('fable'); });
    await act(async () => { chat.runControlRequestCommand('/btw why?', InputModeValues.ASK_BEFORE_EDIT); });

    expect(dispatch.mock.calls[0][1]).toMatchObject({ model: 'fable' });
  });

  it('asks for nothing only where the CLI does not say which model the default row stands for', async () => {
    models = NO_RESOLVED;
    render(tree());

    expect(await sentModel()).toBeUndefined();
    await act(async () => { chat.setSessionModel('sonnet'); });
    expect(await sentModel()).toBe('sonnet');
  });
});
