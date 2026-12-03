import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import type { ChildProcess } from 'child_process';
import { tmpdir } from 'os';
import { join } from 'path';
import type { ConnectionManager } from '../../ws/connection-manager';
import type { Bridge } from '../../bridge/bridge-interface';
import type { IPCMessage } from '../types';
import { Claude } from '../claude';
import { MessageType } from '../../shared';
import { loadNodePty, type PtyProcess } from '../features/node-pty';
import { extractSetupToken } from '../features/setup-token';
import { saveProjectAccount, removeProjectAccount, readProjectAccountInfo } from '../features/project-account-store';
import { readRegistry } from '../features/account-store';
import { extractOAuthUrl } from './login';

/**
 * Giving a project its own Claude account (#766).
 *
 * The user approves in the browser and `claude setup-token` hands back a long-lived token. The
 * command draws a terminal UI and prints nothing through pipes, so it is run in a pseudo-terminal
 * (features/node-pty.ts) and its screen is read. The token is stored for the project
 * (features/project-account-store.ts) and from then on rides into every CLI the project starts
 * (Claude.authEnv). Nothing is written to the Claude config directory the projects share: the
 * command runs against a throwaway one, so the global login stays what it was.
 */

/** What a token made by `claude setup-token` looks like; anything else is a mistyped paste. */
const MANUAL_TOKEN_PATTERN = /^sk-ant-oat01-[A-Za-z0-9_-]{20,}$/;

/** How long the user has to approve before the attempt is given up. */
const APPROVAL_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * A program that does nothing, for the `BROWSER` variable. The CLI opens the sign-in page in the
 * browser of the computer it runs on. When the backend runs on another computer than the screen
 * (a remote backend), that opens a second, useless page there next to the one the dialog's
 * button opens on the screen's computer. The dialog already forwards the URL, so the CLI is told
 * to open nothing and the button is the only way a page opens.
 */
let noBrowserPath: string | undefined;
function noBrowserProgram(): string | undefined {
  if (noBrowserPath) return noBrowserPath;
  try {
    const dir = mkdtempSync(join(tmpdir(), 'swttch-no-browser-'));
    const file = join(dir, process.platform === 'win32' ? 'open.cmd' : 'open.sh');
    writeFileSync(file, process.platform === 'win32' ? '@exit /b 0\r\n' : '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    noBrowserPath = file;
  } catch {
    // Without it the CLI opens its page as before; nothing else depends on this.
  }
  return noBrowserPath;
}

/** [env] with the CLI kept from opening a browser by itself. */
function withoutBrowserOpening<T extends Record<string, string | undefined>>(env: T): T {
  const program = noBrowserProgram();
  return program ? { ...env, BROWSER: program } : env;
}

interface ActiveIssue {
  /** Hands a code the user pasted from the browser to whatever is waiting for it. */
  submit: (code: string) => void;
  /** Ends the attempt; the request is answered by whoever is waiting on it. */
  stop: () => void;
}

// In-flight attempts, keyed by the webview connection that started them, so a pasted code or a
// closed tab reaches the right terminal.
const activeIssues = new Map<string, ActiveIssue>();

function errorAck(
  connections: ConnectionManager,
  connectionId: string,
  message: IPCMessage,
  error: string,
  extra?: Record<string, unknown>,
): void {
  connections.sendTo(connectionId, MessageType.ACK, { requestId: message.requestId, status: 'error', error, ...extra });
}

type VerifyResult = { ok: true } | { ok: false; error: string; signedInAs?: string };

/** The email a sign-in left behind in the Claude config directory it ran against, or null. */
function readSignedInEmail(configDir: string): string | null {
  try {
    const config = JSON.parse(readFileSync(join(configDir, '.claude.json'), 'utf-8')) as {
      oauthAccount?: { emailAddress?: unknown };
    };
    const email = config.oauthAccount?.emailAddress;
    return typeof email === 'string' && email !== '' ? email : null;
  } catch {
    return null;
  }
}

const SIGN_OUT_TIMEOUT_MS = 5000;

/**
 * Runs `claude auth logout` against a throwaway Claude config directory, so the sign-in made there
 * leaves nothing in the system's credential store. Only ever called with an environment whose
 * `CLAUDE_CONFIG_DIR` is that directory: without it the command would sign the user's own login
 * out. Never rejects; a sign-out that fails or hangs must not hold the dialog.
 */
function signOutOf(configDir: string, env: Record<string, string | undefined>): Promise<void> {
  if (env.CLAUDE_CONFIG_DIR !== configDir) return Promise.resolve();
  return new Promise<void>((resolve) => {
    let child: ChildProcess | undefined;
    const done = (): void => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      try {
        if (child) Claude.killTree(child);
      } catch {
        // Already gone.
      }
      done();
    }, SIGN_OUT_TIMEOUT_MS);
    try {
      child = Claude.spawn(['auth', 'logout'], { stdio: 'ignore', env });
      child.once('exit', done);
      child.once('error', done);
    } catch {
      done();
    }
  });
}

