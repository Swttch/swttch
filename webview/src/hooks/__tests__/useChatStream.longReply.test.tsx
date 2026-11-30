/**
 * A long reply is written less often than every frame (#768).
 *
 * Each write parses and lays out the reply so far, so its cost grows with the reply: measured in an IDE on Linux,
 * a few thousand words streaming into a visible tab kept that page's main thread 99% busy, and 78% with the pause.
 * A short reply is still written on every frame.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { installRafQueue, type RafQueue } from './scrollTestKit';
import { useChatStream, LONG_REPLY_CHARS, LONG_REPLY_FLUSH_MS } from '../useChatStream';
import { getTextContent } from '../../types';
import { MessageType } from '@/shared';

describe('writing a streaming reply into the chat', () => {
  let raf: RafQueue;

  beforeEach(() => {
    raf = installRafQueue();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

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
    const delta = (text: string) => emit({ type: 'stream_event', event: { delta: { type: 'text_delta', text } } });
    const frame = () => act(() => { raf.flushFrames(); });
    const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
    const written = () => hook.result.current.messages.map((message) => getTextContent(message)).join('');
    return { ...hook, emit, delta, frame, wait, written };
  }

  const LONG = 'a'.repeat(LONG_REPLY_CHARS + 1);

  it('writes a short reply on every frame', () => {
    const stream = mountStream();

    stream.delta('one ');
    stream.frame();
    stream.delta('two');
    stream.frame();

    expect(stream.written()).toBe('one two');
  });

  it('leaves a pause between the writes of a long reply', () => {
    const stream = mountStream();
    stream.delta(LONG);
    stream.frame();

    stream.delta(' more');
    stream.frame();
    expect(stream.written()).toBe(LONG);

    stream.wait(LONG_REPLY_FLUSH_MS);
    stream.frame();
    expect(stream.written()).toBe(`${LONG} more`);
  });

  it('writes on the next frame when the pause has already passed', () => {
    const stream = mountStream();
    stream.delta(LONG);
    stream.frame();

    stream.wait(LONG_REPLY_FLUSH_MS);
    stream.delta(' later');
    stream.frame();

    expect(stream.written()).toBe(`${LONG} later`);
  });

  it('loses nothing when a long reply ends during the pause', () => {
    const stream = mountStream();
    stream.delta(LONG);
    stream.frame();
    stream.delta(' end');

    stream.emit({ type: 'result', subtype: 'success' });

    expect(stream.written()).toBe(`${LONG} end`);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('counts each reply by itself: the next short one is written on every frame again', () => {
    const stream = mountStream();
    stream.delta(LONG);
    stream.frame();
    stream.emit({ type: 'result', subtype: 'success' });

    stream.delta('next ');
    stream.frame();
    stream.delta('reply');
    stream.frame();

    expect(stream.written()).toBe(`${LONG}next reply`);
  });
});
