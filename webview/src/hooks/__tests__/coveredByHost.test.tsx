/**
 * A chat tab the IDE has covered while the page still believes it is visible (#768).
 *
 * On IDE 2026.3 a tab behind another editor tab keeps `document.visibilityState` at `visible`, so the browser goes
 * on drawing every frame of a reply nobody can see. The IDE says so itself (`ide-panel-showing`), and while it does,
 * the page does the least it can: text is written once a second, the view jumps instead of gliding, and nothing
 * animates. A page the browser itself calls hidden is left as it was.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, renderHook, screen } from '@testing-library/react';
import { installRafQueue, stubScrollBox, type RafQueue } from './scrollTestKit';

vi.mock('@/contexts/SettingsContext', () => ({
  useSettings: () => ({ settings: {} }),
}));

import { isCoveredByHost, isPageShowing } from '@/utils/pageShowing';
import { useCoveredPageMark } from '../useCoveredPageMark';
import { useAutoScroll, type UseAutoScroll, type UseAutoScrollOptions } from '../useAutoScroll';
import { useChatStream, COVERED_FLUSH_MS } from '../useChatStream';
import { useAnimatedThinkingTokens } from '../useAnimatedThinkingTokens';
import { WorkingMark } from '@/pages/ChatPage/transcript/WorkingMark';
import { useScramble } from '@/pages/ChatPage/StreamingIndicator/useScramble';
import { StreamingIndicator } from '@/pages/ChatPage/StreamingIndicator';
import { getTextContent } from '../../types';
import { MessageType } from '@/shared';

type HostWindow = Window & { __ccgHostShowing?: boolean };

/** What the IDE does when its component is shown or hidden. */
function hostSays(showing: boolean) {
  act(() => {
    (window as HostWindow).__ccgHostShowing = showing;
    window.dispatchEvent(new CustomEvent('ide-panel-showing', { detail: { showing } }));
  });
}

function browserSaysHidden(hidden: boolean) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
}

