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
 * So on iOS those changes wait until scrolling has stopped: no finger on the chat, the browser has sent `scrollend`
 * for the last scroll, and no scroll event for QUIET_MS. What goes in below the user needs no correction and does not
 * wait: held back, it would let them scroll over the stretch it fills. On other devices nothing waits.
 *
 * Why `scrollend`: a finger that stops a coasting scroll is not reported to the page on iOS (no `touchstart`, no
 * `pointerdown`; WebKit bug 191218), so a quiet time alone opened the gate under that resting finger, and the page that
 * went in then jumped. iOS sends `scrollend` when the coasting runs out by itself, when such a finger has rested still
 * for about a second, or when it is lifted after moving. Measured on iOS 27.
 */
const QUIET_MS = 150;
/** If `scrollend` never comes, the gate opens anyway this long after the last scroll event, so it cannot stay shut. */
const SCROLLEND_MAX_WAIT_MS = 2500;
/**
 * Safari sends `scrollend` from 26.2 on. Before that it would never come, and every scroll would wait the whole
 * SCROLLEND_MAX_WAIT_MS: there only QUIET_MS is waited, and a finger resting after it stopped a coasting scroll can
 * still see a jump.
 */
const HAS_SCROLLEND = 'onscrollend' in window;

/** The fingers that touched the chat and have not been lifted yet, by their identifier. */
const fingers = new Set<number>();
let lastScrollAt = 0;
/** Pages that arrived and wait to be shown, and what has to follow them, in the order they were queued. */
let held: Array<() => void> = [];
/** What asked to be called once scrolling stops. */
const quietCalls = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;

/** True from a scroll event until the browser sends `scrollend`. */
let awaitingScrollEnd = false;
/**
 * Whether the last scroll event was at the top or bottom edge. Coasting into an edge ends with a bounce, after which
 * iOS does not always send `scrollend`; the edge stopped it, not a finger, so `scrollend` is not waited for there. It
 * is also where the next page loads, which should not be kept waiting.
 */
let lastScrollAtEdge = false;

/** How long after the last scroll event the gate stays closed (when no finger is on the chat). */
function closedFor(): number {
  return HAS_SCROLLEND && awaitingScrollEnd && !lastScrollAtEdge ? SCROLLEND_MAX_WAIT_MS : QUIET_MS;
}

/**
 * True while the user is scrolling on iOS: a finger is on the chat, the last scroll has not ended yet, or it scrolled
 * less than the quiet time ago.
 */
export function scrollGateBusy(): boolean {
  return isIOS() && (fingers.size > 0 || Date.now() - lastScrollAt < closedFor());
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
  const wait = fingers.size > 0 ? QUIET_MS : Math.max(0, closedFor() - (Date.now() - lastScrollAt)) + 10;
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

/** Call on every scroll event of the chat, with its `scrollTop` and the largest `scrollTop` it can have. */
export function noteScroll(top: number, maxTop: number): void {
  // Within a few px of an edge counts as at it.
  lastScrollAtEdge = top <= 2 || top >= maxTop - 2;
  awaitingScrollEnd = true;
  lastScrollAt = Date.now();
  // What waits may be on the long timer, set while the reader was away from the edge: at it, no `scrollend` is waited for.
  if (lastScrollAtEdge) lookAgainNow();
}

/** Sets the timer anew, for when the gate may open sooner than the timer that is set was meant for. */
function lookAgainNow(): void {
  if (timer === null) return;
  clearTimeout(timer);
  timer = null;
  flushWhenQuiet();
}

/** The browser says the scroll is over: what waits only for that need not wait any longer. */
function noteScrollEnd(): void {
  if (!awaitingScrollEnd) return;
  awaitingScrollEnd = false;
  lookAgainNow();
}

/**
 * Keep track of the fingers on the chat, so page changes can wait until the last one is lifted, and of the chat's
 * `scrollend`. Lifting counts as a scroll, so the coasting that may follow is waited out too. Returns what stops the
 * watching.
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
  element.addEventListener('scrollend', noteScrollEnd);
  return () => {
    element.removeEventListener('touchstart', down);
    element.removeEventListener('scrollend', noteScrollEnd);
    stopListeningToTargets();
    if (fingers.size > 0) {
      fingers.clear();
      lastScrollAt = Date.now();
    }
  };
}
