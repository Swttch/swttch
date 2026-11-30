import { describe, it, expect } from 'vitest';
import {
  buildArtifactEnv,
  buildAttachmentsEnv,
  buildCheckpointingEnv,
  buildClaudeArgs,
  buildEntrypointEnv,
  isWorkflowRunning,
  needsRestartForEffort,
  needsRestartForMode,
  needsRestartForThinkingDisplay,
  readReportedMode,
  resolveEffortFlag,
  resolveLegacyEffortLevel,
  resolveThinkingDisplayFlag,
  stopWorkflowsForSession,
  viewModeShowsThinking,
} from '../claude-process';

// What an upgraded user's sessions keep running at (#604). Every slider before it wrote the top-level
// `effortLevel` and every spawn passed it as `--effort`; that must not stop for a user who never moved to
// per-model levels, and must stop for one who did, since the flag outranks `modelSettings`.
describe('resolveLegacyEffortLevel', () => {
  it('is the top-level level of a user with no per-model level, as the flag always carried it', () => {
    expect(resolveLegacyEffortLevel({ effortLevel: 'high' })).toBe('high');
    expect(resolveLegacyEffortLevel({ effortLevel: 'max', modelSettings: {} })).toBe('max');
    expect(resolveLegacyEffortLevel({ effortLevel: 'low', modelSettings: { 'claude-opus-5-5': { maxEffortLevel: 'high' } } })).toBe('low');
  });

  it('is nothing once any model has a level of its own, so the flag cannot outrank it', () => {
    expect(resolveLegacyEffortLevel({
      effortLevel: 'high',
      modelSettings: { 'claude-sonnet-5-5': { effortLevel: 'low' } },
    })).toBeUndefined();
  });

  it('is nothing when the top-level level is unset, empty or not a string', () => {
    expect(resolveLegacyEffortLevel({})).toBeUndefined();
    expect(resolveLegacyEffortLevel({ effortLevel: '' })).toBeUndefined();
    expect(resolveLegacyEffortLevel({ effortLevel: null })).toBeUndefined();
    expect(resolveLegacyEffortLevel({ effortLevel: 3 })).toBeUndefined();
  });

  it('ignores a modelSettings that is not an object', () => {
    expect(resolveLegacyEffortLevel({ effortLevel: 'high', modelSettings: 'oops' })).toBe('high');
    expect(resolveLegacyEffortLevel({ effortLevel: 'high', modelSettings: [{ effortLevel: 'low' }] })).toBe('high');
  });
});

