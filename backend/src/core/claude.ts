import {
  spawn as cpSpawn,
  execFile as cpExecFile,
  execFileSync,
  type ChildProcess,
  type SpawnOptions,
  type ExecFileOptions,
  type ExecFileOptionsWithBufferEncoding,
} from 'child_process';
import { readMergedSettings, resolveClaudeConfigDirOverride } from './features/settings';
import { readMergedClaudeSettings } from './features/claude-settings';
import { normalizeSettingValue } from './features/path-settings';
import { expandHomeDir } from './features/claudeConfigDir';
import { getStrippableAuthEnvKeys } from './features/claude-settings';
import { loginDir, readApiKey, readSelectedAccount } from './features/project-account-store';
import { augmentedPath } from './augmented-path';
import { attachMcpContainerReclaim } from './mcp-container-reclaimer';
import { resolveWslCwd } from './wsl-path';
import { execViaCmdArgv } from './win-exec';
import { consoleSafeExecOptions } from './console-safe';
import { isExplicitPath, pickWin32Launcher, resolveExplicitLauncher } from './which-launcher';
import { spawnWin32JobCli, utf8BashEnv } from './win-job';
import { decodeConsoleOutput } from './console-encoding';
import { logDebug } from '../logging/log-level';

/** `exec` options: node's own, plus a flag for one-shot callers that feed the CLI no input. */
type ExecOptions = ExecFileOptions & { closeStdin?: boolean };

export class Claude {
  private static cliPath: string | null = null;
  private static initialized = false;
  // Cache of the resolved launcher absolute path on win32 (the result of
  // `where claude`). Populated lazily by execViaCmd() so repeated MCP calls
  // don't re-shell `where` each time. Reset on refresh() in case cliPath changes.
  private static resolvedWin32Path: string | null = null;
  // The CLAUDE_CONFIG_DIR the backend inherited at startup (e.g. exported in the
  // user's shell, or echoed temporarily). Captured once, before any plugin-settings
  // override is applied, so we can restore it when the override is later cleared.
  private static readonly inheritedConfigDir = process.env.CLAUDE_CONFIG_DIR;

  /** Load cliPath from settings. Call at server start or on settings change. */
  static async refresh(workingDir?: string): Promise<void> {
    Claude.initialized = true;
    await Claude.applyConfigDir(workingDir);
  }

  /**
   * Project the effective CLAUDE_CONFIG_DIR for the given working directory onto
   * process.env, so getClaudeConfigDir(), the spawned `claude`, and the `ccb` usage
   * child all resolve the SAME Claude data directory.
   *
   * Call this whenever an active context LOADS — a chat for a given workingDir, or the
   * project picker with no workingDir — NOT merely when a setting is saved. process.env
   * is a single shared slot on the backend, so projecting only at load time keeps a
   * project-scoped value from leaking across the whole backend (issue #123 follow-up).
   *
   * The Claude CLI reads CLAUDE_CONFIG_DIR only from process.env (never from
   * settings.json's `env`, which it consults too late), so we mirror our setting here.
   * Priority: plugin settings env (project > global) > inherited startup env > ~/.claude.
   *
   * **This variable and no other.** The proxy variables used to ride along here, projected
   * from Claude's settings.json through an allow-list of eight names, because `ccb` did not
   * read that file (#181). `ccb` reads it now, and `claude` always did — so both children
   * resolve the block themselves, by name-blind rules, and a ninth name needs no ninth fix.
   * See features/settings-env.ts for what replaced the allow-list on this side.
   *
   * CLAUDE_CONFIG_DIR stays because it cannot be resolved that way: it decides WHERE the
   * settings files are, so reading it from one of them is circular. It comes from the
   * plugin's own settings, whose location does not depend on it.
   */
  static async applyConfigDir(workingDir?: string): Promise<void> {
    // `cliPath` rides along on the same load-time projection. A terminal user can
    // point a project at a specific claude binary, so the GUI must allow it too
    // (CLI equivalence, CLAUDE.md) — hence the merged read rather than the global
    // file. Like process.env below, the resolved command is a single shared slot,
    // so it is re-projected whenever a context loads instead of being cached per
    // call site; that is what keeps a project-scoped value from leaking backend-wide.
    const { settings } = await readMergedSettings(workingDir);
    // Normalized on read as well as on write: a cliPath saved before the write-side
    // trim existed still carries its trailing space, and shipping the fix does not
    // rewrite settings files. Without this, the reporter of #446 would install the
    // update and keep getting the same ENOENT until re-saving the field by hand.
    const nextCliPath = (normalizeSettingValue('cliPath', settings.cliPath) as string) || null;
    if (nextCliPath !== Claude.cliPath) {
      Claude.cliPath = nextCliPath;
      // The win32 launcher cache was resolved from the previous binary.
      Claude.resolvedWin32Path = null;
    }

    // Both sources go through expandHomeDir: a `~` typed in the settings screen never met a
    // shell, and one exported inside quotes was never expanded by it. The CLI expands
    // neither, so it would look up credentials under a different keychain name (#538).
    const override = await resolveClaudeConfigDirOverride(workingDir);
    if (override) {
      process.env.CLAUDE_CONFIG_DIR = expandHomeDir(override);
    } else if (Claude.inheritedConfigDir !== undefined) {
      process.env.CLAUDE_CONFIG_DIR = expandHomeDir(Claude.inheritedConfigDir);
    } else {
      delete process.env.CLAUDE_CONFIG_DIR;
    }

  }

