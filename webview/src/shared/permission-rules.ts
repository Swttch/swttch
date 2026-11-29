/**
 * Permission rules (session-scoped ones, and the CLI's own suggested "always allow"), as the CLI's permission
 * protocol expresses them.
 *
 * "Yes, allow all edits this session" used to be kept on our side: the webview
 * remembered a tool name in a React ref and silently auto-answered later
 * prompts for it. Three things were wrong with holding it there. The CLI kept
 * asking (we were hiding the question, not answering it), the memory died with
 * the render, and it covered one tool name while Claude edits files through
 * several (#393).
 *
 * `updatedPermissions` on the allow branch is the documented way to say the
 * same thing to the CLI itself. Measured against CLI 2.1.170 with a control
 * group in the same run: the CLI asked for the first Write, took the rule, and
 * made the remaining three writes without asking.
 */

import { isInsideWorkingDir, normalizeWorkingDirPath } from './working-dir-path';

/**
 * The tools Claude writes files with.
 *
 * One list, used by everything that has to reason about "an edit": the IDE
 * refresh after a write, and the session rule below. Two copies drifted apart
 * once already, and a tool missing from one of them is invisible until a user
 * hits exactly that tool.
 */
export const FILE_EDIT_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'] as const;

/** A single rule in a permission update. */
export interface PermissionRule {
  toolName: string;
  /**
   * What the rule narrows the tool to, in the CLI's own rule syntax (for Bash a command prefix such as
   * `mkdir:*`). Absent means the whole tool.
   */
  ruleContent?: string;
}

/** One entry of the `updatedPermissions` array on an allow response. */
export interface PermissionUpdate {
  type: 'addRules';
  rules: PermissionRule[];
  behavior: 'allow';
  /**
   * Where the rule lives. `session` lasts for this CLI run and is written to no settings file; the others are the
   * settings files the CLI itself writes "don't ask again" rules to.
   */
  destination: PermissionDestination;
}

/** Where a permission rule can be installed, in the CLI's own words. */
export type PermissionDestination = 'session' | 'localSettings' | 'projectSettings' | 'userSettings';

const PERMISSION_DESTINATIONS: readonly string[] = ['session', 'localSettings', 'projectSettings', 'userSettings'];

/**
 * A settings file the CLI reads permission rules from, named as the destination the CLI writes a rule to it by:
 * the user's `settings.json`, the project's, or the project's local one.
 */
export type PermissionRuleSource = Exclude<PermissionDestination, 'session'>;

/** The allow rules one settings file holds, each as the file spells it (`Tool` or `Tool(content)`). */
export interface PermissionRuleFile {
  source: PermissionRuleSource;
  file: string;
  allow: string[];
  /** Why the file could not be read, when it exists but could not be. Its rules are then unknown, not absent. */
  unreadable?: string;
}

/** An `updatedPermissions` entry that lets the CLI work in more folders. */
export interface DirectoryPermissionUpdate {
  type: 'addDirectories';
  directories: string[];
  destination: PermissionDestination;
}

/** Anything this app puts into `updatedPermissions`. */
export type AnyPermissionUpdate = PermissionUpdate | DirectoryPermissionUpdate;

/**
 * The words the desktop app uses for where an "always allow" is kept (its own names for the destinations):
 * this session only, the project's settings, the project's local settings, the user's settings.
 */
export type PermissionScope = 'session' | 'project' | 'projectLocal' | 'user';

const SCOPE_OF_DESTINATION: Record<PermissionDestination, PermissionScope> = {
  session: 'session',
  projectSettings: 'project',
  localSettings: 'projectLocal',
  userSettings: 'user',
};

/**
 * The rules to send when the user answers "yes, and stop asking this session".
 *
 * An edit tool grants the whole edit family rather than just itself, because
 * the user answering the question is not choosing between `Edit` and `Write` —
 * they are saying they do not want to be asked about edits again, and Claude
 * picks among those tools on its own. Granting only the tool that happened to
 * ask means the next prompt arrives from a different one and the answer looks
 * ignored.
 *
 * Every other tool grants only itself. "Allow all commands this session" is a
 * far larger thing to hand over than "allow all edits", and widening it to
 * neighbours nobody named would give away more than the label promises.
 */
export function buildSessionPermissionUpdate(toolName: string): PermissionUpdate[] {
  const isEditTool = (FILE_EDIT_TOOLS as readonly string[]).includes(toolName);
  const rules: PermissionRule[] = isEditTool
    ? FILE_EDIT_TOOLS.map((name) => ({ toolName: name }))
    : [{ toolName }];

  return [{ type: 'addRules', rules, behavior: 'allow', destination: 'session' }];
}

