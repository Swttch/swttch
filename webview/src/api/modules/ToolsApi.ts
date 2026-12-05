import { BridgeClient } from '../bridge/BridgeClient';
import { PermissionType, RiskLevel, FileOperation } from '../../dto/common';
import { MessageType, buildSessionPermissionUpdate, type Hunk, type AcceptedRange, type AnyPermissionUpdate, type ElicitationAction } from '@/shared';

interface DiffAvailablePayload {
  toolUseId: string;
  filePath: string;
  operation: string;
  diff: string;
  oldContent?: string;
  newContent?: string;
}

/**
 * The change behind a pending permission request, as the backend holds it.
 *
 * Mirrors the backend's stored preview rather than restating a subset, so the
 * two do not drift; fields this UI does not read yet are still carried.
 */
export interface DiffPreview {
  filePath: string;
  oldContent: string;
  newContent: string;
  toolName: string;
  /**
   * How the backend split this change. Typed rather than `unknown[]` because
   * the review screen offers one accept/reject control per entry — see
   * {@link Hunk}.
   */
  hunks: Hunk[];
  input?: Record<string, unknown>;
  sessionId?: string;
  controlRequestId?: string;
  /** False leaves "Allow all edits" out: the CLI would ask again after it. Absent means it holds. */
  sessionAllowHolds?: boolean;
}

// Defined in shared/ alongside the hunks it is derived from, and re-exported
// here so the callers that already reach for it through this module are
// unchanged.
export type { AcceptedRange };

/**
 * Tools API module
 * Handles tool permissions and diff operations
 */
export class ToolsApi {
  constructor(private bridge: BridgeClient) {}

  /** Answer an MCP server's input request. `content` is what was typed into a form, sent only with `accept`. */
  async respondElicitation(
    controlRequestId: string,
    action: ElicitationAction,
    content?: Record<string, unknown>,
  ): Promise<void> {
    await this.bridge.request(MessageType.ELICITATION_RESPONSE, {
      controlRequestId,
      action,
      ...(content && { content }),
    });
  }

  /**
   * Approve a tool use request
   */
  async approve(
    toolUseId: string,
    controlRequestId?: string,
    updatedInput?: Record<string, unknown>,
  ): Promise<void> {
    await this.bridge.request(MessageType.TOOL_RESPONSE, {
      toolUseId,
      approved: true,
      ...(controlRequestId && { controlRequestId }),
      ...(updatedInput && { updatedInput }),
    });
  }

  /**
   * Approve this request AND tell the CLI to stop asking about the tool for the
   * rest of the session (#393).
   *
   * Separate from {@link approve} because it is a different answer, not an
   * option on the same one: it changes what the CLI will do next, so a caller
   * has to mean it. The rules come from the shared builder rather than being
   * assembled here, so the chat prompt and the IDE's review panel install the
   * same thing when the user picks the same option.
   */
  async approveForSession(
    toolUseId: string,
    toolName: string,
    controlRequestId?: string,
    updatedInput?: Record<string, unknown>,
  ): Promise<void> {
    await this.bridge.request(MessageType.TOOL_RESPONSE, {
      toolUseId,
      approved: true,
      updatedPermissions: buildSessionPermissionUpdate(toolName),
      ...(controlRequestId && { controlRequestId }),
      ...(updatedInput && { updatedInput }),
    });
  }

  /**
   * Approve this request AND install the given rules for the rest of the session.
   *
   * The sibling of {@link approveForSession} for the answer that installs what the CLI itself suggested
   * (a command's prefix, say) rather than the whole tool: the caller built the rules, this sends them.
   */
  async approveWithRules(
    toolUseId: string,
    updatedPermissions: AnyPermissionUpdate[],
    controlRequestId?: string,
    updatedInput?: Record<string, unknown>,
  ): Promise<void> {
    await this.bridge.request(MessageType.TOOL_RESPONSE, {
      toolUseId,
      approved: true,
      updatedPermissions,
      ...(controlRequestId && { controlRequestId }),
      ...(updatedInput && { updatedInput }),
    });
  }

  /**
   * Deny a tool use request
   */
  async deny(toolUseId: string, controlRequestId?: string, reason?: string): Promise<void> {
    // A denial is the CLI's answer to a question it is blocked on, so nothing
    // here may stop the message being sent. A caller that wired this to a click
    // handler once passed React's MouseEvent as the reason; JSON.stringify threw
    // on it, the message never left, and the turn hung forever with the diff
    // still open. Types allow that (an argument to a `() => void` is legal), so
    // the guard is here, at the last point before the wire.
    const safeReason = typeof reason === 'string' && reason ? reason : undefined;
    await this.bridge.request(MessageType.TOOL_RESPONSE, {
      toolUseId,
      approved: false,
      ...(controlRequestId && { controlRequestId }),
      ...(safeReason && { reason: safeReason }),
    });
  }

  /**
   * Respond to a tool use request with custom result content
   */
  async respond(
    toolUseId: string,
    result: string,
    options?: {
      controlRequestId?: string;
      updatedInput?: Record<string, unknown>;
    },
  ): Promise<void> {
    await this.bridge.request(MessageType.TOOL_RESPONSE, {
      toolUseId,
      approved: true,
      result,
      ...(options?.controlRequestId && { controlRequestId: options.controlRequestId }),
      // Sent with or without the request number: a card of a session that another IDE window's backend holds does not
      // have it (it was drawn from the transcript), and the answer it hands over must still say what was chosen.
      ...(options?.updatedInput && { updatedInput: options.updatedInput }),
    });
  }

  /**
   * Open diff view in IDE
   */
  async openDiff(
    filePath: string,
    oldContent: string,
    newContent: string
  ): Promise<void> {
    await this.bridge.request(MessageType.OPEN_DIFF, {
      filePath,
      oldContent,
      newContent,
    });
  }

