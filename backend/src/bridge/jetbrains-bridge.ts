import type { Bridge, ViewAddress } from './bridge-interface';
import type { HostClipboardContents, NativeDropEntry } from '../core/types';
import type { WebSocket } from 'ws';
import { extractRoutingPath, selectRpcClientIndex } from './rpc-routing';
import { canOpenSystemDialog, pickWithSystemDialog, saveWithSystemDialog } from './system-file-dialog';
import { writeFile } from 'fs/promises';
import { isDebugEnabled, logDebug } from '../logging/log-level';
import { readSettingsFile,readMergedSettings } from '../core/features/settings';
import { MessageType, type CommitMessageShortcut } from '../shared';

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id: string;
  method: string;
  params: Record<string, unknown>;
}

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

interface JsonRpcNotification {
  jsonrpc: '2.0';
  method: string;
  params: Record<string, unknown>;
}

export type NotificationHandler = (method: string, params: Record<string, unknown>) => void;

interface PendingRequest {
  resolve: (value: Record<string, unknown>) => void;
  reject: (error: Error) => void;
  /** Absent for the methods below, which have no deadline to run out. */
  timer?: ReturnType<typeof setTimeout>;
  /** The client the request went to, so its disconnect can settle the promise. */
  client: WebSocket;
  method: string;
}

const REQUEST_TIMEOUT_MS = 10_000;

/** The IDE's answer about the commit message shortcut, as the screen reads it. */
function commitMessageShortcutOf(result: Record<string, unknown>): CommitMessageShortcut {
  const text = result['text'];
  const conflicts = result['conflicts'];
  return {
    available: true,
    text: typeof text === 'string' && text !== '' ? text : null,
    conflicts: Array.isArray(conflicts) ? conflicts.filter((name): name is string => typeof name === 'string') : [],
  };
}

/**
 * Methods whose answer arrives only after a person has finished with a dialog.
 *
 * These get no deadline. The IDE opens a modal file chooser and returns nothing
 * until the user picks something, and a person browsing for a file routinely
 * takes longer than the timeout the other methods live under. When the deadline
 * fired we dropped the pending request, so the paths Kotlin sent back on OK
 * arrived at a caller that no longer existed and the attachment never appeared
 * — the chooser had opened and closed normally, which is what made it look like
 * the picker worked and the UI simply ignored it (#481).
 *
 * No timeout rather than a longer one: any number we pick here is a guess about
 * how long a person is allowed to take, and being wrong brings the same bug
 * back. What actually ends these requests is the IDE answering or the client
 * disconnecting, and both are handled.
 */
const HUMAN_INTERACTIVE_METHODS = new Set<string>([
  MessageType.PICK_FILES,
  MessageType.SAVE_FILE,
]);

/**
 * Bridge that communicates with IDE hosts via WebSocket JSON-RPC.
 *
 * IDE connects to /rpc WebSocket endpoint; this bridge sends JSON-RPC requests
 * to connected IDE clients and receives responses.
 *
 * Unlike the old stdio-based approach, WebSocket allows reconnection —
 * if the IDE restarts, it can reconnect to the already-running backend.
 */
export class JetBrainsBridge implements Bridge {
  private idCounter = 0;
  private pendingRequests = new Map<string, PendingRequest>();
  private rpcClients = new Set<WebSocket>();
  // Project roots each IDE client serves, used to route cross-IDE requests.
  // An entry is added on REGISTER_PROJECT_ROOTS and removed when the socket closes.
  private clientRoots = new Map<WebSocket, string[]>();
  private notificationHandlers = new Map<string, NotificationHandler>();

  /**
   * Told the live host count whenever a host connects or disconnects.
   *
   * The count is what says whether any IDE is still there, and the bridge is the only
   * place that knows it. Reported rather than polled: a socket close is an event, and
   * asking for it on a timer would only reintroduce the delay this replaces.
   */
  private hostCountListener?: (count: number) => void;

  /**
   * Files a review is waiting on, and who to tell when one moves.
   *
   * The IDE reports every save it sees (FILE_SAVED); this is what turns that
   * firehose into "did anything we care about change". Kept here rather than in
   * the backend because the backend must not know which host is reporting —
   * that is the whole point of the bridge (#359).
   */
  private fileWatchers = new Map<string, Set<() => void>>();

