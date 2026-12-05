import { updateInstalledExtendKit, updateInstalledSessionMcp } from './core/extend-kit-update';
import { syncDesktopWatch } from './core/features/desktopSync';
import { startCliAutoUpdate } from './core/cli-auto-update';
import { createLoopbackRequest } from './ws/loopback-request';
import { execFileSync, execSync } from 'child_process';
import { selectKillablePids } from './core/port-utils';
import { consoleSafeExecOptions } from './core/console-safe';
import { startWebSocketServer, type BridgeMap } from './ws/ws-server';
import { BrowserBridge } from './bridge/browser-bridge';
import { JetBrainsBridge } from './bridge/jetbrains-bridge';
import { handleMessage } from './core/handlers/index';
import { getPluginVersion } from './core/handlers/getVersion';
import { MigrationContext } from './core/entities/migration/Migration';
import { MigrationRunner } from './core/entities/migration/MigrationRunner';
import { StartupMigrations } from './core/entities/migration/StartupMigrations';
import { migrationStatus } from './core/features/migration-status';
import { unreadFolderRetry } from './core/features/unread-folder-retry';
import { migrationRetry } from './core/features/migration-retry';
import { onHostDebugLoggingChanged } from './core/features/debugLogging';
import { MIGRATIONS } from './core/migrations/registry';
import { initSettingsWatcher, stopSettingsWatcher } from './core/features/settings-watcher';
import { applyDefaultViewChange } from './core/features/currentChatScreen';
import { migrateSettingsToCorrectStore } from './core/features/settings-migration';
import { ensureProfile } from './core/features/profile';
import { resolveWhatsNewOnStartup } from './core/features/whats-new';
import { claimSponsorByInstall } from './core/features/license-claim';
import { trackEvent, reportBackendError } from './core/features/telemetry';
import { restoreTunnelState } from './core/features/tunnel-manager';
import { tunnelPairing } from './core/features/tunnel-pairing';
import { onSleepGuardStatusChange, restoreSleepGuardState } from './core/features/sleep-guard';
import { registerAutoResumeHook } from './core/features/auto-resume';
import { isJetBrainsMode, serverPort, serverHost, webviewDir } from './config/environment';
import { parseResolveDiffParams, resolveDiffReview } from './core/features/resolveDiff';
import { refreshReviewAgainstDisk } from './core/features/refreshReview';
import { peekPreview } from './core/features/diffPreview';
import { carryEditAcrossRefresh } from './core/features/carryEditAcrossRefresh';
import { refreshOutcomeNotice } from './core/features/refreshOutcomeNotice';
import { initLogger, getLogger } from './logging';
import { LogWebSocketServer } from './logging/log-ws';
import { Claude } from './core/claude';
import { checkPowerShell } from './core/win-job';
import { sweepOrphanCliProcesses } from './core/cli-registry';
import { removeContainersById } from './core/mcp-container-reclaimer';
import { startParentWatchdog, resolveWatchedPid } from './core/parent-watchdog';
import { startHostLivenessWatchdog } from './core/host-liveness';
import { createLifecycleJournal } from './logging/lifecycle-journal';
import { ClientEnv, MessageType, parseEditHistoryCommand, parseEmacsTextKeyPress } from './shared';
import type { NativeDropEntry } from './core/types';
import { drainMcpContainerReclaims, reclaimLiveMcpContainers } from './core/mcp-container-reclaimer';
import { removeOwnSessionMcpConfigs, sweepStaleSessionMcpConfigs } from './core/claude-process';
import { sweepStaleSessionGrantSettings } from './core/features/sessionGrants';
import { logDebug } from './logging/log-level';

/**
 * JetBrains 모드: JETBRAINS_MODE=true 환경변수로 감지
 * - Kotlin이 Node.js를 spawn할 때 이 환경변수를 설정
 * - WEBVIEW_DIR: WebView 정적 파일 경로 (Kotlin이 추출 후 전달)
 * - Node.js는 PORT:{n}\n을 stdout에 출력 (Kotlin이 읽음). Windows의 JetBrains 모드에서는
 *   그 앞에 PHASE:{단계}\n 줄이 먼저 올 수 있다 (Kotlin이 대기 문구를 바꾸는 데 씀)
 * - IDE는 /rpc WebSocket 경로로 연결하여 JSON-RPC 통신
 * - stderr는 로그 출력
 *
 * Browser (standalone) 모드: 기본값
 * - 고정 포트(19836) 사용 (PORT 환경변수로 오버라이드 가능)
 * - BrowserBridge 사용 (Vite dev server가 정적 파일 제공)
 *
 * 부트스트랩 순서:
 * 1. JetBrainsBridge 생성 (WebSocket RPC 클라이언트 대기)
 * 2. WebSocket 서버 시작 (포트 확보)
 * 3. PORT:{port}\n 을 stdout에 출력 (Kotlin이 읽음)
 * 4. Kotlin이 /rpc WebSocket에 연결 → JSON-RPC 채널 수립
 * 5. Kotlin이 http://localhost:{port} 로 JCEF 로드 → /ws WebSocket 연결
 */

