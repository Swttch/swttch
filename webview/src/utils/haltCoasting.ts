import { isIOS } from '@/config/environment';

/** How long the app is kept from being dragged after a halt: longer than a flick that began during it lasts. */
const DRAG_OFF_MS = 1000;
let dragTimer: ReturnType<typeof setTimeout> | undefined;
let dragBefore = '';

/**
 * While the chat cannot scroll, a finger that lands on it pans the page instead: the whole app is pulled down and
 * springs back. The page is told not to, past the two frames, because the flick is still going when they end.
 */
function keepThePageStill(): void {
  const page = document.documentElement.style;
  if (dragTimer === undefined) dragBefore = page.overscrollBehavior;
  else clearTimeout(dragTimer);
  page.overscrollBehavior = 'none';
  dragTimer = setTimeout(() => {
    dragTimer = undefined;
    page.overscrollBehavior = dragBefore;
  }, DRAG_OFF_MS);
}

/**
 * Stops a scroll that is coasting on iOS, for as long as it takes to put a page in above the reader (#747).
 *
 * A page added above the reader is made up for by moving the scroll position by the page's height. While the chat is
 * coasting after a flick, WebKit keeps writing the position it is coasting from over that correction, frame after
 * frame, and the reader ends up a whole page further than they went. Seen in the iOS 27 simulator: writing the
 * correction again does not win against it. A box that cannot scroll has nothing to coast, so it is made one for the
 * two frames the change takes to reach the screen, and the corrected position holds.
 *
 * Call right before the change is written to the screen. Does nothing away from iOS.
 */
export function haltCoasting(container: HTMLElement): void {
  if (!isIOS()) return;
  keepThePageStill();
  if (container.style.overflowY === 'hidden') return;
  const before = container.style.overflowY;
  container.style.overflowY = 'hidden';
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      container.style.overflowY = before;
    });
  });
}