  static get command(): string {
    return Claude.cliPath || 'claude';
  }

  /**
   * The CLAUDE_CONFIG_DIR the backend inherited from its environment at startup,
   * before any plugin-settings override was applied (undefined if none). The settings
   * UI surfaces this so a value set only transiently (e.g. echoed/exported in a shell)
   * can be offered for persistence. (#123)
   */
  static get inheritedClaudeConfigDir(): string | undefined {
    return Claude.inheritedConfigDir;
  }

  static get env(): NodeJS.ProcessEnv {
    return {
      ...process.env,
      PATH: augmentedPath(),
    };
  }

  /**
   * Spawn `claude`. Pass `win32JobSessionId` ONLY for the long-lived chat CLI: on
   * win32 it routes the spawn through a Job Object wrapper so the whole CLI tree —
   * including MSYS/git-bash workers that reparent out of the taskkill /F /T tree —
   * is torn down when the wrapper (or the backend) dies. The sessionId rides along
   * so the on-disk registry's orphan sweep can find and kill that wrapper. Short-
   * lived spawns (auth, /usage, config) omit it and keep the plain shell path.
   */
  static spawn(args: string[], options?: SpawnOptions, win32JobSessionId?: string): ChildProcess {
    const cwd = resolveWslCwd(options?.cwd);
    const merged = { ...Claude.env, ...options?.env };
    const env = { ...merged, ...utf8BashEnv(merged) };
    const proc =
      process.platform === 'win32' && win32JobSessionId
        ? spawnWin32JobCli(Claude.command, args, win32JobSessionId, { ...options, cwd, env })
        : cpSpawn(Claude.command, args, {
            ...consoleSafeExecOptions(options),
            cwd,
            shell: options?.shell ?? (process.platform === 'win32'),
            env,
          });
    // A CLI that loads the workspace's MCP servers also starts them, and a server
    // configured as `docker run` outlives that CLI unless its container is removed
    // by id (#363).
    //
    // Attached at this one funnel rather than at the spawns known to load MCP,
    // because which commands those are is not readable from the code and is not
    // stable: it took isolated measurement to establish that `claude mcp list` and
    // a chat session do while `auth status`, `--version`, `-p /usage` and the
    // config probe do not, and a CLI release can move that line. Costs nothing
    // when no `docker run` MCP server is configured — the reclaimer reads the
    // configuration first and stops there.
    // Only a string cwd is meaningful to the reclaimer, which resolves MCP
    // configuration relative to a plain path. No caller passes the URL form.
    attachMcpContainerReclaim(proc, typeof cwd === 'string' ? cwd : undefined);
    return proc;
  }

