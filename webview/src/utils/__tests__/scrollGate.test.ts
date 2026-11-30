import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({ ios: true }));
vi.mock('@/config/environment', () => ({ isIOS: () => env.ios }));

type Gate = typeof import('../scrollGate');

/** A fresh copy of the module: its state (fingers, last scroll, queue) is module-wide. */
async function loadGate(): Promise<Gate> {
  vi.resetModules();
  return import('../scrollGate');
}

/** A touch event as the page gets it: jsdom builds no touch lists of its own. */
function touch(target: EventTarget, type: string, changed: number[], all: number[]): void {
  const event = new Event(type, { bubbles: true });
  const list = (ids: number[]) => ids.map((identifier) => ({ identifier, target }));
  Object.defineProperty(event, 'changedTouches', { value: list(changed) });
  Object.defineProperty(event, 'touches', { value: list(all) });
  target.dispatchEvent(event);
}

/** A scroll at the top of the chat: there the gate does not wait for `scrollend`, only for QUIET_MS of quiet. */
function scrollAtTop(gate: Gate): void {
  gate.noteScroll(0, 1000);
}

/** A chat with one message in it, watched for touches. */
function chat(gate: Gate) {
  const container = document.createElement('div');
  const message = document.createElement('p');
  container.append(message);
  document.body.append(container);
  const stop = gate.watchTouches(container);
  return { container, message, stop };
}