describe('buildClaudeArgs', () => {
  it('includes the core stream-json print-mode flags and the session flag', () => {
    const args = buildClaudeArgs('--session-id', 'sid-1', 'ask_before_edit');
    expect(args).toEqual(
      expect.arrayContaining([
        '-p',
        '--output-format',
        'stream-json',
        '--input-format',
        'stream-json',
        '--permission-prompt-tool',
        'stdio',
      ]),
    );
    // session flag and id appear adjacent
    const i = args.indexOf('--session-id');
    expect(i).toBeGreaterThanOrEqual(0);
    expect(args[i + 1]).toBe('sid-1');
  });

  it('maps inputMode to the matching --permission-mode flag', () => {
    expect(buildClaudeArgs('--resume', 's', 'plan')).toEqual(
      expect.arrayContaining(['--permission-mode', 'plan']),
    );
    expect(buildClaudeArgs('--resume', 's', 'bypass')).toEqual(
      expect.arrayContaining(['--permission-mode', 'bypassPermissions']),
    );
    expect(buildClaudeArgs('--resume', 's', 'auto_edit')).toEqual(
      expect.arrayContaining(['--permission-mode', 'acceptEdits']),
    );
    expect(buildClaudeArgs('--resume', 's', 'auto')).toEqual(
      expect.arrayContaining(['--permission-mode', 'auto']),
    );
  });

  it('omits --permission-mode for an unknown inputMode', () => {
    expect(buildClaudeArgs('--session-id', 's', 'nonsense')).not.toContain('--permission-mode');
  });

  // #264: `--permission-mode default` names the ask-before-edits mode; it does not
  // mean "use whatever settings say". Handing it to a caller that has no mode to ask
  // for would override the user's configured `permissions.defaultMode` with the
  // strictest mode. Omitting the flag entirely is what lets the CLI read its own
  // settings — the same thing the user gets running `claude` in a terminal.
  it('omits --permission-mode when no mode is requested, so the CLI reads its own settings', () => {
    expect(buildClaudeArgs('--session-id', 's', undefined)).not.toContain('--permission-mode');
  });

  it('pins an explicitly selected model via --model (adjacent value)', () => {
    const args = buildClaudeArgs('--resume', 's', 'ask_before_edit', 'opus[1m]');
    const i = args.indexOf('--model');
    expect(i).toBeGreaterThanOrEqual(0);
    expect(args[i + 1]).toBe('opus[1m]');
  });

  it('omits --model when no model is given (CLI uses its own default)', () => {
    expect(buildClaudeArgs('--resume', 's', 'ask_before_edit')).not.toContain('--model');
    expect(buildClaudeArgs('--resume', 's', 'ask_before_edit', undefined)).not.toContain('--model');
  });

  it('omits --model for the "default" alias (redundant with the CLI default)', () => {
    expect(buildClaudeArgs('--resume', 's', 'ask_before_edit', 'default')).not.toContain('--model');
  });

  // #474: the whole point of the flag. Without the pair reaching argv, a session the
  // user set to Max runs at the model's default effort instead.
  it('pins the given effort level via --effort (adjacent value)', () => {
    const args = buildClaudeArgs('--resume', 's', 'ask_before_edit', undefined, 'max');
    const i = args.indexOf('--effort');
    expect(i).toBeGreaterThanOrEqual(0);
    expect(args[i + 1]).toBe('max');
  });

  it('omits --effort when no level is given, so the CLI reads its own settings', () => {
    expect(buildClaudeArgs('--resume', 's', 'ask_before_edit')).not.toContain('--effort');
    expect(buildClaudeArgs('--resume', 's', 'ask_before_edit', undefined, undefined)).not.toContain(
      '--effort',
    );
  });

  it('carries a pinned model and a pinned effort level in the same argv', () => {
    const args = buildClaudeArgs('--resume', 's', 'plan', 'opus[1m]', 'max');
    expect(args[args.indexOf('--model') + 1]).toBe('opus[1m]');
    expect(args[args.indexOf('--effort') + 1]).toBe('max');
    expect(args[args.indexOf('--permission-mode') + 1]).toBe('plan');
  });
});

describe('resolveEffortFlag', () => {
  // The first level to show the gap: `effortLevel: "max"` is dropped by the settings
  // file's own schema, so the flag was the only way the choice reached the session (#474).
  it('passes max as a flag, because the settings file drops it', () => {
    expect(resolveEffortFlag({ effortLevel: 'max' })).toBe('max');
  });

  // Every level goes as the flag, not only max. Measured on CLI 2.1.291: with
  // `"effortLevel": "high"` in the user's ~/.claude/settings.json, a Sonnet 5.5 session
  // answered at `medium` in every turn, because the CLI reads a user-scope effortLevel as
  // a legacy value that only some models take. The settings file alone does not decide the
  // level for every model; the flag does, and it outranks the settings.
  it('passes every level the user chose as the flag, since the settings file does not reach every model', () => {
    expect(resolveEffortFlag({ effortLevel: 'low' })).toBe('low');
    expect(resolveEffortFlag({ effortLevel: 'medium' })).toBe('medium');
    expect(resolveEffortFlag({ effortLevel: 'high' })).toBe('high');
    expect(resolveEffortFlag({ effortLevel: 'xhigh' })).toBe('xhigh');
  });

  // `claude -p --effort high` on CLI 2.0.22 exits with `error: unknown option '--effort'`, so for
  // a CLI that does not list the flag the level is left out, max included.
  it('passes no flag at all to a CLI that does not take --effort', () => {
    expect(resolveEffortFlag({ effortLevel: 'high' }, false)).toBeUndefined();
    expect(resolveEffortFlag({ effortLevel: 'max' }, false)).toBeUndefined();
    expect(resolveEffortFlag({ effortLevel: 'high' }, true)).toBe('high');
  });

  it('passes no flag when no level is set at all', () => {
    expect(resolveEffortFlag({})).toBeUndefined();
    expect(resolveEffortFlag({ effortLevel: null })).toBeUndefined();
    expect(resolveEffortFlag({ effortLevel: '' })).toBeUndefined();
    expect(resolveEffortFlag({ effortLevel: 7 })).toBeUndefined();
  });

  // Ultracode is `xhigh` plus a flag of its own. Measured: the ultracode instructions
  // survive `--effort xhigh` but disappear under `--effort max`, so an ultracode session
  // takes its xhigh as the flag like any other level and keeps ultracode alive.
  it('passes the xhigh of an ultracode session as the flag too', () => {
    expect(resolveEffortFlag({ effortLevel: 'xhigh', ultracode: true })).toBe('xhigh');
  });

  // A level the CLI grows onto the flag before the settings file — as `max` was —
  // needs no second fix here.
  it('passes any other level through rather than dropping it a second time', () => {
    expect(resolveEffortFlag({ effortLevel: 'something-new' })).toBe('something-new');
  });
});

