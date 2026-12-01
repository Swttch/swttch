import type { ConnectionManager } from '../../ws/connection-manager';
import type { Bridge } from '../../bridge/bridge-interface';
import type { IPCMessage } from '../types';
import { MessageType } from '../../shared';
import { viewAddressOf } from './viewAddressOf';

/**
 * Answer whether the host can open its embedded browser's DevTools without harm (#690).
 *
 * A host that cannot be asked counts as available: the IDE refuses by itself where
 * opening would harm, so this answer only decides what the settings row offers.
 */
export async function getDevToolsAvailableHandler(
  connectionId: string,
  message: IPCMessage,
  connections: ConnectionManager,
  bridge: Bridge,
): Promise<void> {
  let available = true;
  try {
    available = await bridge.getDevToolsAvailable(viewAddressOf(connectionId, message, connections));
  } catch (err) {
    console.error('[node-backend]', 'bridge.getDevToolsAvailable() failed:', err);
  }
  connections.sendTo(connectionId, MessageType.ACK, {
    requestId: message.requestId,
    status: 'ok',
    available,
  });
}
