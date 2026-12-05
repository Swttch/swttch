import type { ConnectionManager } from '../../ws/connection-manager';
import type { Bridge } from '../../bridge/bridge-interface';
import type { IPCMessage } from '../types';
import { sendToolResultToProcess, sendControlResponseToProcess } from '../claude-process';
import { MessageType, buildUserDeclinedContent } from '../../shared';
import type { PermissionUpdate } from '../../shared';
import { findLiveCliForSession } from '../cli-registry';
import { buildControlResponse } from '../control-response';
import { forwardToHolder } from '../forward-to-holder';
import { takePreview, peekPreview } from '../features/diffPreview';
import { holdApprovalIfBaseMoved } from '../features/reviewBase';
import { logDebug } from '../../logging/log-level';

/** WebView -> Backend TOOL_RESPONSE payload */
interface ToolResponsePayload {
  toolUseId: string;
  approved: boolean;
  controlRequestId?: string;
  updatedInput?: Record<string, unknown>;
  reason?: string;
  result?: string;
  /**
   * Permission rules to install alongside this approval — how "yes, and stop
   * asking this session" is said to the CLI (#393). Passed through untouched:
   * the shape is the CLI's, and the webview builds it from the shared helper.
   */
  updatedPermissions?: PermissionUpdate[];
}

export async function toolResponseHandler(
  connectionId: string,
  message: IPCMessage,
  connections: ConnectionManager,
  bridge: Bridge,
): Promise<void> {
  const client = connections.getClient(connectionId);
  const sessionId = client?.subscribedSessionId;

  if (!sessionId) {
    console.error('[node-backend]', 'TOOL_RESPONSE received but no subscribed session');
    connections.sendTo(connectionId, MessageType.ACK, { requestId: message.requestId });
    return;
  }

  const payload = message.payload as ToolResponsePayload | undefined;
  const toolUseId = payload?.toolUseId ?? '';
  const approved = payload?.approved ?? true;
  const controlRequestId = payload?.controlRequestId;

  /*
   * The gate, on this path too (#359).
   *
   * This is the button the reporter actually pressed — the chat prompt's Yes,
   * not the review diff's Confirm — so a check that lived only in the other
   * handler left the reported case wide open. Approving here writes the tool
   * call as proposed, and the proposal was built from the file as it was when
   * the request arrived.
   *
   * Peeked, not taken, so a held approval stays answerable: the preview is
   * consumed below only once an answer is really going out.
   */
  const preview = toolUseId ? peekPreview(toolUseId) : undefined;
  if (approved && preview) {
    const held = await holdApprovalIfBaseMoved({
      connections,
      sessionId,
      toolUseId,
      preview,
      bridge,
      // No selection travels on this path — the chat's Yes means the whole
      // change — so every disk change is treated as touching it.
    });
    if (held) {
      // Nothing sent to the CLI: the request stays open, and the surface has
      // been told to offer a refresh. ACK so the webview stops waiting on us.
      connections.sendTo(connectionId, MessageType.ACK, { requestId: message.requestId });
      return;
    }
  }

  // The IDE's diff owns hunk selection now, so a plain approval from the chat
  // means the whole change. Still consume any stored preview: the request is
  // answered either way, and a leftover entry would outlive its question.
  if (toolUseId) takePreview(toolUseId);

  // The user has answered, so whatever previewed this edit has served its
  // purpose — close it either way. Both surfaces are told, because which one was
  // opened depends on a setting read when the request arrived, and it may have
  // changed since; unknown ids are a no-op on the IDE side, so telling both is
  // cheaper than remembering. Fire-and-forget: the CLI is waiting on the
  // response below, not on a closing tab.
  if (toolUseId) {
    bridge.closeDiff({ toolUseId }).catch((err) => {
      console.error('[node-backend]', 'Failed to close IDE diff after decision:', err);
    });
    bridge.closeDiffTab({ toolUseId }).catch((err) => {
      console.error('[node-backend]', 'Failed to close diff tab after decision:', err);
    });
  }

  if (controlRequestId) {
    // control_response 프로토콜 (can_use_tool permission, ExitPlanMode, AskUserQuestion).
    // This is the LIVE path for every permission prompt (see buildControlResponse for how a denial is worded).
    const response = buildControlResponse(controlRequestId, {
      approved,
      updatedInput: payload?.updatedInput,
      updatedPermissions: payload?.updatedPermissions,
      reason: payload?.reason,
    });
    const delivered = sendControlResponseToProcess(connections, sessionId, response);
    if (!delivered) await handOverAnswerOrReport(connectionId, sessionId, connections, toolUseId, payload);
    // The session's activity is NOT set here, though it used to be. Answering a
    // prompt does put the session back to work, but the screen that answered
    // says so itself the moment its prompt comes down — and having two places
    // answer one question is what let the list and the transcript disagree
    // (issue #456). See REPORT_SESSION_ACTIVITY.
    logDebug('[node-backend]', `CONTROL_RESPONSE sent for request ${controlRequestId} (approved: ${approved})`);
  } else {
    // Legacy tool_result path (kept for completeness; permission prompts use the
    // control_response branch above). Same marker rule so a denial reads as a
    // neutral decision rather than a red error, and survives reload.
    const resultContent = approved
      ? (payload?.result || 'Tool execution approved')
      : buildUserDeclinedContent(payload?.reason);

    const toolResult = {
      type: 'tool_result' as const,
      tool_use_id: toolUseId,
      content: resultContent,
      is_error: !approved,
    };
    const delivered = sendToolResultToProcess(connections, sessionId, toolResult);
    if (!delivered) await handOverAnswerOrReport(connectionId, sessionId, connections, toolUseId, payload);
    // A delivered answer is a trace; one that did not arrive stays an error.
    const outcome = `for tool ${toolUseId} (approved: ${approved})`;
    if (delivered) logDebug('[node-backend]', `TOOL_RESPONSE sent ${outcome}`);
    else console.error('[node-backend]', `TOOL_RESPONSE NOT delivered ${outcome}`);
  }

  connections.sendTo(connectionId, MessageType.ACK, { requestId: message.requestId });
}

