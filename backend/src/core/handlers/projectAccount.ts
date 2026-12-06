import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import type { ChildProcess } from 'child_process';
import { tmpdir } from 'os';
import { join } from 'path';
import type { ConnectionManager } from '../../ws/connection-manager';
import type { Bridge } from '../../bridge/bridge-interface';
import type { IPCMessage } from '../types';
import { Claude } from '../claude';
import { MessageType } from '../../shared';
import { readRegistry } from '../features/account-store';
import {
  hasLogin, listApiKeyNames, loginDir, markLogin, readApiKey, readProjectAccounts, readProjectList,
  removeFromProject, selectProjectAccount, unmarkLogin,
} from '../features/project-account-store';
import { addApiKeyAccount } from '../features/account-manager';
import { invalidateAccountPoolSelection } from '../features/account-pool-recovery-store';
import { extractOAuthUrl } from './login';

/**
 * A project's own Claude accounts (#766): listing, choosing, signing in and registering API keys.
 */

/** How long the user has to approve before the attempt is given up. */
const APPROVAL_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * A program that does nothing, for the `BROWSER` variable, so a backend on another computer than
 * the screen opens no useless page of its own: the dialog's button is the only way a page opens.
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

interface ActiveLogin {
  submit: (code: string) => void;
  stop: () => void;
}

// In-flight sign-ins by webview connection, so a pasted code or a closed tab reaches the right one.
const activeLogins = new Map<string, ActiveLogin>();

interface ProjectAccountPayload {
  workingDir?: string;
  name?: string;
  key?: string;
}

const payloadOf = (message: IPCMessage): ProjectAccountPayload => (message.payload ?? {}) as ProjectAccountPayload;

function ack(c: ConnectionManager, id: string, message: IPCMessage, payload: Record<string, unknown>): void {
  c.sendTo(id, MessageType.ACK, { requestId: message.requestId, ...payload });
}

function fail(c: ConnectionManager, id: string, m: IPCMessage, error: string, extra?: Record<string, unknown>): void {
  ack(c, id, m, { status: 'error', error, ...extra });
}

async function accountsFor(workingDir: string | undefined) {
  const registry = await readRegistry();
  return readProjectAccounts(workingDir, Object.values(registry.accounts).map((a) => a.emailAddress));
}

async function changed(connections: ConnectionManager, connectionId: string, message: IPCMessage): Promise<void> {
  // A choice made by hand wins over an account pool lookup that is still running.
  invalidateAccountPoolSelection();
  const projectAccounts = await accountsFor(payloadOf(message).workingDir);
  ack(connections, connectionId, message, { status: 'ok', projectAccounts });
  connections.broadcastToAll(MessageType.ACCOUNTS_CHANGED, {});
}

export async function getProjectAccountsHandler(
  connectionId: string, message: IPCMessage, connections: ConnectionManager, _bridge: Bridge,
): Promise<void> {
  try {
    const projectAccounts = await accountsFor(payloadOf(message).workingDir);
    ack(connections, connectionId, message, { status: 'ok', projectAccounts });
  } catch (err) {
    fail(connections, connectionId, message, err instanceof Error ? err.message : String(err));
  }
}

/** Select and remove differ only in what they do to the list. */
async function changeList(
  connectionId: string,
  message: IPCMessage,
  connections: ConnectionManager,
  apply: (workingDir: string, name: string) => void,
): Promise<void> {
  const { workingDir, name } = payloadOf(message);
  if (!workingDir || !name?.trim()) return fail(connections, connectionId, message, 'Missing project or account.');
  try {
    apply(workingDir, name.trim());
    await changed(connections, connectionId, message);
  } catch (err) {
    fail(connections, connectionId, message, err instanceof Error ? err.message : String(err));
  }
}

export async function selectProjectAccountHandler(
  connectionId: string, message: IPCMessage, connections: ConnectionManager, _bridge: Bridge,
): Promise<void> {
  await changeList(connectionId, message, connections, selectProjectAccount);
}

export async function removeProjectAccountHandler(
  connectionId: string, message: IPCMessage, connections: ConnectionManager, _bridge: Bridge,
): Promise<void> {
  await changeList(connectionId, message, connections, removeFromProject);
}

