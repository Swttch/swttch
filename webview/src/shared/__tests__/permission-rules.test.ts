import { describe, it, expect } from 'vitest';
import {
  alwaysAllowFromSuggestions,
  alwaysAllowScope,
  allowsEveryUse,
  isKeptBeyondSession,
  permissionRuleText,
  sessionAllowHolds,
  buildClaudeFolderPermissionUpdate,
  buildSessionPermissionUpdate,
  claudeFolderOf,
  directoryUpdatesFromSuggestions,
  FILE_EDIT_TOOLS,
} from '../permission-rules';

/**
 * What "yes, and stop asking this session" installs (#393).
 *
 * The defect these guard against: the old implementation remembered the ONE
 * tool name that happened to ask, so answering on an `Edit` prompt left the
 * next `Write` asking again — which read as the answer being ignored.
 */
describe('buildSessionPermissionUpdate', () => {
  it('grants the whole edit family when an edit tool asked', () => {
    for (const tool of FILE_EDIT_TOOLS) {
      const [update] = buildSessionPermissionUpdate(tool);
      const granted = update.rules.map((rule) => rule.toolName).sort();
      expect(granted).toEqual([...FILE_EDIT_TOOLS].sort());
    }
  });

  it('grants only the tool that asked for everything else', () => {
    const [update] = buildSessionPermissionUpdate('Bash');
    expect(update.rules).toEqual([{ toolName: 'Bash' }]);
  });

  it('does not widen Bash into the edit family', () => {
    // "Allow all commands this session" is a far larger thing to hand over than
    // "allow all edits", so it must never pick up neighbours nobody named.
    const [update] = buildSessionPermissionUpdate('Bash');
    const granted = update.rules.map((rule) => rule.toolName);
    for (const editTool of FILE_EDIT_TOOLS) {
      expect(granted).not.toContain(editTool);
    }
  });

  it('scopes the rule to the session, not to any settings file', () => {
    // `session` is what the label promises. A settings destination would
    // outlive the session and change the user's project on their behalf.
    const [update] = buildSessionPermissionUpdate('Edit');
    expect(update.destination).toBe('session');
    expect(update.type).toBe('addRules');
    expect(update.behavior).toBe('allow');
  });

  it('carries MCP tool names through untouched', () => {
    const [update] = buildSessionPermissionUpdate('mcp__playwright__click');
    expect(update.rules).toEqual([{ toolName: 'mcp__playwright__click' }]);
  });
});

/**
 * "Always allow" (#673): the narrow rule the CLI itself suggested, kept where the CLI said (the desktop
 * app does the same: its button says "Saves to local project settings").
 *
 * It installs what the CLI proposed and nothing wider: a suggestion that names content stays that narrow, one whose
 * content is unusable is dropped rather than read as "the whole tool", and a destination that is not a known one must
 * not decide to write anywhere: it is the session. A whole-tool rule is installed only where the CLI itself proposed
 * one, as it does for an MCP tool and a web search (#777).
 */