describe('needsRestartForEffort', () => {
  it('reuses the live process when the level it was told is the one wanted', () => {
    expect(needsRestartForEffort('max', 'max')).toBe(false);
    expect(needsRestartForEffort('high', 'high')).toBe(false);
  });

  // Both sides mean "no level is stored, run the model's default".
  it('reuses the live process when neither side names a level', () => {
    expect(needsRestartForEffort(null, undefined)).toBe(false);
  });

  // A level picked mid-chat normally reaches the running CLI by SET_EFFORT, which moves
  // the recorded level with it. When that did not happen the two sides differ, and the
  // restart starts the new CLI with `--effort` set to the level the user picked.
  it('restarts when the user reaches a different level mid-chat and the running CLI was not told', () => {
    expect(needsRestartForEffort(null, 'max')).toBe(true);
    expect(needsRestartForEffort('low', 'high')).toBe(true);
  });

  it('restarts when the user returns to no level mid-chat and the running CLI was not told', () => {
    expect(needsRestartForEffort('max', undefined)).toBe(true);
    expect(needsRestartForEffort('high', undefined)).toBe(true);
  });
});

describe('thinking display', () => {
  // A terminal user turns `showThinkingSummaries` on to see thinking summaries,
  // and the CLI honours it only in its interactive REPL. In `-p` mode it is never
  // read, so the flag carries the same decision (#496).
  it('asks for summarized thinking when showThinkingSummaries is on', () => {
    expect(resolveThinkingDisplayFlag({ showThinkingSummaries: true })).toBe('summarized');
  });

  it('passes nothing when the setting is off or unset, leaving the API default', () => {
    expect(resolveThinkingDisplayFlag({ showThinkingSummaries: false })).toBeUndefined();
    expect(resolveThinkingDisplayFlag({})).toBeUndefined();
    expect(resolveThinkingDisplayFlag({ showThinkingSummaries: 'true' })).toBeUndefined();
  });

  // The Thinking and Verbose chat views draw thinking as text, so they ask for the summaries themselves.
  it('asks for summarized thinking when the chat view draws thinking', () => {
    expect(resolveThinkingDisplayFlag({}, true)).toBe('summarized');
    expect(resolveThinkingDisplayFlag({}, false)).toBeUndefined();
  });

  it('knows which chat views draw thinking', () => {
    expect(viewModeShowsThinking('thinking')).toBe(true);
    expect(viewModeShowsThinking('verbose')).toBe(true);
    expect(viewModeShowsThinking('normal')).toBe(false);
    expect(viewModeShowsThinking('classic')).toBe(false);
    expect(viewModeShowsThinking(null)).toBe(false);
  });

  it('puts --thinking-display in the argv only when a value is given', () => {
    const args = buildClaudeArgs('--resume', 's', 'plan', undefined, undefined, 'summarized');
    expect(args[args.indexOf('--thinking-display') + 1]).toBe('summarized');
    expect(buildClaudeArgs('--resume', 's', 'plan')).not.toContain('--thinking-display');
  });

  // `--thinking-display` holds for the life of the process, so flipping the
  // setting mid-chat reaches the CLI only through a restart, in either direction.
  it('restarts only when the setting changed since the live process started', () => {
    expect(needsRestartForThinkingDisplay(null, undefined)).toBe(false);
    expect(needsRestartForThinkingDisplay('summarized', 'summarized')).toBe(false);
    expect(needsRestartForThinkingDisplay(null, 'summarized')).toBe(true);
    expect(needsRestartForThinkingDisplay('summarized', undefined)).toBe(true);
  });
});

