/** Streamdown's pan/zoom box of a diagram drawn in a reply. The fullscreen one has no minimum height. */
const INLINE_DIAGRAM = '[data-streamdown="mermaid-block"] .min-h-28';

/**
 * Hides a wheel movement from the diagram and hands it to what the diagram sits in.
 *
 * Stopping it alone would hide it from the chat too, which scrolls itself when the "Scroll speed" setting is not 1
 * (useWheelScrollSpeed). So a copy is sent on from the parent, and what the chat answers applies to the original.
 */
function passWheelToChat(event: WheelEvent): void {
  // A trackpad pinch arrives as Ctrl + wheel: that is a request to zoom, not a scroll that crosses the diagram.
  if (event.ctrlKey || event.metaKey) return;
  const parent = (event.currentTarget as HTMLElement).parentElement;
  if (!parent) return;

  event.stopPropagation();
  const isUntouched = parent.dispatchEvent(new WheelEvent('wheel', event));
  if (!isUntouched) event.preventDefault();
}

function wireDiagramUnderPointer({ target }: WheelEvent): void {
  if (!(target instanceof Element)) return;
  // Adding the same listener twice does nothing, so a diagram needs no "already wired" mark.
  target
    .closest<HTMLElement>(INLINE_DIAGRAM)
    ?.addEventListener('wheel', passWheelToChat, { capture: true, passive: false });
}

/**
 * Makes the wheel scroll the chat over a diagram instead of zooming the diagram.
 *
 * Streamdown zooms on every wheel movement and has no option to turn that off: `panZoom` only hides the buttons.
 *
 * A diagram is wired when the wheel first reaches it, in time for that same movement. The listener that can cancel
 * a scroll has to sit on the diagram: on the document it would slow down all scrolling (issue #267), so the one
 * there is passive. Calling this more than once is harmless.
 */
export function keepWheelScrollingOverDiagrams(): void {
  document.addEventListener('wheel', wireDiagramUnderPointer, { capture: true, passive: true });
}
