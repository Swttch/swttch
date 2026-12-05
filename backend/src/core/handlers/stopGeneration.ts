import type { ConnectionManager } from '../../ws/connection-manager';
import type { Bridge } from '../../bridge/bridge-interface';
import type { IPCMessage } from '../types';
import { sendInterruptToProcess } from '../claude-process';
import { forwardToHolder } from '../forward-to-holder';
import { clearAccountPoolRecovery } from '../features/account-pool-recovery-store';
import { Claude } from '../claude';
import { MessageType } from '../../shared';
import { logDebug } from '../../logging/log-level';

/**
 * Interrupt the current turn, leaving background tasks alone.
 *
 * Same contract as {@link stopSessionHandler} — see the note there on why
 * background workflows are not settled on an interrupt (issue #330).
 */
export function stopGenerationHandler(
  connectionId: string,
  message: IPCMessage,
  connections: ConnectionManager,
  _bridge: Bridge,
): void {
  const client = connections.getClient(connectionId);
  if (client?.subscribedSessionId) {
    const sessionId = client.subscribedSessionId;
    void clearAccountPoolRecovery(sessionId).catch(error => console.error('[account-pool] Failed to clear recovery', error));
    const session = connections.getSession(sessionId);
    if (session?.process) {
      logDebug('[node-backend]', `Interrupting generation for session ${sessionId} via stdin control_request`);
      const sent = sendInterruptToProcess(connections, sessionId);
      if (!sent) {
        console.error('[node-backend]', `Interrupt failed, falling back to SIGTERM for ${sessionId}`);
        Claude.killTree(session.process);
      }
    } else {
      // The session's CLI may belong to the backend of another IDE window, which this tab only watches: the stop
      // is handed to that backend, the only one that can write to the CLI. Nothing to tell the person when it is
      // not taken (no CLI here, no other backend): there is nothing running that this tab could stop.
      void forwardToHolder(sessionId, { action: 'interrupt' });
    }
  }
  connections.sendTo(connectionId, MessageType.ACK, { requestId: message.requestId });
}
