import type { ConnectionManager } from '../../ws/connection-manager';
import type { Bridge } from '../../bridge/bridge-interface';
import type { IPCMessage } from '../types';
import { MessageType } from '../../shared';

export async function openFolderDialogHandler(
  connectionId: string,
  _message: IPCMessage,
  connections: ConnectionManager,
  bridge: Bridge,
): Promise<void> {
  try {
    const { paths } = await bridge.pickFiles({ mode: 'folders', multiple: false });
    connections.sendTo(connectionId, MessageType.FOLDER_SELECTED, { path: paths[0] ?? null });
  } catch (err) {
    // Answered as FOLDER_SELECTED with no path, the message the screens are waiting on, so
    // they stop waiting and can say why. A bare ERROR reached nobody who asked.
    connections.sendTo(connectionId, MessageType.FOLDER_SELECTED, {
      path: null,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}