  /**
   * The env overrides that strip inherited OAuth *tokens* before handing the env to a
   * spawned CLI child, given the merged Claude settings for [workingDir]. Centralizes the
   * strip policy (see {@link getStrippableAuthEnvKeys}) so every auth-bearing CLI invocation
   * — chat AND `auth status` — sees the SAME credentials. Previously only the chat spawn
   * stripped, so `auth status` could report a "logged in" state the chat then didn't use.
   * Returns `{ KEY: undefined }` pairs; child_process omits undefined-valued keys from the
   * spawned env. ANTHROPIC_API_KEY is never stripped — see getStrippableAuthEnvKeys.
   *
   * Not private, because the `ccb` spawns need the same strip and do not go through
   * {@link spawnAuthed}: they run a different binary. A `ccb` that authenticates with a
   * credential the chat spawn discards would report usage for one account while the chat
   * talks to another.
   */
  static async authStripEnv(workingDir?: string): Promise<Record<string, undefined>> {
    const keys = await getStrippableAuthEnvKeys(workingDir);
    if (keys.length > 0) {
      logDebug('[node-backend]', `Stripping inherited auth env from CLI: ${keys.join(', ')}`);
    }
    return Object.fromEntries(keys.map((k) => [k, undefined]));
  }

  /**
   * What every auth-bearing CLI invocation for [workingDir] adds to its env: the inherited OAuth
   * tokens stripped ({@link authStripEnv}), and, when the project uses an account of its own
   * (#766), that account. A subscription account is chosen by the folder its login is stored in,
   * an API key by the key itself. A project that has to sign in again points at an empty folder,
   * so the CLI says "not logged in" instead of quietly using the global login.
   */
  static async authEnv(workingDir?: string): Promise<Record<string, string | undefined>> {
    const stripped = await Claude.authStripEnv(workingDir);
    const account = readSelectedAccount(workingDir);
    if (!account) return stripped;
    const none = { ...stripped, CLAUDE_CODE_OAUTH_TOKEN: undefined, ANTHROPIC_AUTH_TOKEN: undefined };
    const key = account.kind === 'api_key' ? readApiKey(account.name) : null;
    if (key) return { ...none, ANTHROPIC_API_KEY: key };
    return {
      ...none,
      ANTHROPIC_API_KEY: undefined,
      CLAUDE_SECURESTORAGE_CONFIG_DIR: // A missing key, a legacy pin or an account not signed in must not quietly fall back to the global login.
      loginDir(account.kind === 'subscription' && account.ready ? account.name : '_signin-needed'),
    };
  }

  /**
   * {@link exec} for questions about the global login (`auth status`): inherited tokens are
   * stripped as in {@link execAuthed}, but a project's own account is not applied, because the
   * account details the CLI reports come from the shared config and not from that account (#766).
   */
  static async execGlobal(
    args: string[],
    workingDir: string | undefined,
    options: Parameters<typeof Claude.exec>[1] = {},
  ): ReturnType<typeof Claude.exec> {
    return Claude.exec(args, { ...options, env: { ...(await Claude.authStripEnv(workingDir)), ...options.env } });
  }

  /**
   * {@link spawn} for auth-bearing CLI calls (chat `-p`, `/usage`): identical to spawn but
   * also strips inherited OAuth tokens for [workingDir] so the child authenticates the same
   * way `auth status` reports. Use this instead of spawn for anything whose result depends on
   * the active credentials. Do NOT use it for `auth login` (it intentionally re-authenticates).
   */
  static async spawnAuthed(
    args: string[],
    workingDir?: string,
    options?: SpawnOptions,
    win32JobSessionId?: string,
  ): Promise<ChildProcess> {
    // {@link spawn} is synchronous and cannot await this, so the async wrapper does it.
    // Every auth-bearing spawn goes through here, which is exactly the set that must not
    // read or write the wrong project's Claude data directory.
    await Claude.applyConfigDir(workingDir);
    const { settings } = await readMergedClaudeSettings(workingDir);
    const nativeEnv = settings.env;
    const settingsEnv = nativeEnv && typeof nativeEnv === 'object' && !Array.isArray(nativeEnv)
      ? Object.fromEntries(
          Object.entries(nativeEnv).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
        )
      : {};
    const stripEnv = await Claude.authEnv(workingDir);
    return Claude.spawn(
      args,
      { ...options, env: { ...settingsEnv, ...options?.env, ...stripEnv } },
      win32JobSessionId,
    );
  }