  /**
   * Relay an IDE-reported save to whoever is watching that file.
   *
   * Called by the FILE_SAVED notification handler, which the server registers
   * once at startup. Paths are normalised because the IDE spells them with the
   * host's separators while the CLI's tool input may not.
   */
  reportFileSaved(filePath: string): void {
    const listeners = this.fileWatchers.get(normaliseWatchPath(filePath));
    if (!listeners) return;
    for (const listener of listeners) {
      try {
        listener();
      } catch (err) {
        console.error('[node-backend]', 'A file-change listener threw:', err);
      }
    }
  }

  /**
   * Watch by subscribing to what the IDE already tells us, rather than opening
   * a watcher of our own: the host maintains the VFS, and a second watcher on
   * the same file would only duplicate what it already knows.
   */
  async watchFile(filePath: string, onChanged: () => void): Promise<() => void> {
    const key = normaliseWatchPath(filePath);
    let listeners = this.fileWatchers.get(key);
    if (!listeners) {
      listeners = new Set();
      this.fileWatchers.set(key, listeners);
    }
    listeners.add(onChanged);

    return () => {
      const current = this.fileWatchers.get(key);
      if (!current) return;
      current.delete(onChanged);
      if (current.size === 0) this.fileWatchers.delete(key);
    };
  }

  onNotification(method: string, handler: NotificationHandler): void {
    this.notificationHandlers.set(method, handler);
  }

  /**
   * Register the listener that follows how many IDE hosts are attached. Set once at
   * startup by the server, which turns the count into a host-liveness verdict.
   */
  setHostCountListener(listener: (count: number) => void): void {
    this.hostCountListener = listener;
    listener(this.rpcClients.size);
  }

  private reportHostCount(): void {
    this.hostCountListener?.(this.rpcClients.size);
  }

  addRpcClient(ws: WebSocket): void {
    this.rpcClients.add(ws);
    this.reportHostCount();
    console.error('[node-backend]', 'RPC client connected');

    // Push the current hostMode to the freshly connected IDE. The backend is the
    // single source of truth for settings; on WSL2 the IDE-side JVM home and the
    // Linux home diverge, so Kotlin cannot read the settings file reliably and would
    // otherwise fall back to EDITOR_TAB (issue #7). Read it from the same file the
    // webview writes through, then notify just this socket. Fire-and-forget — a read
    // failure must not break RPC client registration.
    readSettingsFile()
      .then((settings) => {
        // A window that has already said which project it serves is told that project's own value by
        // pushMergedHostMode. This global value must not land after it and overwrite it (#713).
        if ((this.clientRoots.get(ws) ?? []).length > 0) return;
        const hostMode = typeof settings.hostMode === 'string' ? settings.hostMode : 'editor-tab';
        this.pushHostMode(hostMode, ws);
      })
      .catch((err) => {
        console.error('[node-backend]', 'Failed to push hostMode on RPC connect:', err);
      });

    ws.on('message', (data: Buffer) => {
      const trimmed = data.toString().trim();
      if (!trimmed) return;

      let parsed: JsonRpcResponse | JsonRpcNotification;
      try {
        parsed = JSON.parse(trimmed) as JsonRpcResponse | JsonRpcNotification;
      } catch {
        console.error('[node-backend]', 'Failed to parse JSON-RPC message:', trimmed);
        return;
      }

      // Notification (Kotlin → Node, no id): dispatch to registered handler.
      if (!('id' in parsed) || !parsed.id) {
        const notification = parsed as JsonRpcNotification;
        // Built-in: an IDE advertising the project roots it serves. Handled here
        // (not via notificationHandlers) because it is bound to *this* socket.
        if (notification.method === MessageType.REGISTER_PROJECT_ROOTS) {
          const roots = parseProjectRoots(notification.params);
          this.clientRoots.set(ws, roots);
          // Now that we know which project this IDE serves, re-push hostMode using
          // the *merged* value. The connect-time push above could only read the
          // global file — the roots had not been announced yet — so a project that
          // overrides hostMode would otherwise never reach the IDE (issue #7).
          this.pushMergedHostMode(ws, roots[0]);
          return;
        }
        const handler = this.notificationHandlers.get(notification.method);
        if (handler) {
          handler(notification.method, notification.params ?? {});
        } else {
          console.error('[node-backend]', `No handler for JSON-RPC notification: ${notification.method}`);
        }
        return;
      }

      // Response to one of our outgoing requests.
      const response = parsed as JsonRpcResponse;
      const pending = this.pendingRequests.get(response.id);
      if (!pending) return;

      clearTimeout(pending.timer);
      this.pendingRequests.delete(response.id);

      if (response.error) {
        // `rpcMessage` is the host's own sentence, for callers that show it to the person
        // instead of the wrapped one a log wants.
        const rpcError: Error & { rpcMessage?: string } = new Error(
          `JSON-RPC error ${response.error.code}: ${response.error.message}`,
        );
        rpcError.rpcMessage = response.error.message;
        pending.reject(rpcError);
      } else {
        pending.resolve(response.result ?? {});
      }
    });

    ws.on('close', () => {
      this.rpcClients.delete(ws);
      this.clientRoots.delete(ws);
      this.reportHostCount();

      // Settle whatever this client still owed us. The deadline used to do this
      // for every method, but the ones that wait on a person no longer carry
      // one, so a closed IDE would otherwise leave those callers waiting for an
      // answer that can never arrive.
      for (const [id, pending] of this.pendingRequests) {
        if (pending.client !== ws) continue;
        clearTimeout(pending.timer);
        this.pendingRequests.delete(id);
        pending.reject(new Error(`IDE disconnected before answering ${pending.method} (id=${id})`));
      }

      console.error('[node-backend]', 'RPC client disconnected');
    });
  }

