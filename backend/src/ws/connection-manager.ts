import type { WebSocket } from 'ws';
import type { ChildProcess } from 'child_process';
import type { IPCMessage, NativeDropEntry } from '../core/types';
import { ClientEnv, MessageType, SessionActivity, isSameWorkingDir, type SessionActivityMap } from '../shared';
import { listsHold, type ListScope } from '../core/features/sessionListScope';
import { disableIdleShutdown } from '../config/environment';
import { Claude } from '../core/claude';
import { recordTurnEnd } from '../core/features/turnEnds';
import { logDebug } from '../logging/log-level';

const SESSION_CLEANUP_GRACE_MS = 30_000;
/**
 * How long a CLI that was mid-turn may stay silent before a session with no client
 * stops counting as "still working". Sized for one long model request with nothing
 * streamed back yet; a turn quieter than this has hung, and nobody is watching it.
 */
const TURN_SILENCE_LIMIT_MS = 5 * 60_000;
const IDLE_SHUTDOWN_GRACE_MS = 60_000;
/**
 * How long an editor-context payload stays valid while waiting for a webview to
 * connect. The "Add to Claude" action can fire before the JCEF panel has opened
 * its /ws socket (cold start); we stash the payload and replay it to the first
 * connection that arrives, but only within this window so a stale selection from
 * minutes ago is never injected.
 */
const PENDING_EDITOR_CONTEXT_TTL_MS = 10_000;

/** Push message type carrying the IDE editor selection to the webview. */
export const EDITOR_CONTEXT_MESSAGE = MessageType.EDITOR_CONTEXT;

/**
 * Push message type carrying the auto-tracked IDE selection to the webview.
 * Mirrors EDITOR_CONTEXT_MESSAGE but for the passive selection channel. Defined
 * here (not in ide-selection-route) so addConnection can replay the last
 * selection on connect — symmetric with how editor-context replays here.
 */
export const IDE_SELECTION_MESSAGE = MessageType.IDE_SELECTION;

interface PendingEditorContext {
  payload: Record<string, unknown>;
  expiresAt: number;
}

interface SessionRecord {
  sessionId: string;
  process: ChildProcess | null;
  subscribers: Set<string>;
  buffer: string;
  workingDir: string;
  /**
   * What this session is doing, for the session list markers (issue #449) and
   * the streaming-sessions counter (status endpoint, future IDE exit-confirm
   * modal).
   *
   * Written from what the chat screen showing the session reports, in
   * [reportSessionActivity]. This used to be worked out here instead, from the
   * moment a prompt was written to the CLI's stdin, and that only covers the
   * turns we start: the CLI begins its own whenever a background task finishes,
   * a Stop hook fires, or another session sends a message, and on those the row
   * sat still while the transcript animated (issue #456).
   *
   * NOT the STREAM_START..STREAM_END window — the CLI process is long-lived
   * across turns, so that window only means "process alive". STREAM_END remains
   * a safety net for the one case a screen cannot report, which is the process
   * dying under it.
   */
  activity: SessionActivity;
  /**
   * Whether the CLI's own output says a turn is in flight: the first event after a
   * `result` opens one, the next `result` closes it. Unlike [activity] this needs no
   * screen to be attached, so it still answers once the last tab has gone (issue #605).
   */
  cliTurnOpen: boolean;
  /**
   * When the model began the turn now in flight: the first `assistant` or `stream_event` after the last
   * `result`. 0 when none.
   *
   * Stricter than [cliTurnOpen] on purpose, because it is told to a screen that then draws "working" and a
   * stop button over it: [cliTurnOpen] is opened by ANY event after a `result` (the hook notices and task
   * events that trail one), which is fine for a judgement about whether to stop an idle CLI but would show a
   * finished turn as running to every page reloaded in the minutes after it.
   */
  turnStartedAt: number;
  /**
   * Whether a turn was started that has no `result` yet: a message was handed to the CLI, or the CLI began one by
   * itself. What [stopIdleSessions] asks. Not [cliTurnOpen], which the notices trailing a `result` reopen
   * (`command_lifecycle/completed`, a reply to a control request): they follow every answer, so by that flag a
   * session that had answered once was never idle again (#761).
   */
  turnUnanswered: boolean;
  /**
   * The CLI scheduled work for itself (`CronCreate`, `ScheduleWakeup`). The schedule lives in the process, so it is
   * kept until that process is gone.
   */
  holdsScheduledWork: boolean;
  /** When the CLI last emitted an event, for judging a turn that went quiet. */
  lastCliEventAt: number;
  /**
   * Permission mode the LIVE process was actually spawned with. `--permission-mode`
   * only applies at spawn, so a mode the user picks afterwards cannot reach a running
   * CLI — without remembering what the process is really running as, a later mode
   * change would be silently dropped and the CLI's `system/init` would push the stale
   * mode back onto the webview (#172). Null when no process has been spawned yet.
   */
  inputMode: string | null;
  /**
   * Effort level the LIVE process was told to run at (`--effort` at spawn, or a later
   * SET_EFFORT), or null when it was told none and runs the model's default.
   *
   * Recorded for the same reason as `inputMode`: without remembering what the
   * process is running under, a level the user picks afterwards could be silently
   * dropped — the slider would read `Max` while the session kept answering at
   * `high` (#474). The record follows the process: a level told to the running CLI
   * (SET_EFFORT) moves it to what a fresh spawn would pass, and a level that could
   * not be delivered sets it to a value that matches no request, so the next
   * message restarts the CLI.
   *
   * Null when no process has been spawned yet, and also when one was spawned with
   * no flag; the two cases need no telling apart, because both mean "this process
   * has no pinned level" and a spawn with no flag is what the null asks for.
   */
  effortLevel: string | null;
  /**
   * The level the user picked with the slider in THIS session, or null when none was picked (or the
   * pick was Auto). Unlike `effortLevel` it describes the session rather than one process, so it
   * outlives the CLI: every spawn of the session passes it as `--effort`, and a session that never had
   * a pick passes no flag, which leaves the level to the CLI's own `modelSettings` (#604).
   */
  effortPick: string | null;
  /**
   * Thinking display passed to the LIVE process as `--thinking-display`, or null
   * when the spawn passed no such flag. Recorded for the same reason as
   * `effortLevel`: the flag only applies at spawn, so turning
   * `showThinkingSummaries` on or off mid-chat needs a restart to reach the CLI.
   */
  thinkingDisplay: string | null;
  /**
   * The `promptSuggestionEnabled` setting the live CLI was started under. The CLI keeps it for the life of the
   * process, so a change reaches it only through a restart.
   */
  promptSuggestionEnabled: boolean;
  /** The account the live CLI's env was given (`accountSpawnKey`), '' for the CLI's own login. */
  accountSpawnKey: string;
  /**
   * True when the LIVE CLI refused (or never answered) the last model the user picked mid-chat, so it is
   * still running the model it had before. The CLI checks a model it does not know with a small request
   * before switching, and when that request fails (a model out of quota, say) it answers
   * `model not changed` and keeps the old one (#840). The next message then restarts the CLI with
   * `--model` set to the pick. Cleared with the process, and by a later pick the CLI accepts.
   */
  modelUndelivered: boolean;
  /** Settles once the CLI has answered the model switch in flight, or null when none is. */
  modelSwitch: Promise<void> | null;
  /**
   * Saved account the LIVE process authenticated as. Credentials are read at spawn
   * from one shared slot, so a switch made for ANOTHER session does not reach this
   * one: the process keeps running as whoever it started as until it is restarted.
   *
   * Account-pool recovery needs that distinction. Asking the registry "who is
   * current?" answers for the backend, and while several sessions hit their limit
   * together the answer changes under them — a session would then measure its own
   * exhausted account against a registry that has already moved on, and conclude
   * there is nothing to switch to. Null when no process has been spawned yet, or
   * when no account is saved.
   */
  accountId: string | null;
  /**
   * Requests the CLI has sent and not yet had an answer to or a cancellation for,
   * by `request_id`: permission prompts, plan approvals and AskUserQuestion. Each
   * entry is the `control_request` event exactly as the CLI wrote it.
   *
   * The CLI sends a request once and then waits. A screen that attaches later (a
   * reloaded page, a tab opened again, a panel that comes back after the session
   * was left alone) never saw that event, so without this list its card either
   * does not exist or has no request id and answers down the legacy `tool_result`
   * path, which a CLI blocked on its own request does not consume. Replayed on
   * subscribe, the card is the same one that was live. Also the answer to "may
   * this session's CLI be stopped": a CLI with an open request is waiting on a person.
   */
  openRequests: Map<string, Record<string, unknown>>;
  /**
   * The `prompt_suggestion` event that followed the last answer, exactly as the CLI
   * wrote it, until another turn starts or the process ends. The CLI does not write it
   * to the transcript, so a screen that attaches later gets it from here.
   */
  promptSuggestion: Record<string, unknown> | null;
}