  /**
   * {@link exec} for auth-bearing CLI calls (`auth status`): identical to exec but also strips
   * inherited OAuth tokens for [workingDir], so the login state it reports matches what the
   * chat spawn actually uses.
   */
  static async execAuthed(
    args: string[],
    workingDir?: string,
    options?: ExecFileOptions,
  ): Promise<{ stdout: string; stderr: string }> {
    const stripEnv = await Claude.authEnv(workingDir);
    // `workingDir` names the project; `cwd` is what {@link exec} reads to settle the Claude
    // data directory. Callers pass the project through the first and mostly leave the second
    // empty, and without this line every one of them would reset the directory to global.
    return Claude.exec(args, {
      ...options,
      cwd: options?.cwd ?? workingDir,
      env: { ...options?.env, ...stripEnv },
    });
  }

  /**
   * Terminate a process spawned via {@link spawn} AND its children. On win32
   * spawn() runs through a shell, so the real `claude` is a grandchild of
   * cmd.exe — a plain SIGTERM to `proc` leaves it orphaned. `taskkill /T` tears
   * down the whole tree. On macOS/Linux, chat CLIs are spawned detached (see
   * claude-process.ts) so they lead their own process group and signalling
   * `-pid` reaches the CLI plus every descendant (subagent shells, background
   * tasks); for non-detached children the group signal fails with ESRCH and we
   * fall back to a plain signal, which is the pre-existing behavior. Used by
   * every kill path for a spawned CLI child.
   */
  static killTree(proc: ChildProcess, signal: NodeJS.Signals = 'SIGTERM'): void {
    if (!proc.pid) return;
    // Once the child has been reaped, proc.pid is a stale number the OS may have
    // reused. Signalling -proc.pid (or taskkill /T) then hits an unrelated process
    // group/tree. proc.kill() would be a no-op here, but the raw group signal is
    // not liveness-aware — bail before issuing it. (Guards e.g. an uncleared
    // safety-timeout killTree firing after the process already closed.)
    if (proc.exitCode !== null || proc.signalCode !== null) return;
    if (process.platform === 'win32') {
      try {
        execFileSync('taskkill', ['/F', '/T', '/PID', String(proc.pid)], consoleSafeExecOptions());
      } catch {
        proc.kill();
      }
    } else {
      try {
        process.kill(-proc.pid, signal);
      } catch {
        // Not a process-group leader (or already gone) — plain signal as before.
        proc.kill(signal);
      }
    }
  }

