/** Whether the browser can say when a scrolling element changes. Without that, a watcher has to look on every frame. */
export function canWatchScrollBox(): boolean {
  return typeof ResizeObserver !== 'undefined' && typeof MutationObserver !== 'undefined';
}

/**
 * Call `onChange` whenever something may have changed where a scrolling element's view is: its scroll position, its
 * height, or the height of what is in it. It may also call it when nothing did; the caller measures and sees.
 *
 * Returns the function that stops watching.
 */
export function watchScrollBox(el: HTMLElement, onChange: () => void): () => void {
  // The element's own box for the height of the view, its children's boxes for the height of the content: that grows
  // without anything in the document changing when a font arrives or a transition runs.
  const sizes = new ResizeObserver(() => onChange());
  const observeBoxes = () => {
    sizes.observe(el);
    for (const child of Array.from(el.children)) sizes.observe(child);
  };
  // Anything written into the content, which covers what changes the height without resizing a child's box.
  const writes = new MutationObserver((records) => {
    if (records.some((record) => record.target === el && record.type === 'childList')) observeBoxes();
    onChange();
  });

  observeBoxes();
  writes.observe(el, { subtree: true, childList: true, attributes: true, characterData: true });
  el.addEventListener('scroll', onChange, { passive: true });
  // A picture that arrives changes the height without touching the document. `load` does not bubble.
  el.addEventListener('load', onChange, true);

  return () => {
    sizes.disconnect();
    writes.disconnect();
    el.removeEventListener('scroll', onChange);
    el.removeEventListener('load', onChange, true);
  };
}
