/**
 * The "don't ask again" rules a person has saved, as the terminal's `/permissions` lists them: file by file, each rule
 * as its file spells it (#777).
 *
 * Read per file on purpose. The CLI adds up the `permissions.allow` lists of all its settings files, while this app's
 * settings merge lets a higher file's list replace a lower one's (see deepMergeSettings), so the merged view would
 * hide rules that are in force.
 *
 * Which files these are follows the CLI's documented locations (https://code.claude.com/docs/en/settings):
 * - the user's `settings.json` in the Claude config directory;
 * - the project's `.claude/settings.json`, from the folder the session works in;
 * - `.claude/settings.local.json`, which in a git repository sits at the repository root (a worktree uses the main
 *   checkout's), except on Windows, when that root is the home folder, or when the root or its `.git` or `.claude`
 *   belongs to someone else. A file an earlier CLI left in the working folder is still read, so both are listed.
 */
import { readFile, stat } from 'fs/promises';
import { homedir } from 'os';
import { basename, dirname, join, resolve } from 'path';
import type { PermissionRuleFile, PermissionRuleSource } from '../../shared';
import { getClaudeConfigDir } from './claudeConfigDir';
import { readJsonForUpdate, updateJsonFile } from './atomic-json';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function statOrNull(path: string) {
  try {
    return await stat(path);
  } catch {
    return null;
  }
}

async function readTextOrNull(path: string): Promise<string | null> {
  try {
    return (await readFile(path, 'utf8')).trim();
  } catch {
    return null;
  }
}

/**
 * The root of the checkout [directory] is in: for a linked worktree, the main checkout's. Null outside a git
 * repository. Read from the `.git` entry itself, so it works where the `git` command is missing.
 */
async function findRepositoryRoot(directory: string): Promise<string | null> {
  for (let current = resolve(directory); ; current = dirname(current)) {
    const dotGit = join(current, '.git');
    const entry = await statOrNull(dotGit);
    if (entry?.isDirectory()) return current;
    if (entry?.isFile()) {
      // A linked worktree or a submodule: `gitdir: <path>`. Only a worktree's directory names a common directory,
      // and the checkout that holds that one is the main checkout.
      const pointer = /^gitdir:\s*(.+)$/m.exec((await readTextOrNull(dotGit)) ?? '')?.[1];
      if (!pointer) return current;
      const gitDir = resolve(current, pointer);
      const common = await readTextOrNull(join(gitDir, 'commondir'));
      if (!common) return current;
      const commonDir = resolve(gitDir, common);
      return basename(commonDir) === '.git' ? dirname(commonDir) : current;
    }
    if (dirname(current) === current) return null;
  }
}

/** Whether the CLI keeps the local settings file at [root] rather than in the working folder. */
async function keepsLocalSettingsAt(root: string): Promise<boolean> {
  if (process.platform === 'win32') return false;
  if (resolve(root) === resolve(homedir())) return false;
  const user = process.getuid?.();
  for (const path of [root, join(root, '.git'), join(root, '.claude')]) {
    const entry = await statOrNull(path);
    if (entry && user !== undefined && entry.uid !== user) return false;
  }
  return true;
}

/** The settings files that apply, the user's first, without reading them. Only the user's when there is no project. */
async function ruleFileLocations(workingDir: string | undefined): Promise<Array<{ source: PermissionRuleSource; file: string }>> {
  const locations: Array<{ source: PermissionRuleSource; file: string }> = [
    { source: 'userSettings', file: join(getClaudeConfigDir(), 'settings.json') },
  ];
  if (workingDir) {
    locations.push({ source: 'projectSettings', file: join(workingDir, '.claude', 'settings.json') });
    const root = await findRepositoryRoot(workingDir);
    if (root && (await keepsLocalSettingsAt(root))) {
      locations.push({ source: 'localSettings', file: join(root, '.claude', 'settings.local.json') });
    }
    locations.push({ source: 'localSettings', file: join(workingDir, '.claude', 'settings.local.json') });
  }
  // Opened at the home folder the project's file IS the user's, and at a repository root both local files are one.
  const seen = new Set<string>();
  return locations.filter(({ file }) => {
    const key = resolve(file);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function allowRulesOf(settings: Record<string, unknown>): string[] {
  const permissions = settings.permissions;
  if (!isRecord(permissions) || !Array.isArray(permissions.allow)) return [];
  return (permissions.allow as unknown[]).filter((rule): rule is string => typeof rule === 'string');
}

/**
 * Every settings file that applies and the allow rules in it. A file that does not exist is listed with none; one that
 * exists and cannot be read says why instead, so the screen never reports its rules as absent.
 */
export async function readPermissionRuleFiles(workingDir: string | undefined): Promise<PermissionRuleFile[]> {
  const locations = await ruleFileLocations(workingDir);
  return Promise.all(
    locations.map(async ({ source, file }): Promise<PermissionRuleFile> => {
      const read = await readJsonForUpdate(file);
      return read.status === 'ok'
        ? { source, file, allow: allowRulesOf(read.data) }
        : { source, file, allow: [], unreadable: read.reason };
    }),
  );
}

/**
 * Remove [rule] from the `permissions.allow` list of [file], leaving everything else in the file as it is. A running
 * CLI picks the change up by itself and asks again from its next tool call (measured on CLI 2.1.332).
 *
 * [file] must be one of the files listed for [workingDir]: a message names which of them, never any path at all.
 */
export async function deletePermissionRule(
  workingDir: string | undefined,
  file: string,
  rule: string,
): Promise<{ status: 'ok' } | { status: 'error'; error: string }> {
  const locations = await ruleFileLocations(workingDir);
  const target = locations.find((location) => location.file === file);
  if (!target) return { status: 'error', error: `Not a settings file this project reads permission rules from: ${file}` };

  return updateJsonFile(target.file, (current) => {
    const permissions = current.permissions;
    if (!isRecord(permissions) || !Array.isArray(permissions.allow) || !permissions.allow.includes(rule)) return null;
    return { ...current, permissions: { ...permissions, allow: (permissions.allow as unknown[]).filter((kept) => kept !== rule) } };
  });
}
