/**
 * The chat screen the user was on last (#777).
 *
 * A change of a default applies at once to "the current page", even when that page has a value of its own. The change is
 * usually made on the settings screen, which may be a tab of its own, so the current page is the chat screen the user
 * was on just before it: every chat screen says so when it gains focus, and the settings screen says nothing.
 */
import type { ConnectionManager } from '../../ws/connection-manager';
import { MessageType } from '../../shared';
import { defaultSessionView, deleteSessionView } from './sessionViews';

export interface ChatScreen {
  connectionId: string;
  /** Null for a chat that has not started its session yet. */
  sessionId: string | null;
  workingDir: string | undefined;
}

let current: ChatScreen | null = null;

export function setCurrentChatScreen(screen: ChatScreen | null): void {
  current = screen;
}

/**
 * Call before saving the default view; call what it answers after the save. When the default of the current chat screen
 * has changed in between, that screen drops its own view, so the new default shows. A save that leaves that default as
 * it was (another project's, or the user's under a project that sets its own) changes nothing.
 */
export async function releaseViewOnDefaultChange(connections: ConnectionManager): Promise<(() => Promise<void>) | null> {
  const screen = current;
  if (!screen) return null;
  const before = await defaultSessionView(screen.workingDir);
  return async () => {
    try {
      if ((await defaultSessionView(screen.workingDir)) === before) return;
      const payload = { sessionId: screen.sessionId };
      if (screen.sessionId === null) {
        connections.sendTo(screen.connectionId, MessageType.SESSION_VIEW_DELETED, payload);
        return;
      }
      await deleteSessionView(screen.sessionId);
      // Every screen showing this session is at the same address, so each of them asks for its view again.
      connections.broadcastToAll(MessageType.SESSION_VIEW_DELETED, payload);
    } catch (error) {
      // The setting is saved either way.
      console.error('[node-backend]', 'Failed to release the view of the current chat:', error);
    }
  };
}
