import type { ConnectionManager } from '../../ws/connection-manager';
import type { Bridge } from '../../bridge/bridge-interface';
import type { IPCMessage } from '../types';
import { Claude } from '../claude';
import { deletePermissionRule, readPermissionRuleFiles } from '../features/permissionRuleFiles';
import { readMergedClaudeSettings } from '../features/claude-settings';
import { MessageType } from '../../shared';

/** GET_PERMISSION_RULES `{ workingDir? }` — without a working folder only the user's file is listed. */
export async function getPermissionRulesHandler(
  connectionId: string,
  message: IPCMessage,
  connections: ConnectionManager,
  _bridge: Bridge,
): Promise<void> {
  const workingDir = message.payload?.workingDir as string | undefined;
  // The project may point the CLI at its own config directory, and the user's file is in that one.
  await Claude.applyConfigDir(workingDir);
  const files = await readPermissionRuleFiles(workingDir);
  connections.sendTo(connectionId, MessageType.ACK, { requestId: message.requestId, status: 'ok', files });
}

/** DELETE_PERMISSION_RULE `{ workingDir?, file, rule }`. */
export async function deletePermissionRuleHandler(
  connectionId: string,
  message: IPCMessage,
  connections: ConnectionManager,
  _bridge: Bridge,
): Promise<void> {
  const workingDir = message.payload?.workingDir as string | undefined;
  const file = message.payload?.file;
  const rule = message.payload?.rule;
  if (typeof file !== 'string' || typeof rule !== 'string') {
    connections.sendTo(connectionId, MessageType.ACK, {
      requestId: message.requestId,
      status: 'error',
      error: 'file and rule are required',
    });
    return;
  }

  await Claude.applyConfigDir(workingDir);
  const result = await deletePermissionRule(workingDir, file, rule);
  if (result.status === 'ok') {
    const { settings, overrides, unreadable } = await readMergedClaudeSettings(workingDir);
    connections.broadcastToAll(MessageType.CLAUDE_SETTINGS_CHANGED, { settings, overrides, unreadable });
  }
  connections.sendTo(connectionId, MessageType.ACK, { requestId: message.requestId, ...result });
}