/**
 * Makes sure the account the browser signs in as is the one the user pressed the pin of (#766).
 *
 * The approval that makes a project's token is a page of claude.ai and is given for whichever
 * account the browser is signed in to there, which the app cannot see. So before asking for that
 * approval the browser signs in once more, here, with `claude auth login --email <that account>`
 * (an official option: the login page opens with the address filled in) against a throwaway
 * Claude config directory, and the account that sign-in ends up as is read back from the
 * directory. Another account than the one pressed is refused, and nothing is pinned.
 */
async function verifyBrowserAccount(
  connectionId: string,
  message: IPCMessage,
  connections: ConnectionManager,
  workingDir: string,
  expectedEmail: string,
): Promise<VerifyResult> {
  const configDir = mkdtempSync(join(tmpdir(), 'swttch-verify-login-'));
  const env = withoutBrowserOpening({ ...(await Claude.authStripEnv(workingDir)), CLAUDE_CONFIG_DIR: configDir });
  return new Promise<VerifyResult>((resolve) => {
    let finished = false;
    let urlForwarded = false;
    let output = '';
    let child: ChildProcess | undefined;
    const entry: ActiveIssue = {
      submit: (code) => child?.stdin?.write(code.trim() + '\n'),
      stop: () => end({ ok: false, error: 'Cancelled.' }),
    };
    const end = (result: VerifyResult): void => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (activeIssues.get(connectionId) === entry) activeIssues.delete(connectionId);
      try {
        if (child) Claude.killTree(child);
      } catch {
        // Already gone.
      }
      // The sign-in's token is kept in the directory, and on macOS in the Keychain under a name
      // made from the directory: removing the directory alone would leave that entry behind, one
      // more with every press of a pin. The official sign-out removes both.
      void signOutOf(configDir, env).finally(() => {
        rmSync(configDir, { recursive: true, force: true });
        resolve(result);
      });
    };
    const timer = setTimeout(
      () => end({ ok: false, error: 'Timed out waiting for the browser sign-in.' }),
      APPROVAL_TIMEOUT_MS,
    );
    activeIssues.set(connectionId, entry);

    const proc = Claude.spawn(['auth', 'login', '--claudeai', '--email', expectedEmail], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env,
    });
    child = proc;
    const scan = (chunk: Buffer): void => {
      output += chunk.toString();
      if (urlForwarded) return;
      const url = extractOAuthUrl(output);
      if (url) {
        urlForwarded = true;
        connections.sendTo(connectionId, MessageType.LOGIN_URL_AVAILABLE, { requestId: message.requestId, url });
      }
    };
    proc.stdout?.on('data', scan);
    proc.stderr?.on('data', scan);
    proc.on('error', (err) => end({ ok: false, error: err.message }));
    proc.on('close', (code) => {
      if (code !== 0) {
        end({ ok: false, error: 'Sign-in failed or was cancelled.' });
        return;
      }
      const signedInAs = readSignedInEmail(configDir);
      if (signedInAs === null) end({ ok: false, error: 'VERIFY_FAILED' });
      else if (signedInAs.toLowerCase() !== expectedEmail.toLowerCase()) {
        end({ ok: false, error: 'ACCOUNT_MISMATCH', signedInAs });
      } else end({ ok: true });
    });
  });
}

