/** A CLI event type the webview has no branch for is a warning that names the type only (#723). */
import { afterEach, describe, it, expect, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useChatStream } from '../useChatStream';
import { MessageType } from '@/shared';

function mountStream() {
  const handlers = new Set<(message: IPCMessage) => void>();
  const bridge = {
    isConnected: true,
    send: vi.fn().mockResolvedValue(undefined),
    subscribe: vi.fn((type: string, handler: (message: IPCMessage) => void) => {
      if (type !== MessageType.CLI_EVENT) return () => {};
      handlers.add(handler);
      return () => { handlers.delete(handler); };
    }),
  };
  renderHook(() => useChatStream({ bridge }));
  return (payload: Record<string, unknown>) =>
    act(() => {
      handlers.forEach((handler) => handler({ type: MessageType.CLI_EVENT, payload, timestamp: 0 }));
    });
}

describe('an unhandled CLI event in the log', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(['tool_progress', 'command_lifecycle', 'rate_limit_event', 'something_new'])(
    'warns about %s without handing the event object to the console',
    (type) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      const emit = mountStream();

      emit({ type, content: 'text of the conversation' });

      const unhandled = (calls: unknown[][]) => calls.filter((args) => String(args[0]).includes('Unhandled CLI_EVENT'));
      expect(unhandled(warn.mock.calls)).toEqual([['[useChatStream] Unhandled CLI_EVENT type:', type]]);
      expect(unhandled(log.mock.calls)).toEqual([]);
    },
  );
});
