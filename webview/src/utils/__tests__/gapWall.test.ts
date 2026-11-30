import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGapWall, isGapAboveView } from '../gapWall';

const platform = vi.hoisted(() => ({ ios: false }));
vi.mock('@/config/environment', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isIOS: () => platform.ios,
}));

/** A chat 1000px high whose gap mark, 40px high, sits `gapAt` px into the content. */
function chat(scrollTop: number, gapAt: number | null) {
  document.body.innerHTML = `<div data-chat-scroll>${gapAt === null ? '' : '<div data-window-gap></div>'}</div>`;
  const container = document.querySelector<HTMLElement>('[data-chat-scroll]')!;
  let top = scrollTop;
  Object.defineProperty(container, 'scrollTop', { configurable: true, get: () => top, set: (v: number) => { top = v; } });
  Object.defineProperty(container, 'clientHeight', { configurable: true, value: 1000 });
  container.getBoundingClientRect = () => ({ top: 0, bottom: 1000 }) as DOMRect;
  const gap = container.querySelector<HTMLElement>('[data-window-gap]');
  if (gap && gapAt !== null) {
    gap.getBoundingClientRect = () => ({ top: gapAt - top, bottom: gapAt - top + 40, height: 40 }) as DOMRect;
  }
  return container;
}

describe('createGapWall (#747)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    platform.ios = false;
    document.body.innerHTML = '';
  });

  it('never cuts a scroll off on iOS, where it would have to stop a coasting flick', () => {
    platform.ios = true;
    const wall = createGapWall();
    const el = chat(3000, 5000);
    wall.note(el);

    el.scrollTop = 6200;
    wall.onScroll(el, false);

    expect(el.scrollTop).toBe(6200);
    expect(el.style.overflowY).toBe('');
  });

  it('stops a scroll going down where the mark reaches the bottom of the screen', () => {
    const wall = createGapWall();
    const el = chat(3000, 5000);
    wall.note(el);

    el.scrollTop = 6200;
    wall.onScroll(el, false);

    expect(el.scrollTop).toBe(5000 + 40 - (1000 - 56));
  });

  it('holds it there against the next push', () => {
    const wall = createGapWall();
    const el = chat(3000, 5000);
    wall.note(el);
    el.scrollTop = 6200;
    wall.onScroll(el, false);

    el.scrollTop = 4300;
    wall.onScroll(el, false);

    expect(el.scrollTop).toBe(4096);
  });

  it('stops a scroll going up where the mark reaches the top of the screen', () => {
    const wall = createGapWall();
    const el = chat(6500, 5000);
    wall.note(el);

    el.scrollTop = 3800;
    wall.onScroll(el, false);

    expect(el.scrollTop).toBe(5000);
  });

  it('keeps the mark clear of the bar at the top and the composer at the bottom', () => {
    const wall = createGapWall();
    const el = chat(3000, 5000);
    el.style.paddingTop = '50px';
    el.insertAdjacentHTML('beforeend', '<div data-chat-composer></div>');
    Object.defineProperty(el.querySelector('[data-chat-composer]')!, 'offsetHeight', { value: 80 });
    wall.note(el);

    el.scrollTop = 6200;
    wall.onScroll(el, false);
    expect(el.scrollTop).toBe(5040 - (1000 - 80 - 56));

    wall.release();
    vi.advanceTimersByTime(1500);
    el.scrollTop = 6500;
    wall.onScroll(el, false);
    el.scrollTop = 3800;
    wall.onScroll(el, false);
    expect(el.scrollTop).toBe(5000 - 50);
  });

  it('lets the reader scroll freely up to the mark and away from it', () => {
    const wall = createGapWall();
    const el = chat(3000, 5000);
    wall.note(el);

    for (const top of [3500, 4096, 3200, 2000]) {
      el.scrollTop = top;
      wall.onScroll(el, false);
      expect(el.scrollTop).toBe(top);
    }
  });

  it('lets through a reader who is already past it', () => {
    const wall = createGapWall();
    const el = chat(8000, 5000);
    wall.note(el);

    el.scrollTop = 9000;
    wall.onScroll(el, false);

    expect(el.scrollTop).toBe(9000);
  });

  it('lets a move made on purpose through, and stands again afterwards', () => {
    const wall = createGapWall();
    const el = chat(3000, 5000);
    wall.note(el);

    wall.release();
    el.scrollTop = 7000;
    wall.onScroll(el, false);
    expect(el.scrollTop).toBe(7000);

    vi.advanceTimersByTime(1500);
    el.scrollTop = 4000;
    wall.onScroll(el, false);
    expect(el.scrollTop).toBe(5000);
  });

  it('leaves the follow alone', () => {
    const wall = createGapWall();
    const el = chat(3000, 5000);
    wall.note(el);

    el.scrollTop = 7000;
    wall.onScroll(el, true);

    expect(el.scrollTop).toBe(7000);
  });

  it('does nothing once the stretch is filled', () => {
    const wall = createGapWall();
    const el = chat(3000, null);
    wall.note(el);

    el.scrollTop = 7000;
    wall.onScroll(el, false);

    expect(el.scrollTop).toBe(7000);
  });
});

describe('isGapAboveView', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('is true only once the mark has left the screen upwards', () => {
    chat(3000, 5000);
    expect(isGapAboveView()).toBe(false);
    chat(6000, 5000);
    expect(isGapAboveView()).toBe(true);
  });

  it('is true when there is no mark to tell by', () => {
    chat(3000, null);
    expect(isGapAboveView()).toBe(true);
  });
});
