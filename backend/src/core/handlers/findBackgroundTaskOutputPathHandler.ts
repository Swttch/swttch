import type { ConnectionManager } from '../../ws/connection-manager';
import type { Bridge } from '../../bridge/bridge-interface';
import type { IPCMessage } from '../types';
import { findBackgroundTaskOutputPath } from './findBackgroundTaskOutputPath';
import { MessageType } from '../../shared';
import { Claude } from '../claude';

export async function findBackgroundTaskOutputPathHandler(
  connectionId: string,
  message: IPCMessage,
  connections: ConnectionManager,
  _bridge: Bridge,
): Promise<void> {
  const taskId = message.payload?.taskId as string | undefined;
  const workingDir = message.payload?.workingDir as string | undefined;
  // The session that started the task; a sub-agent's record is kept beside it.
  const sessionId = message.payload?.sessionId as string | undefined;

  // The record lives under this project's config dir, which another project may have replaced since.
  await Claude.applyConfigDir(workingDir);

  const result = await findBackgroundTaskOutputPath({
    taskId: taskId ?? '',
    workingDir: workingDir ?? '',
    sessionId,
  });

  connections.sendTo(connectionId, MessageType.ACK, {
    requestId: message.requestId,
    ...result,
  });
}