interface ClientRecord {
  /**
   * Which view of the panel this connection is, as the IDE named it on the page URL
   * (`viewId`). A split tab shows one panelId in two views, and a key or a drop belongs
   * to one of them. Null for a browser client, or a page that did not say.
   */
  viewId: string | null;
  subscribedSessionId: string | null;
  /**
   * The effort level picked on this connection while its chat had no session yet (nothing sent), waiting
   * for the first spawn to take it over as the session's pick. Undefined when nothing is waiting; null is a
   * pick of Auto, which differs from none only in that it clears an earlier pick.
   */
  pendingEffortPick?: string | null;
  env: ClientEnv;
  /**
   * IDE panel that owns this webview connection (JetBrains mode only). Set from the
   * `panelId` query param that Kotlin embeds in the JCEF URL. Used to route panel-
   * scoped notifications (e.g. NATIVE_DROP) to the exact webview the user is looking
   * at, independent of sessionId which the webview generates itself.
   */
  panelId: string | null;
  /**
   * Native drop paths stashed by CefDragHandler.onDragEnter, waiting for the page-level
   * drop event to flush them. JCEF doesn't expose absolute paths on `dataTransfer` for
   * security reasons, so we receive the paths over the /rpc socket on drag-enter, hold
   * them here, and release them on NATIVE_DROP_FLUSH (which the webview fires from its
   * own `drop` handler). Cleared on flush and on disconnect.
   */
  nativeDropStash: NativeDropEntry[] | null;
  /**
   * `Origin` header of the WebSocket upgrade request, when present. Used only
   * to classify the connection type for status reporting: Remote Tunnel
   * clients arrive with a *.trycloudflare.com origin (already allowlisted by
   * ws-server's validateOrigin), local browsers with a localhost one.
   */
  origin: string | null;
  /**
   * When this connection's screen last reported itself hidden (not showing: another editor
   * tab in front, a collapsed tool window, a minimised window), or null while it is showing.
   * Null as well for a screen that has never reported, so an older webview, or one whose
   * host cannot say, is never taken for an unwatched one.
   */
  hiddenSince: number | null;
}

/** Connection-count breakdown for the status endpoint / status-bar card. */
export interface ConnectionStats {
  total: number;
  /** JCEF IDE panels — connections carrying a `panelId` query param. */
  panels: number;
  /** Remote Tunnel clients — recognized by their *.trycloudflare.com origin. */
  tunnels: number;
  /** Everything else: plain (local) browsers. */
  browsers: number;
  /**
   * The `panelId` of every connected IDE panel. The IDE asks this to tell WHICH of its panels
   * is not connected: a page that is up but cannot reach this backend shows only a
   * "reconnecting" banner, and the count alone cannot say whose it is.
   */
  panelIds: string[];
}

/**
 * Whether a CLI event says a turn is under way: the `system/init` every turn begins with (also the ones the CLI starts
 * itself), or the main conversation speaking. A sub-agent's messages carry `parent_tool_use_id` and are left out: one
 * working on after the answer ended has no `result` of its own, and is counted as background work instead.
 */
function startsTurn(event: Record<string, unknown>): boolean {
  if (event.parent_tool_use_id) return false;
  if (event.type === 'system') return event.subtype === 'init';
  return event.type === 'assistant' || event.type === 'stream_event' || event.type === 'user';
}

/** The tools that leave a timer inside the CLI process. */
const SCHEDULING_TOOLS = new Set(['CronCreate', 'ScheduleWakeup']);

function schedulesWork(event: Record<string, unknown>): boolean {
  if (event.type !== 'assistant') return false;
  const content = (event.message as { content?: unknown } | undefined)?.content;
  if (!Array.isArray(content)) return false;
  return content.some((block) => block?.type === 'tool_use' && SCHEDULING_TOOLS.has(block.name));
}

export class ConnectionManager {
  private connectionMap = new Map<string, WebSocket>();
  private loopbacks = new Map<string, (type: string, payload: Record<string, unknown>) => void>();
  private clientMap = new Map<string, ClientRecord>();
  private sessionRegistry = new Map<string, SessionRecord>();
  private cleanupTimers = new Map<string, NodeJS.Timeout>();
  private idleShutdownTimer: NodeJS.Timeout | null = null;
  /**
   * Every session CLI this manager was handed that has not reported `close` yet.
   *
   * Kept apart from the session registry on purpose. A session drops its process, or leaves
   * the registry, as soon as the CLI is signalled (shutdownAll, the abandoned-session
   * cleanup, a reclaim), while the CLI itself takes longer to leave. Shutdown has to wait
   * for exactly those, and to sweep them if they do not go.
   */
  private unclosedProcesses = new Set<ChildProcess>();
  /**
   * What the idle timer runs. The server hands in its own shutdown, which waits for the
   * CLIs it signals; on its own this manager can only signal them and exit.
   */
  private idleShutdownHandler: () => void = () => {
    this.shutdownAll();
    process.exit(0);
  };
  /**
   * Idle-shutdown gate ("keep backend running"). While true the backend never
   * schedules its zero-connection self-shutdown.
   *
   * The boot value comes from the constructor: a standalone backend
   * boots with the gate up and nothing ever lowers it — the operator owns the
   * process lifetime (visible terminal, Ctrl+C → graceful shutdown), so the
   * idle timer is never armed at all. In JetBrains mode the gate boots down
   * and is driven exclusively over the /rpc channel (SET_KEEP_ALIVE): Kotlin
   * pushes the desired state on every RPC (re)connect and on user toggle; the
   * parent watchdog flips it back to false when the IDE dies (keep-alive
   * clamp).
   */
  private keepAlive: boolean;
  // Secondary index for O(1) panelId → connection resolution, in sync with the panelId stored
  // on each ClientRecord. A panelId is NOT unique to one connection: splitting an editor tab shows
  // the same panel in a second JCEF browser with its own /ws socket (#48), so each entry lists
  // every live connection of the panel. Panel-scoped pushes go to the last one in the list,
  // which is the view that connected or reported focus most recently.
  private panelIdIndex = new Map<string, string[]>();
  // Editor context awaiting a webview connection. Replayed to the first
  // connection that arrives within PENDING_EDITOR_CONTEXT_TTL_MS, then cleared.
  private pendingEditorContext: PendingEditorContext | null = null;
  // Last auto-tracked IDE selection. Unlike pendingEditorContext (a one-shot
  // "Add to Claude" action consumed by the first connection), this is a
  // persistent mirror of the currently-focused editor: it is peeked (not
  // consumed) and replayed to EVERY new connection so a reopened tool window /
  // reloaded webview restores the file context chip immediately, without the
  // user re-focusing the file. No TTL — kept until superseded by the next
  // selection, so restoration works no matter how long the panel was closed.
  private lastIdeSelection: Record<string, unknown> | null = null;
  // Focus-history stack of panelIds (most-recent last), reported via PANEL_FOCUSED.
  // Panel-scoped pushes (editor-context / ide-selection) route to the top — the
  // panel the user is actually looking at — and Alt+K reveal (getRevealTarget)
  // reads the top's env. DEAD panels are pruned on every push and on
  // removeConnection, so the top is always live and "the panel focused before the
  // one that just died" falls out naturally: its predecessor becomes the new top.
  // Keyed by the stable panelId (session-agnostic, covers uninitialized tabs).
  // panelIds need not be unique in the stack; pushes de-dupe only to keep it tidy.
  private lastFocusedPanelIdStack: string[] = [];
  private nextId = 0;

  constructor(initialKeepAlive = false) {
    this.keepAlive = initialKeepAlive;
  }

  // ─── Connection lifecycle ───────────────────────────────────────────────────

  addConnection(
    ws: WebSocket,
    env: ClientEnv = ClientEnv.BROWSER,
    panelId: string | null = null,
    origin: string | null = null,
    viewId: string | null = null,
  ): string {
    const connectionId = `conn-${++this.nextId}-${Date.now()}`;
    this.connectionMap.set(connectionId, ws);
    this.clientMap.set(connectionId, { subscribedSessionId: null, env, panelId, viewId, nativeDropStash: null, origin, hiddenSince: null });
    if (panelId) {
      this.panelIdIndex.set(panelId, [...(this.panelIdIndex.get(panelId) ?? []), connectionId]);
    }
    this.cancelIdleShutdown('new connection received');
    console.error(
      '[node-backend]',
      `Connection added: ${connectionId} (env: ${env}, panelId: ${panelId ?? 'none'})`,
    );

    // Replay any editor context that arrived before this webview connected
    // (e.g. "Add to Claude" fired during JCEF cold start).
    const pendingEditorContext = this.consumePendingEditorContext();
    if (pendingEditorContext) {
      this.sendTo(connectionId, EDITOR_CONTEXT_MESSAGE, pendingEditorContext);
    }

    // Replay the last IDE selection so a reopened tool window / reloaded webview
    // restores the current file context chip immediately, without the user
    // re-focusing the file. Peeked (not consumed) so every reconnection is
    // restored — this is the persistent counterpart to the one-shot replay above.
    const lastIdeSelection = this.getLastIdeSelection();
    if (lastIdeSelection) {
      this.sendTo(connectionId, IDE_SELECTION_MESSAGE, lastIdeSelection);
    }

    return connectionId;
  }

  // ─── Editor context buffer ──────────────────────────────────────────────────

  /**
   * Stash an editor-context payload to replay to the next webview connection.
   * Overwrites any earlier pending payload — only the latest selection matters.
   */
  setPendingEditorContext(payload: Record<string, unknown>): void {
    this.pendingEditorContext = {
      payload,
      expiresAt: Date.now() + PENDING_EDITOR_CONTEXT_TTL_MS,
    };
  }