  /**
   * Whether at least one IDE host RPC client is currently connected and open.
   * Lets the handler layer route a browser client's `openFile` to the IDE when
   * one is attached (jump-to-line in the editor) instead of the OS opener.
   */
  isConnected(): boolean {
    return [...this.rpcClients].some((ws) => ws.readyState === 1);
  }

  /**
   * Pick the RPC client for an outgoing request. When several IDE hosts share
   * this backend, [routingPath] (a file path or workingDir) selects the client
   * whose registered project root best matches. Falls back to the first open
   * client when there is no path or no match — preserving single-IDE behaviour.
   */
  private getRpcClient(routingPath?: string): WebSocket | null {
    const clients = [...this.rpcClients];
    const idx = selectRpcClientIndex(
      clients.map((ws) => ({ roots: this.clientRoots.get(ws) ?? [], isOpen: ws.readyState === 1 })),
      routingPath,
    );
    return idx >= 0 ? clients[idx] : null;
  }

  private request(method: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const client = this.getRpcClient(extractRoutingPath(params));
      logDebug('[node-backend]', `[DEBUG:bridge.request] method=${method}, rpcClients.size=${this.rpcClients.size}, client=${client ? `readyState=${client.readyState}` : 'null'}`);
      if (!client) {
        reject(new Error(`No RPC client connected — cannot send JSON-RPC request "${method}"`));
        return;
      }

      const id = `rpc-${++this.idCounter}`;

      const timer = HUMAN_INTERACTIVE_METHODS.has(method)
        ? undefined
        : setTimeout(() => {
            this.pendingRequests.delete(id);
            reject(new Error(`JSON-RPC request ${method} (id=${id}) timed out after ${REQUEST_TIMEOUT_MS}ms`));
          }, REQUEST_TIMEOUT_MS);

      this.pendingRequests.set(id, { resolve, reject, timer, client, method });

      const request: JsonRpcRequest = {
        jsonrpc: '2.0',
        id,
        method,
        params,
      };

      if (isDebugEnabled()) {
        logDebug('[node-backend]', `[DEBUG:bridge.request] sending: ${redactRpcLog(request)}`);
      }
      client.send(JSON.stringify(request) + '\n');
    });
  }

  /**
   * Send a JSON-RPC notification (no id, so no response is expected) to one IDE
   * client, or broadcast it to every connected client when [target] is omitted.
   * Used for Node→Kotlin state pushes that don't need an answer.
   */
  private notify(method: string, params: Record<string, unknown>, target?: WebSocket): void {
    const notification: JsonRpcNotification = { jsonrpc: '2.0', method, params };
    const payload = JSON.stringify(notification) + '\n';
    const clients = target ? [target] : [...this.rpcClients];
    for (const client of clients) {
      if (client.readyState !== 1) continue;
      client.send(payload);
    }
  }

  /**
   * Push the current `hostMode` (`editor-tab` | `tool-window`) to the IDE so Kotlin
   * can cache it and route chat windows synchronously. The backend is the single
   * source of truth for settings (CLAUDE.md), so Kotlin no longer reads the settings
   * file for hostMode — it relies on this push (on RPC connect and on every hostMode
   * save). Pass [target] to address one socket; omit it to reach all IDEs. See #7.
   */
  pushHostMode(hostMode: string, target?: WebSocket): void {
    this.notify(MessageType.HOST_MODE_CHANGED, { hostMode }, target);
  }

  /**
   * Push a saved `hostMode` to the IDE windows that serve [projectPath].
   *
   * A project-scoped save must not reach unrelated projects: flipping the chat
   * host in a window the user never touched is exactly the "my setting changed
   * by itself" symptom of issue #7. With no [projectPath] (a global save) every
   * client is addressed, but each window serving a project is told the value that applies
   * to that project, so a project that chose its own host keeps it (#713).
   */
  pushHostModeForProject(hostMode: string, projectPath?: string): void {
    if (!projectPath) {
      for (const ws of this.rpcClients) {
        const root = (this.clientRoots.get(ws) ?? [])[0];
        if (root) this.pushMergedHostMode(ws, root);
        else this.pushHostMode(hostMode, ws);
      }
      return;
    }
    for (const ws of this.rpcClients) {
      if ((this.clientRoots.get(ws) ?? []).includes(projectPath)) {
        this.pushHostMode(hostMode, ws);
      }
    }
  }

  /**
   * Re-push the effective hostMode to the windows serving [projectPath]. Used after a project drops its own
   * `hostMode` (reset to the global one), when there is no new value to carry but the cached one is stale (#713).
   */
  refreshHostModeForProject(projectPath: string): void {
    for (const ws of this.rpcClients) {
      if ((this.clientRoots.get(ws) ?? []).includes(projectPath)) this.pushMergedHostMode(ws, projectPath);
    }
  }

  /**
   * Read the effective (global + project) hostMode and push it to one socket.
   * Fire-and-forget: a settings read failure must never break RPC handling.
   */
  private pushMergedHostMode(ws: WebSocket, projectPath?: string): void {
    if (!projectPath) return;
    readMergedSettings(projectPath)
      .then(({ settings }) => {
        const hostMode = typeof settings.hostMode === 'string' ? settings.hostMode : 'editor-tab';
        this.pushHostMode(hostMode, ws);
      })
      .catch((err) => {
        console.error('[node-backend]', 'Failed to push merged hostMode:', err);
      });
  }

  async openFile(path: string, line?: number, column?: number): Promise<void> {
    const result = await this.request(MessageType.OPEN_FILE, { path, line, column });
    // The IDE answers `ok:false` when it could neither open the file in an editor nor
    // hand it to the system's default app. Surface that instead of acking success.
    if (result.ok === false) throw new Error(`The IDE could not open ${path}`);
  }

  async openFileWithSystemApp(path: string): Promise<void> {
    const result = await this.request(MessageType.OPEN_FILE_WITH_SYSTEM_APP, { path });
    if (result.ok === false) throw new Error(`The IDE could not open ${path} with the system app`);
  }

  async revealFile(path: string): Promise<void> {
    const result = await this.request(MessageType.REVEAL_FILE, { path });
    if (result.ok === false) throw new Error(`The IDE could not show ${path} in the file manager`);
  }

  async openDiff(params: {
    filePath: string;
    oldContent: string;
    newContent: string;
    toolUseId?: string;
    sessionId?: string;
    controlRequestId?: string;
    sessionAllowHolds?: boolean;
  }): Promise<void> {
    await this.request(MessageType.OPEN_DIFF, params);
  }

  async openDiffTab(params: { toolUseId: string }): Promise<void> {
    await this.request(MessageType.OPEN_DIFF_TAB, params);
  }

  async closeDiffTab(params: { toolUseId: string }): Promise<void> {
    await this.request(MessageType.CLOSE_DIFF_TAB, params);
  }

  async applyDiff(params: {
    filePath: string;
    newContent: string;
    toolUseId?: string;
  }): Promise<{ applied: boolean }> {
    const result = await this.request(MessageType.APPLY_DIFF, params);
    return { applied: result['applied'] === true };
  }

  async rejectDiff(params: { toolUseId?: string }): Promise<void> {
    await this.request(MessageType.REJECT_DIFF, params ?? {});
  }

  async closeDiff(params: { toolUseId: string }): Promise<void> {
    await this.request(MessageType.CLOSE_DIFF, params);
  }

  async refreshFiles(params: { paths: string[] }): Promise<void> {
    await this.request(MessageType.REFRESH_FILES, { paths: params.paths });
  }

  async notifyReviewBaseChanged(params: {
    toolUseId: string;
    filePath: string;
    reason: 'changed' | 'unreadable' | 'no-longer-applies';
    overlapsAccepted: boolean;
    blockedApproval: boolean;
  }): Promise<void> {
    await this.request(MessageType.REVIEW_BASE_CHANGED, { ...params });
  }

  async redrawReview(params: {
    toolUseId: string;
    filePath: string;
    oldContent: string;
    newContent: string;
  }): Promise<void> {
    await this.request(MessageType.REDRAW_REVIEW, { ...params });
  }

  async createSession(workingDir?: string): Promise<void> {
    await this.request(MessageType.CREATE_SESSION, workingDir ? { workingDir } : {});
  }

  async newTab(workingDir?: string, path?: string): Promise<void> {
    const params: Record<string, unknown> = {};
    if (workingDir) params.workingDir = workingDir;
    if (path) params.path = path;
    await this.request(MessageType.NEW_TAB, params);
  }

  async openTab(path: string, workingDir?: string): Promise<void> {
    const params: Record<string, unknown> = { path };
    if (workingDir) params.workingDir = workingDir;
    await this.request(MessageType.OPEN_TAB, params);
  }

  async setTabName(panelId: string, name: string): Promise<void> {
    await this.request(MessageType.SET_TAB_NAME, { panelId, name });
  }

  async openTerminal(workingDir: string): Promise<void> {
    await this.request(MessageType.OPEN_TERMINAL, { workingDir });
  }

  async openDevTools(view: ViewAddress = {}): Promise<void> {
    await this.request(MessageType.OPEN_DEV_TOOLS, { ...view });
  }

  async getDevToolsAvailable(view: ViewAddress = {}): Promise<boolean> {
    // Addressed like openDevTools, so the tab asked is the one that would open them.
    const result = await this.request(MessageType.GET_DEV_TOOLS_AVAILABLE, { ...view });
    return result['available'] !== false;
  }

  async openUrl(url: string): Promise<void> {
    await this.request(MessageType.OPEN_URL, { url });
  }

  async pickFiles(options: {
    mode: 'files' | 'folders' | 'both';
    multiple?: boolean;
  }): Promise<{ paths: string[] }> {
    const { mode, multiple = true } = options;
    // Files and folders are picked in the operating system's own window, the one standalone mode
    // opens, so it looks the same in every IDE version. The IDE answers that the window is this
    // backend's to open, unless the person cannot see this machine's screen.
    const systemDialogAvailable = canOpenSystemDialog();
    const result = await this.request(MessageType.PICK_FILES, { mode, multiple, systemDialogAvailable });
    if (result['useSystemDialog'] === true) {
      try {
        const picked = await pickWithSystemDialog(mode, multiple);
        if (process.platform !== 'win32') return picked;
        // Written with forward slashes, as the IDE writes its own paths.
        return { paths: picked.paths.map((path) => path.replace(/\\/g, '/')) };
      } catch (err) {
        console.error('[node-backend]', 'The system file window failed, using the IDE window:', err);
        return this.pathsOf(await this.request(MessageType.PICK_FILES, { mode, multiple, systemDialogAvailable: false }));
      }
    }
    return this.pathsOf(result);
  }

  private pathsOf(result: Record<string, unknown>): { paths: string[] } {
    const paths = result['paths'];
    return { paths: Array.isArray(paths) ? (paths as string[]) : [] };
  }

  async saveFile(options: {
    suggestedName: string;
    contents: string;
  }): Promise<{ path: string | null }> {
    // The same window as standalone mode, for the same reason as pickFiles: the IDE's own save
    // window is not the operating system's on Windows.
    const params = { ...options, systemDialogAvailable: canOpenSystemDialog() };
    const result = await this.request(MessageType.SAVE_FILE, params);
    if (result['useSystemDialog'] !== true) return this.savedPathOf(result);

    let chosen: string | null;
    try {
      chosen = await saveWithSystemDialog(options.suggestedName);
    } catch (err) {
      console.error('[node-backend]', 'The system save window failed, using the IDE window:', err);
      return this.savedPathOf(await this.request(MessageType.SAVE_FILE, { ...params, systemDialogAvailable: false }));
    }
    if (chosen === null) return { path: null };
    await writeFile(chosen, options.contents, 'utf-8');
    return { path: process.platform === 'win32' ? chosen.replace(/\\/g, '/') : chosen };
  }

  private savedPathOf(result: Record<string, unknown>): { path: string | null } {
    const path = result['path'];
    return { path: typeof path === 'string' && path !== '' ? path : null };
  }

  async updatePlugin(): Promise<void> {
    await this.request(MessageType.UPDATE_PLUGIN, {});
  }

  async getCommitMessageShortcut(workingDir?: string): Promise<CommitMessageShortcut> {
    const result = await this.request(MessageType.GET_COMMIT_MESSAGE_SHORTCUT, workingDir ? { workingDir } : {});
    return commitMessageShortcutOf(result);
  }

  async setCommitMessageShortcut(shortcut: string | null, workingDir?: string): Promise<CommitMessageShortcut> {
    const params = workingDir ? { shortcut, workingDir } : { shortcut };
    return commitMessageShortcutOf(await this.request(MessageType.SET_COMMIT_MESSAGE_SHORTCUT, params));
  }

  async requiresRestart(): Promise<boolean> {
    const result = await this.request(MessageType.REQUIRES_RESTART, {});
    return result['requiresRestart'] === true;
  }

  async getIdeRoot(workingDir?: string): Promise<string | null> {
    const result = await this.request(MessageType.GET_IDE_ROOT, workingDir ? { workingDir } : {});
    const ideRoot = result['ideRoot'];
    return typeof ideRoot === 'string' && ideRoot.length > 0 ? ideRoot : null;
  }

  async getDebugLogging(): Promise<boolean> {
    const result = await this.request(MessageType.GET_DEBUG_LOGGING, {});
    return result['enabled'] === true;
  }

  async setDebugLogging(enabled: boolean): Promise<void> {
    await this.request(MessageType.SET_DEBUG_LOGGING, { enabled });
  }

  async showNotification(params: {
    title: string;
    body: string;
    workingDir?: string;
    panelId?: string;
  }): Promise<{ shown: boolean; ideFocused: boolean; activateBundleId?: string }> {
    const result = await this.request(MessageType.SHOW_NOTIFICATION, params);
    const activateBundleId = result['activateBundleId'];
    return {
      shown: result['shown'] === true,
      // Default ideFocused to true so we never raise a spurious OS notification
      // when the field is missing/malformed.
      ideFocused: result['ideFocused'] !== false,
      // The IDE omits this on every platform but macOS, and an older IDE that
      // predates the field omits it everywhere; both mean "raise the banner
      // without a click target" rather than "do not raise it".
      activateBundleId:
        typeof activateBundleId === 'string' && activateBundleId.length > 0
          ? activateBundleId
          : undefined,
    };
  }

  async focusSession(params: { panelId?: string }): Promise<void> {
    // A request, not a notification, even though the answer is empty.
    //
    // The IDE routes the two differently: a message with no `id` never reaches
    // the RPC dispatcher at all, it goes to a separate notification callback.
    // Sending this as a notification means the IDE silently never hears it, and
    // the click does nothing — which is exactly what happened before this
    // comment existed.
    await this.request(MessageType.FOCUS_SESSION, params);
  }

  async setPrimarySelection(params: { text: string; workingDir?: string }): Promise<void> {
    // A request for the same reason as focusSession: a message with no `id` never
    // reaches the IDE's RPC dispatcher, so a notification would be dropped here.
    // `workingDir` is what picks the IDE when several share this backend.
    await this.request(MessageType.SET_PRIMARY_SELECTION, params);
  }

  async getPrimarySelection(params: { workingDir?: string }): Promise<string | null> {
    const result = await this.request(MessageType.GET_PRIMARY_SELECTION, params);
    const text = result['text'];
    return typeof text === 'string' && text.length > 0 ? text : null;
  }

  async getClipboard(params: { workingDir?: string }): Promise<HostClipboardContents> {
    const result = await this.request(MessageType.GET_CLIPBOARD, params);
    return parseClipboardResult(result);
  }

  async setClipboard(params: { text: string; html?: string; workingDir?: string }): Promise<void> {
    await this.request(MessageType.SET_CLIPBOARD, params);
  }
}

