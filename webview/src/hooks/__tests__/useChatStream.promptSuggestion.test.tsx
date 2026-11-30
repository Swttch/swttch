/** The CLI's `prompt_suggestion` event, held for the session it names until another turn runs. */
import { describe, it, expect, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useChatStream } from '../useChatStream';
import { MessageType } from '@/shared';

const SUGGESTION = { type: 'prompt_suggestion', suggestion: 'run the tests', session_id: 's1', uuid: 'u1' };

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
  const hook = renderHook(() => useChatStream({ bridge }));
  const emit = (payload: Record<string, unknown>) =>
    act(() => {
      handlers.forEach((handler) => handler({ type: MessageType.CLI_EVENT, payload, timestamp: 0 }));
    });
  return { ...hook, emit };
}

describe('the prompt suggestion in the chat stream', () => {
  it('holds the text with the session it was made for', () => {
    const stream = mountStream();

    stream.emit(SUGGESTION);

    expect(stream.result.current.promptSuggestion).toEqual({ sessionId: 's1', text: 'run the tests' });
  });

  it('ignores an event with no text', () => {
    const stream = mountStream();

    stream.emit({ type: 'prompt_suggestion', session_id: 's1' });

    expect(stream.result.current.promptSuggestion).toBeNull();
  });

  it('drops it once another turn runs', () => {
    const stream = mountStream();
    stream.emit(SUGGESTION);

    stream.emit({ type: 'stream_event', event: { delta: { type: 'text_delta', text: 'next' } } });

    expect(stream.result.current.isStreaming).toBe(true);
    expect(stream.result.current.promptSuggestion).toBeNull();
  });
});