  static async exec(args: string[], options?: ExecOptions): Promise<{ stdout: string; stderr: string }> {
    // Settle which Claude data directory this run belongs to, before the child exists to
    // inherit it. Done here rather than at each call site because at each call site it was
    // not done: of the sixteen places that run `claude` or `ccb`, eleven never called
    // applyConfigDir at all, and `auth login` — which WRITES the credential — was one of
    // them. process.env holds one CLAUDE_CONFIG_DIR for the whole backend, so a run that
    // skips this step silently borrows whichever project last set it.
    await Claude.applyConfigDir(typeof options?.cwd === 'string' ? options.cwd : undefined);

    // The default win32 path runs through a shell so the `.cmd`/`.ps1` launcher
    // resolves (issue #99 — see runExecFile). But a shell tokenizes the argv:
    // for callers that pass arbitrary values (e.g. `mcp add-json <json>` whose
    // JSON carries `"`, `&`, `%`, `|`, spaces), cmd.exe would corrupt the
    // argument and open a command-injection surface. Such callers pass
    // shell:false to demand non-shell-tokenized argv. On win32 that needs special
    // handling: Node 18.20.2/20.12.2+ (CVE-2024-27980) refuses to execFile a
    // .cmd/.bat with shell:false directly (EINVAL), so we spawn cmd.exe ourselves
    // with the launcher as an argv element (see execViaCmd). macOS/Linux run the
    // launcher directly with shell:false and need none of this.
    if (process.platform === 'win32' && options?.shell === false) {
      // No MCP container reclaim on this branch: execViaCmdArgv hands back no
      // child to hang it off, and the only caller is `mcp add-json`, which was
      // measured NOT to start any MCP server. Route a caller that does start one
      // through runExecFile instead of widening this branch.
      return Claude.execViaCmd(args, options);
    }
    return Claude.runExecFile(Claude.command, args, options);
  }