/**
 * Read the files out of a GET_CLIPBOARD answer: each is `{ path, type }`, a malformed
 * element is dropped, and an IDE that predates files answers none.
 */
function parseClipboardFiles(raw: unknown): NativeDropEntry[] {
  if (!Array.isArray(raw)) return [];
  const files: NativeDropEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as { path?: unknown; type?: unknown };
    if (typeof candidate.path !== 'string' || !candidate.path) continue;
    files.push({ path: candidate.path, type: candidate.type === 'folder' ? 'folder' : 'file' });
  }
  return files;
}

/**
 * Read the `text`, `image` and `files` out of a GET_CLIPBOARD answer. A field that is
 * missing, empty or of the wrong shape counts as "not on the clipboard", so an
 * older IDE that does not know the method (and answers with an error) or a host
 * that sends something odd costs the user one paste instead of raising a fault.
 */
export function parseClipboardResult(result: Record<string, unknown>): HostClipboardContents {
  const text = result['text'];
  const image = result['image'];
  const imageFields =
    typeof image === 'object' && image !== null ? (image as Record<string, unknown>) : null;
  const mimeType = imageFields?.['mimeType'];
  const base64 = imageFields?.['base64'];
  return {
    text: typeof text === 'string' && text.length > 0 ? text : null,
    image:
      typeof mimeType === 'string' && mimeType.length > 0 && typeof base64 === 'string' && base64.length > 0
        ? { mimeType, base64 }
        : null,
    files: parseClipboardFiles(result['files']),
  };
}