describe('alwaysAllowFromSuggestions', () => {
  const suggestion = (rules: Array<Record<string, unknown>>, destination = 'localSettings') => [
    { type: 'addRules', rules, behavior: 'allow', destination },
  ];

  it('installs the rule the CLI suggested, where the CLI said to keep it', () => {
    const result = alwaysAllowFromSuggestions(
      'Bash',
      suggestion([{ toolName: 'Bash', ruleContent: 'mkdir:*' }], 'localSettings'),
    );

    expect(result).toEqual([
      { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'mkdir:*' }], behavior: 'allow', destination: 'localSettings' },
    ]);
  });

  it('keeps each known destination, and puts an unknown or missing one in the session', () => {
    for (const destination of ['session', 'localSettings', 'projectSettings', 'userSettings']) {
      const result = alwaysAllowFromSuggestions('Bash', suggestion([{ toolName: 'Bash', ruleContent: 'ls:*' }], destination));
      expect(result?.[0].destination).toBe(destination);
    }
    for (const destination of ['/etc/passwd', 'cliArg', 7, undefined]) {
      const result = alwaysAllowFromSuggestions('Bash', [
        { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'ls:*' }], behavior: 'allow', destination },
      ]);
      expect(result?.[0].destination).toBe('session');
    }
  });

  it('groups rules by destination and drops a repeat even when it names another destination', () => {
    const result = alwaysAllowFromSuggestions('Bash', [
      { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'a:*' }], behavior: 'allow', destination: 'localSettings' },
      { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'a:*' }, { toolName: 'Bash', ruleContent: 'b:*' }], behavior: 'allow', destination: 'userSettings' },
    ]);
    expect(result).toEqual([
      { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'a:*' }], behavior: 'allow', destination: 'localSettings' },
      { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'b:*' }], behavior: 'allow', destination: 'userSettings' },
    ]);
  });

  // The two the CLI sends this way, as measured on CLI 2.1.332.
  it('installs the whole-tool rule the CLI proposes for an MCP tool and a web search, where it said (#777)', () => {
    for (const toolName of ['mcp__probe_server__echo_value', 'WebSearch']) {
      expect(alwaysAllowFromSuggestions(toolName, suggestion([{ toolName }]))).toEqual([
        { type: 'addRules', rules: [{ toolName }], behavior: 'allow', destination: 'localSettings' },
      ]);
    }
  });

  it('keeps one whole-tool rule when the CLI repeats it', () => {
    const result = alwaysAllowFromSuggestions('WebSearch', suggestion([{ toolName: 'WebSearch' }, { toolName: 'WebSearch' }]));
    expect(result?.[0].rules).toEqual([{ toolName: 'WebSearch' }]);
  });

  it('never reads unusable content as "the whole tool"', () => {
    for (const ruleContent of [null, 7, ['ls'], {}]) {
      expect(alwaysAllowFromSuggestions('Bash', suggestion([{ toolName: 'Bash', ruleContent }]))).toBeUndefined();
    }
  });

  it('ignores rules for other tools and suggestions that are not allow-rules', () => {
    expect(alwaysAllowFromSuggestions('Bash', suggestion([{ toolName: 'Read', ruleContent: '/tmp/*' }]))).toBeUndefined();
    expect(
      alwaysAllowFromSuggestions('Bash', [
        { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'rm:*' }], behavior: 'deny', destination: 'session' },
        { type: 'setMode', mode: 'acceptEdits', destination: 'session' },
      ]),
    ).toBeUndefined();
  });

  it('refuses content that is not plain printable text, or has nothing readable in it', () => {
    for (const ruleContent of ['', '  ', '**', 'cat\u0000x', 'café:*', 'x'.repeat(201)]) {
      expect(alwaysAllowFromSuggestions('Bash', suggestion([{ toolName: 'Bash', ruleContent }]))).toBeUndefined();
    }
  });

  it('keeps several distinct rules, drops repeats, and stops at five', () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ toolName: 'Bash', ruleContent: `cmd${i}:*` }));
    const result = alwaysAllowFromSuggestions('Bash', suggestion([...many, many[0]]));
    expect(result?.[0].rules).toHaveLength(5);

    const repeated = alwaysAllowFromSuggestions('Bash', suggestion([many[0], many[0], many[1]]));
    expect(repeated?.[0].rules.map((r) => r.ruleContent)).toEqual(['cmd0:*', 'cmd1:*']);
  });

  it('is undefined for no suggestions, or for something that is not a list', () => {
    for (const value of [undefined, null, [], 'x', 7, {}]) {
      expect(alwaysAllowFromSuggestions('Bash', value)).toBeUndefined();
    }
  });
});

