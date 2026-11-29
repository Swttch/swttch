import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { getBridge } from '@/api/bridge/Bridge';
import { useWorkingDirOrNull } from '@/contexts/WorkingDirContext';
import { parseSessionIdFromPath } from '@/router/routes';
import { MessageType } from '@/shared';

/**
 * Tell the backend that the user is on this chat screen (#777).
 *
 * A change of a default applies to "the current page" at once. The change is usually made on the settings screen, so
 * the current page is the chat screen the user was on just before it. A chat screen says so whenever it gains focus; a
 * settings tab, a diff or a run page says nothing, which leaves the last chat screen standing. Settings opened over a
 * chat are still that chat: its address is the one behind the overlay.
 *
 * Fired by the same signals as the panel focus report (see usePanelFocusReporter), and likewise not answered.
 */
export function useReportCurrentChat(): void {
  const location = useLocation();
  const pathname: string = location.state?.backgroundLocation?.pathname ?? location.pathname;
  const isChat = pathname.startsWith('/sessions/');
  const sessionId = isChat ? parseSessionIdFromPath(pathname) : null;
  const workingDir = useWorkingDirOrNull()?.workingDirectory ?? undefined;

  useEffect(() => {
    if (!isChat) return;
    const bridge = getBridge();
    const report = () => {
      try {
        bridge.sendRaw({
          type: MessageType.SET_CURRENT_CHAT,
          payload: { sessionId, workingDir },
          timestamp: Date.now(),
        });
      } catch {
        // Not connected yet: the connection report below, or the next focus, says it.
      }
    };

    window.addEventListener('focus', report);
    document.addEventListener('focusin', report);
    document.addEventListener('pointerdown', report);
    const unsubscribe = bridge.onConnectionChange((connected) => {
      if (connected && document.hasFocus()) report();
    });
    // A screen that is in front as it opens, or as it moves to another session.
    if (document.hasFocus()) report();

    return () => {
      window.removeEventListener('focus', report);
      document.removeEventListener('focusin', report);
      document.removeEventListener('pointerdown', report);
      unsubscribe();
    };
  }, [isChat, sessionId, workingDir]);
}