/** The program and arguments that start `claude setup-token` inside a terminal on this platform. */
function setupTokenCommand(): { file: string; args: string[] } {
  if (process.platform === 'win32') {
    // `claude` is a launcher script on Windows, which a terminal cannot start by itself.
    return { file: process.env.ComSpec ?? 'cmd.exe', args: ['/d', '/c', Claude.command, 'setup-token'] };
  }
  return { file: Claude.command, args: ['setup-token'] };
}

export async function createProjectAccountHandler(
  connectionId: string,
  message: IPCMessage,
  connections: ConnectionManager,
  _bridge: Bridge,
): Promise<void> {
  const payload = message.payload as { workingDir?: string; accountId?: string; token?: string } | undefined;
  const workingDir = payload?.workingDir;
  const accountId = payload?.accountId ?? '';
  if (!workingDir) {
    errorAck(connections, connectionId, message, 'Missing project path.');
    return;
  }
  // The account being pinned has to be one of the saved ones: the list is what names it.
  const account = accountId ? (await readRegistry()).accounts[accountId] : undefined;
  if (!account) {
    errorAck(connections, connectionId, message, 'UNKNOWN_ACCOUNT');
    return;
  }
  // The user already has a token (made with `claude setup-token` in a terminal). This is the way
  // for a computer that cannot start the terminal the sign-in screen needs: Windows can refuse to
  // load the add-on (Smart App Control), and there is no way around that from here.
  if (payload?.token !== undefined) {
    const token = payload.token.trim();
    if (!MANUAL_TOKEN_PATTERN.test(token)) {
      errorAck(connections, connectionId, message, 'INVALID_TOKEN');
      return;
    }
    try {
      const projectAccount = saveProjectAccount(workingDir, accountId, token);
      connections.sendTo(connectionId, MessageType.ACK, { requestId: message.requestId, status: 'ok', projectAccount });
      connections.broadcastToAll(MessageType.ACCOUNTS_CHANGED, {});
    } catch (err) {
      errorAck(connections, connectionId, message, err instanceof Error ? err.message : String(err));
    }
    return;
  }
  // A second attempt from the same screen replaces the first.
  cancelProjectAccountIssue(connectionId);
  await Claude.applyConfigDir(workingDir);

  // First the browser has to be signed in as the account that was pressed, and only that account.
  connections.sendTo(connectionId, MessageType.PROJECT_ACCOUNT_STEP, { requestId: message.requestId, step: 'verify' });
  const verified = await verifyBrowserAccount(connectionId, message, connections, workingDir, account.emailAddress);
  if (!verified.ok) {
    errorAck(
      connections,
      connectionId,
      message,
      verified.error,
      verified.signedInAs ? { signedInAs: verified.signedInAs } : undefined,
    );
    return;
  }

  const pty = loadNodePty();
  if (!pty) {
    errorAck(connections, connectionId, message, 'PTY_UNAVAILABLE', { verified: true });
    return;
  }
  connections.sendTo(connectionId, MessageType.PROJECT_ACCOUNT_STEP, { requestId: message.requestId, step: 'approve' });
  // The throwaway config directory keeps `setup-token` from touching the one every project
  // shares; the strip keeps a token inherited from whatever launched the IDE from being used.
  const configDir = mkdtempSync(join(tmpdir(), 'swttch-setup-token-'));
  const env: Record<string, string> = {};
  const baseEnv = withoutBrowserOpening({ ...Claude.env, ...(await Claude.authStripEnv(workingDir)) });
  for (const [key, value] of Object.entries(baseEnv)) {
    if (typeof value === 'string') env[key] = value;
  }
  env.CLAUDE_CONFIG_DIR = configDir;
  env.TERM = 'xterm-256color';
  delete env.CLAUDECODE;

  await new Promise<void>((resolve) => {
    const { file, args } = setupTokenCommand();
    let term: PtyProcess;
    try {
      // Wide on purpose: the sign-in URL is longer than a normal terminal line and would be cut
      // by line breaks, which the URL match could not read across.
      term = pty.spawn(file, args, { name: 'xterm-256color', cols: 1000, rows: 30, cwd: workingDir, env });
    } catch (err) {
      // The add-on is loaded by its first spawn, not by loadNodePty(), so this is where a
      // computer that refuses its native file shows up (Windows with Smart App Control
      // blocks it). A program that cannot be found fails later, through the terminal's exit,
      // so a throw here always means no terminal could be started: the same answer as above.
      console.error('[project-account] could not start a terminal:', err instanceof Error ? err.message : err);
      rmSync(configDir, { recursive: true, force: true });
      errorAck(connections, connectionId, message, 'PTY_UNAVAILABLE', { verified: true });
      resolve();
      return;
    }

    let raw = '';
    let urlForwarded = false;
    let finished = false;
    const finish = (answer: () => void): void => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (activeIssues.get(connectionId) === entry) activeIssues.delete(connectionId);
      try {
        term.kill();
      } catch {
        // Already gone.
      }
      rmSync(configDir, { recursive: true, force: true });
      answer();
      resolve();
    };
    const timer = setTimeout(
      () => finish(() => errorAck(connections, connectionId, message, 'Timed out waiting for the browser approval.')),
      APPROVAL_TIMEOUT_MS,
    );
    const entry: ActiveIssue = {
      submit: (code) => {
        term.write(code.trim());
        setTimeout(() => term.write('\r'), 200);
      },
      stop: () => finish(() => errorAck(connections, connectionId, message, 'Cancelled.')),
    };
    activeIssues.set(connectionId, entry);

    term.onData((data) => {
      raw += data;
      if (!urlForwarded) {
        const url = extractOAuthUrl(raw);
        if (url) {
          urlForwarded = true;
          connections.sendTo(connectionId, MessageType.LOGIN_URL_AVAILABLE, { requestId: message.requestId, url });
        }
      }
      const token = extractSetupToken(raw);
      if (token) {
        finish(() => {
          try {
            const projectAccount = saveProjectAccount(workingDir, accountId, token);
            connections.sendTo(connectionId, MessageType.ACK, {
              requestId: message.requestId,
              status: 'ok',
              projectAccount,
            });
            connections.broadcastToAll(MessageType.ACCOUNTS_CHANGED, {});
          } catch (err) {
            errorAck(connections, connectionId, message, err instanceof Error ? err.message : String(err));
          }
        });
      }
    });
    term.onExit(() => finish(() => errorAck(connections, connectionId, message, 'Sign-in failed or was cancelled.')));
  });
}