  /**
   * Return the stashed editor-context payload and clear the buffer. Returns null
   * if nothing is stashed or the stash has expired (also clears in that case).
   */
  consumePendingEditorContext(): Record<string, unknown> | null {
    const pending = this.pendingEditorContext;
    this.pendingEditorContext = null;
    if (!pending) return null;
    if (Date.now() > pending.expiresAt) return null;
    return pending.payload;
  }

  // ─── Last IDE selection buffer ──────────────────────────────────────────────

  /**
   * Store the latest auto-tracked IDE selection to replay to future webview
   * connections. Overwrites any earlier value — only the current selection
   * matters. Unlike setPendingEditorContext this has no TTL and is not consumed
   * on replay: it mirrors the currently-focused editor for as long as the panel
   * stays on that file.
   */
  setLastIdeSelection(payload: Record<string, unknown>): void {
    this.lastIdeSelection = payload;
  }

  /**
   * Return the stored last IDE selection without clearing it (peek). Returns
   * null if no selection has been stored yet. Kept intact so every subsequent
   * connection (e.g. repeated tool-window reopens) is restored.
   */
  getLastIdeSelection(): Record<string, unknown> | null {
    return this.lastIdeSelection;
  }

  // ─── Last focused panel ─────────────────────────────────────────────────────

  /** Prune panelIds whose connection is gone — keeps only live panels in the stack. */
  private pruneDeadFocus(): void {
    this.lastFocusedPanelIdStack = this.lastFocusedPanelIdStack.filter((id) =>
      this.panelIdIndex.has(id),
    );
  }

  /**
   * Record the panelId whose webview just gained focus (PANEL_FOCUSED) as the new
   * top of the focus stack. Prunes dead panels and de-dupes this id first, so the
   * stack stays live and ordered most-recent-last without unbounded growth.
   *
   * [connectionId] is the view that reported. A panel shown by two views gets its
   * panel-scoped pushes on the one focused last, so a key pressed in one split acts
   * there and not in the other.
   */
  setLastFocusedPanelId(panelId: string, connectionId?: string): void {
    const views = this.panelIdIndex.get(panelId);
    if (connectionId && views?.includes(connectionId)) {
      this.panelIdIndex.set(panelId, [...views.filter((id) => id !== connectionId), connectionId]);
    }
    this.lastFocusedPanelIdStack = this.lastFocusedPanelIdStack.filter(
      (id) => id !== panelId && this.panelIdIndex.has(id),
    );
    this.lastFocusedPanelIdStack.push(panelId);
  }

  /**
   * The most-recently-focused LIVE panelId (top of the stack), or null if none.
   * Prunes dead panels first, so a panel that died since it was focused is skipped
   * and its still-live predecessor surfaces as the new top.
   */
  getLastFocusedPanelId(): string | null {
    this.pruneDeadFocus();
    const stack = this.lastFocusedPanelIdStack;
    return stack.length > 0 ? stack[stack.length - 1] : null;
  }

  /**
   * Decide what Kotlin should reveal on Alt+K, from the most-recently-focused LIVE
   * panel's env:
   *   - JCEF panel  → { kind: 'jcef', panelId } — focus/open that exact tab
   *   - browser tab → { kind: 'browser' } — Kotlin does nothing (the mention still
   *     routes to the browser via routeToFocusedOrBroadcast)
   *   - none live   → { kind: 'none' } — Kotlin opens a fresh tab
   */
  getRevealTarget(): { kind: 'jcef'; panelId: string } | { kind: 'browser' } | { kind: 'none' } {
    const panelId = this.getLastFocusedPanelId();
    if (!panelId) return { kind: 'none' };
    const connectionId = this.getConnectionIdByPanelId(panelId);
    const env = connectionId ? this.clientMap.get(connectionId)?.env : undefined;
    if (env === ClientEnv.JETBRAINS) return { kind: 'jcef', panelId };
    if (env === ClientEnv.BROWSER) return { kind: 'browser' };
    return { kind: 'none' };
  }

  /**
   * Route a panel-scoped push (editor-context / ide-selection) to the LAST-FOCUSED
   * panel's webview when that panel still has a live connection; otherwise fall
   * back to broadcasting to every connection. The fallback preserves the pre-focus
   * behavior and is the safe default whenever no panel focus is known yet (cold
   * start) or the focused panel's webview has since disconnected — so a payload is
   * never silently dropped. Keyed by panelId, so it is session-agnostic.
   */
  routeToFocusedOrBroadcast(type: string, payload: Record<string, unknown> = {}): void {
    const panelId = this.getLastFocusedPanelId();
    if (panelId) {
      const connectionId = this.getConnectionIdByPanelId(panelId);
      if (connectionId && this.connectionMap.has(connectionId)) {
        this.sendTo(connectionId, type, payload);
        return;
      }
    }
    this.broadcastToAll(type, payload);
  }

  setNativeDropStash(panelId: string, entries: NativeDropEntry[], viewId?: string): boolean {
    const connectionId = this.getConnectionIdByPanelId(panelId, viewId);
    if (!connectionId) return false;
    const record = this.clientMap.get(connectionId);
    if (!record) return false;
    record.nativeDropStash = entries;
    return true;
  }

  takeNativeDropStash(connectionId: string): NativeDropEntry[] | null {
    const record = this.clientMap.get(connectionId);
    if (!record || !record.nativeDropStash) return null;
    const stash = record.nativeDropStash;
    record.nativeDropStash = null;
    return stash;
  }

  /**
   * Hand dropped paths to the panel now, for drops the page never sees.
   *
   * The stash exists because CEF tells us about a drag on *enter*, so holding
   * the paths until the page reports the release is what keeps a chip from
   * appearing while the file is still hovering. A drop that arrives at the
   * Swing or IDE layer is the opposite case: the release already happened, and
   * on Windows no page-level drop event ever follows to release the stash, so
   * waiting for one means waiting forever (#481).
   *
   * Clears the stash on the way out. Otherwise a platform where both layers see
   * the same drop would attach the file twice — once from here and once when
   * the page's flush replays what CEF left behind.
   */
  deliverNativeDrop(panelId: string, entries: NativeDropEntry[], viewId?: string): boolean {
    const connectionId = this.getConnectionIdByPanelId(panelId, viewId);
    if (!connectionId) return false;
    const record = this.clientMap.get(connectionId);
    if (!record) return false;
    record.nativeDropStash = null;
    this.sendTo(connectionId, MessageType.NATIVE_DROP_ENTRIES, { entries });
    return true;
  }

  /**
   * Resolve a panelId (assigned by Kotlin on JCEF browser creation) back to a
   * webview connection. A split editor tab has several, see [panelIdIndex].
   *
   * Without [viewId] this is the view that connected or was focused last. With it, the
   * newest connection of that view; failing that, a connection that never said which view
   * it is. Another named view is never answered, so a key or a drop meant for one split
   * does not act in the other.
   */
  getConnectionIdByPanelId(panelId: string, viewId?: string): string | null {
    const newestFirst = [...(this.panelIdIndex.get(panelId) ?? [])].reverse();
    if (!viewId) return newestFirst[0] ?? null;
    const viewOf = (id: string) => this.clientMap.get(id)?.viewId ?? null;
    return newestFirst.find((id) => viewOf(id) === viewId) ?? newestFirst.find((id) => viewOf(id) === null) ?? null;
  }

  /**
   * The panel a connection belongs to, or null for a browser client that never
   * carried one.
   *
   * The reverse of [getConnectionIdByPanelId], and the reason panel-scoped
   * requests need not carry their own panelId: taking it from the connection
   * means a webview can only ever act on the panel it is, not on one it names.
   */
  getPanelIdByConnectionId(connectionId: string): string | null {
    return this.clientMap.get(connectionId)?.panelId ?? null;
  }

  /** Which view of its panel this connection is; null for a browser client, or a page that did not say. */
  getViewIdByConnectionId(connectionId: string): string | null {
    return this.clientMap.get(connectionId)?.viewId ?? null;
  }

  /**
   * Choose the ONE tab that should deliver a due scheduled message, so the
   * message is sent exactly like a person sending it from that window (and only
   * once). Priority — closest to "the user is already there" first:
   *   1. A live tab already SUBSCRIBED to the session (the reservation's own tab
   *      first, else any subscriber) → deliver in place, no session switch.
   *   2. The reservation's own tab, if still alive but on another session →
   *      switch it to the session, then deliver.
   *   3. The most-recently-focused live tab → switch it, then deliver.
   *   4. No live tab at all → null (caller keeps the reservation for next attach).
   *
   * `needsSessionSwitch` tells the target tab whether it must load `sessionId`
   * before sending (false when it's already the tab's current session).
   */
  pickScheduledDeliveryTarget(
    sessionId: string,
    reservationPanelId?: string,
  ): { connectionId: string; needsSessionSwitch: boolean } | null {
    const session = this.sessionRegistry.get(sessionId);
    const reservationConn = reservationPanelId
      ? this.getConnectionIdByPanelId(reservationPanelId)
      : null;

    // 1. Already subscribed to this session (no switch needed).
    if (session && session.subscribers.size > 0) {
      // Prefer the reservation's own tab when it's among the subscribers.
      if (reservationConn && session.subscribers.has(reservationConn)) {
        return { connectionId: reservationConn, needsSessionSwitch: false };
      }
      for (const connId of session.subscribers) {
        if (this.connectionMap.has(connId)) {
          return { connectionId: connId, needsSessionSwitch: false };
        }
      }
    }

    // 2. The reservation's own tab is alive but on another session → switch it.
    if (reservationConn && this.connectionMap.has(reservationConn)) {
      return { connectionId: reservationConn, needsSessionSwitch: true };
    }

    // 3. Fall back to the most-recently-focused live tab → switch it.
    const focusedPanelId = this.getLastFocusedPanelId();
    if (focusedPanelId) {
      const connId = this.getConnectionIdByPanelId(focusedPanelId);
      if (connId && this.connectionMap.has(connId)) {
        return { connectionId: connId, needsSessionSwitch: true };
      }
    }

    // 4. No live tab — the reservation stays put and redelivers on next attach.
    return null;
  }

