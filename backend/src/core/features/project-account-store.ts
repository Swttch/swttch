import { existsSync, readFileSync, rmSync } from 'fs';
import { resolve, join } from 'path';
import { ccgHomeDir } from '../../config/ccg-home';
import { writeAtomic0600 } from './account-store';

/**
 * Persistence for a project's own Claude account (#766).
 *
 *   ~/.claude-code-gui/project-accounts.json   one entry per project, written 0600
 *
 * A project that has an entry here runs its CLI with that entry's long-lived token
 * (`CLAUDE_CODE_OAUTH_TOKEN`, from `claude setup-token`) instead of the global login, so two
 * IDE windows on two projects can talk to two Claude accounts at once. Sessions, settings and
 * every other file stay in the one Claude config directory; only the credential differs.
 *
 * This is a credential, so it lives next to `accounts.json` as a user asset rather than in the
 * entity tables, and never inside the project folder, where it could be committed. The token
 * is NEVER logged and never sent to the webview: the webview learns only that a project has a
 * dedicated account and what the user named it.
 */

export interface ProjectAccountEntry {
  /**
   * The saved account (a row of the account list) this project is pinned to. The list knows the
   * account's name and email, so they are not copied here and cannot go out of date.
   */
  accountId: string;
  /** The long-lived OAuth token (`sk-ant-oat01-…`). */
  token: string;
  createdAt: number;
}

/** What the webview may see about a project's dedicated account: everything but the token. */
export interface ProjectAccountInfo {
  accountId: string;
  createdAt: number;
}

type Registry = Record<string, ProjectAccountEntry>;

function registryPath(): string {
  return join(ccgHomeDir(), 'project-accounts.json');
}

/**
 * The key a project is stored under. Two spellings of one folder must meet the same entry, so
 * the path is resolved, its separators are made uniform and trailing ones dropped, and on
 * Windows the drive letter and case are folded because the file system ignores them.
 */
export function projectAccountKey(workingDir: string): string {
  const resolved = resolve(workingDir).replace(/\\/g, '/').replace(/\/+$/, '');
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function readRegistry(): Registry {
  const path = registryPath();
  if (!existsSync(path)) return {};
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf-8')) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Registry) : {};
  } catch {
    return {};
  }
}

/**
 * Read for a change, where an unreadable file must stop the write: saving over a file that
 * could not be parsed would drop every other project's token. Absent is not unreadable.
 */
function readRegistryForUpdate(): Registry {
  const path = registryPath();
  if (!existsSync(path)) return {};
  const parsed = JSON.parse(readFileSync(path, 'utf-8')) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('project-accounts.json is not an object; refusing to overwrite it.');
  }
  return parsed as Registry;
}

/** The token of [workingDir]'s dedicated account, or null when the project uses the global login. */
export function readProjectAccountToken(workingDir: string | undefined): string | null {
  if (!workingDir) return null;
  const entry = readRegistry()[projectAccountKey(workingDir)];
  return entry && typeof entry.token === 'string' && entry.token !== '' ? entry.token : null;
}

/** The webview-safe description of [workingDir]'s dedicated account, or null when it has none. */
export function readProjectAccountInfo(workingDir: string | undefined): ProjectAccountInfo | null {
  if (!workingDir) return null;
  const entry = readRegistry()[projectAccountKey(workingDir)];
  if (!entry || typeof entry.token !== 'string' || entry.token === '') return null;
  return { accountId: String(entry.accountId ?? ''), createdAt: Number(entry.createdAt ?? 0) };
}

/** Give [workingDir] a dedicated account, replacing the one it had. */
export function saveProjectAccount(workingDir: string, accountId: string, token: string): ProjectAccountInfo {
  const registry = readRegistryForUpdate();
  const entry: ProjectAccountEntry = { accountId, token, createdAt: Date.now() };
  registry[projectAccountKey(workingDir)] = entry;
  writeAtomic0600(registryPath(), JSON.stringify(registry, null, 2) + '\n');
  return { accountId: entry.accountId, createdAt: entry.createdAt };
}

/**
 * Unpin every project that was pinned to [accountId], for when that saved account is deleted:
 * a pin that points at nothing would keep answering as an account the list no longer shows.
 * Returns how many projects went back to the global login.
 */
export function removeProjectAccountsOfAccount(accountId: string): number {
  const registry = readRegistryForUpdate();
  const keys = Object.keys(registry).filter((key) => registry[key]?.accountId === accountId);
  if (keys.length === 0) return 0;
  for (const key of keys) delete registry[key];
  if (Object.keys(registry).length === 0) {
    rmSync(registryPath(), { force: true });
  } else {
    writeAtomic0600(registryPath(), JSON.stringify(registry, null, 2) + '\n');
  }
  return keys.length;
}

/** Take [workingDir]'s dedicated account away so the project follows the global login again. */
export function removeProjectAccount(workingDir: string): boolean {
  const registry = readRegistryForUpdate();
  const key = projectAccountKey(workingDir);
  if (!(key in registry)) return false;
  delete registry[key];
  if (Object.keys(registry).length === 0) {
    rmSync(registryPath(), { force: true });
  } else {
    writeAtomic0600(registryPath(), JSON.stringify(registry, null, 2) + '\n');
  }
  return true;
}