/**
 * This backend holds no CLI for the session, so the answer is handed to the backend that does; only when that is not
 * possible is the person told where the answer has to be given.
 *
 * The card on this screen was rebuilt from the transcript, so all it knows is the tool call it belongs to
 * (`toolUseId`); the CLI's own request number lives in the holding backend, which finds the open request by the tool
 * call.
 */
async function handOverAnswerOrReport(
  connectionId: string,
  sessionId: string,
  connections: ConnectionManager,
  toolUseId: string,
  payload: ToolResponsePayload | undefined,
): Promise<void> {
  if (toolUseId) {
    const result = await forwardToHolder(sessionId, {
      action: 'answer_tool',
      toolUseId,
      approved: payload?.approved ?? true,
      ...(payload?.updatedInput ? { updatedInput: payload.updatedInput } : {}),
      ...(payload?.updatedPermissions?.length ? { updatedPermissions: payload.updatedPermissions } : {}),
      ...(payload?.reason ? { reason: payload.reason } : {}),
    });
    if (result === 'forwarded') return;
  }
  reportUndeliverableAnswer(connectionId, sessionId, connections);
}

/**
 * An answer that reached no CLI must not vanish without a word.
 *
 * The card can be drawn by a screen whose backend does not own the session's CLI: the card is
 * rebuilt from the transcript on disk, which every backend can read, while the CLI that asked
 * is a child of ONE backend, the one that started it (a browser on the standalone backend and
 * an IDE panel on its own backend can both show the same session). The other backend has no
 * stdin to write the answer to, so until now it dropped it, logged "sent" and left the card
 * standing with nothing happening. Say where the answer has to be given instead.
 */
export function reportUndeliverableAnswer(
  connectionId: string,
  sessionId: string,
  connections: ConnectionManager,
): void {
  const conflict = findLiveCliForSession(sessionId);
  // What the user reads: no process ids, no jargon. The ids go to the log.
  const reason = conflict?.ownerAlive
    ? 'This session is running in another window, so the question has to be answered there. Your answer was not sent.'
    : 'Claude is not running for this session, so your answer was not sent. Send a message to start it again.';
  console.error(
    '[node-backend]',
    conflict?.ownerAlive
      ? `Answer not delivered: session ${sessionId} is running under another backend (CLI PID ${conflict.entry.pid}, backend PID ${conflict.entry.owner.pid})`
      : `Answer not delivered: no CLI is running for session ${sessionId}`,
  );
  connections.sendTo(connectionId, MessageType.SERVICE_ERROR, {
    type: MessageType.ANSWER_NOT_DELIVERED,
    // The webview words this in the user's language by `cause` (chat:answerNotDelivered.*);
    // `reason` is the English fallback.
    cause: conflict?.ownerAlive ? 'otherBackend' : 'notRunning',
    reason,
    error: reason,
  });
}
