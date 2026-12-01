import { useCallback } from 'react';
import { useBridge } from '@/hooks';
import { getAdapter } from '@/adapters';
import { MessageType } from '@/shared';

/** A page of this app, as the router names it. */
export interface BrowserTarget {
  pathname: string;
  search: string;
}

/**
 * Opens a page of this app in the system browser: the one on screen, or [target].
 *
 * The browser is a separate storage partition from JCEF, so it cannot reuse the
 * JCEF auth token — request a fresh single-use pairing code and carry it in the
 * URL (`?pair=`, never the token). The browser redeems it at POST /pair for its
 * own token; from then on that browser reuses its own stored token.
 *
 * panelId is intentionally NOT touched here: resolvePanelId already gives every
 * browser tab a unique in-memory id no matter how it was opened — that is an
 * independent concern from the #204 pairing flow.
 */
export function useOpenInSystemBrowser() {
  const { send } = useBridge();

  return useCallback(
    async (target?: BrowserTarget) => {
      const url = new URL(window.location.href);
      if (target) {
        url.pathname = target.pathname;
        url.search = target.search;
      }
      try {
        const res = await send(MessageType.ISSUE_LOCAL_PAIRING, {});
        const p = res.payload ?? res;
        if (p.status === 'ok' && typeof p.code === 'string') {
          url.searchParams.set('pair', p.code);
        }
      } catch {
        // Fall back to opening without a code; the browser surfaces its own
        // disconnected state rather than failing silently here.
      }
      await getAdapter().openUrl(url.toString());
    },
    [send],
  );
}
