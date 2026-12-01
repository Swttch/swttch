import { useCallback } from 'react';
import { useOpenInSystemBrowser } from '@/hooks/useOpenInSystemBrowser';
import { OPEN_TUNNEL_EVENT } from './dock/actions';

/**
 * The tunnel item's behaviour, shared by its dock icon and its ⋮ menu row so the
 * two can never drift apart.
 *
 * `activate` handles the plain click; a Cmd/Ctrl-click routes to `openInBrowser`
 * instead. The modal itself is opened via {@link OPEN_TUNNEL_EVENT} rather than
 * local state, because the menu row unmounts as soon as the menu closes.
 */
export function useTunnelAction() {
  // Cmd/Ctrl+click opens the CURRENT session in the system browser, paired.
  const openInBrowser = useOpenInSystemBrowser();

  const activate = useCallback(() => {
    window.dispatchEvent(new CustomEvent(OPEN_TUNNEL_EVENT));
  }, []);

  /**
   * Click handler for both views: Cmd/Ctrl-click opens a browser, else the modal.
   * Without a click (a desktop tab command runs the item) it opens the modal.
   */
  const handleClick = useCallback(
    (e?: { metaKey: boolean; ctrlKey: boolean }) => {
      if (e?.metaKey || e?.ctrlKey) {
        void openInBrowser();
      } else {
        activate();
      }
    },
    [openInBrowser, activate],
  );

  return { activate, openInBrowser, handleClick };
}