describe('buildCheckpointingEnv', () => {
  // A headless spawn gets no file backups unless this variable is set, so an
  // unanswered setting has to resolve to ON — that is what a terminal user gets
  // from the CLI's own default, and matching it is the whole point (#356).
  it('turns checkpointing on when the setting is absent', () => {
    expect(buildCheckpointingEnv({})).toEqual({ CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING: 'true' });
  });

  it('turns checkpointing on when the setting says true', () => {
    expect(buildCheckpointingEnv({ fileCheckpointingEnabled: true })).toEqual({
      CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING: 'true',
    });
  });

  // Turning the official setting off in a terminal has to turn it off here too.
  it('passes nothing when the setting says false', () => {
    expect(buildCheckpointingEnv({ fileCheckpointingEnabled: false })).toEqual({});
  });

  // Only an explicit false is an answer. Anything else is a value we cannot read,
  // and reading it as "off" would silently cost the user their rewinds.
  it('keeps checkpointing on for a non-boolean value', () => {
    expect(buildCheckpointingEnv({ fileCheckpointingEnabled: 'no' })).toEqual({
      CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING: 'true',
    });
    expect(buildCheckpointingEnv({ fileCheckpointingEnabled: null })).toEqual({
      CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING: 'true',
    });
  });
});