/**
 * Extract the `roots` string array from a REGISTER_PROJECT_ROOTS notification's
 * params, dropping any non-string entries. Returns [] when absent or malformed.
 */
export function parseProjectRoots(params: Record<string, unknown> | undefined): string[] {
  const roots = params?.['roots'];
  if (!Array.isArray(roots)) return [];
  return roots.filter((r): r is string => typeof r === 'string' && r.length > 0);
}

/**
 * Serialize a JSON-RPC request for the debug log with bootstrap credentials
 * masked. A single-use pairing code rides inside OPEN_URL's `params.url` as
 * `?pair=<code>` — the credential the webview redeems for the stable control-channel
 * token. Logging it verbatim would let anyone who can read the process logs
 * (idea.log / stdout) redeem it first and hijack the token — the same class of
 * secret leak that #208 closes for argv, via the log channel instead. Mirrors the
 * Kotlin-side `pair=<redacted>` masking in ClaudeCodePanel's URL log. `token` is
 * masked too as defense in depth.
 */
export function redactRpcLog(request: JsonRpcRequest): string {
  if (request.method === MessageType.SET_PRIMARY_SELECTION || request.method === MessageType.SET_CLIPBOARD) {
    // The text is whatever the user selected in the chat, so only its length is logged (#513).
    const text = request.params?.['text'];
    const length = typeof text === 'string' ? text.length : 0;
    return JSON.stringify({ ...request, params: { ...request.params, text: `<redacted:${length} chars>` } });
  }
  return JSON.stringify(request).replace(/([?&](?:pair|token)=)[^"&\\]+/gi, '$1<redacted>');
}

/**
 * Compare file paths the way the two sides spell them.
 *
 * The IDE reports saves with the host's separators; a path taken from the CLI's
 * tool input may use the other kind, and case differs on Windows and APFS. A
 * miss here is a missed warning, so it errs toward matching.
 */
function normaliseWatchPath(p: string): string {
  return p.replace(/\\/g, '/').toLowerCase();
}
