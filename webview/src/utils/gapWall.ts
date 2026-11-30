import { isIOS } from '@/config/environment';
import { rectMetrics } from '@/utils/zoomRects';

/**
 * Keeps the reader from scrolling past the stretch the transcript window holds nothing of (#747).
 *
 * After a jump to a far message the chat holds two stretches with nothing between them, and the pages in between are
 * filled in as the reader comes near (see `nextStep`). A page takes about a second to arrive and be drawn, so a quick
 * scroll gets there first and goes on into the other stretch: seen going down from the first message of a long chat,
 * hundreds of steps were skipped, on a desktop and on a phone. So a scroll stops where the held messages end, with
 * the loading mark in view, and goes on once the next page is in. A move made on purpose (a jump to a send, the
 * button to the bottom) is let through.
 *
 * Not on iOS. A scroll that coasts after a flick can only be stopped there by cutting it off, which on a real iPhone
 * is worse than the stretch it guards against.
 */

/** How long after a move made on purpose the wall stays open: long enough for a smooth scroll to arrive. */
const RELEASE_MS = 1500;
/** The button to the bottom floats just above the composer, over the middle of the chat, where the loading mark is. */
const SCROLL_BUTTON_ROOM = 56;

/** Where the gap is within the content, in the units of `scrollTop`; null with no gap. */
function gapIn(container: HTMLElement): { top: number; height: number } | null {
  const gap = container.querySelector('[data-window-gap]');
  if (!gap) return null;
  const rect = gap.getBoundingClientRect();
  const metrics = rectMetrics();
  return {
    top: container.scrollTop + metrics.toFixed(rect.top - container.getBoundingClientRect().top),
    height: metrics.toFixed(rect.height),
  };
}

/** How much of the chat's height lies under the bar at its top and under the composer at its bottom. */
function coveredIn(container: HTMLElement): { top: number; bottom: number } {
  return {
    top: parseFloat(container.style.paddingTop) || 0,
    bottom: container.querySelector<HTMLElement>('[data-chat-composer]')?.offsetHeight ?? 0,
  };
}

/**
 * Whether the stretch the transcript window holds nothing of is above what is on the screen, so that a page put into it
 * moves what is being read. True as well when it cannot be told.
 */
export function isGapAboveView(): boolean {
  const container = document.querySelector('[data-chat-scroll]');
  const gap = container?.querySelector('[data-window-gap]');
  if (!container || !gap) return true;
  return gap.getBoundingClientRect().bottom <= container.getBoundingClientRect().top;
}

export interface GapWall {
  /** Call on every scroll event. `following` is true while the view is moved for the reader (the follow, a jump). */
  onScroll: (container: HTMLElement, following: boolean) => void;
  /** Call once a change of the held messages is on the screen and the position corrected for it. */
  note: (container: HTMLElement) => void;
  /** The view is about to be moved on purpose: let it go where it is sent. */
  release: () => void;
}

export function createGapWall(): GapWall {
  let last: number | null = null;
  let openUntil = 0;

  return {
    onScroll(container, following) {
      const before = last;
      const top = container.scrollTop;
      last = top;
      if (isIOS() || following || before === null || Date.now() < openUntil) return;
      const gap = gapIn(container);
      if (!gap) return;
      // Coming from above, the mark may come up to the bottom of what can be seen and no further; from below, down to
      // the top of it. The bar at the top and the composer at the bottom lie over the chat, and a mark under them
      // would not be seen.
      const covered = coveredIn(container);
      const fromAbove = gap.top + gap.height - (container.clientHeight - covered.bottom - SCROLL_BUTTON_ROOM);
      const fromBelow = gap.top - covered.top;
      let wall: number | null = null;
      if (before <= fromAbove + 1 && top > fromAbove + 1) wall = fromAbove;
      else if (before >= fromBelow - 1 && top < fromBelow - 1) wall = fromBelow;
      if (wall === null) return;
      container.scrollTop = wall;
      last = container.scrollTop;
    },
    note(container) {
      last = container.scrollTop;
    },
    release() {
      openUntil = Date.now() + RELEASE_MS;
      last = null;
    },
  };
}