/**
 * Write the code the user pasted from the browser to the in-flight attempt for [connectionId].
 * Only needed where the browser cannot reach the backend's loopback address (a remote backend).
 * Returns false when no attempt is waiting.
 */
export function submitProjectAccountCode(connectionId: string, code: string): boolean {
  const issue = activeIssues.get(connectionId);
  if (!issue) return false;
  issue.submit(code);
  return true;
}

/** Stop the attempt of [connectionId], if any. Called when the webview goes away. */
export function cancelProjectAccountIssue(connectionId: string): boolean {
  const issue = activeIssues.get(connectionId);
  if (!issue) return false;
  issue.stop();
  return true;
}

export async function deleteProjectAccountHandler(
  connectionId: string,
  message: IPCMessage,
  connections: ConnectionManager,
  _bridge: Bridge,
): Promise<void> {
  const workingDir = (message.payload as { workingDir?: string } | undefined)?.workingDir;
  if (!workingDir) {
    errorAck(connections, connectionId, message, 'Missing project path.');
    return;
  }
  try {
    removeProjectAccount(workingDir);
    connections.sendTo(connectionId, MessageType.ACK, {
      requestId: message.requestId,
      status: 'ok',
      projectAccount: readProjectAccountInfo(workingDir),
    });
    connections.broadcastToAll(MessageType.ACCOUNTS_CHANGED, {});
  } catch (err) {
    errorAck(connections, connectionId, message, err instanceof Error ? err.message : String(err));
  }
}
