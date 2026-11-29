import { isIOS } from '@/config/environment';

/**
 * Postpones the transcript page changes that move what is being read while the user is scrolling on iOS (#747).
 *
 * When the transcript window adds a page above the user or drops one, the scroll position is corrected by the height
 * that was added or removed (by `useScrollAnchor` or by the browser's own scroll anchoring), so the content being read
 * stays in place. On iOS that correction does not always stick: while a finger is on the screen, while the page is
 * still coasting after a flick, and for a short moment afterwards, the scroll position can go back to what it was, and
 * the content jumps by the height of the page (often thousands of pixels). Measured on iOS 27: `scrollTop` jumped back
 * by the whole correction 15 to 420 ms after it was made, with nothing else on the page changing. WebKit bug 310358
 * describes the part of it that happens under a finger.
 *
 * So on iOS those changes wait until scrolling has stopped: no finger on the chat and no scroll event for QUIET_MS.
 * What goes in below the user needs no correction and does not wait: held back, it would let them scroll over the
 * stretch it fills. On other devices nothing waits.
 */
const QUIET_MS = 150;

/** The fingers that touched the chat and have not been lifted yet, by their identifier. */
const fingers = new Set<number>();
let lastScrollAt = 0;
/** Pages that arrived and wait to be shown, and what has to follow them, in the order they were queued. */
let held: Array<() => void> = [];
/** What asked to be called once scrolling stops. */
const quietCalls = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;

/** True while the user is scrolling on iOS: a finger is on the chat, or it scrolled less than QUIET_MS ago. */
export function scrollGateBusy(): boolean {
  return isIOS() && (fingers.size > 0 || Date.now() - lastScrollAt < QUIET_MS);
}

/** One of them failing must not keep the rest from running: the end of a loading is among them. */
function run(calls: Array<() => void>): void {
  for (const call of calls) {
    try {
      call();
    } catch (error) {
      console.error('[scrollGate] A postponed change failed:', error);
    }
  }
}

/** Show the pages that wait, now. For a move the user asked for, which must not wait for them to stop scrolling. */
export function flushHeldPages(): void {
  const pages = held;
  held = [];
  run(pages);
}

function flushWhenQuiet(): void {
  if (timer !== null) return;
  const wait = fingers.size > 0 ? QUIET_MS : Math.max(0, QUIET_MS - (Date.now() - lastScrollAt)) + 10;
  timer = setTimeout(() => {
    timer = null;
    if (scrollGateBusy()) {
      flushWhenQuiet();
      return;
    }
    flushHeldPages();
    const calls = [...quietCalls];
    quietCalls.clear();
    run(calls);
  }, wait);
}

/**
 * Runs `fn` right away if scrolling has stopped and nothing else is waiting. Otherwise it is queued and runs, after
 * everything queued before it, once scrolling has stopped.
 */
export function whenScrollQuiet(fn: () => void): void {
  if (held.length === 0 && !scrollGateBusy()) {
    fn();
    return;
  }
  held.push(fn);
  flushWhenQuiet();
}

/** Runs `fn` after the pages that wait have been shown: right away when none does, even in the middle of a scroll. */
export function afterHeldPages(fn: () => void): void {
  if (held.length === 0) {
    fn();
    return;
  }
  held.push(fn);
}

/** Calls `fn` once scrolling stops, once however often it is asked for. It holds nothing else back. */
export function onScrollQuiet(fn: () => void): void {
  quietCalls.add(fn);
  flushWhenQuiet();
}

/** Call on every scroll event of the chat. */
export function noteScroll(): void {
  lastScrollAt = Date.now();
}

/**
 * Keep track of the fingers on the chat, so page changes can wait until the last one is lifted. Lifting counts as a
 * scroll, so the coasting that may follow is waited out too. Returns what stops the watching.
 *
 * The end of a touch is listened for on the element the finger came down on, not on the chat: a streaming reply can
 * draw that element anew while the finger is on it, and its events then no longer reach the chat. A finger resting
 * anywhere else on the screen is not the chat's and is not waited for.
 */
export function watchTouches(element: HTMLElement): () => void {
  const targets = new Set<EventTarget>();

  const stopListeningToTargets = () => {
    for (const target of targets) {
      target.removeEventListener('touchend', lift);
      target.removeEventListener('touchcancel', lift);
    }
    targets.clear();
  };

  function lift(event: Event): void {
    let lifted = false;
    for (const touch of Array.from((event as TouchEvent).changedTouches)) {
      if (fingers.delete(touch.identifier)) lifted = true;
    }
    if (!lifted || fingers.size > 0) return;
    lastScrollAt = Date.now();
    stopListeningToTargets();
  }

  const down = (event: Event) => {
    const { changedTouches, touches } = event as TouchEvent;
    // A finger that is not on the screen any more was lifted without this page hearing of it.
    const onScreen = new Set(Array.from(touches, (touch) => touch.identifier));
    for (const identifier of fingers) if (!onScreen.has(identifier)) fingers.delete(identifier);
    for (const touch of Array.from(changedTouches)) {
      fingers.add(touch.identifier);
      targets.add(touch.target);
      touch.target.addEventListener('touchend', lift, { passive: true });
      touch.target.addEventListener('touchcancel', lift, { passive: true });
    }
  };

  element.addEventListener('touchstart', down, { passive: true });
  return () => {
    element.removeEventListener('touchstart', down);
    stopListeningToTargets();
    if (fingers.size > 0) {
      fingers.clear();
      lastScrollAt = Date.now();
    }
  };
}

/**
 * Whether the stretch the transcript window holds nothing of is above what is on the screen, so that a page put into it
 * moves what is being read. True as well when it cannot be told, so that the page waits.
 */
export function isGapAboveView(): boolean {
  const container = document.querySelector('[data-chat-scroll]');
  const gap = container?.querySelector('[data-window-gap]');
  if (!container || !gap) return true;
  return gap.getBoundingClientRect().bottom <= container.getBoundingClientRect().top;
}
