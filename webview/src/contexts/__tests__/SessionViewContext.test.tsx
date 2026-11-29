import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { MessageType } from '@/shared';

// #777: the view of the session on screen is asked of the backend and kept by it, apart from the settings.
const send = vi.fn();
let sessionId: string | null = 's1';
type Push = (message: { payload: unknown }) => void;
const pushes = new Map<MessageType, Push>();
const subscribe = (type: MessageType, handler: Push) => {
  pushes.set(type, handler);
  return () => pushes.delete(type);
};
vi.mock('../BridgeContext', () => ({ useBridgeContext: () => ({ isConnected: true, send, subscribe }) }));
vi.mock('../SessionContext', () => ({ useSessionContext: () => ({ currentSessionId: sessionId }) }));
vi.mock('../WorkingDirContext', () => ({ useWorkingDirOrNull: () => ({ workingDirectory: '/repo' }) }));

import { SessionViewProvider, useSessionViewOrNull } from '../SessionViewContext';
import { getPendingTranscriptView, setPendingTranscriptView } from '@/utils/pendingTranscriptView';

function render() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <SessionViewProvider>{children}</SessionViewProvider>
    </QueryClientProvider>
  );
  return renderHook(() => useSessionViewOrNull()!, { wrapper });
}

beforeEach(() => {
  sessionId = 's1';
  send.mockReset();
  send.mockImplementation(async (type: MessageType) =>
    type === MessageType.GET_SESSION_VIEW ? { status: 'ok', viewMode: 'verbose' } : { status: 'ok' },
  );
});

describe('SessionViewProvider', () => {
  it('asks for the view of the session on screen, with the folder whose default it may start in', async () => {
    const { result } = render();

    await waitFor(() => expect(result.current.view).toBe('verbose'));
    expect(send).toHaveBeenCalledWith(MessageType.GET_SESSION_VIEW, { sessionId: 's1', workingDir: '/repo' });
  });

  it('switches the screen at once and keeps the pick for that session', async () => {
    const { result } = render();
    await waitFor(() => expect(result.current.view).toBe('verbose'));

    await act(() => result.current.setSessionView('s1', 'classic'));

    await waitFor(() => expect(result.current.view).toBe('classic'));
    expect(send).toHaveBeenCalledWith(MessageType.SAVE_SESSION_VIEW, { sessionId: 's1', viewMode: 'classic' });
    expect(send).not.toHaveBeenCalledWith(MessageType.SAVE_SETTINGS, expect.anything());
  });

  it('keeps the pick on screen when it cannot be saved', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { result } = render();
    await waitFor(() => expect(result.current.view).toBe('verbose'));
    send.mockResolvedValue({ status: 'error', error: 'disk full' });

    await act(() => result.current.setSessionView('s1', 'normal'));

    await waitFor(() => expect(result.current.view).toBe('normal'));
    warn.mockRestore();
  });

  it('asks for the view again when the session’s own view is dropped', async () => {
    const { result } = render();
    await waitFor(() => expect(result.current.view).toBe('verbose'));
    send.mockResolvedValue({ status: 'ok', viewMode: 'thinking' });

    act(() => pushes.get(MessageType.SESSION_VIEW_DELETED)!({ payload: { sessionId: 's1' } }));

    await waitFor(() => expect(result.current.view).toBe('thinking'));
  });

  it('drops the waiting pick of a chat not started yet when told to', () => {
    sessionId = null;
    setPendingTranscriptView('classic');
    render();

    act(() => pushes.get(MessageType.SESSION_VIEW_DELETED)!({ payload: { sessionId: null } }));

    expect(getPendingTranscriptView()).toBeNull();
  });

  it('asks nothing for a chat with no session yet', async () => {
    sessionId = null;
    const { result } = render();

    await act(async () => undefined);

    expect(result.current.view).toBeUndefined();
    expect(send).not.toHaveBeenCalled();
  });
});