  /**
   * Run cpExecFile against `command` with the standard env/cwd projection.
   * `shell` defaults to true on win32 (the #99 launcher-resolution path) unless
   * the caller overrides it.
   */
  private static runExecFile(
    command: string,
    args: string[],
    options?: ExecOptions,
  ): Promise<{ stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      // encoding:'buffer' — on win32 this runs through cmd.exe, whose own messages (and any
      // non-ASCII path echoed back) arrive in the system's legacy OEM codepage, not UTF-8.
      // Node's default utf8 decoding would replace those bytes with U+FFFD before we could
      // recover them; decodeConsoleOutput below reads them with the right codepage.
      const execOptions: ExecFileOptionsWithBufferEncoding = {
        timeout: 10000,
        ...consoleSafeExecOptions(options),
        encoding: 'buffer',
        cwd: resolveWslCwd(options?.cwd),
        // On Windows the `claude` launcher is a .cmd/.ps1 wrapper that execFile
        // cannot run without a shell (it fails with ENOENT). spawn() already
        // runs through a shell on win32; keep exec() symmetric so `auth status`
        // and `--version` resolve the wrapper. Without this, GET_ACCOUNT always
        // reported "not logged in" and users were stuck on the login screen
        // even while authenticated (#99).
        shell: options?.shell ?? (process.platform === 'win32'),
        env: {
          ...Claude.env,
          ...options?.env,
        },
      };
      const child = cpExecFile(command, args, execOptions, (err, stdout, stderr) => {
        const out = decodeConsoleOutput(stdout ?? '');
        const errText = decodeConsoleOutput(stderr ?? '');
        if (err) {
          // Preserve captured output on the rejected error so callers can tell a
          // clean non-zero exit that still printed valid data (e.g. `auth status`
          // on a logged-out account: exit 1 + `{"loggedIn":false}`) apart from a
          // real failure (timeout / spawn error) that has no parseable stdout.
          // Mirrors util.promisify(execFile), which attaches stdout/stderr to err.
          const execErr = err as Error & { stdout?: string; stderr?: string };
          execErr.stdout = out;
          execErr.stderr = errText;
          reject(execErr);
          return;
        }
        resolve({ stdout: out, stderr: errText });
      });
      // Same reason as the spawn funnel, and by the same mechanism: `claude mcp
      // list` and `claude mcp get` start the workspace's MCP servers to health-check
      // them, so a short-lived command leaves a `docker run` container behind
      // exactly as a chat session does (#363).
      attachMcpContainerReclaim(
        child,
        typeof execOptions.cwd === 'string' ? execOptions.cwd : undefined,
      );
      // `claude -p` waits a few seconds for piped input before it carries on, and
      // execFile leaves stdin open. A caller with nothing to feed it says so.
      if (options?.closeStdin) child.stdin?.end();
    });
  }

  /**
   * win32 non-shell-tokenized path: resolve the `.cmd` launcher to an absolute
   * path, then run `cmd.exe /d /s /c <launcher> <...args>` with shell:false and
   * an argv ARRAY (each original argument stays its own element).
   *
   * Escaping reality: the spawned file is cmd.exe (a .exe), NOT a .cmd/.bat, so
   * Node's batch-file caret/quote hardening (CVE-2024-27980) does NOT fire here.
   * Node applies only standard CommandLineToArgvW quoting — it wraps each arg in
   * double quotes. Inside those quotes `&` `|` `<` `>` are literal, so command
   * injection is blocked. BUT cmd.exe still expands `%FOO%` even inside double
   * quotes, which would silently corrupt the JSON before it reaches the launcher.
   *
   * Per the original-data-preservation rule, corrupting config silently is worse
   * than failing, so we reject any arg containing `%` up front. In practice the
   * only shell:false caller is `mcp add-json`, whose JSON carries literal `%`
   * only inside an env value the user can rewrite.
   */
  private static async execViaCmd(
    args: string[],
    options?: ExecFileOptions,
  ): Promise<{ stdout: string; stderr: string }> {
    // Resolve the `.cmd` launcher to an absolute path, then delegate the
    // cmd.exe argv-array wrapping to the shared helper (execViaCmdArgv). The
    // helper enforces the `%`-expansion guard and standard-quoting rules; here
    // we only add the launcher resolution + env/cwd projection specific to the
    // Claude launcher. See win-exec.ts for the full rationale.
    const launcher = (await Claude.which()) ?? Claude.command;
    const { err, stdout, stderr } = await execViaCmdArgv(launcher, args, {
      ...options,
      cwd: resolveWslCwd(options?.cwd),
      env: {
        ...Claude.env,
        ...options?.env,
      },
    });
    if (err) {
      // Keep the captured output on the error so a clean non-zero exit that still
      // printed valid data stays recoverable, matching runExecFile's contract.
      const execErr = err as Error & { stdout?: string; stderr?: string };
      execErr.stdout = stdout;
      execErr.stderr = stderr;
      throw execErr;
    }
    return { stdout, stderr };
  }

  static which(): Promise<string | null> {
    if (process.platform === 'win32' && Claude.resolvedWin32Path) {
      return Promise.resolve(Claude.resolvedWin32Path);
    }
    // A configured cliPath is an explicit path, and `where` / `which` only search
    // PATH — handing them the full path made them fail, so detection reported
    // "Claude Code not found" even while the configured binary ran fine. Resolve
    // an explicit path on disk instead.
    if (isExplicitPath(Claude.command)) {
      const resolved = resolveExplicitLauncher(Claude.command);
      if (process.platform === 'win32' && resolved) {
        Claude.resolvedWin32Path = resolved;
      }
      return Promise.resolve(resolved);
    }
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    // encoding:'buffer' — `where` prints the launcher path in the console's legacy OEM
    // codepage. Under a Korean/Chinese user directory, utf8-decoding it yields a path full
    // of U+FFFD that no longer exists on disk, so the launcher we resolve cannot be spawned.
    const whichOptions: ExecFileOptionsWithBufferEncoding = {
      env: Claude.env,
      timeout: 5000,
      encoding: 'buffer',
      ...consoleSafeExecOptions(),
    };
    return new Promise((resolve) => {
      cpExecFile(cmd, [Claude.command], whichOptions, (err, stdout) => {
        const out = decodeConsoleOutput(stdout ?? '');
        let resolved: string | null;
        if (err) {
          resolved = null;
        } else if (process.platform === 'win32') {
          // `where` also lists the extension-less MSYS script (`...\npm\claude`);
          // pick the launcher cmd.exe actually runs (first PATHEXT match) so
          // which() agrees with the binary spawn()/exec() resolve through cmd.exe.
          resolved = pickWin32Launcher(out);
        } else {
          resolved = (stdout?.toString() ?? '').trim().split('\n')[0]?.trim() || null;
        }
        if (process.platform === 'win32' && resolved) {
          Claude.resolvedWin32Path = resolved;
        }
        resolve(resolved);
      });
    });
  }

}
