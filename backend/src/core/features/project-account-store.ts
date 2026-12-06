import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { dirname, resolve, join } from 'path';
import { ccgHomeDir } from '../../config/ccg-home';
import { writeAtomic0600 } from './account-store';
import type { ProjectAccountEntry, ProjectAccountKind, ProjectAccounts } from '../../shared';

/**
 * A project's own Claude accounts (#766).
 *
 *   <project>/.claude-code-gui/accounts.txt   one account name per line, no credentials
 *   ~/.claude-code-gui/logins/<name>/         the login of one subscription account, shared by
 *                                             every project that lists it
 *   ~/.claude-code-gui/api-keys.json          registered API keys, 0600
 *   ~/.claude-code-gui/project-accounts.json  which listed name each project currently uses, and
 *                                             the API key projects without a list run on
 *
 * Credentials never go into the project folder (it can be committed), and are never logged or
 * sent to the webview.
 */

/**
 * The key a project is stored under. Two spellings of one folder must meet the same entry, so
 * the path is resolved, its separators are made uniform and trailing ones dropped, and on
 * Windows the drive letter and case are folded because the file system ignores them.
 */
export function projectAccountKey(workingDir: string): string {
  const resolved = resolve(workingDir).replace(/\\/g, '/').replace(/\/+$/, '');
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

export function projectListPath(workingDir: string): string {
  return join(workingDir, '.claude-code-gui', 'accounts.txt');
}

export function loginDir(name: string): string {
  return join(ccgHomeDir(), 'logins', name.toLowerCase().replace(/[^a-z0-9@._+-]/g, '_').replace(/^\.+/, '_'));
}

const markerPath = (name: string): string => join(loginDir(name), 'login.json');

export function hasLogin(name: string): boolean {
  return existsSync(markerPath(name));
}

export function markLogin(name: string): void {
  mkdirSync(loginDir(name), { recursive: true, mode: 0o700 });
  writeAtomic0600(markerPath(name), JSON.stringify({ name, signedInAt: Date.now() }) + '\n');
}

export function unmarkLogin(name: string): void {
  rmSync(markerPath(name), { force: true });
}

/** A JSON object file. Absent is empty; unreadable throws so a write cannot drop other entries. */
function readObject(path: string): Record<string, unknown> {
  if (!existsSync(path)) return {};
  const parsed = JSON.parse(readFileSync(path, 'utf-8')) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${path} is not an object; refusing to overwrite it.`);
  }
  return parsed as Record<string, unknown>;
}

function readObjectOrEmpty(path: string): Record<string, unknown> {
  try {
    return readObject(path);
  } catch {
    return {};
  }
}

const apiKeysPath = (): string => join(ccgHomeDir(), 'api-keys.json');
const selectionPath = (): string => join(ccgHomeDir(), 'project-accounts.json');

export function readApiKey(name: string): string | null {
  const key = readObjectOrEmpty(apiKeysPath())[name.toLowerCase()];
  return typeof key === 'string' && key !== '' ? key : null;
}

export function listApiKeyNames(): string[] {
  return Object.keys(readObjectOrEmpty(apiKeysPath()));
}

export function saveApiKey(name: string, key: string): void {
  const keys = readObject(apiKeysPath());
  keys[name.toLowerCase()] = key;
  mkdirSync(ccgHomeDir(), { recursive: true });
  writeAtomic0600(apiKeysPath(), JSON.stringify(keys, null, 2) + '\n');
}

/**
 * Forgets a registered key. The global choice goes with it; project lists keep the name and
 * report the key as missing.
 */
export function deleteApiKey(name: string): void {
  const keys = readObject(apiKeysPath());
  delete keys[name.toLowerCase()];
  writeAtomic0600(apiKeysPath(), JSON.stringify(keys, null, 2) + '\n');
  const all = readObject(selectionPath());
  const stored = all[GLOBAL_KEY] as { name?: string } | undefined;
  if (stored?.name && same(stored.name, name)) setGlobalApiKey(null);
}

export function readProjectList(workingDir: string): string[] {
  let text: string;
  try {
    text = readFileSync(projectListPath(workingDir), 'utf-8');
  } catch {
    return [];
  }
  const names: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const name = line.trim();
    if (name && !name.startsWith('#') && !names.some((n) => same(n, name))) names.push(name);
  }
  return names;
}

function storeSelection(workingDir: string, name: string | null): void {
  const all = readObject(selectionPath());
  const key = projectAccountKey(workingDir);
  if (name === null) delete all[key];
  else all[key] = { name };
  mkdirSync(ccgHomeDir(), { recursive: true });
  writeAtomic0600(selectionPath(), JSON.stringify(all, null, 2) + '\n');
}

/** Use [name] in this project, adding it to the project's list first when it is not there. */
export function selectProjectAccount(workingDir: string, name: string): void {
  const path = projectListPath(workingDir);
  if (!readProjectList(workingDir).some((n) => same(n, name))) {
    const before = existsSync(path) ? readFileSync(path, 'utf-8') : '';
    mkdirSync(dirname(path), { recursive: true });
    const gap = before === '' || before.endsWith('\n') ? '' : '\n';
    // Not a credential: an ordinary project file the user may commit.
    writeFileSync(path, `${before}${gap}${name}\n`);
  }
  storeSelection(workingDir, name);
}

export function removeFromProject(workingDir: string, name: string): void {
  const path = projectListPath(workingDir);
  if (existsSync(path)) {
    const kept = readFileSync(path, 'utf-8').split(/\r?\n/).filter((line) => !same(line.trim(), name));
    if (kept.some((line) => line.trim() !== '')) writeFileSync(path, kept.join('\n').replace(/\n*$/, '\n'));
    else rmSync(path, { force: true });
  }
  const stored = readObjectOrEmpty(selectionPath())[projectAccountKey(workingDir)] as { name?: string } | undefined;
  if (readProjectList(workingDir).length === 0 || (stored?.name && same(stored.name, name))) {
    storeSelection(workingDir, null);
  }
}

// Not a path, so it can never be a project's key.
const GLOBAL_KEY = '*global*';

/** The API key every project without a list runs on, or null for the CLI's own login. */
export function readGlobalApiKeyName(): string | null {
  const stored = readObjectOrEmpty(selectionPath())[GLOBAL_KEY] as { name?: unknown } | undefined;
  return typeof stored?.name === 'string' && readApiKey(stored.name) ? stored.name : null;
}

/**
 * Chooses (or with null, drops) the global API key. It is only the plugin's choice: the CLI's
 * own login is left alone, so a `claude` in a terminal does not follow it.
 */
export function setGlobalApiKey(name: string | null): void {
  if (name !== null && !readApiKey(name)) throw new Error('UNKNOWN_ACCOUNT');
  const all = readObject(selectionPath());
  if (name === null) delete all[GLOBAL_KEY];
  else all[GLOBAL_KEY] = { name };
  mkdirSync(ccgHomeDir(), { recursive: true });
  writeAtomic0600(selectionPath(), JSON.stringify(all, null, 2) + '\n');
}

export interface SelectedAccount {
  name: string;
  kind: ProjectAccountKind;
  ready: boolean;
  /** Pinned with a v0.39.3 token: it has to sign in again. */
  legacy?: boolean;
}

function describe(name: string): ProjectAccountEntry {
  if (readApiKey(name)) return { name, kind: 'api_key', ready: true };
  // A subscription account is listed by its email, so any other name is an API key that is not here.
  if (!name.includes('@')) return { name, kind: 'api_key', ready: false };
  return { name, kind: 'subscription', ready: hasLogin(name) };
}

function globalSelection(): SelectedAccount | null {
  const name = readGlobalApiKeyName();
  return name ? { name, kind: 'api_key', ready: true } : null;
}

/** The account [workingDir] runs on, or null when it follows the CLI's own login. */
export function readSelectedAccount(workingDir: string | undefined): SelectedAccount | null {
  if (!workingDir) return globalSelection();
  const list = readProjectList(workingDir);
  const stored = readObjectOrEmpty(selectionPath())[projectAccountKey(workingDir)] as
    | { name?: unknown; token?: unknown }
    | undefined;
  if (list.length === 0) {
    return typeof stored?.token === 'string'
      ? { name: '', kind: 'subscription', ready: false, legacy: true }
      : globalSelection();
  }
  const wanted = typeof stored?.name === 'string' ? stored.name : '';
  return describe(list.find((n) => same(n, wanted)) ?? list[0]);
}

/**
 * What a CLI started for [workingDir] gets from its env as its account, or '' for the CLI's own
 * login. A running CLI keeps it for life, so a different value takes a new process.
 */
export function accountSpawnKey(workingDir: string | undefined): string {
  const account = readSelectedAccount(workingDir);
  return account ? `${account.kind}:${account.name.toLowerCase()}:${account.ready}` : '';
}

/** What the account menu shows for [workingDir]. */
export function readProjectAccounts(workingDir: string | undefined, savedEmails: string[]): ProjectAccounts {
  const list = workingDir ? readProjectList(workingDir) : [];
  const selected = readSelectedAccount(workingDir);
  const others: string[] = [];
  for (const name of [...savedEmails, ...listApiKeyNames()]) {
    if (name && ![...list, ...others].some((n) => same(n, name))) others.push(name);
  }
  return {
    entries: list.map(describe),
    others: others.map(describe),
    selected: list.length > 0 && selected ? selected.name : null,
    apiKeys: listApiKeyNames(),
    globalApiKey: readGlobalApiKeyName(),
    legacy: selected?.legacy === true,
  };
}
