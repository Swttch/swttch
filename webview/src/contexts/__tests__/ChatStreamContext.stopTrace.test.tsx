/** Stopping a reply: the webview's own line about sending it is a DEBUG line (#723). */
import { describe, it, expect, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { InputModeValues } from '@/types/chatInput';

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
vi.mock('../../hooks/useModelCatalog', () => ({ useModelCatalog: () => [] }));
vi.mock('../ClaudeSettingsContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../ClaudeSettingsContext')>()),
  useClaudeSettings: () => ({ settings: {} }),
}));
vi.mock('../SettingsContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../SettingsContext')>()),
  useSettings: () => ({ settings: {} }),
}));
vi.mock('../../hooks/useTools', () => ({ useTools: () => ({ clearToolUses: vi.fn() }) }));
vi.mock('../../hooks/useDiffs', () => ({ useDiffs: () => ({ clearDiffs: vi.fn() }) }));
vi.mock('../../hooks/useControlRequestCommand', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../hooks/useControlRequestCommand')>()),
  useControlRequestCommand: () => vi.fn(),
}));
vi.mock('../../hooks/useChatStream', () => ({
  useChatStream: () => ({
    messages: [],
    isStreaming: false,
    streamingMessageId: null,
    error: null,
    authDiagnosis: null,
    systemInit: null,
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

describe('stopping a reply', () => {
  it('sends the stop without a console.log line', async () => {
    render(
      <SideQuestionProvider currentSessionId="s1">
        <ChatStreamProvider setInput={vi.fn()} inputRef={{ current: '' }}>
          <Probe />
        </ChatStreamProvider>
      </SideQuestionProvider>,
    );
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    await act(async () => { chat.stop(); });

    expect(bridgeState.send).toHaveBeenCalledWith('STOP_SESSION', {});
    expect(log.mock.calls.filter(([line]) => String(line).includes('interrupt'))).toEqual([]);
    log.mockRestore();
  });
});
