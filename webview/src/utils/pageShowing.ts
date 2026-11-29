/**
 * Whether anyone can see this page.
 *
 * The browser answers with `document.visibilityState`. Inside an IDE that is not always true: on IDE 2024.2 a tab
 * behind another editor tab turns hidden by itself, on 2026.3 it does not (measured: the page stayed visible and
 * kept drawing frames). So the IDE says it too, through the `ide-panel-showing` event and `window.__ccgHostShowing`.
 * Either one saying "not showing" is enough.
 */

const HOST_EVENT = 'ide-panel-showing';

/** Undefined until the host has said anything, which counts as showing. */
function hostSaysHidden(): boolean {
  return (window as unknown as { __ccgHostShowing?: boolean }).__ccgHostShowing === false;
}

export function isPageShowing(): boolean {
  return document.visibilityState !== 'hidden' && !hostSaysHidden();
}

/**
 * Covered by the host while the page believes it is visible: nobody sees it, and the browser, not knowing, goes on
 * drawing it. This is the state in which the page has to hold back by itself. A page the browser calls hidden is not
 * "covered": the browser already stops its frames.
 */
export function isCoveredByHost(): boolean {
  return document.visibilityState !== 'hidden' && hostSaysHidden();
}

/** Call `listener` whenever either answer may have changed. Returns the function that stops listening. */
export function subscribeShowing(listener: () => void): () => void {
  document.addEventListener('visibilitychange', listener);
  window.addEventListener(HOST_EVENT, listener);
  return () => {
    document.removeEventListener('visibilitychange', listener);
    window.removeEventListener(HOST_EVENT, listener);
  };
}