  // ─── What each screen's list is made of ────────────────────────────────────

  /**
   * The lists each connection asked for, by the folder at the root of each. A screen shows one list
   * at a time, but a later ask for another folder must not make it forget the first, and a later ask
   * for the same folder replaces the earlier one (the setting that takes in the folders below may
   * have changed).
   */
  private listScopes = new Map<string, ListScope[]>();

  /** Enough for any screen: it asks for the list of one folder, and rarely for a second. */
  private static readonly MAX_LIST_SCOPES_PER_CONNECTION = 8;

  /**
   * Note that [connectionId] asked for the list [scope] describes. Called when the ask arrives,
   * before the list is read, so news that comes while it is read is not missed.
   */
  registerListScope(connectionId: string, scope: ListScope): void {
    if (!this.connectionMap.has(connectionId)) return;
    const held = (this.listScopes.get(connectionId) ?? []).filter(
      (other) => !isSameWorkingDir(other.rootDir, scope.rootDir),
    );
    held.push({ rootDir: scope.rootDir, includeNested: scope.includeNested });
    while (held.length > ConnectionManager.MAX_LIST_SCOPES_PER_CONNECTION) held.shift();
    this.listScopes.set(connectionId, held);
  }

  /**
   * Send to the connections whose list can hold a session that lives in [sessionDirs], optionally
   * skipping one.
   *
   * A connection that has not said what its list is gets it too, since there is no telling it from one
   * that holds the session; and so does every connection when the folders are not known. Sending too
   * much only costs a screen the work of finding out the session is not in its list.
   */
  broadcastToListsHolding(
    type: string,
    payload: Record<string, unknown>,
    sessionDirs: string[],
    excludeConnectionId?: string,
  ): void {
    const message: IPCMessage = { type, payload, timestamp: Date.now() };
    const data = JSON.stringify(message);
    for (const [connId, ws] of this.connectionMap) {
      if (connId === excludeConnectionId) continue;
      const scopes = this.listScopes.get(connId);
      const wanted =
        sessionDirs.length === 0 || scopes === undefined || scopes.some((scope) => listsHold(scope, sessionDirs));
      if (!wanted) continue;
      try {
        if (ws.readyState === 1 /* WebSocket.OPEN */) ws.send(data);
      } catch {
        // send failure — will be cleaned up on disconnect
      }
    }
  }

  removeConnection(connectionId: string): void {
    this.unsubscribe(connectionId);
    const record = this.clientMap.get(connectionId);
    if (record?.panelId) {
      // Only this connection leaves the index: the panel stays reachable while another of
      // its views is still open (#753).
      const remaining = (this.panelIdIndex.get(record.panelId) ?? []).filter((id) => id !== connectionId);
      if (remaining.length > 0) this.panelIdIndex.set(record.panelId, remaining);
      else this.panelIdIndex.delete(record.panelId);
      // If that was the panel's last connection, prune it (and any other now-stale ids)
      // from the focus stack so the top surfaces the next live panel — this is
      // exactly what makes "focus the panel focused before the dead one" work.
      this.pruneDeadFocus();
    }
    this.connectionMap.delete(connectionId);
    this.clientMap.delete(connectionId);
    this.listScopes.delete(connectionId);
    console.error('[node-backend]', `Connection removed: ${connectionId}`);

    if (this.connectionMap.size === 0) {
      this.scheduleIdleShutdown();
    }
  }

  // ─── Loopback ───────────────────────────────────────────────────────────────

  /**
   * A connection with no socket, for the backend to send itself a request exactly as a
   * webview would. Replies addressed to it go to `onMessage` instead of a WebSocket. It is
   * never a client: it is not counted, not broadcast to, and holds no session.
   */
  openLoopback(onMessage: (type: string, payload: Record<string, unknown>) => void): string {
    const connectionId = `loopback-${this.nextId++}`;
    this.loopbacks.set(connectionId, onMessage);
    return connectionId;
  }

  closeLoopback(connectionId: string): void {
    this.loopbacks.delete(connectionId);
  }

  // ─── Messaging ──────────────────────────────────────────────────────────────

  sendTo(connectionId: string, type: string, payload: Record<string, unknown> = {}): void {
    const loopback = this.loopbacks.get(connectionId);
    if (loopback) {
      loopback(type, payload);
      return;
    }

    const ws = this.connectionMap.get(connectionId);
    if (!ws) return;

    const message: IPCMessage = {
      type,
      payload,
      timestamp: Date.now(),
    };

    try {
      if (ws.readyState === 1 /* WebSocket.OPEN */) {
        ws.send(JSON.stringify(message));
      }
    } catch {
      // send failure — will be cleaned up on disconnect
    }
  }

  broadcastToSession(
    sessionId: string,
    type: string,
    payload: Record<string, unknown> = {},
    excludeConnectionId?: string,
  ): void {
    const session = this.sessionRegistry.get(sessionId);
    if (!session) return;

    // Safety net for the turn-in-flight flag: STREAM_END fires on every CLI
    // process death path (close, spawn error, WSL mismatch), where no `result`
    // event will ever arrive to clear the flag.
    if (type === MessageType.STREAM_END) {
      // A turn that died still ended, so it reads as finished rather than as
      // never having run — the same thing the unread badge concludes.
      if (session.activity !== SessionActivity.Idle) {
        this.setSessionActivity(sessionId, SessionActivity.Done);
      }
      // A process that died ends the turn for whoever waits for it, though no `result` will come.
      recordTurnEnd(sessionId);
      session.promptSuggestion = null;
    }

    if (type === MessageType.CLI_EVENT) {
      const now = Date.now();
      session.lastCliEventAt = now;
      session.cliTurnOpen = payload.type !== 'result';
      // The model speaking starts a turn and the `result` ends it; the notices that trail a result do neither, nor
      // does a sub-agent working on after the answer ended (see startsTurn).
      if (payload.type === 'result') session.turnStartedAt = 0;
      else if (!payload.parent_tool_use_id && (payload.type === 'assistant' || payload.type === 'stream_event') && session.turnStartedAt === 0) {
        session.turnStartedAt = now;
      }
      if (payload.type === 'result') session.turnUnanswered = false;
      else if (startsTurn(payload)) session.turnUnanswered = true;
      if (payload.type === 'prompt_suggestion') session.promptSuggestion = payload;
      else if (startsTurn(payload)) session.promptSuggestion = null;
      if (schedulesWork(payload)) session.holdsScheduledWork = true;
    }

    const message: IPCMessage = {
      type,
      payload,
      timestamp: Date.now(),
    };
    const data = JSON.stringify(message);

    for (const connId of session.subscribers) {
      if (connId === excludeConnectionId) continue;
      const ws = this.connectionMap.get(connId);
      if (!ws) continue;

      try {
        if (ws.readyState === 1 /* WebSocket.OPEN */) {
          ws.send(data);
        }
      } catch {
        // send failure — will be cleaned up on disconnect
      }
    }
  }

  /**
   * Send to every connection, optionally skipping one.
   *
   * The exclusion mirrors [broadcastToSession]'s and exists for the same reason:
   * a tab that reports something already acted on it, so echoing it back asks
   * that tab to merge what it just did.
   */
  broadcastToAll(
    type: string,
    payload: Record<string, unknown> = {},
    excludeConnectionId?: string,
  ): void {
    const message: IPCMessage = {
      type,
      payload,
      timestamp: Date.now(),
    };
    const data = JSON.stringify(message);

    for (const [connId, ws] of this.connectionMap) {
      if (connId === excludeConnectionId) continue;
      try {
        if (ws.readyState === 1 /* WebSocket.OPEN */) {
          ws.send(data);
        }
      } catch {
        // send failure — will be cleaned up on disconnect
      }
    }
  }

  // ─── Subscription (Pub/Sub) ─────────────────────────────────────────────────

