import type { ConnectionManager } from '../../ws/connection-manager';
import type { Bridge } from '../../bridge/bridge-interface';
import type { IPCMessage } from '../types';
import { MessageType } from '../../shared';
import { logDebug } from '../../logging/log-level';

export async function createSessionHandler(
  connectionId: string,
  message: IPCMessage,
  connections: ConnectionManager,
  bridge: Bridge,
): Promise<void> {
  connections.unsubscribe(connectionId);
  logDebug('[node-backend]', 'Client unsubscribed, will create new session on next message');

  try {
    const workingDir = message.payload?.workingDir as string | undefined;
    await bridge.createSession(workingDir);
  } catch (err) {
    console.error('[node-backend]', 'bridge.createSession() failed:', err);
  }

  connections.sendTo(connectionId, MessageType.ACK, { requestId: message.requestId });
}
