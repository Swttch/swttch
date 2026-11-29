import type { ConnectionManager } from '../../ws/connection-manager';
import type { Bridge } from '../../bridge/bridge-interface';
import type { IPCMessage } from '../types';
import { rememberCurrentChat } from '../features/currentChatScreen';

/** SET_CURRENT_CHAT `{ sessionId, workingDir? }` — the chat screen the user is on. Not answered. */
export async function setCurrentChatHandler(
  connectionId: string,
  message: IPCMessage,
  connections: ConnectionManager,
  _bridge: Bridge,
): Promise<void> {
  const sessionId = message.payload?.sessionId;
  const workingDir = message.payload?.workingDir;
  if (sessionId !== null && (typeof sessionId !== 'string' || !sessionId)) return;
  await rememberCurrentChat(
    { connectionId, sessionId, workingDir: typeof workingDir === 'string' ? workingDir : undefined },
    connections,
  );
}