/**
 * A `.claude` folder the CLI guards: the project's, or the user's own. A rule for the edit tools does not stop the
 * CLI asking about files in it; the terminal offers a rule for the folder in its place.
 */
export type ClaudeFolder = 'project' | 'user';

/** What the terminal installs for "allow Claude to edit files in … .claude folder for this session". */
export const CLAUDE_FOLDER_RULE: Record<ClaudeFolder, string> = {
  project: '/.claude/**',
  user: '~/.claude/**',
};

/**
 * The guarded `.claude` folder an edit request is about, or undefined. Judged as the CLI does: only for the tools
 * that write files, ignoring letter case, and with the user's folder winning when it is also the project's.
 *
 * [homeDir] is the home folder of the machine the CLI runs on, which only the backend knows; without it the
 * user's folder cannot be told apart and is not reported.
 */
export function claudeFolderOf(
  toolName: string,
  input: Record<string, unknown>,
  workingDir: string | null | undefined,
  homeDir: string | null | undefined,
): ClaudeFolder | undefined {
  if (!(FILE_EDIT_TOOLS as readonly string[]).includes(toolName)) return undefined;
  const path = input.file_path ?? input.notebook_path;
  // A path that climbs with `..` is not judged by how it begins.
  if (typeof path !== 'string' || path.split(/[\\/]/).includes('..')) return undefined;
  const inClaudeFolderOf = (base: string | null | undefined): boolean =>
    !!base && isInsideWorkingDir(path.toLowerCase(), `${normalizeWorkingDirPath(base)}/.claude`.toLowerCase());
  if (inClaudeFolderOf(homeDir)) return 'user';
  if (inClaudeFolderOf(workingDir)) return 'project';
  return undefined;
}

/** The terminal's answer for a file in a guarded `.claude` folder: that folder, until the session ends. */
export function buildClaudeFolderPermissionUpdate(folder: ClaudeFolder): PermissionUpdate[] {
  return [
    { type: 'addRules', rules: [{ toolName: 'Edit', ruleContent: CLAUDE_FOLDER_RULE[folder] }], behavior: 'allow', destination: 'session' },
  ];
}

/**
 * The folders the CLI suggested adding (`permission_suggestions`), to be sent with an "accept edits" answer: the
 * mode alone does not reach a file outside the working directories, and the terminal sends both. Always for this
 * session only.
 */
export function directoryUpdatesFromSuggestions(suggestions: unknown): DirectoryPermissionUpdate[] {
  if (!Array.isArray(suggestions)) return [];
  const directories: string[] = [];
  for (const suggestion of suggestions) {
    if (!isRecord(suggestion) || suggestion.type !== 'addDirectories' || !Array.isArray(suggestion.directories)) continue;
    for (const directory of suggestion.directories) {
      if (typeof directory === 'string' && directory !== '' && !directories.includes(directory)) directories.push(directory);
    }
  }
  return directories.length > 0 ? [{ type: 'addDirectories', directories, destination: 'session' }] : [];
}

/** How long, and of what, a suggested rule's content may be: printable ASCII, so nothing odd rides along. */
const SUGGESTED_RULE_CONTENT = /^[ -~]{1,200}$/;