afterEach(() => {
  delete (window as HostWindow).__ccgHostShowing;
  browserSaysHidden(false);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('whether the page is on screen', () => {
  it('is showing until anyone says otherwise', () => {
    expect(isPageShowing()).toBe(true);
    expect(isCoveredByHost()).toBe(false);
  });

  it('is covered when the host says hidden and the browser says visible', () => {
    hostSays(false);

    expect(isPageShowing()).toBe(false);
    expect(isCoveredByHost()).toBe(true);
  });

  it('is not "covered" when the browser knows it is hidden: the browser stops drawing it by itself', () => {
    hostSays(false);
    browserSaysHidden(true);

    expect(isPageShowing()).toBe(false);
    expect(isCoveredByHost()).toBe(false);
  });

  it('marks the document while covered, so that its animations can be paused', () => {
    const { unmount } = renderHook(() => useCoveredPageMark());
    expect(document.documentElement.hasAttribute('data-ccg-covered')).toBe(false);

    hostSays(false);
    expect(document.documentElement.hasAttribute('data-ccg-covered')).toBe(true);

    hostSays(true);
    expect(document.documentElement.hasAttribute('data-ccg-covered')).toBe(false);

    hostSays(false);
    unmount();
    expect(document.documentElement.hasAttribute('data-ccg-covered')).toBe(false);
  });
});

describe('the follow of a covered chat', () => {
  let raf: RafQueue;
  let api: UseAutoScroll;

  beforeEach(() => {
    localStorage.clear();
    raf = installRafQueue();
  });

  function Harness(props: UseAutoScrollOptions) {
    api = useAutoScroll(props);
    return <div ref={api.scrollRef} data-testid="box" />;
  }

  const STREAMING: UseAutoScrollOptions = { resetKey: 's1', storageKey: null, hasContent: true, isStreaming: true, rearmKey: null };

  function mountFollowing() {
    render(<Harness {...STREAMING} />);
    const box = stubScrollBox(screen.getByTestId('box'), { scrollHeight: 2000, clientHeight: 400 });
    raf.flushFrames(5);
    return box;
  }

  it('asks for no more frames while covered, though a reply is streaming', () => {
    mountFollowing();

    hostSays(false);
    raf.flushFrames(3);

    expect(raf.pending()).toBe(0);
  });

  it('still keeps to the bottom, in one frame and without gliding', () => {
    const box = mountFollowing();
    hostSays(false);
    raf.flushFrames(3);

    box.setScrollHeight(2600);
    raf.flushFrames();

    expect(box.el.scrollTop).toBe(2200);
    expect(raf.pending()).toBe(0);
  });

  it('finishes a glide at once when it is covered', () => {
    const box = mountFollowing();
    box.setScrollHeight(3000);
    raf.flushFrames();
    expect(box.el.scrollTop).toBeLessThan(2600);

    hostSays(false);
    raf.flushFrames();

    expect(box.el.scrollTop).toBe(2600);
  });

  it('runs every frame again as soon as it is shown', () => {
    mountFollowing();
    hostSays(false);
    raf.flushFrames(3);

    hostSays(true);
    raf.flushFrames(3);

    expect(raf.pending()).toBe(1);
  });
});

describe('a reply arriving in a covered chat', () => {
  let raf: RafQueue;

  beforeEach(() => {
    raf = installRafQueue();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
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
    const written = () => hook.result.current.messages.map((message) => getTextContent(message)).join('');
    return { ...hook, emit, delta, written };
  }

  it('writes the text once a second instead of on every frame', () => {
    const stream = mountStream();
    hostSays(false);

    stream.delta('Hello');
    stream.delta(' world');
    raf.flushFrames(3);
    expect(stream.written()).toBe('');

    act(() => { vi.advanceTimersByTime(COVERED_FLUSH_MS - 1); });
    expect(stream.written()).toBe('');

    act(() => { vi.advanceTimersByTime(1); });
    expect(stream.written()).toBe('Hello world');
  });

  it('writes what is waiting as soon as it is shown', () => {
    const stream = mountStream();
    hostSays(false);
    stream.delta('Hello');

    hostSays(true);

    expect(stream.written()).toBe('Hello');
  });

  it('goes back to writing on the next frame once shown', () => {
    const stream = mountStream();
    hostSays(false);
    stream.delta('Hello');
    hostSays(true);

    stream.delta(' again');
    act(() => { raf.flushFrames(); });

    expect(stream.written()).toBe('Hello again');
  });

  it('loses nothing when the reply ends while covered', () => {
    const stream = mountStream();
    hostSays(false);
    stream.delta('The end');

    stream.emit({ type: 'result', subtype: 'success' });

    expect(stream.written()).toBe('The end');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('leaves no timer behind when it unmounts', () => {
    const stream = mountStream();
    hostSays(false);
    stream.delta('Hello');

    stream.unmount();

    expect(vi.getTimerCount()).toBe(0);
  });

  it('still writes on a frame in a page the browser itself calls hidden', () => {
    const stream = mountStream();
    hostSays(false);
    browserSaysHidden(true);

    stream.delta('Hello');
    act(() => { raf.flushFrames(); });

    expect(stream.written()).toBe('Hello');
  });
});

describe('the working mark of a covered chat', () => {
  it('does not animate until it is shown', () => {
    const raf = installRafQueue();
    hostSays(false);

    render(<WorkingMark />);
    expect(raf.pending()).toBe(0);

    hostSays(true);
    expect(raf.pending()).toBe(1);

    hostSays(false);
    expect(raf.pending()).toBe(0);
  });
});

describe('the other things that move while a reply is written', () => {
  it('shows a new word at once instead of settling its letters', () => {
    const raf = installRafQueue();
    hostSays(false);

    const { result, rerender } = renderHook(({ word }) => useScramble(word), { initialProps: { word: 'Thinking' } });
    rerender({ word: 'Pondering' });

    expect(result.current).toBe('Pondering');
    expect(raf.pending()).toBe(0);
  });

  it('does not count the thinking tokens up on a timer until it is shown', () => {
    vi.useFakeTimers();
    hostSays(false);

    renderHook(() => useAnimatedThinkingTokens(500));
    expect(vi.getTimerCount()).toBe(0);

    hostSays(true);
    expect(vi.getTimerCount()).toBe(1);
  });

  it('does not turn the indicator icon until it is shown', () => {
    vi.useFakeTimers();
    installRafQueue();
    hostSays(false);

    const { unmount } = render(<StreamingIndicator />);
    // What is left is the one-off timer that picks the next word.
    expect(vi.getTimerCount()).toBe(1);

    hostSays(true);
    expect(vi.getTimerCount()).toBe(2);
    unmount();
  });
});