const GRACEFUL_RECLAIM_MS = 2_500;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function listeningPidsOnPort(port: number): number[] {
  // CRITICAL: only ever target processes *LISTENING* on the port. A plain
  // `lsof -ti :PORT` also returns processes merely connected to it — including the
  // IDE JVM's RPC WebSocket — and killing those kills the entire IDE (exit 137).
  // Restricting to LISTEN sockets + filtering our own PID (selectKillablePids)
  // ensures we only reclaim the port from a stale backend, never the IDE.
  if (process.platform === 'win32') {
    try {
      const output = execSync(`netstat -ano | findstr :${port} | findstr LISTENING`, consoleSafeExecOptions({
        encoding: 'utf8',
      })).trim();
      if (!output) return [];
      // Last column of each netstat row is the PID.
      const rawPids = output
        .split('\n')
        .map((line) => line.trim().split(/\s+/).pop() ?? '')
        .join('\n');
      return selectKillablePids(rawPids, process.pid);
    } catch {
      // netstat/findstr returns non-zero when no match — ignore
      return [];
    }
  }
  try {
    // -sTCP:LISTEN restricts the query to listening sockets only.
    const raw = execFileSync('lsof', ['-ti', `:${port}`, '-sTCP:LISTEN'], { encoding: 'utf8' });
    return selectKillablePids(raw, process.pid);
  } catch {
    // lsof returns non-zero when no process found — ignore
    return [];
  }
}

/**
 * Direct children of a stale backend, captured BEFORE it is killed. If the
 * graceful phase fails and we SIGKILL the backend, it can no longer clean its
 * CLI children up itself — we sweep the survivors from here instead. POSIX only
 * (win32 uses taskkill /T, which tears the whole tree down by itself).
 */
function childPidsOf(pid: number): number[] {
  try {
    const raw = execFileSync('pgrep', ['-P', String(pid)], { encoding: 'utf8' });
    return selectKillablePids(raw, process.pid);
  } catch {
    // pgrep returns non-zero when there are no children — ignore
    return [];
  }
}

function sigkillPid(pid: number): void {
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/F', '/T', '/PID', String(pid)], consoleSafeExecOptions());
    } else {
      process.kill(pid, 'SIGKILL');
    }
    console.error('[node-backend]', `SIGKILLed stale process ${pid}`);
  } catch {
    // Process may have already exited — ignore
  }
}

