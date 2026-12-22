import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render } from '@testing-library/react';
import { InputModeValues } from '@/types/chatInput';

/**
 * Regression for #840: opening the slash panel re-fetches the CLI config, and that
 * re-ran the effect that judges `systemInit.model`. The report is a fact about the
 * moment `systemInit` arrived, so judging it again put the model it named back over a
 * model the user had picked since: the slot showed the old model, and a CLI started
 * afterwards ran it. The same mistake #497 fixed for the permission mode.
 *
 * The provider is mounted for real; only what it reads from is stubbed.
 */

const sessionState = {
  currentSessionId: null as string | null,
  inputMode: InputModeValues.ASK_BEFORE_EDIT as string,
  syncEffectiveMode: vi.fn(),
  notifyAutoFallback: vi.fn(),
  setAutoModeAvailable: vi.fn(),
  setSessionState: vi.fn(),
  setInputMode: vi.fn(),
};

const cliConfigState = {
  controlResponse: null as unknown,
  refresh: vi.fn(),
};

const chatStreamState = {
  systemInit: null as Record<string, unknown> | null,
};

const bridgeState = {
  isConnected: false,
  send: vi.fn(),
  subscribe: vi.fn(() => () => {}),
};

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
  useCliConfig: () => cliConfigState,
}));

vi.mock('../ClaudeSettingsContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../ClaudeSettingsContext')>()),
  useClaudeSettings: () => ({ settings: {} }),
}));

vi.mock('../SettingsContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../SettingsContext')>()),
  useSettings: () => ({ settings: {} }),
}));

vi.mock('../../hooks/useModelCatalog', () => ({ useModelCatalog: () => [] }));
vi.mock('../../hooks/useTools', () => ({
  useTools: () => ({ clearToolUses: vi.fn() }),
}));

vi.mock('../../hooks/useDiffs', () => ({
  useDiffs: () => ({ clearDiffs: vi.fn() }),
}));

vi.mock('../../hooks/useControlRequestCommand', () => ({
  useControlRequestCommand: () => vi.fn(),
}));

vi.mock('../../hooks/useChatStream', () => ({
  useChatStream: () => ({
    messages: [],
    isStreaming: false,
    streamingMessageId: null,
    error: null,
    authDiagnosis: null,
    systemInit: chatStreamState.systemInit,
    disconnectCountdown: null,
    apiRetry: null,
    contextWindowUsage: null,
    addUserMessage: vi.fn(),
    addCommandEcho: vi.fn(),
    clearMessages: vi.fn(),
    loadMessages: vi.fn(),
    prependOlderMessages: vi.fn(),
    appendMessage: vi.fn(),
    updateMessage: vi.fn(),
    resetStreamState: vi.fn(),
    retry: vi.fn(),
  }),
}));

import { ChatStreamProvider, useChatStreamContext } from '../ChatStreamContext';

const CATALOG = {
  response: {
    response: {
      models: [
        { value: 'default', displayName: 'Default', resolvedModel: 'claude-opus-5-5' },
        { value: 'sonnet', displayName: 'Sonnet', resolvedModel: 'claude-sonnet-5-5' },
        { value: 'haiku', displayName: 'Haiku', resolvedModel: 'claude-haiku-5-5' },
      ],
    },
  },
};

let chat: ReturnType<typeof useChatStreamContext>;
function Probe() {
  chat = useChatStreamContext();
  return null;
}

// A fresh element per render: re-rendering the very same element object lets
// React bail out, which would make a "nothing re-ran" assertion pass vacuously.
const tree = () => (
  <ChatStreamProvider setInput={vi.fn()} inputRef={{ current: '' }}>
    <Probe />
  </ChatStreamProvider>
);

function mount() {
  const view = render(tree());
  return { rerender: () => act(() => { view.rerender(tree()); }) };
}

/** What opening the slash panel does: refreshCliConfig() resolves with a new, equal object. */
const refetchList = () => { cliConfigState.controlResponse = structuredClone(CATALOG); };

beforeEach(() => {
  vi.clearAllMocks();
  sessionState.currentSessionId = null;
  cliConfigState.controlResponse = CATALOG;
  chatStreamState.systemInit = { model: 'claude-sonnet-5-5', permissionMode: 'default' };
});

describe('ChatStreamProvider model sync', () => {
  it('takes the model the CLI reported when systemInit arrives', () => {
    mount();
    expect(chat.sessionModel).toBe('claude-sonnet-5-5');
  });

  it('keeps a model picked since when the model list is fetched again (#840)', () => {
    const { rerender } = mount();
    act(() => { chat.setSessionModel('haiku'); });

    refetchList();
    rerender();

    expect(chat.sessionModel).toBe('haiku');
  });

  it('still judges a report that arrived before the model list', () => {
    cliConfigState.controlResponse = null;
    const { rerender } = mount();
    expect(chat.sessionModel).toBe('claude-sonnet-5-5');
    act(() => { chat.setSessionModel('haiku'); });

    // The list arrives: the report is judged now, and the list knows the reported model.
    refetchList();
    rerender();
    expect(chat.sessionModel).toBe('claude-sonnet-5-5');

    // Judged once: a pick made after that survives the next fetch.
    act(() => { chat.setSessionModel('haiku'); });
    refetchList();
    rerender();
    expect(chat.sessionModel).toBe('haiku');
  });

  it('takes the model again when a new systemInit reports one', () => {
    const { rerender } = mount();
    act(() => { chat.setSessionModel('haiku'); });

    chatStreamState.systemInit = { model: 'claude-opus-5-5', permissionMode: 'default' };
    rerender();

    expect(chat.sessionModel).toBe('claude-opus-5-5');
  });
});
