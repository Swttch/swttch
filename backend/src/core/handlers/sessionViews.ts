import type { ConnectionManager } from '../../ws/connection-manager';
import type { Bridge } from '../../bridge/bridge-interface';
import type { IPCMessage } from '../types';
import { openSessionView, saveSessionView } from '../features/sessionViews';
import { MessageType, isTranscriptViewChoice } from '../../shared';

function sendError(connections: ConnectionManager, connectionId: string, message: IPCMessage, error: string): void {
  connections.sendTo(connectionId, MessageType.ACK, { requestId: message.requestId, status: 'error', error });
}

/** GET_SESSION_VIEW `{ sessionId, workingDir? }` — the view to show the session in. */
export async function getSessionViewHandler(
  connectionId: string,
  message: IPCMessage,
  connections: ConnectionManager,
  _bridge: Bridge,
): Promise<void> {
  const sessionId = message.payload?.sessionId;
  if (typeof sessionId !== 'string' || !sessionId) {
    sendError(connections, connectionId, message, 'sessionId is required');
    return;
  }
  try {
    const viewMode = await openSessionView(sessionId, message.payload?.workingDir as string | undefined);
    connections.sendTo(connectionId, MessageType.ACK, { requestId: message.requestId, status: 'ok', viewMode });
  } catch (err) {
    console.error('[node-backend]', 'Failed to read the session view:', err);
    sendError(connections, connectionId, message, err instanceof Error ? err.message : String(err));
  }
}

/**
 * SAVE_SESSION_VIEW `{ sessionId, viewMode }` — a screen switched the session's view. Told to no other screen: the
 * switch is that screen's.
 */
export async function saveSessionViewHandler(
  connectionId: string,
  message: IPCMessage,
  connections: ConnectionManager,
  _bridge: Bridge,
): Promise<void> {
  const sessionId = message.payload?.sessionId;
  const viewMode = message.payload?.viewMode;
  if (typeof sessionId !== 'string' || !sessionId || !isTranscriptViewChoice(viewMode)) {
    sendError(connections, connectionId, message, 'sessionId and a known viewMode are required');
    return;
  }
  try {
    await saveSessionView(sessionId, viewMode);
    connections.sendTo(connectionId, MessageType.ACK, { requestId: message.requestId, status: 'ok' });
  } catch (err) {
    console.error('[node-backend]', 'Failed to save the session view:', err);
    sendError(connections, connectionId, message, err instanceof Error ? err.message : String(err));
  }
}