  subscribe(
    connectionId: string,
    sessionId: string,
    /**
     * Where this session's CLI runs, when the caller knows it. Recorded on the
     * session so anything asking "which project is this?" — per-project
     * settings above all — can answer without threading it through separately.
     */
    workingDir?: string,
  ): void {
    const client = this.clientMap.get(connectionId);
    /*
     * A connection that is already gone cannot subscribe. Handlers resolve
     * asynchronously (loading a session takes a while), so one started before a
     * disconnect can reach this call after [removeConnection] has finished its
     * cleanup. Adding the id then would leave a subscriber that no later
     * disconnect event can remove, and the session would show as open forever
     * (issue #540).
     */
    if (!client) {
      console.error(
        '[node-backend]',
        `Ignored subscribe from removed connection ${connectionId} (session ${sessionId})`,
      );
      return;
    }
    // Already subscribed to the same session — no-op
    if (client.subscribedSessionId === sessionId) {
      return;
    }

    // Unsubscribe from any DIFFERENT session first
    this.unsubscribe(connectionId);

    const session = this.getOrCreateSession(sessionId, workingDir);
    const wasClosed = session.subscribers.size === 0;
    session.subscribers.add(connectionId);
    // A tab arriving is what opens a session, so the lists have to hear about it.
    if (wasClosed) this.announceSessions();
    /*
     * Recorded on every subscribe, not only on the first.
     *
     * The session record is created by whichever call reaches it first, and most
     * of those have no working directory to give — so it was left empty and
     * everything that later asked the session where it lives got nothing. That
     * is how per-project settings stopped being read for permission reviews:
     * `preparePermissionReview` looks the directory up here, got undefined, and
     * merged global settings only. Measured: `workingDir=(none)` while the
     * project had `diffSurface: "ide"` set, and the built-in diff opened anyway.
     *
     * Only ever set, never cleared: a later subscribe without one must not erase
     * what an earlier one knew.
     */
    if (workingDir && !session.workingDir) {
      session.workingDir = workingDir;
    }

    // Cancel pending cleanup if reconnecting within grace period
    const pendingTimer = this.cleanupTimers.get(sessionId);
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      this.cleanupTimers.delete(sessionId);
      logDebug(
        '[node-backend]',
        `Cancelled cleanup timer for session ${sessionId} (subscriber reconnected)`,
      );
    }

    client.subscribedSessionId = sessionId;

    logDebug(
      '[node-backend]',
      `${connectionId} subscribed to session ${sessionId} (subscribers: ${session.subscribers.size})`,
    );