async function startServerWithRetry(
  bridges: BridgeMap,
  logWs?: LogWebSocketServer,
): Promise<Awaited<ReturnType<typeof startWebSocketServer>>> {
  const start = () =>
    startWebSocketServer(serverPort, serverHost, bridges, handleMessage, webviewDir, logWs);
  try {
    return await start();
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw err;

    const stalePids = listeningPidsOnPort(serverPort);
    console.error(
      '[node-backend]',
      `Port ${serverPort} already in use by PID(s) ${stalePids.join(', ') || '?'}. Reclaiming...`,
    );

    if (process.platform === 'win32') {
      // Node emulates SIGTERM with TerminateProcess on Windows, so there is no
      // graceful phase to offer — go straight to the tree kill (taskkill /T takes
      // the stale backend's CLI children down with it).
      stalePids.forEach(sigkillPid);
      await delay(200);
      return await start();
    }

    // Ask the stale backend to shut down FIRST: its SIGTERM handler runs
    // shutdownAll(), which kills its CLI children. The previous straight-SIGKILL
    // behavior orphaned them (measured with a real orphan: it kept making API
    // calls for ~5 more minutes). Children are captured up front so that if we
    // do have to escalate, we can sweep the CLI trees the SIGKILL leaves behind.
    const staleChildren = stalePids.flatMap(childPidsOf);
    stalePids.forEach((pid) => {
      try {
        process.kill(pid, 'SIGTERM');
      } catch {
        // Process may have already exited — ignore
      }
    });

    // The dying backend frees the port at close() almost immediately; it may then
    // linger flushing logs, which is fine — we only need the LISTEN socket.
    const deadline = Date.now() + GRACEFUL_RECLAIM_MS;
    while (Date.now() < deadline) {
      await delay(250);
      try {
        return await start();
      } catch (retryErr: unknown) {
        if ((retryErr as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw retryErr;
      }
    }

    console.error('[node-backend]', 'Graceful port reclaim timed out — escalating to SIGKILL');
    stalePids.forEach(sigkillPid);
    for (const child of staleChildren) {
      // Group signal first: post-fix backends spawn chat CLIs as process-group
      // leaders, so -pid takes the whole CLI tree; plain kill covers pre-fix ones.
      try {
        process.kill(-child, 'SIGKILL');
      } catch {
        try {
          process.kill(child, 'SIGKILL');
        } catch {
          // Already gone — ignore
        }
      }
    }
    await delay(200);
    return await start();
  }
}

/**
 * The view a panel-scoped command from the IDE names. A split tab shows one panel in two
 * views, and this says which of them the key was pressed in or the file was dropped on.
 */
function parseViewId(raw: unknown): string | undefined {
  return typeof raw === 'string' && raw ? raw : undefined;
}

/**
 * Validate NATIVE_DROP `params.entries` arriving over JSON-RPC. Kotlin builds
 * each entry as `{ path: string; type: "file" | "folder" }`, but the value lands
 * here as `unknown`, so we narrow it explicitly. Malformed elements are dropped
 * (not coerced) so a single bad path can't poison the stash.
 */
function parseNativeDropEntries(raw: unknown): NativeDropEntry[] {
  if (!Array.isArray(raw)) return [];
  const result: NativeDropEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as { path?: unknown; type?: unknown };
    if (typeof candidate.path !== 'string' || !candidate.path) continue;
    const type = candidate.type === 'folder' ? 'folder' : 'file';
    result.push({ path: candidate.path, type });
  }
  return result;
}

async function main() {
  // Survive parent process (Kotlin/JVM) shutdown.
  // When JVM exits, stdin/stdout/stderr pipes break. Without these handlers,
  // any console.error() call would crash the process with EPIPE.
  process.on('SIGPIPE', () => {}); // Ignore SIGPIPE signal
  process.stdout.on('error', () => {}); // Ignore stdout EPIPE
  process.stderr.on('error', () => {}); // Ignore stderr EPIPE

  // No temp-dir cleanup on exit. The JetBrains plugin extracts webview/backend
  // resources into a version-scoped dir shared across backend generations and prunes
  // stale versions at extraction time (issue #149). Deleting on exit here would let an
  // old generation remove the dir a new one is actively serving → blank `Not found`.

  // 1. Logger 즉시 초기화 (부트스트랩 로그도 파일에 기록)
  const logger = initLogger();
  await logger.init();
  logger.interceptConsole();
  if (isJetBrainsMode) logger.markDebugLines(true);

  // Lifecycle journal: opened here so a start is recorded even if the boot below throws.
  // The pid is resolved now rather than at watchdog-arm time so the start line names the
  // same host the shutdown line will, whether or not the watchdog ends up arming.
  const journal = createLifecycleJournal();
  const watchedHostPid = resolveWatchedPid();

  // 설치 단위 가명 식별자(uuid)를 동의 여부와 무관하게 보장한다.
  await ensureProfile();

  // 방금 설치된 버전의 "What's new"를 이번 실행에서 띄울지 지금 정한다. 백엔드가 새로 뜬 이
  // 순간이 곧 "사용자가 IDE를 재시작해 새 배포본을 처음 실행한" 순간이라, 설치 버전과 마지막
  // 으로 띄운 버전을 비교할 수 있는 자리다. 판정만 하고 띄우는 것은 웹뷰가 한다.
  // ensureProfile 뒤에 두는 이유는 비교 대상이 그 프로필 안에 있기 때문이다(#453).
  await resolveWhatsNewOnStartup();

  // A sponsor whose key never reached this install gets it back here, on the
  // one event they are guaranteed to trigger: opening the app. Everything else
  // that picks the key up hangs off a screen they have no reason to visit —
  // they already paid, so nothing tells them the Sponsor screen is where the
  // repair lives, and #256 sat unfixed for a month for exactly that reason.
  //
  // Fire-and-forget after ensureProfile (which mints the install id this needs):
  // it reaches the network, and no sponsor should wait on a boot step for it.
  // Skips itself when a key is already stored or the user turned sponsorship
  // off here, so this costs one request per launch at most.
  void claimSponsorByInstall({ throttled: true });

  // 각 설정 키를 공식 스키마 기준의 올바른 저장소로 1회 이관한다(양방향).
  // 멱등(이미 이관됐으면 no-op)하고, 실패해도 시작을 막지 않도록 내부에서 방어한다.
  // 첫 GET_SETTINGS/GET_CLAUDE_SETTINGS가 이관된 값을 보도록 서버 시작 전에 await.
  await migrateSettingsToCorrectStore();

  // 백엔드 error boundary의 최상위(process-global) 절반. 핸들러 흐름 밖에서 터진 에러
  // (예: 비동기 콜백의 미처리 throw)도 reportBackendError 단일 진입점으로 수렴시킨다.
  // 보고·로깅만 하고 프로세스 동작은 기존 생존 스타일 유지 — 강제 종료/재throw하지 않는다.
  process.on('uncaughtException', (err) => {
    console.error('[node-backend]', 'uncaughtException:', err);
    reportBackendError(err, { layer: 'process', hook: 'uncaughtException' });
  });
  process.on('unhandledRejection', (reason) => {
    const err = reason instanceof Error ? reason : new Error(String(reason));
    console.error('[node-backend]', 'unhandledRejection:', err);
    reportBackendError(err, { layer: 'process', hook: 'unhandledRejection' });
  });

  // 동의(ACCEPTED)한 사용자에 한해 앱 시작(활성) 이벤트를 보낸다. 공통 필드(os/버전/설정 등)는
  // trackEvent가 자동으로 싣는다. 미동의면 내부에서 no-op.
  trackEvent('app_started');

  // Load CLI path from settings before any handler can spawn claude
  await Claude.refresh();

  // Windows only: find out whether powershell.exe can be launched, so the chat spawn
  // knows whether it may use the Job Object wrapper (see win-job.ts). Awaited here, before
  // the port opens, so no chat can ask before the answer exists.
  //
  // The `PHASE:` line tells the plugin what the wait is for, and the plugin shows it in the
  // panel's placeholder; without it a PowerShell that is slow to answer looks like a frozen
  // start. Only the plugin reads it, so a backend started from a terminal does not print it.
  // Lines before `PORT:` that the plugin does not recognize are only logged.
  if (process.platform === 'win32') {
    if (isJetBrainsMode) process.stdout.write('PHASE:CHECKING_POWERSHELL\n');
    await checkPowerShell(Claude.env);
  }

  // Orphan sweep: a backend that died hard (SIGKILL bypasses every
  // JS-level guard from the process-group hard-binding) leaves its CLI children running
  // headless. The registry written at spawn time lets this fresh backend find
  // and kill them before it starts serving.
  // Kill CLIs a previous backend left behind, then remove the MCP containers
  // those CLIs were holding. A backend killed outright never ran its own reclaim,
  // and by now nothing else can tell which containers were theirs — the ids come
  // from the registry entries the sweep just retired (#363).
  const { mcpContainers } = await sweepOrphanCliProcesses();
  await removeContainersById(mcpContainers);
  // The same backend never removed its session MCP config files either, or the permission files beside them.
  sweepStaleSessionMcpConfigs();
  sweepStaleSessionGrantSettings();

  const bridges: BridgeMap = {
    [ClientEnv.BROWSER]: new BrowserBridge(),
    [ClientEnv.JETBRAINS]: new JetBrainsBridge(),
  };

  // 2. LogWebSocketServer 생성
  const logWs = new LogWebSocketServer((entries) => {
    logger.handleWebViewLogs(entries);
  });

  // The data migrations of this version. The gate that holds entity requests back
  // is closed here, BEFORE the server accepts its first message, or a request could
  // read the old data in the gap. The run itself starts after the port is open, so a
  // long one does not eat the time whoever started this backend waits for the port.
  const startupMigrations = new StartupMigrations(
    new MigrationRunner(MIGRATIONS, getPluginVersion(), new MigrationContext(), migrationStatus),
    unreadFolderRetry,
  );

  // 3. 서버 시작 (logWs 전달)
  const { port, close, connections } = await startServerWithRetry(bridges, logWs);

  // Tell every open window when the migrations take long, fail, or leave old files
  // unread. A window that opens later asks with GET_MIGRATION_STATUS.
  migrationStatus.attach((payload) => connections.broadcastToAll(MessageType.MIGRATION_STATUS, { ...payload }));
  migrationRetry.attach(startupMigrations);
  void startupMigrations.start();

  // Register the AUTO_RESUME pre-send gate on the scheduled-message engine once,
  // now that the ConnectionManager (needed to broadcast poll progress) exists.
  // The engine's per-session timers are restored on session connect; this only
  // installs the quota-check hook the engine calls before delivering a reservation.
  registerAutoResumeHook(connections);

  // Last-resort orphan guard: tie CLI lifetime to backend lifetime. Every soft
  // cleanup path (grace timers, shutdownAll) needs a LIVE backend; this hook
  // covers every death that still runs 'exit' hooks (process.exit, fatal
  // main().catch, handled signals). uncaughtException/unhandledRejection above
  // deliberately do NOT exit (survival style), so they reach this hook only if
  // the process really dies. A hard SIGKILL bypasses JS entirely — that residual
  // gap is narrowed by the graceful port reclaim (startServerWithRetry) and,
  // later, orphan detection at startup.
  process.on('exit', () => {
    const killed = connections.killAllSessionProcesses('SIGKILL');
    if (killed > 0) {
      console.error('[node-backend]', `Exit sweep: SIGKILLed ${killed} CLI process tree(s)`);
    }
    removeOwnSessionMcpConfigs();
  });

  // Stash native drop paths on drag-enter; the webview will flush them on its drop event.
  // The page's HTML5 `dataTransfer` doesn't expose absolute paths (browser security), so
  // Kotlin sends the paths it received from CefDragHandler over /rpc, and we hold them
  // against the panelId until the webview confirms the actual drop via NATIVE_DROP_FLUSH.
  // That ensures attach happens on release — not on hover — while still using the real
  // OS file paths.
  // Kotlin (IDE plugin) error boundary → Node. The plugin's top-level catch forwards
  // exceptions here as a CLIENT_ERROR JSON-RPC notification; we converge them at the
  // single backend reporting point with origin:'kotlin'. Kotlin holds no telemetry
  // logic (single-backend principle) — it is only the transport that hands the error
  // to Node. Fire-and-forget; never throws back into the RPC reader.
  (bridges[ClientEnv.JETBRAINS] as JetBrainsBridge).onNotification('CLIENT_ERROR', (_method, params) => {
    const message = typeof params.message === 'string' && params.message.length > 0
      ? params.message
      : 'Unknown Kotlin error';
    const error = new Error(message);
    if (typeof params.stack === 'string' && params.stack.length > 0) {
      error.stack = params.stack;
    }
    const context: Record<string, string> = { origin: 'kotlin', layer: 'plugin' };
    if (typeof params.where === 'string' && params.where.length > 0) {
      context.where = params.where;
    }
    reportBackendError(error, context);
  });

  (bridges[ClientEnv.JETBRAINS] as JetBrainsBridge).onNotification(MessageType.NATIVE_DROP, (_method, params) => {
    const panelId = typeof params.panelId === 'string' ? params.panelId : '';
    const viewId = parseViewId(params.viewId);
    const entries = parseNativeDropEntries(params.entries);
    if (!panelId || entries.length === 0) return;
    const stashed = connections.setNativeDropStash(panelId, entries, viewId);
    if (!stashed) {
      console.error('[node-backend]', `[NATIVE_DROP] stash failed — no connection for panelId=${panelId}`);
    }
  });

  // The drop already happened, somewhere the page could not see it. Buffering
  // would strand the paths: the flush that empties the buffer is sent by the
  // page's own drop handler, and on Windows that handler never runs (#481).
  (bridges[ClientEnv.JETBRAINS] as JetBrainsBridge).onNotification(MessageType.NATIVE_DROP_DELIVER, (_method, params) => {
    const panelId = typeof params.panelId === 'string' ? params.panelId : '';
    const viewId = parseViewId(params.viewId);
    const entries = parseNativeDropEntries(params.entries);
    if (!panelId || entries.length === 0) return;
    const delivered = connections.deliverNativeDrop(panelId, entries, viewId);
    if (!delivered) {
      console.error('[node-backend]', `[NATIVE_DROP_DELIVER] no connection for panelId=${panelId}`);
    }
  });

  // A drop landed at the Swing layer but carried nothing the IDE could read as a file.
  // Without this the person releases the mouse and sees nothing at all. Relayed with no
  // payload: the webview owns the sentence, and the IDE's own reason is in its log.
  (bridges[ClientEnv.JETBRAINS] as JetBrainsBridge).onNotification(MessageType.NATIVE_DROP_FAILED, (_method, params) => {
    const panelId = typeof params.panelId === 'string' ? params.panelId : '';
    const viewId = parseViewId(params.viewId);
    if (!panelId) return;
    const connectionId = connections.getConnectionIdByPanelId(panelId, viewId);
    if (!connectionId) {
      console.error('[node-backend]', `[NATIVE_DROP_FAILED] no connection for panelId=${panelId}`);
      return;
    }
    connections.sendTo(connectionId, MessageType.NATIVE_DROP_FAILED, {});
  });

  // "Rename Session..." on a chat tab's IDE context menu. Kotlin does not rename
  // anything itself (a Swing popup over JCEF takes no input — see
  // RenameChatTabAction), so it names the tab and the tab's own webview prompts.
  // Not stashed when the panel is absent, unlike NATIVE_DROP: this is a menu
  // click on a tab the user is looking at, so a missing connection means the
  // panel died rather than that it has yet to connect — replaying later would
  // pop a dialog nobody asked for.
  (bridges[ClientEnv.JETBRAINS] as JetBrainsBridge).onNotification(MessageType.TAB_RENAME_REQUESTED, (_method, params) => {
    const panelId = typeof params.panelId === 'string' ? params.panelId : '';
    if (!panelId) return;
    const connectionId = connections.getConnectionIdByPanelId(panelId);
    if (!connectionId) {
      console.error('[node-backend]', `[TAB_RENAME_REQUESTED] no connection for panelId=${panelId}`);
      return;
    }
    // currentName travels with the request because only the IDE knows it: once a
    // tab carries a name of its own, the webview's document.title is still the
    // conversation's and would seed the field with the wrong value.
    const currentName = typeof params.currentName === 'string' ? params.currentName : '';
    connections.sendTo(connectionId, MessageType.TAB_RENAME_REQUESTED, { currentName });
  });

  // A macOS Emacs-style text key (Ctrl+A/B/D/E/F/H/K/L/N/O/P/T/V/Y) pressed in a
  // chat tab. JCEF off-screen rendering reports every Ctrl+letter to the page as
  // Ctrl+A, so the IDE reads the real letter and the Shift state from its own key
  // event and names them here as { key, shift }; the tab's own webview moves the
  // caret or edits the text. A shift that is absent or not a boolean reads as
  // false. Not stashed when the panel is absent, like TAB_RENAME_REQUESTED: a key
  // press nobody is looking at must not replay into a field later.
  (bridges[ClientEnv.JETBRAINS] as JetBrainsBridge).onNotification(MessageType.EMACS_TEXT_KEY_PRESSED, (_method, params) => {
    const panelId = typeof params.panelId === 'string' ? params.panelId : '';
    const viewId = parseViewId(params.viewId);
    if (!panelId) return;
    const press = parseEmacsTextKeyPress(params);
    if (!press) {
      console.error('[node-backend]', `[EMACS_TEXT_KEY_PRESSED] dropped: unknown key=${String(params.key)}`);
      return;
    }
    const connectionId = connections.getConnectionIdByPanelId(panelId, viewId);
    if (!connectionId) {
      console.error('[node-backend]', `[EMACS_TEXT_KEY_PRESSED] no connection for panelId=${panelId}`);
      return;
    }
    connections.sendTo(connectionId, MessageType.EMACS_TEXT_KEY_PRESSED, { key: press.key, shift: press.shift });
  });

  // The IDE's Undo or Redo keystroke pressed in a chat tab (issue #495). The
  // IDE's keymap would run its own Undo/Redo before the page saw the key, so the
  // IDE claims it and names the command here as { command }; the tab's own
  // webview applies it to the focused text field. Not stashed when the panel is
  // absent, like EMACS_TEXT_KEY_PRESSED: an undo nobody is looking at must not
  // replay into a field later.
  (bridges[ClientEnv.JETBRAINS] as JetBrainsBridge).onNotification(MessageType.EDIT_HISTORY_COMMAND_REQUESTED, (_method, params) => {
    const panelId = typeof params.panelId === 'string' ? params.panelId : '';
    const viewId = parseViewId(params.viewId);
    if (!panelId) return;
    const command = parseEditHistoryCommand(params.command);
    if (!command) {
      console.error('[node-backend]', `[EDIT_HISTORY_COMMAND_REQUESTED] dropped: unknown command=${String(params.command)}`);
      return;
    }
    const connectionId = connections.getConnectionIdByPanelId(panelId, viewId);
    if (!connectionId) {
      console.error('[node-backend]', `[EDIT_HISTORY_COMMAND_REQUESTED] no connection for panelId=${panelId}`);
      return;
    }
    connections.sendTo(connectionId, MessageType.EDIT_HISTORY_COMMAND_REQUESTED, { command });
  });

  // Ctrl+Alt+I pressed in a chat tab: the chat's Transcript view cycles. The IDE's
  // keymap would run its own action for the key, and the page cannot read it
  // under off-screen rendering, so the IDE claims it and says so here; the
  // tab's own webview cycles the view of the session on screen. Not stashed
  // when the panel is absent, like EMACS_TEXT_KEY_PRESSED: a press nobody is
  // looking at must not cycle a view later.
  (bridges[ClientEnv.JETBRAINS] as JetBrainsBridge).onNotification(MessageType.CYCLE_TRANSCRIPT_VIEW, (_method, params) => {
    const panelId = typeof params.panelId === 'string' ? params.panelId : '';
    const viewId = parseViewId(params.viewId);
    if (!panelId) return;
    const connectionId = connections.getConnectionIdByPanelId(panelId, viewId);
    if (!connectionId) {
      console.error('[node-backend]', `[CYCLE_TRANSCRIPT_VIEW] no connection for panelId=${panelId}`);
      return;
    }
    connections.sendTo(connectionId, MessageType.CYCLE_TRANSCRIPT_VIEW, {});
  });

  // Parent-death watchdog — installed after `shutdown` is defined (below), since
  // its callback calls it. See the comment at that call site for the rule.

  // Idle-shutdown gate ("keep backend running"). Kotlin pushes the
  // desired state on every /rpc (re)connect and on user toggle; a `false` push
  // with zero /ws connections arms the idle timer immediately (see
  // ConnectionManager.setKeepAlive), which also closes the pre-existing
  // prewarm leak where a backend that never received a /ws client lived forever.
  // The IDE's debug-log switch moved by itself (the user used Debug Log Settings): the
  // "Debug Mode" setting follows it, so the two stay one switch (issue #723).
  (bridges[ClientEnv.JETBRAINS] as JetBrainsBridge).onNotification(MessageType.DEBUG_LOGGING_CHANGED, (_method, params) => {
    void onHostDebugLoggingChanged(params.enabled === true, connections).catch((err) => {
      console.error('[node-backend]', 'DEBUG_LOGGING_CHANGED failed:', err);
    });
  });

  (bridges[ClientEnv.JETBRAINS] as JetBrainsBridge).onNotification(MessageType.SET_KEEP_ALIVE, (_method, params) => {
    connections.setKeepAlive(params.enabled === true);
  });

  // The IDE's diff viewer reporting which hunks of a pending edit the user kept
  // (#109). Answering happens there because that is where the change is legible;
  // the backend turns the selection into the CLI's control_response.
  const jetbrainsBridge = bridges[ClientEnv.JETBRAINS] as JetBrainsBridge;
  jetbrainsBridge.onNotification(MessageType.RESOLVE_DIFF, (_method, params) => {
    const parsed = parseResolveDiffParams(params);
    if (!parsed) {
      console.error('[node-backend]', 'RESOLVE_DIFF ignored: malformed params');
      return;
    }
    // Logged like the webview's own handler does. Without it the two answering
    // paths are indistinguishable in the log, and "the IDE never sent it" reads
    // the same as "the backend dropped it".
    logDebug(
      '[node-backend]',
      `Received: RESOLVE_DIFF from the IDE (session=${parsed.sessionId}, edited=${parsed.editedContent !== undefined})`,
    );
    // A notification has nobody to answer, so failures are logged here rather
    // than propagating into the RPC layer that delivered it.
    void resolveDiffReview(connections, parsed, jetbrainsBridge).catch((err) => {
      console.error('[node-backend]', 'RESOLVE_DIFF from the IDE failed:', err);
    });
  });

  /*
   * The IDE asking to rebuild a review its own diff is drawing (#359).
   *
   * A notification rather than a request because Kotlin can only notify — so
   * the rebuilt change goes back the other way, as REDRAW_REVIEW. The webview's
   * equivalent is a plain request/response; this is the same exchange split in
   * two because of what the RPC channel allows.
   */
  jetbrainsBridge.onNotification(MessageType.REFRESH_DIFF_PREVIEW, (_method, params) => {
    const toolUseId = typeof params?.toolUseId === 'string' ? params.toolUseId : undefined;
    if (!toolUseId) {
      console.error('[node-backend]', 'REFRESH_DIFF_PREVIEW from the IDE ignored: no toolUseId');
      return;
    }
    // What the reviewer has on the proposed side, sent because it exists only
    // in their diff. Absent when they never typed, or when the IDE could not
    // read it back.
    const editedProposal =
      typeof params?.editedProposal === 'string' ? params.editedProposal : undefined;
    // Read before the rebuild replaces it: the merge needs the proposal the
    // typing was made against, not the one about to take its place.
    const proposalBeforeRefresh = peekPreview(toolUseId)?.newContent;
    void refreshReviewAgainstDisk(toolUseId)
      .then((outcome) => {
        logDebug('[node-backend]', `IDE refresh for ${toolUseId}: ${outcome.status}`);
        /*
         * Carry the reviewer's typing across, the same way the built-in surface
         * does (#359).
         *
         * A refresh restates the ORIGINAL side; typing lives on the PROPOSED
         * one. Different axes, so unless both changed the same line there is
         * nothing to choose between — and replacing the proposed side wholesale
         * threw the typing away with nothing said about it.
         *
         * Only meaningful when there is a rebuild to carry it onto; the other
         * outcomes leave the diff as it is, typing included.
         */
        let mergedProposal = '';
        if (outcome.status === 'refreshed') {
          const carried = carryEditAcrossRefresh(
            proposalBeforeRefresh,
            editedProposal,
            outcome.preview.newContent,
          );
          mergedProposal = carried.newContent;
          if (carried.conflicts.length > 0) {
            console.error(
              '[node-backend]',
              `IDE refresh for ${toolUseId}: kept the rebuilt proposal on line(s) ` +
                `${carried.conflicts.join(', ')}, where both sides had changed it`,
            );
          }
        }
        const notice = refreshOutcomeNotice(outcome, mergedProposal);
        if (notice.kind === 'redraw') {
          return jetbrainsBridge.redrawReview({
            toolUseId,
            filePath: notice.filePath,
            oldContent: notice.oldContent,
            newContent: notice.newContent,
          });
        }
        if (notice.kind === 'banner') {
          const preview = peekPreview(toolUseId);
          if (!preview) return;
          return jetbrainsBridge.notifyReviewBaseChanged({
            toolUseId,
            filePath: preview.filePath,
            reason: notice.reason,
            // The disk change is what made it unrebuildable, so it is over the
            // proposal by definition.
            overlapsAccepted: true,
            // Nothing was refused just now; this is the refresh answering.
            blockedApproval: false,
          });
        }
        return;
      })
      .catch((err) => {
        console.error('[node-backend]', 'IDE refresh failed:', err);
      });
  });

  // The IDE reporting a save, so a review of that file can be told its base has
  // moved before the user approves against content that is no longer there
  // (#359). Sent for every save; whether any review cared is decided here.
  jetbrainsBridge.onNotification(MessageType.FILE_SAVED, (_method, params) => {
    const filePath = typeof params?.filePath === 'string' ? params.filePath : undefined;
    if (!filePath) {
      console.error('[node-backend]', 'FILE_SAVED ignored: no filePath');
      return;
    }
    // Handed to the bridge, not acted on here. The IDE reporting a save is one
    // environment's way of meeting `watchFile`; whoever asked to watch that file
    // is told by the bridge, so the backend never learns which host it is on.
    jetbrainsBridge.reportFileSaved(filePath);
  });

  // 4. Logger에 LogWS 참조 설정
  logger.setLogWs(logWs);

  // PORT를 stdout 첫 줄에 출력. Wrapper(JetBrains 플러그인 또는 ccg standalone
  // 런처)가 이를 읽고 후속 연결을 시작한다. 사용자가 직접 `node backend.mjs`로
  // 실행하더라도 한 줄 noise일 뿐 부작용 없음.
  process.stdout.write(`PORT:${port}\n`);
  logger.markDebugLines(false);

  console.error(
    '[node-backend]',
    `Server started on ${serverHost}:${port}`,
    `(mode: ${isJetBrainsMode ? 'JetBrains' : 'browser'})`,
    webviewDir ? `(webviewDir: ${webviewDir})` : '',
  );

  // The start line the later shutdown line pairs with. Several backends write to this one
  // file, so each event carries the pid and port that identify which one it was about.
  journal.record('start', {
    pid: process.pid,
    mode: isJetBrainsMode ? 'JetBrains' : 'browser',
    port,
    hostPid: watchedHostPid,
    webviewDir,
  });

  // Seed the launcher-provided INITIAL LOCAL pairing code. The launcher (Kotlin
  // plugin / ccg CLI) owns the stable auth token and, on each launch, mints a
  // single-use pairing code that it (a) passes here via CCG_INITIAL_PAIR_CODE and
  // (b) embeds as `?pair=` in the local webview URL. Seeding it lets the local
  // webview redeem it at /pair for the token on first load — the token is thus
  // NEVER placed in any URL. Guarded on presence; the code value is NEVER logged.
  const initialPairCode = process.env.CCG_INITIAL_PAIR_CODE?.trim();
  if (initialPairCode) {
    tunnelPairing.seedCode(initialPairCode);
    console.error('[node-backend]', 'Seeded initial local pairing code');
  }

  // Do not delay readiness for the optional companion's update.
  void updateInstalledExtendKit().then(updated => {
    if (updated) connections.broadcastToAll(MessageType.EXTEND_KIT_UPDATED, {});
  });
  // What the Claude desktop app records (who is under whom, what is archived, titles, what is running) is read and
  // watched by the session-management MCP, never by this backend. The package's watching command is run only while
  // the sync switch is on (a sponsor-only setting) and the package is installed, and only after the package's own
  // start-up update below, so that a package that gains the commands by it is the one asked.
  void updateInstalledSessionMcp().then(updated => {
    if (updated) connections.broadcastToAll(MessageType.SESSION_MCP_UPDATED, {});
    void syncDesktopWatch(connections, true);
  });
  startCliAutoUpdate(
    createLoopbackRequest(connections, bridges, handleMessage),
    () => connections.broadcastToAll(MessageType.CLI_UPDATED, {}),
  );

  // Restore tunnel/sleep state from previous session
  restoreTunnelState();
  // An outsider editing the lid setting we hold is reported to every open window.
  onSleepGuardStatusChange((status) => connections.broadcastToAll(MessageType.SLEEP_GUARD_STATUS, { ...status }));
  restoreSleepGuardState().catch(() => {});

  // Start watching all settings files for external changes
  const settingsWatcher = initSettingsWatcher((event, data) => {
    logDebug('[node-backend]', `Broadcasting ${event} event`);
    connections.broadcastToAll(event, data);
    // A settings file edited by hand changes a default as much as the settings screen does (#777).
    if (event === MessageType.SETTINGS_CHANGED) void applyDefaultViewChange(connections);
  });
  settingsWatcher.startGlobalWatchers();

  // One teardown, however many reasons arrive for it: a terminal closing delivers SIGHUP
  // and then reads as a dead parent, and Ctrl+C gets pressed twice. A second run would
  // find the log already closing and exit before the first had flushed it.
  let shuttingDown = false;

  function shutdown(signal: string): void {
    if (shuttingDown) {
      console.error('[node-backend]', `${signal} received, already shutting down`);
      return;
    }
    shuttingDown = true;
    // A teardown that throws still ends the process: the guard above would turn every
    // later signal away.
    void teardown(signal)
      .catch((err) => console.error('[node-backend]', 'Shutdown failed part way:', err))
      .finally(() => process.exit(0));
  }

  async function teardown(signal: string) {
    // Written before any teardown runs. Whatever the reason turns out to be, the line
    // that names it has to survive the exit that follows, and it carries the evidence the
    // verdict was made on rather than the verdict alone: knowing a backend stopped for
    // "parent-death" says nothing, while knowing a host was still attached when it did
    // says the verdict was wrong.
    journal.record('shutdown', {
      reason: signal,
      pid: process.pid,
      uptimeSec: Math.round(process.uptime()),
      hostPid: watchedHostPid,
      hostAttached: jetbrainsBridge.isConnected(),
      wsClients: connections.getConnectionCount(),
    });
    console.error('[node-backend]', `${signal} received, shutting down...`);
    stopSettingsWatcher();
    connections.shutdownAll();
    close();
    // Not left to each CLI's exit: the plugin allows 1.5 seconds before it kills us.
    reclaimLiveMcpContainers();

    // Let the signalled CLIs actually exit, then let the reclaims their deaths
    // triggered finish, before this process exits out from under them. The order
    // matters: the reclaim that sees everything a CLI started begins at its `close`,
    // so draining first would exit before it had run and strand the containers the
    // last live session held (#363, observed when the IDE went away and took the
    // backend with it).
    //
    // Both waits are bounded — shutdown must not hang on a CLI that will not die,
    // and anything missed here is still caught by the next backend's orphan sweep.
    await connections.awaitSessionProcessExits(3_000);
    await drainMcpContainerReclaims();

    // 로그 스트림 flush 대기 (최대 5초)
    const timeoutPromise = new Promise<void>((resolve) => setTimeout(resolve, 5000));
    await Promise.race([getLogger().close(), timeoutPromise]);
  }

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  // SIGHUP (terminal window closed): MANDATORY now that chat CLIs run in their own
  // process groups — they no longer receive the terminal's SIGHUP alongside the
  // backend (pre-fix they died with us for free). Without
  // this handler the process-group isolation itself would mint a new orphan class.
  process.on('SIGHUP', () => shutdown('SIGHUP'));
  // The zero-connection timeout takes the same path, so it waits for the CLIs too.
  connections.setIdleShutdownHandler(() => shutdown('idle-timeout'));

  // Parent-death watchdog: when the process that spawned this backend dies, the
  // backend exits — in every mode, regardless of any browser/tunnel client.
  //
  // The host owns the lifetime. Whoever started the backend is the only party
  // that can stop it, so once they are gone a surviving backend is an orphan
  // nobody launched and nobody can reach: after the IDE window closes there is
  // no UI left to shut it down with. That orphan is what forced reporters of
  // #308 to reboot Windows — it kept holding the files a newly installed
  // version needed, and closing the IDE did not clear it.
  //
  // JetBrains used to be the exception here: on IDE death the backend stayed up
  // and only restored the idle-shutdown regime, so a remote client could keep
  // working past the IDE. That exception is withdrawn. Outliving its host is
  // worth less than being reliably stoppable, and it applies all the more once
  // sessions can be shared with someone else — the machine's owner must not need
  // a guest to disconnect before their own backend will stop.
  //
  // SIGHUP is still the clean path for a terminal host; this watchdog is the
  // backup for what SIGHUP misses (host SIGKILLed, or a reparent that delivers
  // no signal), detected within one poll interval.
  startParentWatchdog(() => shutdown('parent-death'), {
    // An IDE holding its /rpc socket open is proof the host is running, and it outranks
    // whatever the pid probe infers. Standalone hosts have no such socket, so this reads
    // false there and the pid verdict stands unchanged.
    isHostAttached: () => jetbrainsBridge.isConnected(),
    onVerdictRejected: (pid) =>
      journal.record('pid-verdict-rejected', { hostPid: pid, hostAttached: true }),
  });

  // The same rule for an IDE host, enforced over its /rpc socket instead of its pid.
  //
  // The pid poller above can only speak when it can see the host's pid, and an IDE host
  // is exactly where that assumption breaks: under WSL2 the IDE lives in Windows' pid
  // namespace while this backend lives inside the distro, so there is no pid here to
  // probe (#384). The /rpc socket has no such gap — the IDE holds it open for its whole
  // life and the kernel closes it when the IDE dies, however it dies and whatever sits
  // between the two processes.
  //
  // This is not an exception to the rule stated above; it is that rule reaching the one
  // host the pid probe cannot. A terminal host opens no /rpc socket and is untouched.
  const hostLiveness = startHostLivenessWatchdog(() => shutdown('host-rpc-lost'));
  let lastHostCount = -1;
  jetbrainsBridge.setHostCountListener((count) => {
    hostLiveness.report(count);
    // Every change is journalled, not just the last one. A reconnect loop looks identical
    // to a single disconnect if only the final state is kept, and telling the two apart is
    // the whole question when someone reports the chat dropping over and over.
    if (count !== lastHostCount) {
      journal.record(count > 0 ? 'host-attached' : 'host-detached', { hosts: count });
      lastHostCount = count;
    }
  });
}

main().catch((err) => {
  console.error('[node-backend]', 'Fatal error:', err);
  process.exit(1);
});
