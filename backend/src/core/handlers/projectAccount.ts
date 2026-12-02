import { mkdtempSync, rmSync } from 'fs';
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

interface ActiveIssue {
  term: PtyProcess;
  /** Ends the attempt without a result; the request is answered by whoever called it. */
  stop: () => void;
}

// In-flight attempts, keyed by the webview connection that started them, so a pasted code or a
// closed tab reaches the right terminal.
const activeIssues = new Map<string, ActiveIssue>();

function errorAck(connections: ConnectionManager, connectionId: string, message: IPCMessage, error: string): void {
  connections.sendTo(connectionId, MessageType.ACK, { requestId: message.requestId, status: 'error', error });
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
  if (!accountId || !(await readRegistry()).accounts[accountId]) {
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
  const pty = loadNodePty();
  if (!pty) {
    errorAck(connections, connectionId, message, 'PTY_UNAVAILABLE');
    return;
  }
  // A second attempt from the same screen replaces the first.
  cancelProjectAccountIssue(connectionId);

  await Claude.applyConfigDir(workingDir);
  // The throwaway config directory keeps `setup-token` from touching the one every project
  // shares; the strip keeps a token inherited from whatever launched the IDE from being used.
  const configDir = mkdtempSync(join(tmpdir(), 'swttch-setup-token-'));
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries({ ...Claude.env, ...(await Claude.authStripEnv(workingDir)) })) {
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
      errorAck(connections, connectionId, message, 'PTY_UNAVAILABLE');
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
      if (activeIssues.get(connectionId)?.term === term) activeIssues.delete(connectionId);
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
    activeIssues.set(connectionId, {
      term,
      stop: () => finish(() => errorAck(connections, connectionId, message, 'Cancelled.')),
    });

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
  issue.term.write(code.trim());
  setTimeout(() => issue.term.write('\r'), 200);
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
