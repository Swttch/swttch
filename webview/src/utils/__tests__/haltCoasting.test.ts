import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { haltCoasting } from '../haltCoasting';
import { isIOS } from '@/config/environment';

vi.mock('@/config/environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/config/environment')>()),
  isIOS: vi.fn(() => true),
}));

describe('haltCoasting (#747)', () => {
  let frames: FrameRequestCallback[] = [];
  /** Runs what asked for the next frame; what asks again from there waits for the one after. */
  const frame = () => {
    const due = frames;
    frames = [];
    due.forEach((run) => run(0));
  };

  beforeEach(() => {
    frames = [];
    document.documentElement.style.overscrollBehavior = '';
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run));
    vi.mocked(isIOS).mockReturnValue(true);
  });
  afterEach(() => {
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const page = () => document.documentElement.style.overscrollBehavior;

  // A finger that lands while the chat cannot scroll drags the whole app down instead, and it springs back.
  it('keeps the app from being dragged until a flick that began meanwhile is over', () => {
    const before = page();

    haltCoasting(document.createElement('div'));
    expect(page()).toBe('none');
    frame();
    frame();
    vi.advanceTimersByTime(999);
    expect(page()).toBe('none');
    vi.advanceTimersByTime(1);

    expect(page()).toBe(before);
  });

  it('counts that time from the latest halt, and gives back what the page had before the first', () => {
    document.documentElement.style.overscrollBehavior = 'contain';
    const container = document.createElement('div');

    haltCoasting(container);
    frame();
    frame();
    vi.advanceTimersByTime(600);
    haltCoasting(container);
    vi.advanceTimersByTime(600);
    expect(page()).toBe('none');
    vi.advanceTimersByTime(400);

    expect(page()).toBe('contain');
  });

  it('makes the chat unscrollable for two frames, then gives it back as it was', () => {
    const container = document.createElement('div');

    haltCoasting(container);
    expect(container.style.overflowY).toBe('hidden');
    frame();
    expect(container.style.overflowY).toBe('hidden');
    frame();
    expect(container.style.overflowY).toBe('');
  });

  it('keeps a value the element set for itself', () => {
    const container = document.createElement('div');
    container.style.overflowY = 'scroll';

    haltCoasting(container);
    frame();
    frame();

    expect(container.style.overflowY).toBe('scroll');
  });

  it('is not left unscrollable when a second page arrives before the first halt ends', () => {
    const container = document.createElement('div');

    haltCoasting(container);
    haltCoasting(container);
    frame();
    frame();

    expect(container.style.overflowY).toBe('');
    expect(frames).toHaveLength(0);
  });

  it('does nothing away from iOS', () => {
    vi.mocked(isIOS).mockReturnValue(false);
    const container = document.createElement('div');

    haltCoasting(container);

    expect(container.style.overflowY).toBe('');
    expect(frames).toHaveLength(0);
    expect(page()).toBe('');
  });
});