describe('alwaysAllowScope', () => {
  it('names where the always-allow is kept, in the desktop app\u2019s words', () => {
    const of = (destination: string) =>
      alwaysAllowScope('Bash', [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'ls:*' }], behavior: 'allow', destination }]);
    expect(of('session')).toBe('session');
    expect(of('projectSettings')).toBe('project');
    expect(of('localSettings')).toBe('projectLocal');
    expect(of('userSettings')).toBe('user');
  });

  it('is undefined when there is no always-allow to offer', () => {
    expect(alwaysAllowScope('Bash', undefined)).toBeUndefined();
    expect(alwaysAllowScope('Bash', [])).toBeUndefined();
  });
});

/**
 * The CLI's `.claude` folder grant (#761). A session rule for the edit tools does not stop the CLI asking about
 * these files; the terminal offers `Edit(/.claude/**)` (or `Edit(~/.claude/**)`) in its place.
 */
describe('claudeFolderOf', () => {
  const at = (file_path: string, workingDir = '/repo', homeDir: string | null = '/home/me') =>
    claudeFolderOf('Write', { file_path }, workingDir, homeDir);

  it('names the project folder for a file under the project\'s .claude', () => {
    expect(at('/repo/.claude/notes.md')).toBe('project');
    expect(at('/repo/.claude/skills/a/SKILL.md')).toBe('project');
  });

  it('names the user folder for a file under the home .claude, which also wins when the two are one folder', () => {
    expect(at('/home/me/.claude/settings.json')).toBe('user');
    expect(at('/home/me/.claude/x.md', '/home/me')).toBe('user');
  });

  it('ignores letter case, as the CLI does, and takes Windows separators', () => {
    expect(at('/Repo/.Claude/notes.md')).toBe('project');
    expect(at('C:\\repo\\.claude\\notes.md', 'C:\\repo', 'C:\\Users\\me')).toBe('project');
  });

  it('reads the notebook path of a notebook edit', () => {
    expect(claudeFolderOf('NotebookEdit', { notebook_path: '/repo/.claude/a.ipynb' }, '/repo', null)).toBe('project');
  });

  it('is nothing for a file elsewhere, a look-alike name, a path that climbs out, or a tool that does not edit', () => {
    expect(at('/repo/src/a.ts')).toBeUndefined();
    expect(at('/repo/.claude-worktrees/a.ts')).toBeUndefined();
    expect(at('/other/.claude/a.ts')).toBeUndefined();
    expect(at('/repo/.claude/../src/a.ts')).toBeUndefined();
    expect(at('/home/me/.claude/a.md', '/repo', null)).toBeUndefined();
    expect(claudeFolderOf('Read', { file_path: '/repo/.claude/a.md' }, '/repo', null)).toBeUndefined();
    expect(claudeFolderOf('Write', {}, '/repo', null)).toBeUndefined();
    expect(claudeFolderOf('Write', { file_path: '/repo/.claude/a.md' }, null, null)).toBeUndefined();
  });

  it('installs the terminal\'s rule for each folder, for this session only', () => {
    expect(buildClaudeFolderPermissionUpdate('project')).toEqual([
      { type: 'addRules', rules: [{ toolName: 'Edit', ruleContent: '/.claude/**' }], behavior: 'allow', destination: 'session' },
    ]);
    expect(buildClaudeFolderPermissionUpdate('user')[0].rules[0].ruleContent).toBe('~/.claude/**');
  });
});

describe('directoryUpdatesFromSuggestions', () => {
  it('takes the folders the CLI suggested adding, for this session whatever it said', () => {
    const suggestions = [
      { type: 'setMode', mode: 'acceptEdits', destination: 'session' },
      { type: 'addDirectories', directories: ['/outside/notes'], destination: 'localSettings' },
    ];
    expect(directoryUpdatesFromSuggestions(suggestions)).toEqual([
      { type: 'addDirectories', directories: ['/outside/notes'], destination: 'session' },
    ]);
  });

  it('is empty when there is nothing usable', () => {
    expect(directoryUpdatesFromSuggestions(undefined)).toEqual([]);
    expect(directoryUpdatesFromSuggestions([{ type: 'addDirectories', directories: [] }])).toEqual([]);
    expect(directoryUpdatesFromSuggestions([{ type: 'addDirectories', directories: [1, ''] }])).toEqual([]);
    expect(directoryUpdatesFromSuggestions([{ type: 'addRules', rules: [], behavior: 'allow' }])).toEqual([]);
  });
});