    // A screen that was not there when the CLI asked still has to be able to answer.
    this.sendOpenRequests(connectionId, sessionId);
    this.sendPromptSuggestion(connectionId, sessionId);
  }

  /** Whether [connectionId] is already watching [sessionId]. */
  isSubscribed(connectionId: string, sessionId: string): boolean {
    return this.clientMap.get(connectionId)?.subscribedSessionId === sessionId;
  }

  /** Send one screen the suggestion still standing for [sessionId], if there is one. */
  sendPromptSuggestion(connectionId: string, sessionId: string): void {
    const suggestion = this.sessionRegistry.get(sessionId)?.promptSuggestion;
    if (suggestion) this.sendTo(connectionId, MessageType.CLI_EVENT, suggestion);
  }

  /** Send one screen every question of [sessionId] that nobody has answered yet. */
  sendOpenRequests(connectionId: string, sessionId: string): void {
    for (const request of this.sessionRegistry.get(sessionId)?.openRequests.values() ?? []) {
      this.sendTo(connectionId, MessageType.CLI_EVENT, request);
    }
  }

  /** Remember a `control_request` the CLI sent, until it is answered or cancelled. */
  rememberOpenRequest(sessionId: string, event: Record<string, unknown>): void {
    const requestId = event.request_id;
    if (typeof requestId !== 'string' || !requestId) return;
    this.getOrCreateSession(sessionId).openRequests.set(requestId, event);
  }

  /**
   * The open request the CLI raised for one tool call, as `{ requestId, event }`. A screen of another backend knows a
   * card only by its tool call (it was drawn from the transcript, which has no request numbers), so an answer it hands
   * over is matched to the request this way.
   */
  findOpenRequestByToolUseId(sessionId: string, toolUseId: string): { requestId: string; event: Record<string, unknown> } | undefined {
    for (const [requestId, event] of this.sessionRegistry.get(sessionId)?.openRequests ?? []) {
      const request = event.request as Record<string, unknown> | undefined;
      if (request?.tool_use_id === toolUseId) return { requestId, event };
    }
    return undefined;
  }

  /** The request was answered or cancelled; it no longer needs a card. */
  forgetOpenRequest(sessionId: string, requestId: unknown): void {
    if (typeof requestId !== 'string') return;
    this.sessionRegistry.get(sessionId)?.openRequests.delete(requestId);
  }

  /** Drop the open elicitation a server reported complete. */
  forgetElicitation(sessionId: string, serverName: unknown, elicitationId: unknown): void {
    const open = this.sessionRegistry.get(sessionId)?.openRequests;
    for (const [requestId, event] of open ?? []) {
      const request = event.request as Record<string, unknown> | undefined;
      if (request?.subtype === 'elicitation' && request.mcp_server_name === serverName && request.elicitation_id === elicitationId) {
        open?.delete(requestId);
      }
    }
  }

  /** The open request [requestId] of [sessionId], if nobody has answered it. */
  getOpenRequest(sessionId: string, requestId: string): Record<string, unknown> | undefined {
    return this.sessionRegistry.get(sessionId)?.openRequests.get(requestId);
  }

  /** Whether the CLI of [sessionId] is waiting for a person to answer something. */
  hasOpenRequests(sessionId: string): boolean {
    return (this.sessionRegistry.get(sessionId)?.openRequests.size ?? 0) > 0;
  }

  /** Every request dies with the CLI that asked it. */
  clearOpenRequests(sessionId: string): void {
    this.sessionRegistry.get(sessionId)?.openRequests.clear();
  }

  unsubscribe(connectionId: string): void {
    const client = this.clientMap.get(connectionId);
    if (!client?.subscribedSessionId) return;

    const sessionId = client.subscribedSessionId;
    const session = this.sessionRegistry.get(sessionId);

    if (session) {
      session.subscribers.delete(connectionId);
      // The last tab leaving is what closes a session.
      if (session.subscribers.size === 0) this.announceSessions();
      logDebug(
        '[node-backend]',
        `${connectionId} unsubscribed from session ${sessionId} (subscribers: ${session.subscribers.size})`,
      );

      if (session.subscribers.size === 0) {
        this.scheduleSessionCleanup(sessionId);
      }
    }

    client.subscribedSessionId = null;
  }

  /**
   * Arm the grace timer that ends a session nobody is attached to.
   *
   * The grace is what lets a tab come back: a [subscribe] within the window
   * cancels the timer and the CLI never notices. After it, the session's CLI is
   * killed, because a CLI with no client can no longer be reached by anyone —
   * it is reading a pipe whose other end has no reader.
   *
   * Idempotent: an already-armed session keeps its original deadline rather than
   * having it pushed forward, so repeated arming can never postpone a cleanup
   * indefinitely.
   */
  private scheduleSessionCleanup(sessionId: string): void {
    if (this.cleanupTimers.has(sessionId)) return;
    logDebug(
      '[node-backend]',
      `Session ${sessionId} has no subscribers, scheduling cleanup in ${SESSION_CLEANUP_GRACE_MS}ms`,
    );
    const timer = setTimeout(() => {
      this.cleanupTimers.delete(sessionId);
      const currentSession = this.sessionRegistry.get(sessionId);
      if (currentSession && currentSession.subscribers.size === 0) {
        if (this.isMidTurn(currentSession)) {
          // The screen is gone, not the work: a CLI still producing its turn is not an
          // orphan. Look again after another grace period; the turn's `result` (or
          // its silence) is what ends the wait, so this cannot postpone it forever.
          logDebug(
            '[node-backend]',
            `Session ${sessionId} has no subscribers but its CLI is mid-turn; keeping it for now`,
          );
          this.scheduleSessionCleanup(sessionId);
          return;
        }
        this.cleanupSession(sessionId);
      }
    }, SESSION_CLEANUP_GRACE_MS);
    this.cleanupTimers.set(sessionId, timer);
  }

  /** A message was handed to this session's CLI: its turn is open from now, before the CLI has said a word. */
  noteTurnStarted(sessionId: string): void {
    const session = this.sessionRegistry.get(sessionId);
    if (!session) return;
    session.turnUnanswered = true;
    session.promptSuggestion = null;
  }

  /**
   * A screen reporting whether it is showing. Only the first report of a hidden stretch is
   * kept, so the clock of "hidden for how long" is not restarted by a repeated report.
   */
  setPanelVisibility(connectionId: string, visible: boolean, now: number = Date.now()): void {
    const client = this.clientMap.get(connectionId);
    if (!client) return;
    if (visible) client.hiddenSince = null;
    else if (client.hiddenSince === null) client.hiddenSince = now;
  }

  /**
   * Sessions whose CLI is running for nobody: every screen attached to it has been hidden for
   * at least [hiddenMs], the last turn ended and the CLI has said nothing for at least
   * [quietMs], and it is not waiting on a person (an open request). A session no screen is
   * attached to is not here: [scheduleSessionCleanup] owns that case.
   *
   * Only what this manager knows is judged; queued messages and background work live
   * elsewhere and are checked by the caller before it stops anything.
   */
  idleSessionIds(hiddenMs: number, quietMs: number, now: number = Date.now()): string[] {
    const ids: string[] = [];
    for (const session of this.sessionRegistry.values()) {
      if (!session.process || session.subscribers.size === 0) continue;
      if (session.turnUnanswered || session.holdsScheduledWork || now - session.lastCliEventAt < quietMs) continue;
      if (session.openRequests.size > 0) continue;
      let everyScreenHidden = true;
      for (const connectionId of session.subscribers) {
        const since = this.clientMap.get(connectionId)?.hiddenSince ?? null;
        if (since === null || now - since < hiddenMs) {
          everyScreenHidden = false;
          break;
        }
      }
      if (everyScreenHidden) ids.push(session.sessionId);
    }
    return ids;
  }

  /**
   * Whether the session's CLI can be stopped without cutting anything off: no turn waits for its `result`,
   * nothing is scheduled inside it and no card waits for a person. Background work of its own lives elsewhere
   * and is checked by the caller.
   */
  isSafeToRestart(sessionId: string): boolean {
    const session = this.sessionRegistry.get(sessionId);
    if (!session) return true;
    return !session.turnUnanswered && !session.holdsScheduledWork && session.openRequests.size === 0;
  }

  /**
   * When the turn this session's CLI has in flight began, or null when there is none.
   *
   * Handed to a screen that attaches mid-turn (a reloaded page, a tab opened again), which
   * did not see the turn start and would otherwise draw an idle composer over a running CLI
   * until the answer arrived (#673). A turn that is waiting on a person (an open permission
   * question) counts however quiet it has been, since silence is what waiting looks like.
   */
  getTurnStartedAt(sessionId: string): number | null {
    const session = this.sessionRegistry.get(sessionId);
    if (!session?.process || session.turnStartedAt === 0) return null;
    // Quiet for longer than a turn can be means it hung or was lost, and nobody should be told it is running;
    // unless it is waiting on a person, for whom silence is what waiting looks like.
    const waitingOnPerson = session.openRequests.size > 0;
    if (!waitingOnPerson && Date.now() - session.lastCliEventAt >= TURN_SILENCE_LIMIT_MS) return null;
    return session.turnStartedAt;
  }

  /** A live CLI that is part-way through a turn and has not gone quiet for too long. */
  private isMidTurn(session: SessionRecord): boolean {
    if (!session.process || !session.cliTurnOpen) return false;
    return Date.now() - session.lastCliEventAt < TURN_SILENCE_LIMIT_MS;
  }

  /**
   * Arm the cleanup of every session left with a running CLI and no client.
   *
   * [unsubscribe] already arms one for the ordinary path, where a tab says it is
   * leaving. This is the answer for the paths where nothing says anything: a
   * client that vanished without closing its socket is only noticed later, by
   * the heartbeat, and a session whose subscriber set emptied through any route
   * that did not pass through [unsubscribe] would otherwise hold its CLI
   * forever. Called on the heartbeat tick, so "or at least on a timeout" holds
   * without depending on which event delivered the news.
   *
   * Only sessions with a live process are swept: a record with no process costs
   * nothing and is what an open-but-never-used chat tab looks like.
   *
   * Returns how many timers this sweep armed.
   */
  sweepOrphanSessions(): number {
    let armed = 0;
    for (const session of this.sessionRegistry.values()) {
      if (session.subscribers.size > 0) continue;
      if (!session.process) continue;
      if (this.cleanupTimers.has(session.sessionId)) continue;
      console.error(
        '[node-backend]',
        `Session ${session.sessionId} has a running CLI with no client attached`,
      );
      this.scheduleSessionCleanup(session.sessionId);
      armed++;
    }
    return armed;
  }

  // ─── Accessors ──────────────────────────────────────────────────────────────

  getConnectionCount(): number {
    return this.connectionMap.size;
  }

  /** Connection-count breakdown by client type (status endpoint / status-bar card). */
  getConnectionStats(): ConnectionStats {
    const stats: ConnectionStats = { total: 0, panels: 0, tunnels: 0, browsers: 0, panelIds: [] };
    for (const record of this.clientMap.values()) {
      stats.total++;
      if (record.panelId !== null) {
        stats.panels++;
        stats.panelIds.push(record.panelId);
      } else if (record.origin?.endsWith('.trycloudflare.com')) {
        stats.tunnels++;
      } else {
        stats.browsers++;
      }
    }
    return stats;
  }

  getSessionCount(): number {
    return this.sessionRegistry.size;
  }

  /**
   * Number of sessions with a turn in flight AND a client attached to see it.
   *
   * A session blocked on a permission prompt still counts: the turn has not
   * ended, it is waiting on the user, and the callers of this (the status card,
   * the exit-confirm modal) are asking "is there work that would be lost".
   *
   * A session with no subscriber does NOT count, however busy its last report
   * said it was. Nobody can see that turn, nobody can answer its prompts, and
   * the session is already on its way to being cleaned up — so counting it
   * answers the callers' question with a yes that is not true. It is also what
   * made the reported failure invisible: a backend holding a stranded CLI kept
   * reporting a healthy streaming session, and every reader downstream believed
   * it (issue #479). What those sessions need is [getOrphanSessionCount], which
   * says the true thing about them.
   */
  getStreamingSessionCount(): number {
    let count = 0;
    for (const session of this.sessionRegistry.values()) {
      if (session.subscribers.size === 0) continue;
      if (session.activity === SessionActivity.Running) count++;
      else if (session.activity === SessionActivity.Awaiting) count++;
    }
    return count;
  }

  /**
   * Number of sessions holding a live CLI with no client attached.
   *
   * Normally zero, and briefly non-zero while a session sits in its cleanup
   * grace after the last tab left. A count that stays up is the shape of the
   * reported defect, so it is reported rather than hidden: the failure was hard
   * to see precisely because the status endpoint had no word for it.
   */
  getOrphanSessionCount(): number {
    let count = 0;
    for (const session of this.sessionRegistry.values()) {
      if (session.subscribers.size === 0 && session.process) count++;
    }
    return count;
  }

  /**
   * What every non-idle session is doing, keyed by session id.
   *
   * Idle sessions are left out rather than listed as idle: the map is pushed on
   * every change, and a registry that has accumulated a session per chat tab
   * opened this run would otherwise send a growing list of nothing.
   */
  getSessionActivity(): SessionActivityMap {
    const activity: SessionActivityMap = {};
    // A turn running in the Claude desktop app has no CLI under this backend, so no tab reports it;
    // the desktop app's own record says so. What a tab here reports for the session wins.
    for (const sessionId of this.desktopRunning) activity[sessionId] = SessionActivity.Running;
    // A session another program works on (see sessionTranscriptFollower) shows as running while its transcript grows.
    for (const sessionId of this.externalRunning) activity[sessionId] = SessionActivity.Running;
    // One whose program answered and that the person has not looked at since is unread, which is `done`.
    for (const sessionId of this.externalDone) if (activity[sessionId] === undefined) activity[sessionId] = SessionActivity.Done;
    for (const session of this.sessionRegistry.values()) {
      if (session.activity === SessionActivity.Idle) continue;
      // A tab here that sent a message the backend of another window holds ends the turn it opened as soon as the
      // message is handed over, which reads as a finished turn (`done`). The turn is still running over there, so
      // that `done` must not take the running state away: it is unread only once the other program stops working.
      if (session.activity === SessionActivity.Done && activity[session.sessionId] === SessionActivity.Running) continue;
      activity[session.sessionId] = session.activity;
    }
    return activity;
  }

  /** Sessions with a turn in flight in the Claude desktop app (see desktopSessions.ts). */
  private desktopRunning = new Set<string>();

  /** Sessions run by a program this backend does not run, whose transcript grew a moment ago. */
  private externalRunning = new Set<string>();

  /** Sessions another program ran whose last response the person has not looked at. */
  private externalDone = new Set<string>();

  /**
   * Sessions whose CLI the backend of another IDE window holds (and can be reached): this backend only watches them.
   * A tab here hands what the person does (a message, a stop, an answer) to that backend instead of acting itself.
   */
  private heldElsewhere = new Set<string>();

  /** Mark a session as held by another window's backend (or not), and tell every connection when that moved. */
  setHeldElsewhere(sessionId: string, held: boolean): void {
    if (this.heldElsewhere.has(sessionId) === held) return;
    if (held) this.heldElsewhere.add(sessionId);
    else this.heldElsewhere.delete(sessionId);
    this.announceSessions();
  }

  /** Mark a session another program ran as unread (or read), and tell every connection when that moved. */
  setExternalDone(sessionId: string, unread: boolean): void {
    if (this.externalDone.has(sessionId) === unread) return;
    if (unread) this.externalDone.add(sessionId);
    else this.externalDone.delete(sessionId);
    this.announceSessions();
  }

  /** Mark a session another program works on as running (or not), and tell every connection when that moved. */
  setExternalRunning(sessionId: string, running: boolean): void {
    if (this.externalRunning.has(sessionId) === running) return;
    if (running) this.externalRunning.add(sessionId);
    else this.externalRunning.delete(sessionId);
    this.announceSessions();
  }

  /** Record which sessions are running in the Claude desktop app, and tell every connection when that moved. */
  setDesktopRunning(sessionIds: ReadonlySet<string>): void {
    if (
      sessionIds.size === this.desktopRunning.size &&
      [...sessionIds].every((id) => this.desktopRunning.has(id))
    ) {
      return;
    }
    this.desktopRunning = new Set(sessionIds);
    this.announceSessions();
  }

  /**
   * Ids of the sessions some tab is currently showing.
   *
   * "Open" is a subscriber, which is what a chat tab becomes when it starts
   * viewing a session. A session with none is closed: it exists in the list and
   * on disk, but nothing is watching it, and a session list says so by leaving
   * its marker off rather than by colouring one (issue #449).
   */
  getOpenSessionIds(): string[] {
    const ids: string[] = [];
    for (const session of this.sessionRegistry.values()) {
      // Only a live connection counts: an id with no client behind it is a
      // leftover, not a tab watching the session (issue #540).
      for (const connId of session.subscribers) {
        if (this.clientMap.has(connId)) {
          ids.push(session.sessionId);
          break;
        }
      }
    }
    return ids;
  }

  /** The whole session-list picture, as one payload. */
  getSessionActivityPayload(): { activity: SessionActivityMap; open: string[]; heldElsewhere: string[] } {
    return { activity: this.getSessionActivity(), open: this.getOpenSessionIds(), heldElsewhere: [...this.heldElsewhere] };
  }

  /**
   * Tell every connection what the sessions are doing and which are open.
   *
   * Both travel together because both drive one marker: what colour it is, and
   * whether it is drawn at all. Sending them apart would let a row render with
   * a colour for a session the client still believes is closed.
   */
  private announceSessions(): void {
    this.broadcastToAll(MessageType.SESSION_ACTIVITY_CHANGED, this.getSessionActivityPayload());
  }

  /**
   * Record what a session is doing, and tell every connection when it moved.
   *
   * Only announces on an actual change. The callers fire on events that repeat
   * within a single turn, so announcing unconditionally would put dozens of
   * identical messages on every socket per response.
   */
  setSessionActivity(sessionId: string, activity: SessionActivity): void {
    const session = this.sessionRegistry.get(sessionId);
    if (!session) return;
    if (session.activity === activity) return;
    session.activity = activity;
    this.announceSessions();
  }

  /**
   * A chat screen has said what it is doing; record it for the session.
   *
   * Everything a screen can say is taken at face value, because the screen is
   * where the answer is: [SessionActivity.Running] is the condition its
   * streaming animation is drawn under, and [SessionActivity.Awaiting] is the
   * condition one of its prompts is on screen. The one thing it cannot say is
   * [SessionActivity.Done], which is derived here instead.
   *
   * An `idle` report means one of two different things, and the difference is
   * what the session was doing a moment ago:
   *
   *  - it was running or waiting, so the turn has just ended and nobody has
   *    looked at it yet. That is [SessionActivity.Done].
   *  - it was already idle or already unread, so this is the report a screen
   *    sends whenever it mounts. Treating that as a change would clear an unread
   *    row every time a tab was moved, split or reloaded (issue #456).
   */
  reportSessionActivity(
    sessionId: string,
    reported: SessionActivity.Idle | SessionActivity.Running | SessionActivity.Awaiting,
  ): void {
    // Created rather than looked up, because a report can be the first this
    // backend hears of a session: the screen sends one as it mounts, and whether
    // that beats the subscribe carrying the same id is React's business rather
    // than something to depend on. Dropping it would not cost one message, it
    // would cost the whole turn — reports are sent when something moves, so
    // nothing would say `running` again until the turn ended.
    //
    // A record on its own draws nothing. Rows are drawn for sessions some tab
    // has open, and what opens a session is a subscriber.
    const session = this.getOrCreateSession(sessionId);

    if (reported !== SessionActivity.Idle) {
      this.setSessionActivity(sessionId, reported);
      return;
    }

    const wasBusy =
      session.activity === SessionActivity.Running ||
      session.activity === SessionActivity.Awaiting;
    this.setSessionActivity(sessionId, wasBusy ? SessionActivity.Done : session.activity);
  }

  /**
   * The user has looked at this session, so a finished turn stops being unread.
   *
   * Deliberately narrow: only [SessionActivity.Done] is cleared. A session that
   * is still running must not be silenced by someone glancing at it, which is
   * what a plain "set to idle" would do given that every host sends this the
   * moment its tab becomes the visible one.
   */
  markSessionRead(sessionId: string): void {
    // A session another program ran: its unread state is the one kept here, and it ends for every screen at once.
    this.setExternalDone(sessionId, false);
    const session = this.sessionRegistry.get(sessionId);
    if (!session || session.activity !== SessionActivity.Done) return;
    this.setSessionActivity(sessionId, SessionActivity.Idle);
  }

  getClient(connectionId: string): ClientRecord | undefined {
    return this.clientMap.get(connectionId);
  }

  getClientEnv(connectionId: string): ClientEnv {
    return this.clientMap.get(connectionId)?.env ?? ClientEnv.BROWSER;
  }

  getSession(sessionId: string): SessionRecord | undefined {
    return this.sessionRegistry.get(sessionId);
  }

  /**
   * A session whose CLI is alive and writable for the given workspace, if any.
   *
   * Used to ask a running CLI something instead of spawning a new one for the
   * answer. `workingDir` has to match because MCP configuration is per-project:
   * a `.mcp.json` belongs to one workspace, so another workspace's CLI would
   * report a different set of servers.
   *
   * Returns undefined when no CLI has been spawned yet, which is the ordinary
   * state of a chat tab before its first message. Callers treat that as "ask the
   * CLI the official way instead" rather than as an error.
   */
  findLiveSessionForWorkingDir(workingDir: string): SessionRecord | undefined {
    for (const session of this.sessionRegistry.values()) {
      if (session.workingDir !== workingDir) continue;
      if (session.process?.stdin?.writable) return session;
    }
    return undefined;
  }

  getOrCreateSession(sessionId: string, workingDir?: string): SessionRecord {
    let session = this.sessionRegistry.get(sessionId);
    if (!session) {
      session = {
        sessionId,
        process: null,
        subscribers: new Set(),
        buffer: '',
        workingDir: workingDir ?? '',
        activity: SessionActivity.Idle,
        cliTurnOpen: false,
        turnStartedAt: 0,
        lastCliEventAt: 0,
        inputMode: null,
        effortLevel: null,
        effortPick: null,
        thinkingDisplay: null,
        promptSuggestionEnabled: true,
        accountSpawnKey: '',
        modelUndelivered: false,
        modelSwitch: null,
        accountId: null,
        openRequests: new Map(),
        promptSuggestion: null,
        turnUnanswered: false,
        holdsScheduledWork: false,
      };
      this.sessionRegistry.set(sessionId, session);
    }
    return session;
  }

  // ─── Process accessors ─────────────────────────────────────────────────────

  setProcess(sessionId: string, proc: ChildProcess | null): void {
    const session = this.getOrCreateSession(sessionId);
    session.process = proc;
    if (proc) this.trackUntilClosed(proc);
    // The recorded permission mode describes the LIVE process, so it dies with it.
    // Leaving a stale mode behind would make the next spawn look like a no-op change.
    if (!proc) {
      session.inputMode = null;
      session.cliTurnOpen = false;
      session.turnStartedAt = 0;
      session.turnUnanswered = false;
      session.holdsScheduledWork = false;
    }
    // Same for the pinned effort level: `--effort` pins the process it launched, so
    // once that process is gone nothing is pinned any more.
    if (!proc) session.effortLevel = null;
    // And the thinking display, pinned the same way.
    if (!proc) session.thinkingDisplay = null;
    if (!proc) session.promptSuggestionEnabled = true;
    if (!proc) session.accountSpawnKey = '';
    // A pick the old process refused is the next spawn's `--model`, so nothing is left undelivered.
    if (!proc) {
      session.modelUndelivered = false;
      session.modelSwitch = null;
    }
    // Same for the account: no process means nothing is authenticated as anyone.
    if (!proc) session.accountId = null;
  }

  getProcess(sessionId: string): ChildProcess | null {
    return this.sessionRegistry.get(sessionId)?.process ?? null;
  }

  /** Record the permission mode the session's live CLI process was spawned with. */
  setInputMode(sessionId: string, inputMode: string | null): void {
    const session = this.getOrCreateSession(sessionId);
    session.inputMode = inputMode;
  }

  /** Permission mode the session's live CLI is actually running under, if any. */
  getInputMode(sessionId: string): string | null {
    return this.sessionRegistry.get(sessionId)?.inputMode ?? null;
  }

  /**
   * Record the effort level the session's live CLI process was pinned to with
   * `--effort`, or null when the spawn passed no such flag.
   */
  setEffortLevel(sessionId: string, effortLevel: string | null): void {
    const session = this.getOrCreateSession(sessionId);
    session.effortLevel = effortLevel;
  }

  /** Effort level the session's live CLI is pinned to, or null when it is not pinned. */
  getEffortLevel(sessionId: string): string | null {
    return this.sessionRegistry.get(sessionId)?.effortLevel ?? null;
  }

  /** Record the level the user picked for the session, or null for none (Auto). See `effortPick`. */
  setEffortPick(sessionId: string, effortLevel: string | null): void {
    const session = this.getOrCreateSession(sessionId);
    session.effortPick = effortLevel;
  }

  /** The level the user picked in this session, or null when none was picked. */
  getEffortPick(sessionId: string): string | null {
    return this.sessionRegistry.get(sessionId)?.effortPick ?? null;
  }

  /** Hold a pick made on [connectionId] before its chat had a session. See `pendingEffortPick`. */
  setPendingEffortPick(connectionId: string, effortLevel: string | null): void {
    const client = this.clientMap.get(connectionId);
    if (client) client.pendingEffortPick = effortLevel;
  }

  /**
   * Hand the pick held for [connectionId] to [sessionId], now that the chat has one. Nothing happens when
   * nothing is held, so a session that already has a pick keeps it.
   */
  adoptPendingEffortPick(connectionId: string, sessionId: string): void {
    const client = this.clientMap.get(connectionId);
    if (!client || client.pendingEffortPick === undefined) return;
    this.setEffortPick(sessionId, client.pendingEffortPick);
    client.pendingEffortPick = undefined;
  }

  /**
   * Record the thinking display the session's live CLI process was started with
   * as `--thinking-display`, or null when the spawn passed no such flag.
   */
  setThinkingDisplay(sessionId: string, thinkingDisplay: string | null): void {
    const session = this.getOrCreateSession(sessionId);
    session.thinkingDisplay = thinkingDisplay;
  }

  /** Thinking display the session's live CLI was started with, or null when none was passed. */
  getThinkingDisplay(sessionId: string): string | null {
    return this.sessionRegistry.get(sessionId)?.thinkingDisplay ?? null;
  }

  setAccountSpawnKey(sessionId: string, key: string): void {
    const session = this.sessionRegistry.get(sessionId);
    if (session) session.accountSpawnKey = key;
  }

  getAccountSpawnKey(sessionId: string): string {
    return this.sessionRegistry.get(sessionId)?.accountSpawnKey ?? '';
  }

  /** Record whether the live CLI is still on a model other than the one the user last picked. See `modelUndelivered`. */
  setModelUndelivered(sessionId: string, undelivered: boolean): void {
    const session = this.sessionRegistry.get(sessionId);
    if (session) session.modelUndelivered = undelivered;
  }

  /** Whether the live CLI refused the model the user last picked. */
  isModelUndelivered(sessionId: string): boolean {
    return this.sessionRegistry.get(sessionId)?.modelUndelivered ?? false;
  }

  /** Record the model switch in flight, or null once it has settled. */
  setModelSwitch(sessionId: string, settled: Promise<void> | null): void {
    const session = this.sessionRegistry.get(sessionId);
    if (session) session.modelSwitch = settled;
  }

  /** The model switch in flight, if any. Never rejects. */
  getModelSwitch(sessionId: string): Promise<void> | null {
    return this.sessionRegistry.get(sessionId)?.modelSwitch ?? null;
  }

  /** Record the `promptSuggestionEnabled` setting the session's live CLI process was started under. */
  setPromptSuggestionEnabled(sessionId: string, enabled: boolean): void {
    const session = this.getOrCreateSession(sessionId);
    session.promptSuggestionEnabled = enabled;
  }

  /** Setting the session's live CLI was started under; on, the CLI's default, when nothing was recorded. */
  getPromptSuggestionEnabled(sessionId: string): boolean {
    return this.sessionRegistry.get(sessionId)?.promptSuggestionEnabled ?? true;
  }

  /** Record the saved account the session's live CLI process was spawned as. */
  setAccountId(sessionId: string, accountId: string | null): void {
    const session = this.getOrCreateSession(sessionId);
    session.accountId = accountId;
  }

  /** Saved account the session's live CLI is actually authenticated as, if known. */
  getAccountId(sessionId: string): string | null {
    return this.sessionRegistry.get(sessionId)?.accountId ?? null;
  }

  setBuffer(sessionId: string, buffer: string): void {
    const session = this.sessionRegistry.get(sessionId);
    if (session) {
      session.buffer = buffer;
    }
  }

  getBuffer(sessionId: string): string {
    return this.sessionRegistry.get(sessionId)?.buffer ?? '';
  }

  // ─── Internal ───────────────────────────────────────────────────────────────

  private trackUntilClosed(proc: ChildProcess): void {
    if (this.unclosedProcesses.has(proc)) return;
    this.unclosedProcesses.add(proc);
    proc.once('close', () => this.unclosedProcesses.delete(proc));
  }

  /**
   * Wait for the session CLIs that were signalled to actually leave.
   *
   * Their `close` handlers are what START the MCP container reclaim, so draining
   * the reclaims before any close has fired drains an empty set and the process
   * exits with the work never begun (#363). Bounded, because shutdown cannot hang
   * on a CLI that refuses to die; whatever is missed is left to the exit sweep and
   * to the next backend's orphan sweep.
   */
  async awaitSessionProcessExits(timeoutMs: number): Promise<void> {
    const pending = [...this.unclosedProcesses].map(
      (proc) => new Promise<void>((resolve) => proc.once('close', () => resolve())),
    );
    if (pending.length === 0) return;
    const deadline = new Promise<void>((resolve) => setTimeout(resolve, timeoutMs).unref?.());
    await Promise.race([Promise.all(pending).then(() => undefined), deadline]);
  }

  /**
   * Kill-sweep over every session CLI tree that has not closed. shutdownAll uses it
   * with SIGTERM (graceful path); the process 'exit' hook in server.ts uses it with
   * SIGKILL as the last-resort orphan guard, so it must stay synchronous —
   * 'exit' handlers cannot await.
   */
  killAllSessionProcesses(signal: NodeJS.Signals): number {
    for (const proc of this.unclosedProcesses) {
      Claude.killTree(proc, signal);
    }
    return this.unclosedProcesses.size;
  }

  shutdownAll(): void {
    // Clear all pending cleanup timers
    for (const timer of this.cleanupTimers.values()) {
      clearTimeout(timer);
    }
    this.cleanupTimers.clear();

    this.cancelIdleShutdown('shutting down');

    const killedSessions = this.killAllSessionProcesses('SIGTERM');
    let closedConnections = 0;

    for (const ws of this.connectionMap.values()) {
      ws.close();
      closedConnections++;
    }

    this.sessionRegistry.clear();
    this.connectionMap.clear();
    this.clientMap.clear();
    this.panelIdIndex.clear();
    this.lastFocusedPanelIdStack = [];

    console.error(
      '[node-backend]',
      `Shutdown: killed ${killedSessions} session(s), closed ${closedConnections} connection(s)`,
    );
  }

  /**
   * Toggle the idle-shutdown gate. Enabling cancels any armed timer. Disabling
   * restores the normal regime — and, when there are no /ws connections at that
   * moment, arms the timer immediately: removeConnection() only fires on a
   * connection that existed, so a backend that never received one (eager start,
   * prewarm) would otherwise linger forever.
   */
  setKeepAlive(enabled: boolean): void {
    // No early return on an unchanged value: the initial state is false, yet the
    // very first SET_KEEP_ALIVE(false) push must still arm the timer below when
    // the backend has no /ws connections (the eager-start/prewarm case).
    if (this.keepAlive !== enabled) {
      console.error('[node-backend]', `Keep-alive ${enabled ? 'enabled' : 'disabled'}`);
    }
    this.keepAlive = enabled;

    if (enabled) {
      this.cancelIdleShutdown('keep-alive enabled');
    } else if (this.connectionMap.size === 0) {
      this.scheduleIdleShutdown();
    }
  }

  isKeepAlive(): boolean {
    return this.keepAlive;
  }

  setIdleShutdownHandler(handler: () => void): void {
    this.idleShutdownHandler = handler;
  }

  private scheduleIdleShutdown(): void {
    if (this.keepAlive) return;
    if (this.idleShutdownTimer !== null) return;
    // Dev/testing escape hatch: a standalone `pnpm dev` backend has no respawner,
    // so idle shutdown would kill it whenever the browser disconnects briefly.
    if (disableIdleShutdown) return;

    console.error(
      '[node-backend]',
      `No active connections. Idle shutdown scheduled in ${IDLE_SHUTDOWN_GRACE_MS}ms`,
    );
    this.idleShutdownTimer = setTimeout(() => {
      console.error('[node-backend]', 'Idle shutdown grace period elapsed. Shutting down.');
      // The timer has fired — null it out so shutdownAll()'s cancelIdleShutdown()
      // no-ops instead of logging a misleading "timer cancelled" line.
      this.idleShutdownTimer = null;
      this.idleShutdownHandler();
    }, IDLE_SHUTDOWN_GRACE_MS);
  }

  private cancelIdleShutdown(reason: string): void {
    if (this.idleShutdownTimer === null) return;

    clearTimeout(this.idleShutdownTimer);
    this.idleShutdownTimer = null;
    logDebug('[node-backend]', `Idle shutdown timer cancelled (${reason})`);
  }

  private cleanupSession(sessionId: string): void {
    const session = this.sessionRegistry.get(sessionId);
    if (!session) return;

    if (session.process) {
      console.error(
        '[node-backend]',
        `Killing process for session ${sessionId} (PID: ${session.process.pid})`,
      );
      Claude.killTree(session.process);
      session.process = null;
    }

    this.sessionRegistry.delete(sessionId);
    console.error('[node-backend]', `Session ${sessionId} cleaned up`);
  }
}