describe('scrollGate', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    env.ios = true;
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('runs at once on iOS when nothing is being scrolled', async () => {
    const gate = await loadGate();
    const fn = vi.fn();

    gate.whenScrollQuiet(fn);

    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('waits until 150ms after the last scroll, and a scroll meanwhile pushes it further', async () => {
    const gate = await loadGate();
    const fn = vi.fn();

    scrollAtTop(gate);
    gate.whenScrollQuiet(fn);
    vi.advanceTimersByTime(100);
    scrollAtTop(gate);
    vi.advanceTimersByTime(100);
    expect(fn).not.toHaveBeenCalled();

    vi.advanceTimersByTime(100);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('waits for scrollend after a scroll away from the edges, however long the quiet', async () => {
    const gate = await loadGate();
    const { container } = chat(gate);
    const fn = vi.fn();

    // A finger the page is not told about stopped the coasting and rests on the chat: no scroll events come.
    gate.noteScroll(500, 1000);
    gate.whenScrollQuiet(fn);
    vi.advanceTimersByTime(1000);
    expect(fn).not.toHaveBeenCalled();

    container.dispatchEvent(new Event('scrollend'));
    vi.advanceTimersByTime(20);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('still waits for the quiet time when scrollend comes right after the last scroll', async () => {
    const gate = await loadGate();
    const { container } = chat(gate);
    const fn = vi.fn();

    gate.noteScroll(500, 1000);
    gate.whenScrollQuiet(fn);
    container.dispatchEvent(new Event('scrollend'));
    vi.advanceTimersByTime(100);
    expect(fn).not.toHaveBeenCalled();

    vi.advanceTimersByTime(100);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('closes again on the next scroll after a scrollend', async () => {
    const gate = await loadGate();
    const { container } = chat(gate);

    gate.noteScroll(500, 1000);
    container.dispatchEvent(new Event('scrollend'));
    vi.advanceTimersByTime(200);
    expect(gate.scrollGateBusy()).toBe(false);

    gate.noteScroll(400, 1000);
    vi.advanceTimersByTime(1000);
    expect(gate.scrollGateBusy()).toBe(true);
  });

  it('opens 2500ms after the last scroll when scrollend never comes', async () => {
    const gate = await loadGate();
    chat(gate);
    const fn = vi.fn();

    gate.noteScroll(500, 1000);
    gate.whenScrollQuiet(fn);
    vi.advanceTimersByTime(2400);
    expect(fn).not.toHaveBeenCalled();

    vi.advanceTimersByTime(200);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('stops waiting for scrollend once the reader reaches an edge, for a page held away from it', async () => {
    const gate = await loadGate();
    chat(gate);
    const fn = vi.fn();

    // A page arrives in the middle of the conversation: it waits for scrollend.
    gate.noteScroll(500, 1000);
    gate.whenScrollQuiet(fn);
    vi.advanceTimersByTime(100);
    // The coasting reaches the top, and no scrollend comes.
    gate.noteScroll(0, 1000);
    vi.advanceTimersByTime(200);

    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('only waits the quiet time where the browser has no scrollend', async () => {
    // Safari before 26.2: find where `onscrollend` is defined and take it away while the module loads.
    let owner: object | null = window;
    while (owner && !Object.prototype.hasOwnProperty.call(owner, 'onscrollend')) owner = Object.getPrototypeOf(owner);
    if (!owner) throw new Error('onscrollend not found');
    const descriptor = Object.getOwnPropertyDescriptor(owner, 'onscrollend')!;
    delete (owner as Record<string, unknown>).onscrollend;
    try {
      const gate = await loadGate();
      const fn = vi.fn();

      gate.noteScroll(500, 1000);
      gate.whenScrollQuiet(fn);
      vi.advanceTimersByTime(200);

      expect(fn).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(owner, 'onscrollend', descriptor);
    }
  });

  it('does not wait for scrollend at the top or the bottom edge', async () => {
    const gate = await loadGate();
    chat(gate);

    gate.noteScroll(1, 1000);
    vi.advanceTimersByTime(200);
    expect(gate.scrollGateBusy()).toBe(false);

    gate.noteScroll(999, 1000);
    vi.advanceTimersByTime(200);
    expect(gate.scrollGateBusy()).toBe(false);
  });

  it('waits while a finger is on the chat, and for the quiet time after it lifts', async () => {
    const gate = await loadGate();
    const { message } = chat(gate);
    const fn = vi.fn();

    touch(message, 'touchstart', [1], [1]);
    gate.whenScrollQuiet(fn);
    vi.advanceTimersByTime(1000);
    expect(fn).not.toHaveBeenCalled();

    touch(message, 'touchend', [1], []);
    vi.advanceTimersByTime(100);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('sees the finger lift even when what it touched was drawn anew meanwhile', async () => {
    const gate = await loadGate();
    const { message } = chat(gate);

    touch(message, 'touchstart', [1], [1]);
    // A streaming reply replaces the element: the end of the touch still goes to it, and no longer reaches the chat.
    message.remove();
    touch(message, 'touchend', [1], []);
    vi.advanceTimersByTime(300);

    expect(gate.scrollGateBusy()).toBe(false);
  });

  it('is not held by a finger that rests somewhere else on the screen', async () => {
    const gate = await loadGate();
    const { message } = chat(gate);

    touch(message, 'touchstart', [2], [1, 2]);
    touch(message, 'touchend', [2], [1]);
    vi.advanceTimersByTime(300);

    expect(gate.scrollGateBusy()).toBe(false);
  });

  it('forgets a finger whose end it never heard of at the next touch', async () => {
    const gate = await loadGate();
    const { message } = chat(gate);

    touch(message, 'touchstart', [1], [1]);
    touch(message, 'touchstart', [2], [2]);
    touch(message, 'touchend', [2], []);
    vi.advanceTimersByTime(300);

    expect(gate.scrollGateBusy()).toBe(false);
  });

  it('stays busy until the last finger on the chat is lifted', async () => {
    const gate = await loadGate();
    const { message } = chat(gate);

    touch(message, 'touchstart', [1], [1]);
    touch(message, 'touchstart', [2], [1, 2]);
    touch(message, 'touchend', [1], [2]);
    vi.advanceTimersByTime(300);
    expect(gate.scrollGateBusy()).toBe(true);

    touch(message, 'touchcancel', [2], []);
    vi.advanceTimersByTime(300);
    expect(gate.scrollGateBusy()).toBe(false);
  });

  it('lets go of the fingers when the chat stops being watched', async () => {
    const gate = await loadGate();
    const { message, stop } = chat(gate);

    touch(message, 'touchstart', [1], [1]);
    stop();
    vi.advanceTimersByTime(300);

    expect(gate.scrollGateBusy()).toBe(false);
  });

  it('runs what waits in the order it was queued, and queues behind it even once quiet', async () => {
    const gate = await loadGate();
    const order: string[] = [];

    scrollAtTop(gate);
    gate.whenScrollQuiet(() => order.push('page'));
    gate.afterHeldPages(() => order.push('loading done'));
    vi.advanceTimersByTime(150);
    // Quiet by now, but the queue has not been run yet: what comes now goes behind it.
    gate.whenScrollQuiet(() => order.push('next'));
    vi.advanceTimersByTime(100);

    expect(order).toEqual(['page', 'loading done', 'next']);
  });

  it('runs what follows the held pages at once when no page is held, scrolling or not', async () => {
    const gate = await loadGate();
    const fn = vi.fn();

    scrollAtTop(gate);
    gate.afterHeldPages(fn);

    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('calls back once when scrolling stops, however often it was asked, without holding anything else', async () => {
    const gate = await loadGate();
    const quiet = vi.fn();
    const after = vi.fn();

    scrollAtTop(gate);
    gate.onScrollQuiet(quiet);
    gate.onScrollQuiet(quiet);
    gate.afterHeldPages(after);
    expect(after).toHaveBeenCalledTimes(1);
    expect(quiet).not.toHaveBeenCalled();

    vi.advanceTimersByTime(300);
    expect(quiet).toHaveBeenCalledTimes(1);
  });

  it('applies the held pages at once when asked to, as a jump to a message does', async () => {
    const gate = await loadGate();
    const fn = vi.fn();

    scrollAtTop(gate);
    gate.whenScrollQuiet(fn);
    gate.flushHeldPages();

    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(300);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('runs the rest when one of them fails', async () => {
    const gate = await loadGate();
    const failure = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fn = vi.fn();

    scrollAtTop(gate);
    gate.whenScrollQuiet(() => {
      throw new Error('broken page');
    });
    gate.afterHeldPages(fn);
    vi.advanceTimersByTime(300);

    expect(fn).toHaveBeenCalledTimes(1);
    expect(failure).toHaveBeenCalled();
    failure.mockRestore();
  });

  it('never waits off iOS', async () => {
    env.ios = false;
    const gate = await loadGate();
    const { message } = chat(gate);
    const fn = vi.fn();

    touch(message, 'touchstart', [1], [1]);
    scrollAtTop(gate);
    gate.whenScrollQuiet(fn);

    expect(gate.scrollGateBusy()).toBe(false);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
