import type { ConnectionManager } from '../../ws/connection-manager';
import type { Bridge } from '../../bridge/bridge-interface';
import type { IPCMessage } from '../types';
import { MessageType, type CommitMessageShortcut } from '../../shared';

/** Longer than any "Ctrl+Alt+Shift+Meta+<key name>" the recorder can produce. */
const MAX_SHORTCUT_LENGTH = 64;

function workingDirOf(message: IPCMessage): string | undefined {
  const value = message.payload?.['workingDir'];
  return typeof value === 'string' ? value : undefined;
}

/** Answer the request with the keymap's state, or with why there is none. */
async function reply(
  connectionId: string,
  message: IPCMessage,
  connections: ConnectionManager,
  run: () => Promise<CommitMessageShortcut>,
): Promise<void> {
  try {
    const shortcut = await run();
    connections.sendTo(connectionId, MessageType.ACK, { requestId: message.requestId, shortcut });
  } catch (err) {
    console.error('[node-backend]', 'commit message shortcut failed:', err);
    const error = err instanceof Error ? err.message : String(err);
    connections.sendTo(connectionId, MessageType.ACK, { requestId: message.requestId, error });
  }
}

export async function getCommitMessageShortcutHandler(
  connectionId: string,
  message: IPCMessage,
  connections: ConnectionManager,
  bridge: Bridge,
): Promise<void> {
  await reply(connectionId, message, connections, () => bridge.getCommitMessageShortcut(workingDirOf(message)));
}

/** `shortcut` is the recorder's form ("Meta+Alt+G"); null removes the binding. */
export async function setCommitMessageShortcutHandler(
  connectionId: string,
  message: IPCMessage,
  connections: ConnectionManager,
  bridge: Bridge,
): Promise<void> {
  await reply(connectionId, message, connections, async () => {
    const wanted = message.payload?.['shortcut'];
    const isShortcut = typeof wanted === 'string' && wanted.length > 0 && wanted.length <= MAX_SHORTCUT_LENGTH;
    if (wanted !== null && !isShortcut) throw new Error('shortcut must be a key combination or null');
    return bridge.setCommitMessageShortcut(wanted as string | null, workingDirOf(message));
  });
}
