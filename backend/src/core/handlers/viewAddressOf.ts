import type { ConnectionManager } from '../../ws/connection-manager';
import type { ViewAddress } from '../../bridge/bridge-interface';
import type { IPCMessage } from '../types';

/**
 * The address of the view that sent [message]. The tab and the view are read from
 * the connection, so a webview can only ever act on the view it is.
 */
export function viewAddressOf(
  connectionId: string,
  message: IPCMessage,
  connections: ConnectionManager,
): ViewAddress {
  const workingDir = message.payload?.workingDir;
  return {
    workingDir: typeof workingDir === 'string' ? workingDir : undefined,
    panelId: connections.getPanelIdByConnectionId(connectionId) ?? undefined,
    viewId: connections.getViewIdByConnectionId(connectionId) ?? undefined,
  };
}
