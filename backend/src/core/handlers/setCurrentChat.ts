import type { ConnectionManager } from '../../ws/connection-manager';
import type { Bridge } from '../../bridge/bridge-interface';
import type { IPCMessage } from '../types';
import { setCurrentChatScreen } from '../features/currentChatScreen';

/** SET_CURRENT_CHAT `{ sessionId, workingDir? }` — the chat screen the user is on. Not answered. */
export function setCurrentChatHandler(
  connectionId: string,
  message: IPCMessage,
  _connections: ConnectionManager,
  _bridge: Bridge,
): void {
  const sessionId = message.payload?.sessionId;
  const workingDir = message.payload?.workingDir;
  if (sessionId !== null && (typeof sessionId !== 'string' || !sessionId)) return;
  setCurrentChatScreen({ connectionId, sessionId, workingDir: typeof workingDir === 'string' ? workingDir : undefined });
}