/** The most suggested rules one answer installs. */
const MAX_SUGGESTED_RULES = 5;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The rules to send when the user answers "allow, and don't ask again for this" on a request the CLI
 * made suggestions for (`permission_suggestions` on the `can_use_tool` request).
 *
 * The CLI proposes the narrow thing (for a command, its prefix) and where to keep it (for a command, the
 * project's local settings, which is where the terminal CLI writes its own "don't ask again"), and the answer
 * installs exactly that, there. The desktop app does the same: its "Always allow" button says "Saves to local
 * project settings" and the rule lands in `.claude/settings.local.json` (measured, 2026-11-14). A destination the
 * suggestion does not name, or one that is not a known one, falls back to this session only, which writes to no file.
 *
 * For some tools the CLI proposes a rule for the whole tool, with no content: an MCP tool and a web search, kept in
 * the project's local settings (measured on CLI 2.1.332; the terminal and the desktop app offer it too). That is
 * installed as proposed (#777). It is never made up here: a suggestion that names content stays that narrow, and one
 * whose content is not usable is dropped rather than read as "the whole tool". A screen offering it says that it
 * covers every use ({@link allowsEveryUse}).
 *
 * Undefined when nothing suggested qualifies, which is also the answer for a request the CLI made no
 * suggestions for: the caller then has no "always" to offer.
 */
export function alwaysAllowFromSuggestions(toolName: string, suggestions: unknown): PermissionUpdate[] | undefined {
  if (!Array.isArray(suggestions)) return undefined;

  const byDestination = new Map<PermissionDestination, PermissionRule[]>();
  let count = 0;
  for (const suggestion of suggestions) {
    if (!isRecord(suggestion) || suggestion.type !== 'addRules' || suggestion.behavior !== 'allow') continue;
    if (!Array.isArray(suggestion.rules)) continue;
    const destination: PermissionDestination =
      typeof suggestion.destination === 'string' && PERMISSION_DESTINATIONS.includes(suggestion.destination)
        ? (suggestion.destination as PermissionDestination)
        : 'session';
    for (const rule of suggestion.rules) {
      if (!isRecord(rule) || rule.toolName !== toolName) continue;
      const content = rule.ruleContent;
      const wholeTool = content === undefined;
      if (!wholeTool && (typeof content !== 'string' || !SUGGESTED_RULE_CONTENT.test(content) || !/[a-z0-9]/i.test(content))) continue;
      const kept = byDestination.get(destination) ?? [];
      if ([...byDestination.values()].some((rules) => rules.some((existing) => existing.ruleContent === content))) continue;
      kept.push(wholeTool ? { toolName } : { toolName, ruleContent: content as string });
      byDestination.set(destination, kept);
      count += 1;
      if (count >= MAX_SUGGESTED_RULES) break;
    }
    if (count >= MAX_SUGGESTED_RULES) break;
  }

  if (byDestination.size === 0) return undefined;
  return [...byDestination.entries()].map(([destination, rules]) => ({
    type: 'addRules' as const,
    rules,
    behavior: 'allow' as const,
    destination,
  }));
}

/**
 * Where the "always allow" of this request would be kept, in the desktop app's words, for the line it shows on
 * hover. Undefined when there is no "always allow" to offer.
 */
export function alwaysAllowScope(toolName: string, suggestions: unknown): PermissionScope | undefined {
  const updates = alwaysAllowFromSuggestions(toolName, suggestions);
  return updates ? SCOPE_OF_DESTINATION[updates[0].destination] : undefined;
}

/** Whether these updates allow every use of the tool, not a part of it. */
export function allowsEveryUse(updates: PermissionUpdate[]): boolean {
  return updates.some((update) => update.rules.some((rule) => rule.ruleContent === undefined));
}

/** Whether any of these updates is written to a settings file, and so outlives the session. */
export function isKeptBeyondSession(updates: PermissionUpdate[]): boolean {
  return updates.some((update) => update.destination !== 'session');
}

/** A rule as the CLI writes and shows it: `Tool`, or `Tool(content)`. */
export function permissionRuleText(rule: PermissionRule): string {
  return rule.ruleContent === undefined ? rule.toolName : `${rule.toolName}(${rule.ruleContent})`;
}

/**
 * Whether "allow for this session" would stop the CLI asking about requests like this one. Where it would not, a
 * screen that offers it gets the same question back right after the answer (#777).
 *
 * [request] is the `can_use_tool` request as the CLI sent it. Measured on CLI 2.1.332, answering with a session rule
 * for the whole tool and repeating the call:
 * - asks again: the user's own `ask` rule (`decision_reason_type: "rule"`), a hook that asks (`"hook"`), and a safety
 *   check, which the CLI marks with `classifier_approvable` even inside a compound command (a write into `.vscode`,
 *   `.mcp.json`, or `.claude` by a command);
 * - stops asking: everything else, including commands the CLI cannot read (`"other"`), and `"subcommandResults"`
 *   requests with no suggested rule, such as a PowerShell command that writes a file (a folder and a mode are all it
 *   suggests) or a long compound command.
 *
 * One request that asks again cannot be told apart: a compound command one part of which matched an `ask` rule is a
 * bare `"subcommandResults"`, the same as a long compound command. The choice stays for both, since taking it away
 * would remove an answer that works.
 *
 * [claudeFolder] is the one safety check with an answer that holds: the folder's own session rule.
 */
export function sessionAllowHolds(request: Record<string, unknown> | undefined, claudeFolder?: ClaudeFolder): boolean {
  if (!request) return true;
  const type = request.decision_reason_type;
  if (type === 'rule' || type === 'hook') return false;
  if (type === 'safetyCheck' || typeof request.classifier_approvable === 'boolean') return claudeFolder !== undefined;
  return true;
}