export async function saveApiKeyHandler(
  connectionId: string, message: IPCMessage, connections: ConnectionManager, _bridge: Bridge,
): Promise<void> {
  const { workingDir, name: rawName, key: rawKey } = payloadOf(message);
  const name = rawName?.trim() ?? '';
  const key = rawKey?.trim() ?? '';
  if (!name || name.startsWith('#') || /[\r\n]/.test(name)) {
    return fail(connections, connectionId, message, 'INVALID_NAME');
  }
  if (!/^sk-ant-api[A-Za-z0-9_-]{10,}$/.test(key)) return fail(connections, connectionId, message, 'INVALID_KEY');
  try {
    const registry = await readRegistry();
    // One name means one login: a key may not take the name of a subscription account.
    const taken = !readApiKey(name)
      && (hasLogin(name)
        || Object.values(registry.accounts).some((a) => !a.apiKey && a.emailAddress.toLowerCase() === name.toLowerCase()));
    if (taken) return fail(connections, connectionId, message, 'NAME_TAKEN');
    // Registering is asking to use it: in a project with its own list there, otherwise everywhere.
    const listed = !!workingDir && readProjectList(workingDir).length > 0;
    await addApiKeyAccount(name, key, !listed);
    if (workingDir && listed) selectProjectAccount(workingDir, name);
    await changed(connections, connectionId, message);
  } catch (err) {
    fail(connections, connectionId, message, err instanceof Error ? err.message : String(err));
  }
}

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

/**
 * Signs one account in to its own login folder with the official `claude auth login`, then uses it
 * in the project.
 *
 * CLAUDE_CONFIG_DIR points at a throwaway folder, so the account details the CLI writes there never
 * reach the `~/.claude.json` the projects share; only the login lands in the account's folder.
 */
export async function loginProjectAccountHandler(
  connectionId: string, message: IPCMessage, connections: ConnectionManager, _bridge: Bridge,
): Promise<void> {
  const { workingDir, name: rawName } = payloadOf(message);
  const name = rawName?.trim();
  if (!workingDir || !name || listApiKeyNames().includes(name.toLowerCase())) {
    return fail(connections, connectionId, message, 'UNKNOWN_ACCOUNT');
  }
  cancelProjectAccountIssue(connectionId);

  const configDir = mkdtempSync(join(tmpdir(), 'swttch-account-login-'));
  const store = loginDir(name);
  mkdirSync(store, { recursive: true, mode: 0o700 });
  const browser = noBrowserProgram();
  const env = {
    ...(await Claude.authStripEnv(workingDir)),
    ANTHROPIC_API_KEY: undefined,
    CLAUDE_CONFIG_DIR: configDir,
    CLAUDE_SECURESTORAGE_CONFIG_DIR: store,
    ...(browser && { BROWSER: browser }),
  };

  await new Promise<void>((resolve) => {
    let finished = false;
    let urlForwarded = false;
    let output = '';
    let child: ChildProcess | undefined;
    const entry: ActiveLogin = {
      submit: (code) => child?.stdin?.write(code.trim() + '\n'),
      stop: () => end(() => fail(connections, connectionId, message, 'Cancelled.')),
    };
    const end = (answer: () => void): void => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (activeLogins.get(connectionId) === entry) activeLogins.delete(connectionId);
      try {
        if (child) Claude.killTree(child);
      } catch {
        // Already gone.
      }
      rmSync(configDir, { recursive: true, force: true });
      answer();
      resolve();
    };
    const timer = setTimeout(
      () => end(() => fail(connections, connectionId, message, 'Timed out waiting for the browser sign-in.')),
      APPROVAL_TIMEOUT_MS,
    );
    activeLogins.set(connectionId, entry);

    const proc = Claude.spawn(['auth', 'login', '--claudeai', '--email', name], {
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
    proc.on('error', (err) => end(() => fail(connections, connectionId, message, err.message)));
    proc.on('close', (code) => {
      if (code !== 0) return end(() => fail(connections, connectionId, message, 'Sign-in failed or was cancelled.'));
      const signedInAs = readSignedInEmail(configDir);
      if (signedInAs?.toLowerCase() !== name.toLowerCase()) {
        // The wrong account is now in this account's folder, so it is not usable any more.
        unmarkLogin(name);
        return end(() => fail(connections, connectionId, message, 'ACCOUNT_MISMATCH', { signedInAs }));
      }
      try {
        markLogin(name);
        selectProjectAccount(workingDir, name);
        end(() => void changed(connections, connectionId, message));
      } catch (err) {
        end(() => fail(connections, connectionId, message, err instanceof Error ? err.message : String(err)));
      }
    });
  });
}

/** Write the code the user pasted from the browser to the in-flight sign-in of [connectionId]. */
export function submitProjectAccountCode(connectionId: string, code: string): boolean {
  const login = activeLogins.get(connectionId);
  if (!login) return false;
  login.submit(code);
  return true;
}

/** Stop the sign-in of [connectionId], if any. Called when the webview goes away. */
export function cancelProjectAccountIssue(connectionId: string): boolean {
  const login = activeLogins.get(connectionId);
  if (!login) return false;
  login.stop();
  return true;
}