describe('buildArtifactEnv', () => {
  // A headless spawn gets no Artifacts (and so no `/slides`) unless this variable
  // is set, so an unanswered value has to resolve to ON — that is what a terminal
  // user gets from the CLI's own default (#584).
  it('turns Artifacts on when the shell did not answer', () => {
    expect(buildArtifactEnv({})).toEqual({ CLAUDE_CODE_ARTIFACT: '1' });
  });

  // The CLI reads this variable itself; a user who exported it, on or off, has
  // answered, and the same answer has to apply here as in the terminal.
  it('passes nothing when the shell already set it on', () => {
    expect(buildArtifactEnv({ CLAUDE_CODE_ARTIFACT: '1' })).toEqual({});
  });

  it('passes nothing when the shell explicitly turned it off', () => {
    expect(buildArtifactEnv({ CLAUDE_CODE_ARTIFACT: '0' })).toEqual({});
    expect(buildArtifactEnv({ CLAUDE_CODE_ARTIFACT: 'false' })).toEqual({});
  });

  // An empty string is still an answer the CLI parses, so it is not ours to overwrite.
  it('passes nothing when the shell set it to an empty string', () => {
    expect(buildArtifactEnv({ CLAUDE_CODE_ARTIFACT: '' })).toEqual({});
  });

  it('reads the real process env when no env is given', () => {
    // A developer's shell may carry a gateway address or key, which this function now reads too.
    const names = ['CLAUDE_CODE_ARTIFACT', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'];
    const before = Object.fromEntries(names.map((name) => [name, process.env[name]]));
    try {
      for (const name of names) delete process.env[name];
      expect(buildArtifactEnv()).toEqual({ CLAUDE_CODE_ARTIFACT: '1' });
      process.env.CLAUDE_CODE_ARTIFACT = '0';
      expect(buildArtifactEnv()).toEqual({});
    } finally {
      for (const name of names) {
        if (before[name] === undefined) delete process.env[name];
        else process.env[name] = before[name];
      }
    }
  });

  // Issue #609: where the CLI cannot publish an Artifact anyway, registering the tool only makes
  // every request about 34KB heavier, and a gateway that cannot take that answers with nothing.
  describe('where Artifacts cannot be published (#609)', () => {
    it('withholds the variable for a gateway token, an API key or an apiKeyHelper', () => {
      expect(buildArtifactEnv({ ANTHROPIC_AUTH_TOKEN: 'token' })).toEqual({});
      expect(buildArtifactEnv({ ANTHROPIC_API_KEY: 'key' })).toEqual({});
      expect(buildArtifactEnv({}, { apiKeyHelper: '~/bin/get-key.sh' })).toEqual({});
    });

    it('does not treat an empty credential as a credential', () => {
      expect(buildArtifactEnv({ ANTHROPIC_AUTH_TOKEN: '', ANTHROPIC_API_KEY: '' }, { apiKeyHelper: '  ' })).toEqual({
        CLAUDE_CODE_ARTIFACT: '1',
      });
    });

    it('reads the credential from the env block of the Claude settings, where gateway users put it', () => {
      expect(buildArtifactEnv({}, { env: { ANTHROPIC_AUTH_TOKEN: 'token' } })).toEqual({});
      expect(buildArtifactEnv({}, { env: { ANTHROPIC_BASE_URL: 'https://llm-gateway.example.com' } })).toEqual({});
    });

    it('withholds the variable on Bedrock, Vertex, Foundry and the other cloud providers', () => {
      for (const flag of [
        'CLAUDE_CODE_USE_BEDROCK',
        'CLAUDE_CODE_USE_VERTEX',
        'CLAUDE_CODE_USE_FOUNDRY',
        'CLAUDE_CODE_USE_ANTHROPIC_AWS',
        'CLAUDE_CODE_USE_MANTLE',
      ]) {
        expect(buildArtifactEnv({ [flag]: '1' })).toEqual({});
        expect(buildArtifactEnv({}, { env: { [flag]: 'true' } })).toEqual({});
      }
    });

    it('keeps the variable when the provider flag is off', () => {
      expect(buildArtifactEnv({ CLAUDE_CODE_USE_BEDROCK: '0' })).toEqual({ CLAUDE_CODE_ARTIFACT: '1' });
    });

    it('withholds the variable for a base URL that is not api.anthropic.com', () => {
      expect(buildArtifactEnv({ ANTHROPIC_BASE_URL: 'https://llm-gateway.example.com' })).toEqual({});
      expect(buildArtifactEnv({ ANTHROPIC_BASE_URL: 'http://localhost:4000' })).toEqual({});
      expect(buildArtifactEnv({ ANTHROPIC_BASE_URL: 'not a url' })).toEqual({});
    });

    it('keeps the variable for the Anthropic address, with or without a path or a case difference', () => {
      expect(buildArtifactEnv({ ANTHROPIC_BASE_URL: 'https://api.anthropic.com' })).toEqual({ CLAUDE_CODE_ARTIFACT: '1' });
      expect(buildArtifactEnv({ ANTHROPIC_BASE_URL: 'https://API.Anthropic.com/v1' })).toEqual({ CLAUDE_CODE_ARTIFACT: '1' });
      expect(buildArtifactEnv({ ANTHROPIC_BASE_URL: '' })).toEqual({ CLAUDE_CODE_ARTIFACT: '1' });
    });

    // The way back for someone behind a gateway who still wants `/slides`: an exported answer wins.
    it('lets an exported CLAUDE_CODE_ARTIFACT stand even behind a gateway', () => {
      expect(
        buildArtifactEnv({ ANTHROPIC_BASE_URL: 'https://llm-gateway.example.com', CLAUDE_CODE_ARTIFACT: '1' }),
      ).toEqual({});
    });

    it('lets the env block of the Claude settings answer for CLAUDE_CODE_ARTIFACT too', () => {
      expect(buildArtifactEnv({}, { env: { CLAUDE_CODE_ARTIFACT: '0' } })).toEqual({});
    });

    // Windows treats `Anthropic_Base_Url` and `ANTHROPIC_BASE_URL` as one variable; Unix does not.
    it('reads variable names case-insensitively on Windows only', () => {
      const mixed = { Anthropic_Base_Url: 'https://llm-gateway.example.com' };
      expect(buildArtifactEnv(mixed, {}, 'win32')).toEqual({});
      expect(buildArtifactEnv(mixed, {}, 'darwin')).toEqual({ CLAUDE_CODE_ARTIFACT: '1' });
      expect(buildArtifactEnv({ claude_code_artifact: '0' }, {}, 'win32')).toEqual({});
      expect(buildArtifactEnv({}, { env: { Anthropic_Auth_Token: 'token' } }, 'win32')).toEqual({});
    });

    it('lets a settings env value override the shell, the way the CLI does', () => {
      // The shell points at a gateway, the settings put it back on Anthropic's address.
      expect(
        buildArtifactEnv(
          { ANTHROPIC_BASE_URL: 'https://llm-gateway.example.com' },
          { env: { ANTHROPIC_BASE_URL: 'https://api.anthropic.com' } },
        ),
      ).toEqual({ CLAUDE_CODE_ARTIFACT: '1' });
    });
  });

  describe('when the user turned Artifacts off (#609)', () => {
    it('withholds the variable for enableArtifact false', () => {
      expect(buildArtifactEnv({}, { enableArtifact: false })).toEqual({});
    });

    it('withholds the variable for the deprecated disableArtifact true', () => {
      expect(buildArtifactEnv({}, { disableArtifact: true })).toEqual({});
    });

    it('withholds the variable for CLAUDE_CODE_DISABLE_ARTIFACT, from the shell or the settings env', () => {
      expect(buildArtifactEnv({ CLAUDE_CODE_DISABLE_ARTIFACT: '1' })).toEqual({});
      expect(buildArtifactEnv({}, { env: { CLAUDE_CODE_DISABLE_ARTIFACT: '1' } })).toEqual({});
    });

    // enableArtifact: true does not turn Artifacts on for a headless session (measured), so it
    // must not stop us from passing the variable that does.
    it('still passes the variable when enableArtifact is true or unset', () => {
      expect(buildArtifactEnv({}, { enableArtifact: true })).toEqual({ CLAUDE_CODE_ARTIFACT: '1' });
      expect(buildArtifactEnv({}, {})).toEqual({ CLAUDE_CODE_ARTIFACT: '1' });
      expect(buildArtifactEnv({ CLAUDE_CODE_DISABLE_ARTIFACT: '0' })).toEqual({ CLAUDE_CODE_ARTIFACT: '1' });
    });
  });
});

describe('needsRestartForMode', () => {
  it('reuses the live process when the requested mode is what it already runs', () => {
    expect(needsRestartForMode('plan', 'plan')).toBe(false);
    expect(needsRestartForMode('ask_before_edit', 'ask_before_edit')).toBe(false);
  });

  // #172: `--permission-mode` only applies at spawn, so a live CLI keeps its original
  // mode. Reusing it would drop the user's choice AND let the CLI's next system/init
  // push the stale mode back onto the webview — the "mode turns itself off" report.
  it('restarts when the user picked a different mode mid-chat', () => {
    expect(needsRestartForMode('plan', 'ask_before_edit')).toBe(true);
    expect(needsRestartForMode('ask_before_edit', 'plan')).toBe(true);
    expect(needsRestartForMode('bypass', 'auto_edit')).toBe(true);
  });

  it('restarts when the live process mode is unknown (safer than assuming a match)', () => {
    expect(needsRestartForMode(null, 'plan')).toBe(true);
  });

  // A message that asks for no particular mode is not a mode change — killing a
  // working CLI to respawn an identical one would interrupt the session for nothing.
  it('reuses the live process when the message requests no mode at all', () => {
    expect(needsRestartForMode('plan', undefined)).toBe(false);
    expect(needsRestartForMode(null, undefined)).toBe(false);
  });
});

describe('readReportedMode', () => {
  it('reads the mode the CLI announces at spawn (system/init)', () => {
    expect(readReportedMode({ type: 'system', subtype: 'init', permissionMode: 'plan' })).toBe('plan');
  });

  // #172: approving an ExitPlanMode plan leaves plan mode with NO respawn, and the CLI
  // announces that on system/status. Adopting it is what stops the next "Plan mode"
  // pick from comparing equal to a stale record and reusing a CLI that has left plan.
  it('reads the mode the CLI switches to on its own (system/status)', () => {
    expect(readReportedMode({ type: 'system', subtype: 'status', permissionMode: 'default' })).toBe(
      'ask_before_edit',
    );
  });

  it('translates CLI flag names into the webview vocabulary', () => {
    expect(readReportedMode({ type: 'system', permissionMode: 'bypassPermissions' })).toBe('bypass');
    expect(readReportedMode({ type: 'system', permissionMode: 'acceptEdits' })).toBe('auto_edit');
  });

  it('reports nothing for events that carry no permission mode', () => {
    expect(readReportedMode({ type: 'assistant' })).toBeNull();
    expect(readReportedMode({ type: 'system', subtype: 'init' })).toBeNull();
    expect(readReportedMode({ type: 'result', permissionMode: 'plan' })).toBeNull();
  });

  it('reports nothing for an unrecognized flag rather than guessing', () => {
    expect(readReportedMode({ type: 'system', permissionMode: 'somethingNew' })).toBeNull();
  });
});

// These two read the process-wide workflow tracker, which may legitimately not
// exist yet: it is created lazily on the first CLI stream event, while session
// load can ask about it before any event has arrived. They referenced a
// module-local `workflowTracker` binding that was later removed in favour of an
// imported accessor, and the references were not updated — so instead of
// answering "no tracker, so no", they threw ReferenceError.
//
// That is worse than it sounds for `isWorkflowRunning`, because its only caller
// passes it as the `isLive` callback to reconstructWorkflowTasks inside a
// try/catch that merely logs. The throw aborted the whole reconstruction, so a
// reloaded session silently showed none of its background tasks — not even the
// workflows the reconstruction did know how to rebuild.
describe('workflow tracker accessors before any tracker exists', () => {
  it('reports a workflow as not running rather than throwing', () => {
    expect(() => isWorkflowRunning('no-such-session', 'toolu_1')).not.toThrow();
    expect(isWorkflowRunning('no-such-session', 'toolu_1')).toBe(false);
  });

  it('stops workflows for an unknown session without throwing', () => {
    expect(() => stopWorkflowsForSession('no-such-session')).not.toThrow();
  });
});

describe('buildAttachmentsEnv', () => {
  // Without it a headless spawn has no SendUserFile, so Claude cannot hand a file
  // to the chat the way it does in the terminal (#593).
  it('turns it on when the shell did not answer', () => {
    expect(buildAttachmentsEnv({})).toEqual({ CLAUDE_CODE_ATTACHMENTS_BY_PATH: '1' });
  });

  it('passes nothing when the shell already answered, on or off', () => {
    expect(buildAttachmentsEnv({ CLAUDE_CODE_ATTACHMENTS_BY_PATH: '1' })).toEqual({});
    expect(buildAttachmentsEnv({ CLAUDE_CODE_ATTACHMENTS_BY_PATH: '0' })).toEqual({});
    expect(buildAttachmentsEnv({ CLAUDE_CODE_ATTACHMENTS_BY_PATH: '' })).toEqual({});
  });
});

describe('buildEntrypointEnv', () => {
  // A headless `-p` spawn is stamped `sdk-cli`, which Claude Desktop's session import leaves out,
  // so a session started here never reached the Desktop Code tab (#647).
  it('names the IDE as the entrypoint when the backend runs inside a JetBrains IDE', () => {
    expect(buildEntrypointEnv({ JETBRAINS_MODE: 'true' })).toEqual({ CLAUDE_CODE_ENTRYPOINT: 'swttch-jetbrains' });
  });

  it('names the standalone launcher otherwise', () => {
    expect(buildEntrypointEnv({})).toEqual({ CLAUDE_CODE_ENTRYPOINT: 'swttch-standalone' });
    expect(buildEntrypointEnv({ JETBRAINS_MODE: 'false' })).toEqual({ CLAUDE_CODE_ENTRYPOINT: 'swttch-standalone' });
  });

  it('passes nothing when the shell already answered, whatever the value', () => {
    expect(buildEntrypointEnv({ CLAUDE_CODE_ENTRYPOINT: 'cli', JETBRAINS_MODE: 'true' })).toEqual({});
    expect(buildEntrypointEnv({ CLAUDE_CODE_ENTRYPOINT: '' })).toEqual({});
  });

  it('passes nothing when the settings env block already answered, since it wins over the shell', () => {
    const settings = { env: { CLAUDE_CODE_ENTRYPOINT: 'my-own' } };
    expect(buildEntrypointEnv({ JETBRAINS_MODE: 'true' }, settings)).toEqual({});
  });
});

describe('buildClaudeArgs — prompt suggestions', () => {
  it('asks for them with the documented flag where the CLI takes it', () => {
    const args = buildClaudeArgs('--session-id', 's1', undefined, undefined, undefined, undefined, true);

    expect(args.join(' ')).toContain('--prompt-suggestions true');
  });

  it('passes nothing to a CLI that does not take it', () => {
    const args = buildClaudeArgs('--session-id', 's1', undefined, undefined, undefined, undefined, false);

    expect(args).not.toContain('--prompt-suggestions');
  });
});