  /**
   * Reopen the review for a permission request still awaiting an answer, on
   * whichever surface that review belongs on.
   *
   * The webview does not choose the surface. It sends the id and the backend
   * decides, because only the backend knows which session the review belongs to
   * and only that session knows the working directory a project's setting is
   * merged for. Choosing here as well is what opened the IDE's viewer and the
   * built-in page for the same edit at once (#359).
   *
   * Only the id travels: the contents are held backend-side for that request,
   * so what is shown is the text the backend diffed rather than something
   * reassembled here. A request already answered has no preview left, and the
   * backend treats that as nothing to do.
   *
   * The answer comes back so the caller can mount an overlay, which is the one
   * surface the backend cannot open on its own — the webview owns that screen.
   */
  async openReview(toolUseId: string): Promise<{ target?: string }> {
    const response = await this.bridge.request<{ target?: string }>(MessageType.OPEN_DIFF, {
      toolUseId,
    });
    return response ?? {};
  }

  /**
   * The change behind a pending permission request, for drawing the review
   * diff here rather than in the IDE.
   *
   * Null once the request has been answered — the fetch lost a race with the
   * decision, which is not an error and leaves nothing to draw.
   */
  async getDiffPreview(toolUseId: string): Promise<DiffPreview | null> {
    const response = await this.bridge.request<{ preview: DiffPreview | null }>(
      MessageType.GET_DIFF_PREVIEW,
      { toolUseId },
    );
    return response?.preview ?? null;
  }

  /**
   * Answer a permission request from the review diff drawn here.
   *
   * The same message the IDE's diff sends, so both surfaces settle a request
   * the same way. [editedContent] is the proposed side as the reviewer left it
   * and, when present, is what gets written (#305); omit it when they did not
   * edit, so an untouched review lets Claude's own call through.
   */
  async resolveDiff(params: {
    toolUseId: string;
    controlRequestId: string;
    sessionId: string;
    acceptedRanges: AcceptedRange[];
    editedContent?: string;
    /** Install the session rule alongside this approval (#393). */
    allowAllEditsThisSession?: boolean;
  }): Promise<void> {
    await this.bridge.request(MessageType.RESOLVE_DIFF, { ...params });
  }

  /**
   * Rebuild a pending review against the file as it is on disk right now
   * (#359).
   *
   * Used when the base has moved under an open review — either a save was
   * reported while it was being read, or the approval gate refused to answer
   * with stale content. The answer carries a fresh preview, so the surface
   * redraws from what is really there and an approval afterwards is stated
   * against it.
   *
   * `preview` is null when the proposal can no longer be stated against the
   * current file; `outcome` says which case that was.
   */
  async refreshDiffPreview(toolUseId: string): Promise<{
    outcome: 'refreshed' | 'unchanged' | 'unrebuildable' | 'unknown';
    reason?: 'no-longer-applies' | 'unreadable';
    preview: DiffPreview | null;
  }> {
    const response = await this.bridge.request(MessageType.REFRESH_DIFF_PREVIEW, { toolUseId });
    const payload = response as unknown as {
      outcome: 'refreshed' | 'unchanged' | 'unrebuildable' | 'unknown';
      reason?: 'no-longer-applies' | 'unreadable';
      preview: DiffPreview | null;
    };
    return {
      outcome: payload?.outcome ?? 'unknown',
      reason: payload?.reason,
      preview: payload?.preview ?? null,
    };
  }

  /**
   * Apply a diff (accept file changes)
   */
  async applyDiff(
    toolUseId: string,
    options?: {
      filePath?: string;
      content?: string;
      operation?: FileOperation;
    }
  ): Promise<void> {
    await this.bridge.request(MessageType.APPLY_DIFF, {
      toolUseId,
      ...options,
    });
  }

  /**
   * Reject a diff (decline file changes)
   */
  async rejectDiff(toolUseId: string): Promise<void> {
    await this.bridge.request(MessageType.REJECT_DIFF, { toolUseId });
  }

  // Event subscriptions

  /**
   * Subscribe to diff available events
   */
  onDiffAvailable(
    callback: (diff: DiffAvailablePayload) => void
  ): () => void {
    return this.bridge.subscribe(MessageType.DIFF_AVAILABLE, (message) => {
      callback(message.payload as unknown as DiffAvailablePayload);
    });
  }

  /**
   * Subscribe to tool execution completion
   */
  onToolComplete(
    callback: (data: { toolUseId: string; result?: string; error?: string }) => void
  ): () => void {
    return this.bridge.subscribe(MessageType.TOOL_COMPLETE, (message) => {
      callback({
        toolUseId: message.payload?.toolUseId as string,
        result: message.payload?.result as string | undefined,
        error: message.payload?.error as string | undefined,
      });
    });
  }

  // Utility methods

  /**
   * Get permission type for a tool name
   */
  getPermissionType(toolName: string): PermissionType | null {
    switch (toolName) {
      case 'Write':
      case 'Edit':
        return PermissionType.FileWrite;
      case 'Delete':
        return PermissionType.FileDelete;
      case 'Bash':
        return PermissionType.BashExecute;
      default:
        return null;
    }
  }

  /**
   * Get risk level for a tool name
   */
  getRiskLevel(toolName: string): RiskLevel {
    switch (toolName) {
      case 'Bash':
      case 'Delete':
        return RiskLevel.High;
      case 'Write':
      case 'Edit':
        return RiskLevel.Medium;
      default:
        return RiskLevel.Low;
    }
  }

  /**
   * Check if a tool requires permission
   */
  requiresPermission(toolName: string): boolean {
    return this.getPermissionType(toolName) !== null;
  }
}