describe('what a screen says about an always-allow', () => {
  const update = (ruleContent: string | undefined, destination: 'session' | 'localSettings') => [
    { type: 'addRules' as const, behavior: 'allow' as const, destination, rules: [{ toolName: 'Bash', ...(ruleContent && { ruleContent }) }] },
  ];

  it('knows when every use is covered, and when it outlives the session', () => {
    expect(allowsEveryUse(update(undefined, 'localSettings'))).toBe(true);
    expect(allowsEveryUse(update('ls:*', 'localSettings'))).toBe(false);
    expect(isKeptBeyondSession(update('ls:*', 'localSettings'))).toBe(true);
    expect(isKeptBeyondSession(update('ls:*', 'session'))).toBe(false);
  });

  it('spells a rule as the CLI does', () => {
    expect(permissionRuleText({ toolName: 'WebSearch' })).toBe('WebSearch');
    expect(permissionRuleText({ toolName: 'Bash', ruleContent: 'ls:*' })).toBe('Bash(ls:*)');
  });
});

/**
 * Whether "allow for this session" would hold (#777). Each request below is the shape CLI 2.1.332 sent in the
 * measurement, with what it did when the same call was repeated after a whole-tool session rule.
 */
describe('sessionAllowHolds', () => {
  const rules = [{ type: 'addRules', behavior: 'allow', destination: 'localSettings', rules: [{ toolName: 'Bash', ruleContent: 'touch a' }] }];

  it('holds where the CLI stopped asking', () => {
    for (const request of [
      { permission_suggestions: rules },
      { permission_suggestions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }] },
      { decision_reason_type: 'workingDir' },
      // A command the CLI cannot read: no suggestion, and the whole-tool rule still held.
      { decision_reason_type: 'other', permission_suggestions: [] },
      { decision_reason_type: 'subcommandResults', permission_suggestions: rules },
      // A PowerShell command that writes a file (measured on Windows): only a folder and a mode are suggested.
      {
        decision_reason_type: 'subcommandResults',
        permission_suggestions: [
          { type: 'addDirectories', directories: ['C:\\work'], destination: 'session' },
          { type: 'setMode', mode: 'acceptEdits', destination: 'session' },
        ],
      },
      // A long compound command: no suggestion at all, and the whole-tool rule still held. A compound command one
      // part of which matched an `ask` rule looks exactly the same and asks again, so the choice stays for both.
      { decision_reason_type: 'subcommandResults' },
    ]) {
      expect(sessionAllowHolds(request)).toBe(true);
    }
    expect(sessionAllowHolds(undefined)).toBe(true);
  });

  it('does not hold where the CLI asked again', () => {
    for (const request of [
      // The person's own `ask` rule, and a hook that asks.
      { decision_reason_type: 'rule' },
      { decision_reason_type: 'hook' },
      // A write into `.vscode` or `.mcp.json`.
      { decision_reason_type: 'safetyCheck', classifier_approvable: true, permission_suggestions: [] },
      // A command writing into a guarded folder: the safety check is inside a compound command.
      { decision_reason_type: 'subcommandResults', classifier_approvable: true, permission_suggestions: [] },
      { decision_reason_type: 'subcommandResults', classifier_approvable: false },
    ]) {
      expect(sessionAllowHolds(request)).toBe(false);
    }
  });

  it('holds for a file in a guarded .claude folder, whose own rule answers the safety check, but not past an ask rule', () => {
    expect(sessionAllowHolds({ decision_reason_type: 'safetyCheck', classifier_approvable: true }, 'project')).toBe(true);
    expect(sessionAllowHolds({ decision_reason_type: 'rule' }, 'project')).toBe(false);
  });
});
