/**
 * The follow loop rests while nothing on the screen changes (#768).
 *
 * It used to ask for an animation frame forever, so every chat tab kept the
 * browser producing frames at the display's rate with nothing happening. What
 * the loop does in a frame is covered by useAutoScroll.test.tsx; this file is
 * about when it runs at all, and that resting costs nothing the reader sees.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { installRafQueue, stubScrollBox, type RafQueue } from './scrollTestKit';

vi.mock('@/contexts/SettingsContext', () => ({
  useSettings: () => ({ settings: {} }),
}));

import { useAutoScroll, type UseAutoScroll, type UseAutoScrollOptions } from '../useAutoScroll';

let api: UseAutoScroll;

function Harness(props: UseAutoScrollOptions & { boxKey?: string }) {
  const { boxKey = 'box', ...options } = props;
  api = useAutoScroll(options);
  return (
    <>
      <div key={boxKey} ref={api.scrollRef} onScroll={api.handleScroll} data-testid="box" />
      {api.showScrollButton && <span>Scroll to bottom</span>}
    </>
  );
}

const BASE: UseAutoScrollOptions = {
  resetKey: 's1',
  storageKey: null,
  hasContent: true,
  isStreaming: false,
  rearmKey: null,
};

/** Far longer than the loop waits for something to change before it rests. */
const REST_FRAMES = 120;

describe('useAutoScroll resting while nothing changes (#768)', () => {
  let raf: RafQueue;

  beforeEach(() => {
    localStorage.clear();
    raf = installRafQueue();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function mount(props: Partial<UseAutoScrollOptions> = {}) {
    const utils = render(<Harness {...BASE} {...props} />);
    const box = stubScrollBox(screen.getByTestId('box'), { scrollHeight: 2000, clientHeight: 400 });
    const rerender = (next: Partial<UseAutoScrollOptions> & { boxKey?: string }) =>
      utils.rerender(<Harness {...BASE} {...props} {...next} />);
    return { ...utils, box, rerender };
  }

  /** Mounted, positioned at the bottom, and rested. */
  function mountRested(props: Partial<UseAutoScrollOptions> = {}) {
    const mounted = mount(props);
    raf.flushFrames(REST_FRAMES);
    return mounted;
  }

  it('stops asking for frames once the screen has been still', () => {
    const { box } = mountRested();

    expect(box.el.scrollTop).toBe(1600);
    expect(raf.pending()).toBe(0);
  });

  it('keeps running while a reply is streaming, however still the screen is', () => {
    mountRested({ isStreaming: true });

    expect(raf.pending()).toBe(1);
  });

  it('wakes when a reply starts and rests again after it ends', () => {
    const { rerender } = mountRested();

    rerender({ isStreaming: true });
    expect(raf.pending()).toBe(1);

    rerender({ isStreaming: false });
    raf.flushFrames(REST_FRAMES);
    expect(raf.pending()).toBe(0);
  });

  it('follows content that grows while resting, then rests again', () => {
    const { box } = mountRested();

    box.setScrollHeight(2600);
    raf.flushFrames();
    expect(box.el.scrollTop).toBe(2200);

    raf.flushFrames(REST_FRAMES);
    expect(raf.pending()).toBe(0);
  });

  it('wakes when something inside the box changes, even if no size is reported', async () => {
    const { box } = mountRested();

    await act(async () => {
      box.el.appendChild(document.createElement('p'));
    });

    expect(raf.pending()).toBe(1);
  });

  it('wakes when a picture inside the box finishes loading', async () => {
    const mounted = mount();
    const picture = document.createElement('img');
    await act(async () => {
      mounted.box.el.appendChild(picture);
    });
    raf.flushFrames(REST_FRAMES);
    expect(raf.pending()).toBe(0);

    picture.dispatchEvent(new Event('load'));

    expect(raf.pending()).toBe(1);
  });

  it('shows the button when the reader scrolls away from a resting view', () => {
    const { box } = mountRested();

    box.userScrollTo(600);
    raf.flushFrames();

    expect(screen.queryByText('Scroll to bottom')).not.toBeNull();
  });

  it('glides, rather than jumping, when the button is pressed after a long rest', () => {
    const { box } = mountRested();
    box.userScrollTo(600);
    raf.flushFrames(REST_FRAMES, 1000);
    expect(raf.pending()).toBe(0);

    act(() => api.scrollToBottom());
    raf.flushFrames();

    expect(box.el.scrollTop).toBeGreaterThan(600);
    expect(box.el.scrollTop).toBeLessThan(1600);

    raf.flushFrames(REST_FRAMES);
    expect(box.el.scrollTop).toBe(1600);
    expect(raf.pending()).toBe(0);
  });

  it('holds the view after a jump away is announced to a resting view', () => {
    const { box } = mountRested();
    raf.flushFrames(1, 10_000);

    act(() => api.releaseFollow());
    // The jump has not moved the view yet. It is still within the resume distance, so following comes back at once;
    // the pull must wait all the same.
    box.setScrollHeight(2040);
    raf.flushFrames();

    expect(box.el.scrollTop).toBe(1600);
  });

  it('watches a scrolling element that replaced the one it rested on', () => {
    const { rerender } = mountRested({ repositionOnRemount: true });

    rerender({ boxKey: 'second' });
    const second = stubScrollBox(screen.getByTestId('box'), { scrollHeight: 3000, clientHeight: 400 });
    raf.flushFrames(REST_FRAMES);
    expect(second.el.scrollTop).toBe(2600);

    second.setScrollHeight(3500);
    raf.flushFrames();
    expect(second.el.scrollTop).toBe(3100);
  });

  it('leaves no frame behind when it unmounts', () => {
    const { unmount, box } = mountRested();

    unmount();
    box.setScrollHeight(2600);

    expect(raf.pending()).toBe(0);
  });
});
