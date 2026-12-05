import type { ConnectionManager } from '../../ws/connection-manager';
import type { IPCMessage } from '../types';
import { sendControlResponseToProcess } from '../claude-process';
import { ElicitationAction, MessageType } from '../../shared';
import { reportUndeliverableAnswer } from './toolResponse';

/**
 * The person's answer to an MCP server's input request, written to the CLI as the `control_response` it is waiting for.
 *
 * Only a request that is still open is answered: one already answered from another screen, withdrawn by the CLI, or
 * gone with its process has nobody waiting for it. Unlike a permission card there is no hand-over to another backend,
 * because the card is only ever drawn from the CLI's own event, which reaches the screens of the backend that holds it.
 */
export function elicitationResponseHandler(
  connectionId: string,
  message: IPCMessage,
  connections: ConnectionManager,
): void {
  const sessionId = connections.getClient(connectionId)?.subscribedSessionId;
  const payload = message.payload as { controlRequestId?: unknown; action?: unknown; content?: unknown } | undefined;
  const requestId = payload?.controlRequestId;
  const action = payload?.action;
  if (!sessionId || typeof requestId !== 'string' || !Object.values(ElicitationAction).includes(action as ElicitationAction)) {
    console.error('[node-backend]', 'ELICITATION_RESPONSE ignored: no session, request or action');
    connections.sendTo(connectionId, MessageType.ACK, { requestId: message.requestId });
    return;
  }

  const open = connections.getOpenRequest(sessionId, requestId);
  const withContent = action === ElicitationAction.accept && payload?.content && typeof payload.content === 'object';
  const delivered = Boolean(open) && sendControlResponseToProcess(connections, sessionId, {
    subtype: 'success',
    request_id: requestId,
    response: { action, ...(withContent ? { content: payload.content } : {}) },
  });

  if (delivered) {
    // Every other screen of this session is showing the same card.
    connections.broadcastToSession(sessionId, MessageType.PERMISSION_RESOLVED, { controlRequestId: requestId });
  } else {
    reportUndeliverableAnswer(connectionId, sessionId, connections);
  }
  connections.sendTo(connectionId, MessageType.ACK, { requestId: message.requestId });
}
