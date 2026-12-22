import type { ChildProcess } from 'child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'fs';
import { dirname, resolve } from 'path';
import { ccgHomeDir } from '../config/ccg-home';
import type { ConnectionManager } from '../ws/connection-manager';
import type { Bridge } from '../bridge/bridge-interface';
import { Claude } from './claude';
import { accountSpawnKey, readSelectedAccount } from './features/project-account-store';
import { triggerCliAutoUpdate } from './cli-auto-update';
import { diagnoseAuthError, authFailureDetail } from './features/auth-diagnosis';
import { watchReviewBase } from './features/reviewBaseWatch';
import { recordTurnEnd } from './features/turnEnds';
import { EditedFileTracker } from './features/editedFileTracker';
import { ArtifactAutoOpener } from './features/artifactAutoOpen';
import { keepSentFile, sentFilePathsOf } from './features/sentFileStore';
import { getWorkflowTracker, peekWorkflowTracker } from './features/workflow-tracker';
import { isWslUncPath } from './wsl-path';
import { reportBackendError } from './features/telemetry';
import { restoreSchedulesForSession } from './features/scheduled-messages';
import { takeMessagesForFinishedTurn, clearMessagesForSession } from './features/afterTurn';
import { dequeueNextMessage, getQueuedMessages, clearQueuedMessages } from './features/messageQueue';
import { rememberPreview, resolveDiffPreview } from './features/diffPreview';
import { readMergedSettings } from './features/settings';
import { readSessionView } from './features/sessionViews';
import { readMergedClaudeSettings } from './features/claude-settings';
import { readLastRecordedSend } from './features/lastRecordedSend';
import { readLastRecordedEffort } from './features/lastRecordedEffort';
import { cliTakesEffortFlag, cliTakesPromptSuggestionsFlag } from './features/cli-flag-support';
import { findLiveCliForSession, isValidSessionId, killRegisteredCli, registerCliProcess, unregisterCliProcess } from './cli-registry';
import { nextControlRequestId, settleControlResponse, waitForControlResponse } from './control-response-waiter';
import { isDebugEnabled, logDebug } from '../logging/log-level';
import { readRegistry } from './features/account-store';
import { getProjectSessionsPath } from './features/getProjectSessionsPath';
import { isFolderGone } from './project-folder';
import { removeSessionTitleOverride } from './features/sessionTitleOverrides';
import { renamedSessionTitle } from './features/sessionRenamedReply';
import { announceSessionToolChanges } from './features/sessionToolAnnouncer';
import { swttchEntrypointName } from './features/sessionEntrypoint';
import {
  claudeFolderGrantFor,
  recordSessionGrants,
  removeSessionGrantSettings,
  writeSessionGrantSettings,
} from './features/sessionGrants';
import { homedir } from 'os';
import { MessageType, SessionActivity, claudeFolderOf, sessionAllowHolds, type WorkflowTask, ANSWERED_CONTROL_REQUEST_SUBTYPES } from '../shared';
import { ingestRateLimitWindows, streamUsageWindows } from './handlers/getUsage';
import { ingestAccountUsage } from './features/project-account-usage';
import { SESSION_MCP_AREAS, resolveInstalledSessionMcp, type InstalledSessionMcp } from './session-mcp';
import { inlineVisualCliConfig } from './inline-visuals/cli-config';
import { announceSessionsUpdated } from './features/sessionsUpdated';
import { recordMcpWatch, whenMcpContainersReclaimed } from './mcp-container-reclaimer';

// Tracks files Claude edits so the IDE can be told to reload them once the
// edit completes on disk. Shared across sessions — tool_use ids are unique.
const editedFileTracker = new EditedFileTracker();

// Opens a page the first time Claude publishes it, as the terminal does (#593).
// The CLI only does that itself in an interactive session, never under -p.
const artifactAutoOpener = new ArtifactAutoOpener();

// Tracks background dynamic workflows and streams live progress to the webview.
// Lazily created on the first stream event because it needs the (single,
// process-lifetime) ConnectionManager to broadcast from its polling timers.
// The instance itself lives in the tracker module, so the output-log watcher
// can settle tasks through the same one without importing this module.

/**
 * Settle a session's still-running background workflows as `stopped` and push a
 * final update to the webview.
 *
 * NOT called on interrupt any more (issue #330). An `interrupt` ends the turn
 * but leaves background tasks running — measured: the CLI answers the interrupt
 * and emits `result`, while the task sends no `task_notification` and keeps
 * going. Settling here painted live tasks as stopped, and a single Escape wiped
 * the Background tasks panel. A task still shown as "running" after Escape is
 * running.
 *
 * Has no caller at the moment. Process death is already handled by
 * `workflowTracker.stopSession` in the CLI `close` handler, which covers the
 * case this was written for; what is left here is settling workflows while the
 * process lives on, and nothing needs that today.
 */
export function stopWorkflowsForSession(sessionId: string): void {
  peekWorkflowTracker()?.stopRunning(sessionId);
}

/**
 * Whether a workflow is still actually running in this process. Lets transcript
 * reconstruction (on session load) keep a genuinely-running workflow as
 * `running` while settling interrupted ones to `stopped` instead of resurrecting
 * them as `running`.
 */
export function isWorkflowRunning(sessionId: string, toolUseId: string): boolean {
  return peekWorkflowTracker()?.isRunning(sessionId, toolUseId) ?? false;
}

/** The running task as the live stream has it, if any (see WorkflowProgressTracker.liveTask). */
export function getLiveWorkflowTask(sessionId: string, toolUseId: string): WorkflowTask | undefined {
  return peekWorkflowTracker()?.liveTask(sessionId, toolUseId);
}

/** Keep a loaded session's agents, so resuming one joins its task (see WorkflowProgressTracker.rememberAgents). */
export function rememberWorkflowAgents(connections: ConnectionManager, sessionId: string, tasks: WorkflowTask[]): void {
  getWorkflowTracker(connections).rememberAgents(sessionId, tasks);
}

// InputMode -> CLI --permission-mode flag mapping
const INPUT_MODE_TO_CLI_FLAG: Record<string, string> = {
  plan: 'plan',
  bypass: 'bypassPermissions',
  ask_before_edit: 'default',
  auto_edit: 'acceptEdits',
  auto: 'auto',
};

// Reverse of the above: the CLI reports its permission mode using its own flag
// names, and we store modes in the webview's vocabulary. Derived from the forward
// map so the two can never drift apart. Exported: both the live stream (system
// events) and the on-disk JSONL (user entries) carry the mode as this same flag
// vocabulary in a `permissionMode` field, so the translation is shared while each
// caller decides which entry's field to read (see readReportedMode and
// findLastReportedModeInPage in loadSessionMessages.ts).
export const CLI_FLAG_TO_INPUT_MODE: Record<string, string> = Object.fromEntries(
  Object.entries(INPUT_MODE_TO_CLI_FLAG).map(([inputMode, flag]) => [flag, inputMode]),
);

/**
 * The permission mode a CLI stream event reports, translated into our InputMode
 * vocabulary — or null if this event does not report one.
 *
 * The CLI announces its mode on `system/init` (at spawn) and again on
 * `system/status` when it changes the mode itself, which is how an approved
 * ExitPlanMode plan leaving plan mode becomes observable without inspecting the
 * tool call. Exported for tests.
 */
export function readReportedMode(event: Record<string, unknown>): string | null {
  if (event.type !== 'system') return null;
  const flag = event.permissionMode;
  if (typeof flag !== 'string') return null;
  return CLI_FLAG_TO_INPUT_MODE[flag] ?? null;
}

/**
 * The level this spawn passes as `--effort`, or undefined to pass nothing and let
 * the CLI decide the level from its settings and the model's default.
 *
 * The caller hands over `{ effortLevel }`: the level the user picked with the slider in
 * this session, or failing that the legacy top-level value (resolveLegacyEffortLevel).
 * `modelSettings` is never turned into a flag here; the CLI reads it itself.
 *
 * Why a pick goes as the flag at all. Measured on CLI 2.1.291: with
 * `"effortLevel": "high"` in the user's `~/.claude/settings.json`, a session on Sonnet
 * 5.5 answered at `medium` in every turn and said so in the transcript. The CLI reads a
 * user-scope top-level `effortLevel` as a legacy value that only some models take, so
 * a pick that only reached the file did nothing for such a model (#474). `--effort` is
 * documented in `claude --help`, names five levels (`low, medium, high, xhigh, max`),
 * and does not pin the process: `/effort` and the session-scoped `apply_flag_settings`
 * still change it afterwards (features/effort-runtime.ts).
 *
 * Why only a pick goes as the flag. The flag outranks every setting, `modelSettings`
 * included (measured on CLI 2.1.310: Sonnet with `modelSettings.<model>.effortLevel =
 * low` ran at `low`, the same process with `--effort high` ran at `high`). Passing the
 * stored value at every spawn therefore made the first slider move overwrite every
 * model's own level for good, `opusplan` setups included (#604). A session in which the
 * slider never moved passes nothing (unless the user still has only the old top-level
 * value), so the CLI resolves `modelSettings` itself, and the pick is stored per model
 * for the sessions that follow (model-effort-setting.ts).
 *
 * An unreadable value is passed through rather than guessed at: the CLI answers
 * an unknown level with `Warning: Unknown --effort value '…' — ignoring it and
 * using the default effort`, which is the same default a dropped setting lands
 * on, and says so out loud instead of silently.
 */
export function resolveEffortFlag(
  settings: Record<string, unknown>,
  cliTakesEffortFlag = true,
): string | undefined {
  const level = settings.effortLevel;
  if (typeof level !== 'string' || level === '') return undefined;
  // A CLI that predates the flag rejects it outright (`error: unknown option '--effort'`,
  // measured on 2.0.22) and the chat never starts, so for such a CLI the level is left out.
  if (!cliTakesEffortFlag) return undefined;
  return level;
}

/**
 * The top-level `effortLevel` of a user who has not moved to per-model levels, which every version of the
 * slider before #604 wrote and passed as `--effort` at each spawn.
 *
 * Dropping it would change what an upgraded user's sessions run at (on a model that takes the level only
 * from the flag, the slider that said High would answer at the model default), so it keeps going out as the
 * flag, exactly as before. It stops the moment any model has a level of its own in `modelSettings`: that
 * user is working per model, and a flag would outrank those levels, which is the bug #604 is about. Within
 * a session the slider's own pick (connections.getEffortPick) goes first.
 */
export function resolveLegacyEffortLevel(settings: Record<string, unknown>): string | undefined {
  const level = settings.effortLevel;
  if (typeof level !== 'string' || level === '') return undefined;
  const perModel = settings.modelSettings;
  if (perModel !== null && typeof perModel === 'object' && !Array.isArray(perModel)) {
    for (const entry of Object.values(perModel as Record<string, unknown>)) {
      if (entry !== null && typeof entry === 'object' && typeof (entry as Record<string, unknown>).effortLevel === 'string') {
        return undefined;
      }
    }
  }
  return level;
}

/**
 * The value this spawn has to pass as `--thinking-display`, or undefined to pass
 * nothing and leave the display to the API's default.
 *
 * `showThinkingSummaries` is the documented setting a terminal user turns on to
 * see thinking summaries. The CLI reads it only in its interactive REPL: there,
 * with no `--thinking-display` flag, `true` asks the API for `summarized` and
 * anything else leaves the default. A headless caller like us reaches a
 * different branch that never reads the setting, so it had no effect in the
 * plugin. Measured against 2.1.284: `-p` with `showThinkingSummaries: true`
 * still got empty thinking blocks, while `--thinking-display summarized` got the
 * summary streamed as thinking deltas (#496).
 *
 * So the flag repeats the decision the CLI makes for a terminal user from the
 * same setting, rather than adding one of ours. The official Agent SDK passes
 * the same flag for its documented `thinking.display` option. Nothing is passed
 * when the setting is off, matching the REPL, which also leaves the default then.
 *
 * The Thinking and Verbose chat views also ask for the summaries (`wantedByViewMode`): they draw what Claude
 * thought as text, and an empty thinking block has nothing to draw. The desktop app does the same when it
 * starts a session in one of those views.
 */
export function resolveThinkingDisplayFlag(settings: Record<string, unknown>, wantedByViewMode = false): string | undefined {
  return settings.showThinkingSummaries === true || wantedByViewMode ? 'summarized' : undefined;
}

/**
 * Whether the chat view this session is in draws thinking. `classic` and an unknown view draw none.
 */
export function viewModeShowsThinking(view: string | null): boolean {
  return view === 'thinking' || view === 'verbose';
}

/**
 * Build the argv for spawning the Claude CLI in interactive print mode.
 * Extracted as a pure function so the flag composition (session flag,
 * permission mode, pinned model, pinned effort) is unit-testable without
 * spawning a process.
 */
export function buildClaudeArgs(
  sessionFlag: string,
  targetSessionId: string,
  inputMode: string | undefined,
  model?: string,
  effortLevel?: string,
  thinkingDisplay?: string,
  promptSuggestions?: boolean,
): string[] {
  const args: string[] = [
    '-p',
    '--output-format',
    'stream-json',
    '--input-format',
    'stream-json',
    '--verbose',
    '--include-partial-messages',
    '--permission-prompt-tool',
    'stdio',
  ];

  args.push(sessionFlag, targetSessionId);

  // No requested mode means nothing has established one for this session yet, so
  // the CLI is left to read its own `permissions.defaultMode`. Passing a flag here
  // would override that setting rather than defer to it — `--permission-mode
  // default` names the ask-before-edits mode, it does not mean "follow settings".
  const cliFlag = inputMode ? INPUT_MODE_TO_CLI_FLAG[inputMode] : undefined;
  if (cliFlag) {
    args.push('--permission-mode', cliFlag);
  }

  // Pin the user-selected model so the spawn honors it even when the previous
  // process has exited — set_model only reaches a live process, so without this
  // a model picked while idle would be lost and the CLI would fall back to its
  // default. 'default' is that very fallback, so passing it is redundant; omit
  // it to avoid handing the CLI a no-op alias.
  if (model && model !== 'default') {
    args.push('--model', model);
  }

  // Carry the effort level the user chose. `--effort` is a documented flag
  // (`claude --help`), it outranks `effortLevel` in the settings files, and it is the
  // same flag a terminal user would type, so this is the official route rather than a
  // way around one. The settings files alone do not decide the level for every model;
  // see resolveEffortFlag.
  if (effortLevel) {
    args.push('--effort', effortLevel);
  }

  // Carry `showThinkingSummaries` to a CLI that does not read it in `-p` mode.
  // See resolveThinkingDisplayFlag.
  if (thinkingDisplay) {
    args.push('--thinking-display', thinkingDisplay);
  }

  // Ask for a `prompt_suggestion` after each answer, with the documented flag. It only
  // asks: the CLI's own `promptSuggestionEnabled` setting outranks it, so a user who
  // turned suggestions off, in the terminal or here, gets none.
  if (promptSuggestions) {
    args.push('--prompt-suggestions', 'true');
  }

  return args;
}

/**
 * What the user allowed for this session, handed back to a new CLI process of it (#761, see sessionGrants). Nothing
 * where the session granted nothing. Nothing either where the user's own command already names a settings file:
 * the flag is not additive with itself, and theirs must win.
 */
export function buildSessionGrantArgs(env: NodeJS.ProcessEnv, sessionId: string, command: string): string[] {
  if (/(^|\s)--settings(\s|=|$)/.test(command)) return [];
  const file = writeSessionGrantSettings(env, sessionId);
  return file ? ['--settings', file] : [];
}

/**
 * The env that decides whether the CLI snapshots a file before editing it, which
 * is what a code rewind restores from (issue #356).
 *
 * The CLI gates this on the mode it is running in. Its interactive REPL reads the
 * `fileCheckpointingEnabled` setting, which defaults to true, so someone typing
 * `claude` in a terminal can rewind without configuring anything. A headless
 * caller like us reaches a different branch, where the same feature is off unless
 * CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING says otherwise. Measured: without the
 * variable no backup file is written and no `file-history-snapshot` entry appears
 * in the transcript, and `--rewind-files` then exits with "File rewinding is not
 * enabled."
 *
 * So spawning without it is us taking away something the CLI gives a terminal
 * user, and passing it restores the parity rather than adding a feature of ours.
 * The official Agent SDK injects the same variable at the same point.
 *
 * The user's answer is the official setting, not one of ours, so that turning
 * checkpointing off in a terminal turns it off here too. Absent means Claude's
 * default, which is on.
 *
 * CLAUDE_CODE_DISABLE_FILE_CHECKPOINTING is deliberately not handled here: the
 * CLI honours it on this branch as well, so a user who exports it gets the same
 * answer from the CLI itself.
 */
export function buildCheckpointingEnv(
  settings: Record<string, unknown>,
): { CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING?: string } {
  if (settings.fileCheckpointingEnabled === false) return {};
  return { CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING: 'true' };
}

/**
 * The env that lets the CLI offer Artifacts (the Artifact tools and `/slides`,
 * `/design`) to this session (issue #584).
 *
 * The CLI decides per session whether Artifacts exist at all. A session it
 * classes as SDK / headless is switched OFF by default unless
 * CLAUDE_CODE_ARTIFACT is set; its own reason string for that case is
 * `sdk_default_off`. Someone typing `claude` in a terminal is not in that class,
 * so they get `/slides` in the slash menu and a working Artifact tool without
 * configuring anything. We spawn with `-p --input-format stream-json`, which
 * lands in the SDK class, so without the variable `/slides` is absent from the
 * `initialize` command list and the CLI answers a typed `/slides` with "not
 * installed in this session". Measured on the same machine, same CLI (2.1.308),
 * same account: 71 commands without the variable, 74 with it, `/slides` among
 * them, while the terminal REPL lists it either way.
 *
 * So spawning without it is us taking away something the CLI gives a terminal
 * user, and passing it restores the parity rather than adding a feature of ours.
 * Every other condition (feature flag, plan, organisation policy) is still the
 * CLI's own, so an account the CLI does not offer Artifacts to gets none here
 * either.
 *
 * Whatever the user already answered wins, including an explicit off: a value
 * exported in the shell that started us is passed through untouched, because
 * the CLI reads it itself and turning it off in a terminal has to turn it off
 * here too. Only an absent value is filled in.
 *
 * The variable is also withheld where the CLI cannot publish an Artifact anyway
 * (issue #609). Registering the tool is not free: it adds the Artifact schema
 * and its instructions to every request (measured: about 34KB on top of 88KB),
 * and a gateway that cannot digest that answers with an empty reply, which the
 * CLI retries until the session looks dead. The official availability table says
 * a session authenticated by an API key, a gateway token or a cloud provider
 * credential cannot publish, and that Bedrock, Vertex and Foundry do not offer
 * Artifacts at all. So nothing is gained there and the request only gets heavier.
 * Four things count, read from the shell and from the `env` block of the Claude
 * settings (the settings value wins, as it does for the CLI):
 *
 * - the user turned Artifacts off: `enableArtifact: false`, the deprecated
 *   `disableArtifact: true`, or CLAUDE_CODE_DISABLE_ARTIFACT. Measured: with this
 *   off, passing the variable adds nothing to the command list or the request;
 * - a gateway credential: ANTHROPIC_AUTH_TOKEN, ANTHROPIC_API_KEY or `apiKeyHelper`;
 * - a cloud provider: CLAUDE_CODE_USE_BEDROCK, _VERTEX, _FOUNDRY, _ANTHROPIC_AWS or _MANTLE;
 * - ANTHROPIC_BASE_URL pointing somewhere other than api.anthropic.com. This one is
 *   broader than the documented table, which names credentials, not addresses: a
 *   claude.ai login behind a custom address is not ruled out by it. We take that
 *   loss because the other side is a session that never answers, and the user keeps
 *   a way back: exporting CLAUDE_CODE_ARTIFACT=1 in the shell is an answer and wins.
 *
 * Anything the CLI decides from the server (plan, organisation policy) cannot be
 * seen from here and stays the CLI's call.
 */
export function buildArtifactEnv(
  inherited: NodeJS.ProcessEnv = process.env,
  settings: Record<string, unknown> = {},
  platform: NodeJS.Platform = process.platform,
): { CLAUDE_CODE_ARTIFACT?: string } {
  const env = effectiveEnv(inherited, settings, platform);
  if (env.CLAUDE_CODE_ARTIFACT !== undefined) return {};
  if (isArtifactTurnedOff(env, settings)) return {};
  if (hasGatewayCredential(env, settings)) return {};
  if (usesCloudProvider(env)) return {};
  if (pointsAtNonAnthropicHost(env.ANTHROPIC_BASE_URL)) return {};
  return { CLAUDE_CODE_ARTIFACT: '1' };
}

/**
 * The shell env with the Claude settings' `env` block on top: that block wins over a shell export.
 *
 * Windows spells environment variable names case-insensitively (`Anthropic_Base_Url` is the same
 * variable as `ANTHROPIC_BASE_URL`), but a plain object copy is not, so there the names are folded
 * to upper case first. Elsewhere the names stay exactly as written, as the OS treats them.
 */
function effectiveEnv(
  inherited: NodeJS.ProcessEnv,
  settings: Record<string, unknown>,
  platform: NodeJS.Platform,
): Record<string, string | undefined> {
  const fold = (name: string): string => (platform === 'win32' ? name.toUpperCase() : name);
  const env: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(inherited)) env[fold(key)] = value;
  const block = settings.env;
  if (block !== null && typeof block === 'object' && !Array.isArray(block)) {
    for (const [key, value] of Object.entries(block as Record<string, unknown>)) {
      if (typeof value === 'string') env[fold(key)] = value;
      else if (typeof value === 'number' || typeof value === 'boolean') env[fold(key)] = String(value);
    }
  }
  return env;
}

const ON_VALUES = new Set(['1', 'true', 'yes', 'on']);

function isOn(value: string | undefined): boolean {
  return value !== undefined && ON_VALUES.has(value.trim().toLowerCase());
}

function isArtifactTurnedOff(
  env: Record<string, string | undefined>,
  settings: Record<string, unknown>,
): boolean {
  return (
    settings.enableArtifact === false ||
    settings.disableArtifact === true ||
    isOn(env.CLAUDE_CODE_DISABLE_ARTIFACT)
  );
}

function hasGatewayCredential(
  env: Record<string, string | undefined>,
  settings: Record<string, unknown>,
): boolean {
  const helper = settings.apiKeyHelper;
  return (
    Boolean(env.ANTHROPIC_AUTH_TOKEN) ||
    Boolean(env.ANTHROPIC_API_KEY) ||
    (typeof helper === 'string' && helper.trim() !== '')
  );
}

const CLOUD_PROVIDER_FLAGS = [
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
  'CLAUDE_CODE_USE_ANTHROPIC_AWS',
  'CLAUDE_CODE_USE_MANTLE',
];

function usesCloudProvider(env: Record<string, string | undefined>): boolean {
  return CLOUD_PROVIDER_FLAGS.some((name) => isOn(env[name]));
}

/** An unset or empty address is the default; an address that cannot be parsed is not Anthropic's. */
function pointsAtNonAnthropicHost(baseUrl: string | undefined): boolean {
  if (baseUrl === undefined || baseUrl.trim() === '') return false;
  try {
    return new URL(baseUrl.trim()).hostname.toLowerCase() !== 'api.anthropic.com';
  } catch {
    return true;
  }
}

/**
 * The env that lets the CLI offer `SendUserFile` (Claude hands the user a file or
 * picture, which the chat then shows as a card). A headless `-p` spawn leaves the
 * tool out unless this variable is set, while the terminal REPL has it. The user's
 * own value, on or off, wins; only an absent value is filled in (#593).
 */
export function buildAttachmentsEnv(
  inherited: NodeJS.ProcessEnv = process.env,
): { CLAUDE_CODE_ATTACHMENTS_BY_PATH?: string } {
  if (inherited.CLAUDE_CODE_ATTACHMENTS_BY_PATH !== undefined) return {};
  return { CLAUDE_CODE_ATTACHMENTS_BY_PATH: '1' };
}

/**
 * The `entrypoint` the CLI writes on every line of a session's transcript. A `-p` spawn gets
 * `sdk-cli`, and Claude Desktop's "Import Claude Code CLI sessions" leaves `sdk-cli` out, so a
 * session started here never reaches the Desktop Code tab. Any value that is not on Desktop's
 * list is imported (measured with three different names), so the session carries the name of the
 * place it was started from. The user's own value, from the shell or the settings `env`
 * block, wins; only an absent value is filled in (#647).
 */
export function buildEntrypointEnv(
  inherited: NodeJS.ProcessEnv = process.env,
  settings: Record<string, unknown> = {},
  platform: NodeJS.Platform = process.platform,
): { CLAUDE_CODE_ENTRYPOINT?: string } {
  const env = effectiveEnv(inherited, settings, platform);
  if (env.CLAUDE_CODE_ENTRYPOINT !== undefined) return {};
  return { CLAUDE_CODE_ENTRYPOINT: swttchEntrypointName(isOn(env.JETBRAINS_MODE)) };
}

/**
 * The session-management MCP, handed to the CLI the documented way: `--mcp-config` with stdio
 * servers. A host that ships the MCP (Swttch Desktop) names the program in
 * `SWTTCH_SESSION_MCP_BIN`; everyone else leaves it unset and gets no extra argument.
 *
 * One server per area, named `swttch_<area>`, so the model sees `mcp__swttch_<area>__<tool>`.
 * Each is told which session is calling (`SWTTCH_SESSION_ID`) because the server cannot learn
 * that from the CLI, and gets the data and config folders this backend runs with, so both sides
 * read and write the same files. `--strict-mcp-config` is deliberately not passed: the user's
 * own servers keep loading.
 *
 * Optional: `SWTTCH_SESSION_MCP_NODE` (the node to run it with, default `node`) and
 * `SWTTCH_SESSION_MCP_AREAS` (comma-separated area names, default all). Area names that are not
 * plain identifiers are dropped.
 *
 * The config reaches the CLI as a FILE PATH, never as inline JSON. On win32 the chat CLI is
 * started through cmd.exe (the Job Object wrapper, or the `shell: true` fallback) with the whole
 * command line as one string. The JSON's unescaped double quotes were consumed when that line
 * was split back into arguments, so the CLI read `{mcpServers:{...}}` as a relative path and
 * exited with `MCP config file not found` (#755). Inline JSON would have to be escaped for both
 * cmd.exe and the program's own parser; a path only needs the quotes any argument with a space
 * gets, and the same argument works on every platform.
 *
 * The file is rewritten on each spawn: the setting is the user's, and a change must apply to
 * the next CLI without restarting this backend.
 */
/**
 * The other way in: the user installed `@swttch/session-manager-mcp` from Settings > About >
 * Dependencies, which is what turns it on. The host variable wins when both exist, so Swttch Desktop's own copy is never
 * replaced by a global install. The server is run under THIS backend's Node, like the extend kit.
 */
export function buildSessionMcpArgs(
  inherited: NodeJS.ProcessEnv,
  sessionId: string,
  installed?: InstalledSessionMcp | null,
  // Servers of this backend's own (inline visuals), written into the same config.
  ownServers: Record<string, unknown> = {},
): string[] {
  const mcpServers: Record<string, unknown> = {
    ...ownServers,
    ...sessionMcpServers(inherited, sessionId, installed),
  };
  if (Object.keys(mcpServers).length === 0) return [];
  const configPath = writeSessionMcpConfig(inherited, sessionId, { mcpServers });
  return configPath ? ['--mcp-config', configPath] : [];
}

function sessionMcpServers(
  inherited: NodeJS.ProcessEnv,
  sessionId: string,
  installed?: InstalledSessionMcp | null,
): Record<string, unknown> {
  const bin = inherited.SWTTCH_SESSION_MCP_BIN || installed?.entry;
  if (!bin) return {};
  const nodeCommand = inherited.SWTTCH_SESSION_MCP_BIN
    ? inherited.SWTTCH_SESSION_MCP_NODE || 'node'
    : process.execPath;
  const requested = inherited.SWTTCH_SESSION_MCP_BIN
    ? inherited.SWTTCH_SESSION_MCP_AREAS
      ? inherited.SWTTCH_SESSION_MCP_AREAS.split(',').map((a) => a.trim())
      : [...SESSION_MCP_AREAS]
    : installed!.areas;
  const areas = requested.filter((a) => /^[a-z][a-z0-9_]*$/.test(a));
  if (areas.length === 0) return {};
  const env: Record<string, string> = { SWTTCH_SESSION_ID: sessionId };
  if (inherited.CCG_HOME) env.CCG_HOME = inherited.CCG_HOME;
  if (inherited.CLAUDE_CONFIG_DIR) env.CLAUDE_CONFIG_DIR = inherited.CLAUDE_CONFIG_DIR;
  // A host that runs this backend with Electron as node needs the server to run the same way.
  if (inherited.ELECTRON_RUN_AS_NODE) env.ELECTRON_RUN_AS_NODE = inherited.ELECTRON_RUN_AS_NODE;
  const mcpServers: Record<string, unknown> = {};
  for (const area of areas) {
    mcpServers[`swttch_${area}`] = {
      command: nodeCommand,
      args: [bin, '--area', area],
      env,
    };
  }
  return mcpServers;
}

/**
 * Where a session's MCP config lives: `CCG_HOME/mcp/<sessionId>.json`, in the folder that
 * already holds every other file this backend keeps for the user, so a host that moves
 * `CCG_HOME` moves this with it. Absolute, because the CLI that reads it starts in the project
 * folder. Null for a session id that is not a plain token: it arrives from the webview and
 * becomes a file name.
 */
function sessionMcpConfigPath(inherited: NodeJS.ProcessEnv, sessionId: string): string | null {
  if (!isValidSessionId(sessionId)) return null;
  return resolve(ccgHomeDir(inherited), 'mcp', `${sessionId}.json`);
}

/**
 * Writes this session's MCP config and returns the path handed to `--mcp-config`, or null when
 * it could not be written. The session tools are optional, so that failure costs the user those
 * tools for this CLI and never the chat itself.
 *
 * A file per session, because two sessions of the same backend write different
 * `SWTTCH_SESSION_ID`s and two IDEs of the same user write different configs; one shared file
 * would let them overwrite each other while a CLI was starting.
 */
function writeSessionMcpConfig(
  inherited: NodeJS.ProcessEnv,
  sessionId: string,
  config: Record<string, unknown>,
): string | null {
  try {
    const file = sessionMcpConfigPath(inherited, sessionId);
    if (!file) throw new Error(`Not a usable session id: ${sessionId}`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(config), 'utf8');
    return file;
  } catch (err) {
    console.error('[node-backend]', 'Starting without our MCP servers, their config was not written:', err);
    return null;
  }
}

/**
 * Removes a session's MCP config once the CLI it was written for is gone, so the folder does not
 * grow by a file for every session ever opened.
 */
function removeSessionMcpConfig(inherited: NodeJS.ProcessEnv, sessionId: string): void {
  try {
    const file = sessionMcpConfigPath(inherited, sessionId);
    if (file) rmSync(file, { force: true });
  } catch (err) {
    console.error('[node-backend]', 'Session MCP config remove failed:', err);
  }
}

// Which spawn of a session was handed its MCP config last, so only that one removes the file.
const sessionMcpOwners = new Map<string, symbol>();

/**
 * Removes the configs of the CLIs this backend still holds. For the process 'exit' hook: a
 * CLI that outlasts the shutdown wait, or a backend that exits without one, never gets its
 * 'close' handled here, so nothing else would. Synchronous, because an 'exit' handler
 * cannot await.
 */
export function removeOwnSessionMcpConfigs(): void {
  for (const sessionId of sessionMcpOwners.keys()) {
    removeSessionMcpConfig(process.env, sessionId);
    // Written for the same CLI and owned by the same spawn (see sessionGrants).
    removeSessionGrantSettings(process.env, sessionId);
  }
  sessionMcpOwners.clear();
}

const STALE_SESSION_MCP_CONFIG_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Removes configs no backend came back for. Windows ends a backend without running any of its
 * code (the plugin's `destroy()` is TerminateProcess there), as a hard kill does everywhere.
 * Judged by age alone: every spawn rewrites the file and the CLI reads it as it starts.
 */
export function sweepStaleSessionMcpConfigs(): void {
  const dir = resolve(ccgHomeDir(), 'mcp');
  try {
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.json')) continue;
      const file = resolve(dir, name);
      if (Date.now() - statSync(file).mtimeMs > STALE_SESSION_MCP_CONFIG_MS) rmSync(file, { force: true });
    }
  } catch (err) {
    console.error('[node-backend]', 'Session MCP config sweep failed:', err);
  }
}

// result 이벤트 수신 여부 추적 (비정상 종료 시 에러 전파 판단용)
const sessionsWithResult = new Set<string>();

// The transcript entry whose effort level was last sent to the webview, by session, so the same
// response is never reported twice (EFFORT_APPLIED).
const lastReportedEffortEntry = new Map<string, string>();

// Sessions whose CLI we are killing on purpose so the next message respawns it.
// The exit is ours, not a failure, so the close handler must not surface it as an
// error or as STREAM_END. Used for spawn-time setting changes and account changes.
const sessionsRestarting = new Set<string>();

// How long to wait for a CLI to exit on SIGTERM during a deliberate restart before
// escalating to SIGKILL. The user is waiting on their message, so this stays short.
const SESSION_RESTART_KILL_TIMEOUT_MS = 3000;

// 한 번이라도 spawn된 세션 추적 (재시작 시 --resume 사용 판단용)
// --session-id: 새 세션 전용 (JSONL 이미 존재하면 "already in use" 에러)
// --resume: 기존 세션 이어받기 (JSONL이 있어야 동작)
const spawnedSessions = new Set<string>();

/**
 * 외부에서 세션을 spawned로 마킹 (다음 spawn 시 --resume 사용).
 * reclaimSession 등에서 사용.
 */
export function markSessionAsSpawned(sessionId: string): void {
  spawnedSessions.add(sessionId);
}

/**
 * Whether a live CLI running under `liveMode` can serve a message requesting
 * `requestedMode`, or has to be restarted first.
 *
 * `--permission-mode` is a spawn-time flag and no official CLI command changes it
 * in place, so honoring a mid-chat mode change means respawning (#172). Extracted
 * as a pure function so this decision is unit-testable without spawning anything.
 *
 * Every message carries the mode the UI is currently showing, so this compares it
 * against what the CLI is actually running under. `liveMode` tracks the CLI, not
 * merely the flag we spawned it with: the CLI reports its own mode on `system/init`
 * and again on `system/status` whenever it changes it itself (approving an
 * ExitPlanMode plan leaves plan mode with no respawn), and the stream handler keeps
 * the record in step. Comparing against a spawn-time-only record would read that
 * self-initiated exit as "no change" and reuse a CLI that is no longer in plan.
 *
 * A null `liveMode` means we have a process but never recorded a mode for it (e.g. a
 * session reclaimed after a backend restart). Restarting is the safe reading: reusing
 * would gamble on an unknown mode and risk edits running under looser permissions
 * than the user chose.
 */
export function needsRestartForMode(
  liveMode: string | null,
  requestedMode: string | undefined,
): boolean {
  // No requested mode is not a mode to compare against — it means the sender has
  // no mode to ask for, so whatever the live CLI is already running under stands.
  // Restarting here would tear down a working process to spawn an identical one.
  if (!requestedMode) return false;
  return liveMode !== requestedMode;
}

/**
 * Whether a live CLI pinned to `liveEffort` can serve a message that wants
 * `requestedEffort`, or has to be restarted first.
 *
 * Both sides name the `--effort` flag the spawn passed, with null / undefined
 * meaning "no flag was passed, so the CLI runs the model's default". A level
 * picked mid-chat reaches the running CLI another way, below, and when it does the
 * recorded flag moves with it.
 *
 * A running CLI can be told a new level without restarting (measured on CLI
 * 2.1.291: `apply_flag_settings`, and the official `/effort` command behind it as
 * the fallback; see features/effort-runtime.ts). When that works, the recorded
 * flag moves to the level the settings now name, so the two sides agree and
 * nothing restarts, `max` included.
 *
 * The restart stays as the net under it. A change that could not be delivered is
 * recorded as {@link EFFORT_LEVEL_UNKNOWN}, which equals no request, so the next
 * message restarts the CLI and it starts with `--effort` set to the stored level.
 * A restart is slower, never wrong: the same rule that keeps the whole feature
 * from depending on a subtype the CLI does not document.
 *
 * Unlike a permission mode, the level is passed at every spawn rather than carried
 * on the message, so there is no "this message asks for nothing in particular"
 * case to exempt: undefined here is an answer, and it means no level is stored, so
 * the CLI runs the model's default.
 */
export function needsRestartForEffort(
  liveEffort: string | null,
  requestedEffort: string | undefined,
): boolean {
  return liveEffort !== (requestedEffort ?? null);
}

/**
 * Recorded as a session's effort level when a change could not be delivered to its
 * live CLI. It is not a level the CLI accepts, so it equals no request and
 * [needsRestartForEffort] answers "restart" until the process is respawned.
 */
export const EFFORT_LEVEL_UNKNOWN = '<unknown>';

/**
 * The CLI's `promptSuggestionEnabled` setting as it applies here: on unless it says `false`.
 */
export function resolvePromptSuggestionEnabled(settings: Record<string, unknown>): boolean {
  return settings.promptSuggestionEnabled !== false;
}

/**
 * Whether the session's live CLI has to be restarted so the next message runs
 * under the thinking display the settings now ask for.
 *
 * `--thinking-display` is read once at spawn, like `--effort`, so turning
 * `showThinkingSummaries` on or off mid-chat reaches a running CLI only through a
 * restart. The value is read from the settings file at every spawn, so undefined
 * is an answer here too: it means no flag.
 */
export function needsRestartForThinkingDisplay(
  liveDisplay: string | null,
  requestedDisplay: string | undefined,
): boolean {
  return liveDisplay !== (requestedDisplay ?? null);
}

/**
 * Terminate a session's live CLI so the next message respawns it with current
 * spawn-time settings and credentials, and wait until it is really gone.
 *
 * Waiting matters: the respawn uses `--resume` on the same session, and two CLIs
 * writing one JSONL branches the history. The CLI's own 'close' handler does the
 * teardown (process reference, registry entry), so this only has to kill and wait
 * for that to run. The timeout is a liveness guard — a CLI ignoring SIGTERM gets
 * SIGKILL rather than hanging the user's message forever.
 */
export async function restartClaudeSessionProcess(
  connections: ConnectionManager,
  sessionId: string,
  proc: ChildProcess,
): Promise<void> {
  sessionsRestarting.add(sessionId);

  const exited = new Promise<void>((resolve) => {
    if (proc.exitCode !== null || proc.signalCode !== null) {
      resolve();
      return;
    }
    proc.once('close', () => resolve());
  });

  Claude.killTree(proc);

  let escalation: NodeJS.Timeout | undefined;
  const escalated = new Promise<void>((resolve) => {
    escalation = setTimeout(() => {
      console.error(
        '[node-backend]',
        `CLI for session ${sessionId} did not exit on SIGTERM; escalating to SIGKILL`,
      );
      Claude.killTree(proc, 'SIGKILL');
      resolve();
    }, SESSION_RESTART_KILL_TIMEOUT_MS);
  });

  await Promise.race([exited, escalated]);
  if (escalation) clearTimeout(escalation);
  // After a SIGKILL escalation the close handler may still be pending; give it the
  // same bounded wait so the respawn never races the teardown it depends on.
  await Promise.race([exited, new Promise<void>((r) => setTimeout(r, SESSION_RESTART_KILL_TIMEOUT_MS))]);

  sessionsRestarting.delete(sessionId);

  // The close handler clears these, but a hard-killed process that never ran it
  // would otherwise leave the respawn reusing a dead reference and a stale buffer.
  connections.setProcess(sessionId, null);
  connections.setBuffer(sessionId, '');
  // The turn-in-flight flag is normally cleared by the CLI `result` event, with
  // STREAM_END as the process-death safety net — and this restart deliberately
  // suppresses that STREAM_END. A previous turn that died without a `result`
  // would leave the flag stuck on forever, so clear it here explicitly. The
  // replacement process sets it again when the pending message reaches stdin.
  connections.setSessionActivity(sessionId, SessionActivity.Idle);
}

/**
 * Let go of a session's CLI for good, so another backend can run the session: stop it the way a deliberate restart
 * does (no failure is reported for the exit) and do not start another one.
 *
 * A restart ends with the replacement's own STREAM_START; here nothing replaces the CLI, so the screens that were
 * showing a turn would stay on "running". They are told the stream ended.
 *
 * Returns false when this backend holds no CLI for the session.
 */
export async function releaseClaudeSession(connections: ConnectionManager, sessionId: string): Promise<boolean> {
  const proc = connections.getSession(sessionId)?.process;
  if (!proc) return false;
  await restartClaudeSessionProcess(connections, sessionId, proc);
  connections.broadcastToSession(sessionId, MessageType.STREAM_END);
  return true;
}

/**
 * Spawn a `claude -p` process for the session unless one is already alive, in
 * which case the live one is reused and nothing else happens.
 *
 * With one exception: a live process is restarted when the requested permission
 * mode, or the effort level, differs from what that process is actually running
 * under. `--permission-mode` and `--effort` both apply only at spawn, so a value
 * picked afterwards reaches the CLI no other way.
 */
export async function ensureClaudeProcess(
  connections: ConnectionManager,
  connectionId: string,
  workingDir: string,
  targetSessionId: string,
  inputMode: string | undefined,
  bridge: Bridge,
  model?: string,
): Promise<void> {
  // Standalone mode on Windows can't reach a WSL project's tooling: cmd.exe rejects
  // the UNC cwd and the CLI would use PowerShell instead of bash. Guide the user to
  // launch the GUI from inside their WSL shell. (JetBrains mode runs the backend
  // inside the distro, so platform is 'linux' there and this never trips.) Issue #57.
  if (process.platform === 'win32' && isWslUncPath(workingDir)) {
    const msg =
      'This project is inside WSL. On Windows, start the GUI from your WSL shell ' +
      '(run `ccg` in a WSL terminal) so Claude runs with bash and a Linux working ' +
      'directory instead of failing on the Windows UNC path.';
    console.error('[node-backend]', msg);
    connections.broadcastToSession(targetSessionId, MessageType.SERVICE_ERROR, {
      type: MessageType.WSL_HOST_MISMATCH,
      reason: msg,
      error: msg,
    });
    connections.broadcastToSession(targetSessionId, MessageType.STREAM_END);
    return;
  }

  // A project whose folder was deleted (or sits on a drive or distribution that is gone)
  // stays in the project list. Starting the CLI there fails with `spawn claude ENOENT`,
  // which reads as "claude is not installed" because Node gives the same message for a
  // missing `cwd`. Say what is wrong instead.
  if (await isFolderGone(workingDir)) {
    const msg = `The working directory ${workingDir} no longer exists.`;
    console.error('[node-backend]', msg);
    connections.broadcastToSession(targetSessionId, MessageType.SERVICE_ERROR, {
      type: MessageType.WORKING_DIR_MISSING,
      reason: msg,
      error: msg,
      workingDir,
    });
    connections.broadcastToSession(targetSessionId, MessageType.STREAM_END);
    return;
  }

  // Load this project's CLAUDE_CONFIG_DIR (project > global) onto process.env, so the
  // CLI resolves the right Claude data dir for THIS workingDir (#123) — and so the
  // settings read below answers from that same dir rather than a different project's.
  //
  // Done before the reuse decision, not just before the spawn, because that decision
  // now depends on the settings: the effort level the user chose has to be compared
  // against what the live process was told.
  await Claude.applyConfigDir(workingDir);
  const { settings: claudeSettings } = await readMergedClaudeSettings(workingDir);
  // Asked of the CLI only when there is a level to pass, so a user who never touched effort
  // does not pay a `claude --help` for it.
  // The flag carries what the user picked in THIS session, not what the settings files say: the CLI reads
  // `modelSettings` itself and a flag would outrank it (#604). See resolveEffortFlag.
  connections.adoptPendingEffortPick(connectionId, targetSessionId);
  const pickedEffort = {
    effortLevel: connections.getEffortPick(targetSessionId) ?? resolveLegacyEffortLevel(claudeSettings),
  };
  const effortLevel = resolveEffortFlag(
    pickedEffort,
    resolveEffortFlag(pickedEffort) === undefined ? true : await cliTakesEffortFlag(),
  );
  const thinkingDisplay = resolveThinkingDisplayFlag(
    claudeSettings,
    viewModeShowsThinking(await readSessionView(targetSessionId, workingDir).catch(() => null)),
  );

  const promptSuggestionEnabled = resolvePromptSuggestionEnabled(claudeSettings);

  const existingSession = connections.getSession(targetSessionId);
  if (existingSession?.process) {
    // `--permission-mode`, `--effort` and `--thinking-display` are all spawn-time
    // flags: a live CLI keeps whatever it started with, and no official CLI command
    // changes the mode or the thinking display in place.
    // So when the user picks a different one mid-chat, honoring it means restarting
    // the process under the new flag — otherwise the choice is silently dropped. For
    // the mode, the CLI's next `system/init` then pushes the old value back onto the
    // webview, which looks like the mode flipping itself off (#172). Unchanged → reuse.
    // The effort is the exception to "no command changes it": `/effort` does, and the
    // session is told by SET_EFFORT as the user moves the slider (effort-runtime.ts),
    // which moves the recorded level too. Only a change that could not be delivered
    // reaches the comparison below as a difference, and then the restart is the net (#474).
    const liveMode = connections.getInputMode(targetSessionId);
    const liveEffort = connections.getEffortLevel(targetSessionId);
    const liveThinkingDisplay = connections.getThinkingDisplay(targetSessionId);
    const modeChanged = needsRestartForMode(liveMode, inputMode);
    const effortChanged = needsRestartForEffort(liveEffort, effortLevel);
    const thinkingDisplayChanged = needsRestartForThinkingDisplay(liveThinkingDisplay, thinkingDisplay);
    // A running CLI also keeps the `promptSuggestionEnabled` it started under, and goes on writing suggestions
    // (and spending usage on them) after the user turns them off (measured on CLI 2.1.332). Nothing is worth
    // cutting off for this one, so it waits for a moment when the CLI has nothing in hand.
    const promptSuggestionChanged =
      connections.getPromptSuggestionEnabled(targetSessionId) !== promptSuggestionEnabled &&
      connections.isSafeToRestart(targetSessionId) &&
      !peekWorkflowTracker()?.hasRunning(targetSessionId);
    // The account is given to the CLI at start, so a running one keeps answering as the old account (#766).
    // Like the setting above, it waits until nothing is in the CLI's hands.
    const accountChanged =
      connections.getAccountSpawnKey(targetSessionId) !== accountSpawnKey(workingDir) &&
      connections.isSafeToRestart(targetSessionId) &&
      !peekWorkflowTracker()?.hasRunning(targetSessionId);
    // A model picked mid-chat is told to the running CLI (sendSetModelToProcess), which may still be checking
    // it. Wait for that answer: when the CLI refused the pick, it would otherwise run this message on the old
    // model (#840). A refused pick is honoured by a restart with `--model`, at a moment nothing is cut off.
    await connections.getModelSwitch(targetSessionId);
    const modelChanged =
      model !== undefined &&
      connections.isModelUndelivered(targetSessionId) &&
      connections.isSafeToRestart(targetSessionId) &&
      !peekWorkflowTracker()?.hasRunning(targetSessionId);
    if (
      !modeChanged &&
      !effortChanged &&
      !thinkingDisplayChanged &&
      !promptSuggestionChanged &&
      !accountChanged &&
      !modelChanged
    ) {
      logDebug(
        '[node-backend]',
        `Reusing existing process for session ${targetSessionId} (PID: ${existingSession.process.pid})`,
      );
      return;
    }

    // Both can change at once, so the log names every reason rather than the first
    // one found — a restart blamed on half its cause is a restart nobody can explain.
    const reasons = [
      modeChanged && `permission mode (${liveMode} -> ${inputMode})`,
      effortChanged && `effort level (${liveEffort} -> ${effortLevel ?? null})`,
      thinkingDisplayChanged && `thinking display (${liveThinkingDisplay} -> ${thinkingDisplay ?? null})`,
      accountChanged && 'account',
      modelChanged && `model (refused by the CLI -> ${model})`,
      promptSuggestionChanged && `prompt suggestions (${!promptSuggestionEnabled} -> ${promptSuggestionEnabled})`,
    ].filter(Boolean);
    console.error(
      '[node-backend]',
      `Changed ${reasons.join(' and ')} for session ${targetSessionId}; ` +
        `restarting CLI (PID: ${existingSession.process.pid})`,
    );
    await restartClaudeSessionProcess(connections, targetSessionId, existingSession.process);
  }

  // Liveness guard before spawning: a live, identity-checked CLI may
  // already be writing this session's JSONL — an orphan left by a hard-killed
  // backend, or a session legitimately open under another live backend. Spawning
  // a second CLI would mean two writers on one JSONL (branched history,
  // false task verdicts, interleaved GUI) — so kill the orphan / refuse the takeover.
  const conflict = findLiveCliForSession(targetSessionId);
  if (conflict) {
    if (conflict.ownerAlive) {
      const reason =
        `Session ${targetSessionId} is running in another IDE window ` +
        `(CLI PID ${conflict.entry.pid}, backend PID ${conflict.entry.owner.pid}) and that window did not take the message. ` +
        'Send it from that window, or wait until the turn ends. Refusing to start a second writer on the same session.';
      console.error('[node-backend]', reason);
      connections.broadcastToSession(targetSessionId, MessageType.SERVICE_ERROR, {
        type: MessageType.SPAWN_ERROR,
        // The screen words this as a notice and leaves the composer open: the person can send it again from this tab.
        cause: 'heldElsewhere',
        reason,
        error: reason,
      });
      connections.broadcastToSession(targetSessionId, MessageType.STREAM_END);
      return;
    }
    console.error(
      '[node-backend]',
      `Killing orphaned CLI ${conflict.entry.pid} before respawning session ${targetSessionId}`,
    );
    await killRegisteredCli(conflict.entry);
    // The orphan proves this session already ran — resume it instead of passing
    // --session-id, which would fail with "already in use".
    spawnedSessions.add(targetSessionId);
  }

  const useResume = spawnedSessions.has(targetSessionId);
  const sessionFlag = useResume ? '--resume' : '--session-id';


  console.error('[node-backend]', `Starting Claude CLI process (-p interactive)...`);
  console.error('[node-backend]', `Working directory: ${workingDir}`);
  console.error('[node-backend]', `Session: ${targetSessionId} (${sessionFlag})`);

  const args = buildClaudeArgs(
    sessionFlag, targetSessionId, inputMode, model, effortLevel, thinkingDisplay, await cliTakesPromptSuggestionsFlag(),
  );
  // An installed-and-enabled session MCP is looked up per spawn: the setting is the user's, and a
  // change must apply to the next CLI that starts without restarting this backend.
  const installedSessionMcp = process.env.SWTTCH_SESSION_MCP_BIN
    ? null
    : await resolveInstalledSessionMcp(workingDir).catch(() => null);
  // Read per spawn, like the session MCP above. A settings file that cannot be read leaves the default, on.
  const visualsEnabled = await readMergedSettings(workingDir)
    .then(({ settings }) => settings.inlineVisuals !== false)
    .catch(() => true);
  const visuals = inlineVisualCliConfig(process.env, visualsEnabled);
  const mcpArgs = buildSessionMcpArgs(process.env, targetSessionId, installedSessionMcp, visuals?.mcpServers);
  // Leave to use the tools is given only where the server that has them was handed over.
  if (visuals && mcpArgs.length > 0) args.push(...visuals.args);
  args.push(...mcpArgs);
  args.push(...buildSessionGrantArgs(process.env, targetSessionId, Claude.command));
  const mcpConfigOwner = Symbol(targetSessionId);
  sessionMcpOwners.set(targetSessionId, mcpConfigOwner);

  console.error('[node-backend]', `Command: ${Claude.command} ${args.join(' ')}`);

  // spawnAuthed strips inherited OAuth tokens (e.g. from Claude Desktop spawning the IDE) so
  // the CLI falls through to its refreshable keychain auth. Centralized in Claude so chat and
  // `auth status` strip identically; user-pinned / ANTHROPIC_API_KEY env is preserved there.
  const proc = await Claude.spawnAuthed(args, workingDir, {
    cwd: workingDir,
    stdio: ['pipe', 'pipe', 'pipe'],
    // POSIX: detach the CLI into its own process group so every kill path can take
    // down the WHOLE tree at once (Claude.killTree signals -pid: the CLI plus its
    // subagent shells and background tasks). Trade-off: a detached CLI no longer
    // shares the terminal's process group, so it stops receiving the terminal's
    // SIGHUP alongside the backend — server.ts compensates with its own SIGHUP
    // handler (graceful shutdownAll). Keep those two in sync.
    detached: process.platform !== 'win32',
    env: {
      TERM: 'dumb',
      CI: 'true',
      CLAUDECODE: undefined,
      ...buildCheckpointingEnv(claudeSettings),
      ...buildArtifactEnv(process.env, claudeSettings),
      ...buildAttachmentsEnv(),
      ...buildEntrypointEnv(process.env, claudeSettings),
    },
    // win32: route this long-lived chat CLI through a Job Object wrapper so its
    // whole tree (incl. MSYS/git-bash workers that escape taskkill /F /T) dies with
    // the backend. POSIX uses the detached process-group above instead.
  }, targetSessionId);

  let stderrBuffer = '';

  // spawn 완료까지 대기 (sendMessageToProcess가 안전하게 stdin write 가능하도록)
  await new Promise<void>((resolve, reject) => {
    proc.on('spawn', () => {
      console.error('[node-backend]', `Claude CLI spawned with PID: ${proc.pid}`);
      resolve();
    });
    proc.on('error', (err) => {
      console.error('[node-backend]', 'Failed to start Claude CLI:', err);
      // No trackError here: this rejects the awaited spawn promise, so it propagates
      // up through ensureClaudeProcess → sendMessageHandler → the ws-server handler
      // boundary, which reports it once via reportBackendError. Reporting here too
      // would double-count.
      connections.broadcastToSession(targetSessionId, MessageType.SERVICE_ERROR, {
        type: MessageType.SPAWN_ERROR,
        reason: err.message,
        error: err.message,
      });
      connections.broadcastToSession(targetSessionId, MessageType.STREAM_END);

      const session = connections.getSession(targetSessionId);
      if (session) {
        connections.setProcess(targetSessionId, null);
      }
      reject(err);
    });
  });

  // 성공적으로 spawn됨 → 다음 재시작 시 --resume 사용
  spawnedSessions.add(targetSessionId);

  // Launching `claude` is when the interactive CLI looks for an update, so a chat launching
  // one is when the backend does. Fire-and-forget and throttled: it never holds up this spawn.
  triggerCliAutoUpdate();

  // SessionRecord에 프로세스 저장
  connections.setProcess(targetSessionId, proc);
  // Remember the mode this process actually runs under, so a later mode change is
  // detected and honored by restarting instead of being silently dropped (#172).
  // Must follow setProcess — clearing the process also clears the recorded mode.
  // Spawning without a requested mode leaves this null: the CLI picked the mode
  // from its own settings, and it reports that choice on `system/init`, which is
  // what fills the record in.
  connections.setInputMode(targetSessionId, inputMode ?? null);
  // Remember the effort level this process is pinned to, for the same reason and with
  // the same ordering constraint. Null when no `--effort` was passed, which is what a
  // later spawn with no flag compares equal to. Nothing updates this from the stream:
  // unlike the permission mode, the CLI never reports its effort on any event we
  // receive — measured across `system/init`, `assistant`, `rate_limit_event`,
  // `result` and `control_response`, none of them carries one (#474).
  connections.setEffortLevel(targetSessionId, effortLevel ?? null);
  // Same for the thinking display: `--thinking-display` holds for the life of the
  // process, so a later spawn compares against what this one started under.
  connections.setThinkingDisplay(targetSessionId, thinkingDisplay ?? null);
  connections.setPromptSuggestionEnabled(targetSessionId, promptSuggestionEnabled);
  connections.setAccountSpawnKey(targetSessionId, accountSpawnKey(workingDir));
  // Remember which saved account this process authenticated as. The credential slot
  // is shared backend-wide, so by the time this session hits a usage limit the
  // registry may name a different account entirely — one another session switched
  // to. Recovery compares against THIS value so it still knows which account ran out.
  // Best-effort: a registry that cannot be read leaves the record null, and recovery
  // falls back to the registry exactly as it did before.
  try {
    // A project's own account is known by its listed name (#766).
    connections.setAccountId(targetSessionId, readSelectedAccount(workingDir)?.name || (await readRegistry()).current);
  } catch {
    connections.setAccountId(targetSessionId, null);
  }
  connections.setBuffer(targetSessionId, '');

  // The session's process is now alive — this is where we re-arm any scheduled
  // messages ("send later" reservations) that outlived a backend restart. Timers
  // live in memory only, so a restart drops them; restoring here (the single
  // convergence point where a session's process spawns) rebuilds them so a due
  // reservation can deliver to this fresh process. Idempotent (already-armed
  // timers are skipped) and fire-and-forget so it never blocks the stream start.
  void restoreSchedulesForSession(targetSessionId, connections);

  // Record the live CLI in the on-disk registry: lets a FUTURE backend detect this
  // process as an orphan (startup sweep) or as a conflicting writer (resume guard)
  // if we die hard before the 'close' handler unregisters it.
  registerCliProcess(proc, targetSessionId, workingDir);
  // Other chats read this to leave this one's MCP containers alone.
  recordMcpWatch(proc);

  // 모든 구독자에게 스트림 시작 알림
  connections.broadcastToSession(targetSessionId, MessageType.STREAM_START);

  proc.stdout?.on('data', (data: Buffer) => {
    // claude CLI stdout streaming runs outside the handleMessage flow, so the ws-server
    // handler boundary can't catch a throw here. Route any unexpected failure to the
    // single backend error reporting point so this async path converges with the rest.
    try {
      const chunk = data.toString();
      // One line per streamed token, carrying the whole event — the single largest
      // contributor to the 9,146 B/s of log traffic measured in issue #477, and the
      // reason full prompts and responses sat in plaintext on disk. It stays
      // available behind CCG_LOG_LEVEL=debug, where it is genuinely needed, and
      // costs nothing when that is off: the template literal is not even built.
      if (isDebugEnabled()) {
        logDebug('[node-backend]', `RAW stdout: ${chunk.trimEnd()}`);
      }

      const currentBuffer = connections.getBuffer(targetSessionId);
      const newBuffer = currentBuffer + chunk;

      const lines = newBuffer.split('\n');
      connections.setBuffer(targetSessionId, lines.pop() ?? '');

      for (const line of lines) {
        if (!line.trim()) continue;

        try {
          const event = JSON.parse(line) as Record<string, unknown>;
          // Also per token, and it restates what the line above already carries.
          logDebug('[node-backend]', `JSON event type: ${event.type}`);
          handleStreamEvent(targetSessionId, event, connections, bridge, workingDir);
        } catch {
          // Non-JSON line is expected noise (not an error) in stream-json mode — only log.
          console.error('[node-backend]', `Non-JSON output (unexpected in stream-json mode): ${line}`);
        }
      }
    } catch (err) {
      reportBackendError(err instanceof Error ? err : new Error(String(err)), {
        layer: 'claude_stream',
        phase: 'stdout',
      });
    }
  });

  proc.stderr?.on('data', (data: Buffer) => {
    const text = data.toString();
    console.error('[node-backend]', `Claude CLI stderr: ${text}`);
    stderrBuffer += text;
  });

  proc.on('close', (code) => {
    // Like the stdout handler, this close callback fires outside the handleMessage flow;
    // converge any unexpected throw at the single backend error reporting point.
    try {
      console.error('[node-backend]', `Claude CLI process exited with code: ${code}`);

      // Nothing held for this session will ever be delivered now — there is no
      // turn left to end. Dropped rather than kept, so it cannot surface in
      // whatever session reuses the id.
      clearMessagesForSession(targetSessionId);
      connections.clearOpenRequests(targetSessionId);
      if (getQueuedMessages(targetSessionId).length > 0) {
        clearQueuedMessages(targetSessionId);
        connections.broadcastToSession(targetSessionId, MessageType.QUEUED_MESSAGES_CHANGED, {
          sessionId: targetSessionId,
          queue: [],
        });
      }

      // We killed this process ourselves so the next message can respawn it with new
      // spawn-time settings or credentials. Skip failure reporting and STREAM_END,
      // which would otherwise flash an error between the old and replacement CLIs.
      const restarting = sessionsRestarting.has(targetSessionId);

      // 남은 버퍼 처리
      const remainingBuffer = connections.getBuffer(targetSessionId);
      if (remainingBuffer.trim()) {
        try {
          const event = JSON.parse(remainingBuffer) as Record<string, unknown>;
          handleStreamEvent(targetSessionId, event, connections, bridge, workingDir);
        } catch {
          console.error('[node-backend]', `Remaining buffer (non-JSON): ${remainingBuffer}`);
        }
        connections.setBuffer(targetSessionId, '');
      }

      // "already in use" 에러 감지 → spawnedSessions에 추가 (다음 시도에서 --resume 사용)
      // 이 경우는 백엔드 콜드스타트 시 기존 세션에 접근할 때 발생
      if (code !== 0 && stderrBuffer.includes('already in use')) {
        spawnedSessions.add(targetSessionId);
      }

      // 비정상 종료 + result 미수신 → 에러 전파
      if (code !== 0 && !sessionsWithResult.has(targetSessionId) && !restarting) {
        const errorMessage = stderrBuffer.trim() || `Claude CLI exited with code ${code}`;
        connections.broadcastToSession(targetSessionId, MessageType.SERVICE_ERROR, {
          type: MessageType.CLI_EXIT_ERROR,
          reason: errorMessage,
          error: errorMessage,
          exitCode: code,
        });
        // 인증 에러 진단
        diagnoseAuthError(targetSessionId, errorMessage, connections).catch(() => {});
      }

      // 추적 정리
      sessionsWithResult.delete(targetSessionId);

      // On a deliberate restart the session continues in the replacement process, so
      // neither of these applies: tearing down the workflow tracker would drop progress
      // the new CLI still reports on, and STREAM_END would end a stream the user never
      // stopped. The respawn emits its own STREAM_START.
      if (!restarting) {
        peekWorkflowTracker()?.stopSession(targetSessionId);
        connections.broadcastToSession(targetSessionId, MessageType.STREAM_END);
      }

      // 프로세스 참조만 해제 (세션 레코드는 유지 — 구독자가 아직 있을 수 있음)
      connections.setProcess(targetSessionId, null);
      // Clean CLI exit — drop its registry entry (hard backend deaths skip this;
      // that is exactly what the startup orphan sweep is for). Only after its MCP
      // containers are reclaimed: the entry is how a later backend removes them
      // if this one leaves before it gets that far.
      void whenMcpContainersReclaimed(proc).then(() => unregisterCliProcess(proc.pid));
      // Only the newest spawn of a session removes its MCP config. A restart does not wait
      // for this handler when the old process has already exited, so it can run after the
      // replacement was handed the same path.
      if (sessionMcpOwners.get(targetSessionId) === mcpConfigOwner) {
        sessionMcpOwners.delete(targetSessionId);
        removeSessionMcpConfig(process.env, targetSessionId);
        removeSessionGrantSettings(process.env, targetSessionId);
      }
    } catch (err) {
      reportBackendError(err instanceof Error ? err : new Error(String(err)), {
        layer: 'claude_stream',
        phase: 'close',
      });
    }
  });
}

/**
 * 기존 프로세스의 stdin에 JSON 메시지를 write한다.
 * 프로세스가 없거나 stdin이 쓸 수 없으면 false를 반환한다.
 */
export function sendMessageToProcess(
  connections: ConnectionManager,
  sessionId: string,
  content: string,
  attachments?: Array<
    | { type: 'image'; fileName: string; mimeType: string; base64: string }
    | { type: 'file'; fileName: string; absolutePath: string }
    | { type: 'folder'; folderName: string; absolutePath: string }
  >,
  /** The id the message is recorded under, so a request about it (send now, cancel) can name it. */
  messageUuid?: string,
): boolean {
  const session = connections.getSession(sessionId);
  if (!session?.process?.stdin?.writable) {
    console.error('[node-backend]', `No writable stdin for session: ${sessionId}`);
    return false;
  }

  // 파일/폴더 경로를 프롬프트 앞에 삽입
  const fileRefs = attachments?.filter(a => a.type !== 'image') ?? [];
  let finalContent = content;
  if (fileRefs.length > 0) {
    const pathLines = fileRefs.map(r => (r as { absolutePath: string }).absolutePath).join('\n');
    finalContent = `${pathLines}\n\n${content}`;
  }

  // 이미지만 image block으로 변환
  const imageAtts = attachments?.filter(a => a.type === 'image') ?? [];

  let messageContent: string | Array<Record<string, unknown>>;
  if (imageAtts.length > 0) {
    const blocks: Array<Record<string, unknown>> = [];
    if (finalContent) {
      blocks.push({ type: 'text', text: finalContent });
    }
    for (const att of imageAtts) {
      if (att.type === 'image') {
        blocks.push({
          type: 'image',
          source: { type: 'base64', media_type: att.mimeType, data: att.base64 },
        });
      }
    }
    messageContent = blocks;
  } else {
    messageContent = finalContent;
  }

  const stdinMessage =
    JSON.stringify({
      type: 'user',
      message: { role: 'user', content: messageContent },
      ...(messageUuid ? { uuid: messageUuid } : {}),
    }) + '\n';

  // Both lines are DEBUG. The size says a turn started and how big it was; the
  // preview is the opening of what the user typed, which issue #477 asked us to
  // stop writing in plaintext by default.
  logDebug('[node-backend]', `Sending to stdin: ${stdinMessage.length} bytes`);
  if (isDebugEnabled()) {
    const logPreview = stdinMessage.length > 200
      ? stdinMessage.substring(0, 200) + `... (${stdinMessage.length} bytes total)`
      : stdinMessage.trimEnd();
    logDebug('[node-backend]', `stdin payload: ${logPreview}`);
  }
  session.process.stdin.write(stdinMessage);
  connections.noteTurnStarted(sessionId);
  // The session's activity is NOT set here, though it used to be.
  //
  // Writing to stdin is us starting a turn, and a turn we start is only some of
  // the turns there are. The CLI starts its own whenever a background task
  // finishes, a Stop hook fires, or another session sends a message, and on
  // those this line never ran: the transcript animated and the row in the
  // session list sat still (issue #456).
  //
  // The chat screen reports it instead, off the condition it already draws its
  // streaming animation under. See REPORT_SESSION_ACTIVITY.
  return true;
}

/**
 * CLI에 interrupt control_request를 보낸다.
 * SIGTERM 대신 stdin을 통해 graceful하게 현재 생성을 중단시킨다.
 * CLI는 interrupt를 받으면 현재 턴을 중단하고, stdin 버퍼에 대기 중인 다음 메시지를 처리한다.
 */
export function sendInterruptToProcess(
  connections: ConnectionManager,
  sessionId: string,
): boolean {
  const session = connections.getSession(sessionId);
  if (!session?.process?.stdin?.writable) {
    console.error('[node-backend]', `No writable stdin for session: ${sessionId}`);
    return false;
  }

  const requestId = Math.random().toString(36).substring(2, 15);
  const stdinMessage =
    JSON.stringify({
      type: 'control_request',
      request_id: requestId,
      request: { subtype: 'interrupt' },
    }) + '\n';

  logDebug('[node-backend]', `Sending interrupt to stdin: ${stdinMessage.trimEnd()}`);
  session.process.stdin.write(stdinMessage);
  return true;
}

/**
 * tool_result를 CLI stdin에 전송한다.
 * 일반 user message와 달리 content를 tool_result 블록 배열로 구성한다.
 */
export function sendToolResultToProcess(
  connections: ConnectionManager,
  sessionId: string,
  toolResult: { type: string; tool_use_id: string; content: string; is_error: boolean },
): boolean {
  const session = connections.getSession(sessionId);
  if (!session?.process?.stdin?.writable) {
    console.error('[node-backend]', `No writable stdin for session: ${sessionId}`);
    return false;
  }

  const stdinMessage =
    JSON.stringify({
      type: 'user',
      message: { role: 'user', content: [toolResult] },
    }) + '\n';

  const logPreview = stdinMessage.length > 200
    ? stdinMessage.substring(0, 200) + `... (${stdinMessage.length} bytes total)`
    : stdinMessage.trimEnd();
  logDebug('[node-backend]', `Sending tool_result to stdin: ${logPreview}`);
  session.process.stdin.write(stdinMessage);
  return true;
}

/**
 * How long to wait for the CLI to answer a model switch. Longer than the other control requests: before
 * switching to a model it does not know, the CLI sends that model a small request through the network and
 * answers only when the request comes back.
 */
const SET_MODEL_TIMEOUT_MS = 30_000;

/**
 * Tell the session's LIVE CLI to switch models (`control_request{subtype:"set_model"}`), and read its answer.
 *
 * Writing the request is not the switch. The CLI checks a model it does not know with a small request first,
 * and when that request fails (measured on CLI 2.1.353 with a model out of quota: `API error: 429 ... · model
 * not changed`) it keeps the model it had. Nothing told the user, so the next message ran on the old model
 * while the picker named the new one (#840). An answer other than success, or no answer, marks the session,
 * and the next message restarts the CLI with `--model` set to the pick: the official flag, and the CLI does
 * not check a model it is started with. A model that really is out of quota then says so as its own answer.
 *
 * Returns whether the request was written. The answer arrives later; [ensureClaudeProcess] waits for it.
 */
export function sendSetModelToProcess(
  connections: ConnectionManager,
  sessionId: string,
  model: string,
): boolean {
  const session = connections.getSession(sessionId);
  const proc = session?.process;
  if (!proc?.stdin?.writable) {
    console.error('[node-backend]', `No writable stdin for session: ${sessionId}`);
    return false;
  }

  const requestId = nextControlRequestId('set_model');
  const waiting = waitForControlResponse<unknown>(requestId, SET_MODEL_TIMEOUT_MS);
  const stillThisProcess = () => connections.getProcess(sessionId) === proc;
  const settled: Promise<void> = waiting.then(
    () => {
      if (stillThisProcess()) connections.setModelUndelivered(sessionId, false);
    },
    (err: unknown) => {
      const reason = err instanceof Error ? err.message : String(err);
      console.error('[node-backend]', `The CLI did not switch to model "${model}"; the next message restarts it with --model: ${reason}`);
      if (stillThisProcess()) connections.setModelUndelivered(sessionId, true);
    },
  ).finally(() => {
    if (connections.getModelSwitch(sessionId) === settled) connections.setModelSwitch(sessionId, null);
  });
  connections.setModelSwitch(sessionId, settled);

  const stdinMessage =
    JSON.stringify({
      type: 'control_request',
      request_id: requestId,
      request: { subtype: 'set_model', model },
    }) + '\n';

  logDebug('[node-backend]', `Sending set_model "${model}" to stdin`);
  proc.stdin.write(stdinMessage);
  return true;
}

/**
 * Ask a LIVE CLI to switch its permission mode right now.
 *
 * Why this exists: `--permission-mode` is a spawn-time flag, so a mode the user
 * picks WHILE Claude is working reached the CLI only on the next message, via
 * the respawn in [ensureClaudeProcess]. The reported case is exactly that gap —
 * a plan approved with "auto-accept" kept asking for every edit of the very turn
 * it was approved for, and re-picking the mode by hand changed the label on
 * screen and nothing else (#393).
 *
 * Measured against CLI 2.1.170 before this was written, with a control group in
 * the same run: the CLI asked for the first edit, took `set_permission_mode`
 * mid-turn with `{"subtype":"success"}`, announced the new mode on
 * `system/status`, and made the remaining two edits without asking again.
 *
 * `set_permission_mode` is an undocumented subtype, so this is a BEST-EFFORT
 * optimization and never the only path (CLAUDE.md principle 4). The official
 * fallback needs no extra code and cannot be forgotten:
 *
 * - accepted → the CLI announces the mode on `system/status`, [readReportedMode]
 *   adopts it, and the next message finds `liveMode` already equal, so no
 *   respawn happens.
 * - refused / no live process → `liveMode` stays as it was, so the next message
 *   goes through [needsRestartForMode] and respawns under the new flag exactly
 *   as before.
 *
 * Takes our InputMode vocabulary rather than the CLI's flag, so callers never
 * translate on their own and the mapping stays in the one place that spawns.
 */
export function sendSetPermissionModeToProcess(
  connections: ConnectionManager,
  sessionId: string,
  inputMode: string,
): boolean {
  const cliFlag = INPUT_MODE_TO_CLI_FLAG[inputMode];
  if (!cliFlag) {
    console.error('[node-backend]', `Unknown input mode "${inputMode}"; not sending to CLI`);
    return false;
  }

  const session = connections.getSession(sessionId);
  if (!session?.process?.stdin?.writable) {
    // Not an error: with no live CLI there is nothing to switch, and the mode
    // the webview holds will be passed as `--permission-mode` on the next spawn.
    logDebug(
      '[node-backend]',
      `No live CLI for session ${sessionId}; "${inputMode}" applies at next spawn`,
    );
    return false;
  }

  const stdinMessage =
    JSON.stringify({
      type: 'control_request',
      request_id: `set_permission_mode_${Date.now()}`,
      request: { subtype: 'set_permission_mode', mode: cliFlag },
    }) + '\n';

  logDebug('[node-backend]', `Sending set_permission_mode "${cliFlag}" to stdin`);
  session.process.stdin.write(stdinMessage);
  return true;
}

/**
 * 임의의 control_request를 CLI stdin에 전송한다.
 *
 * 비대화형(stream-json) 세션에서 CLI가 거부하는 슬래시 커맨드
 * (`/reload-plugins`, `/btw`)를 실행하기 위한 통로. 커맨드 텍스트를 보내면
 * CLI는 `isn't available in this environment`로 거절하지만, 같은 작업을
 * 수행하는 control_request는 받아준다 (#270).
 *
 * request_id는 호출자가 정한다 — 응답(control_response)은 CLI 이벤트로
 * 그대로 브로드캐스트되므로, WebView가 자기가 보낸 요청의 응답을 이
 * id로 골라낸다.
 */
export function sendControlRequestToProcess(
  connections: ConnectionManager,
  sessionId: string,
  requestId: string,
  request: Record<string, unknown>,
): boolean {
  const session = connections.getSession(sessionId);
  if (!session?.process?.stdin?.writable) {
    console.error('[node-backend]', `No writable stdin for session: ${sessionId}`);
    return false;
  }

  const stdinMessage =
    JSON.stringify({
      type: 'control_request',
      request_id: requestId,
      request,
    }) + '\n';

  logDebug(
    '[node-backend]',
    `Sending control_request "${String(request.subtype)}" to stdin (request_id: ${requestId})`,
  );
  session.process.stdin.write(stdinMessage);
  return true;
}

/**
 * control_response를 CLI stdin에 전송한다.
 * AskUserQuestion 등 control_request에 대한 응답용.
 */
export function sendControlResponseToProcess(
  connections: ConnectionManager,
  sessionId: string,
  response: Record<string, unknown>,
): boolean {
  const session = connections.getSession(sessionId);
  if (!session?.process?.stdin?.writable) {
    console.error('[node-backend]', `No writable stdin for session: ${sessionId}`);
    return false;
  }

  const stdinMessage =
    JSON.stringify({
      type: 'control_response',
      response,
    }) + '\n';

  const logPreview = stdinMessage.length > 200
    ? stdinMessage.substring(0, 200) + `... (${stdinMessage.length} bytes total)`
    : stdinMessage.trimEnd();
  logDebug('[node-backend]', `Sending control_response to stdin: ${logPreview}`);
  session.process.stdin.write(stdinMessage);
  connections.forgetOpenRequest(sessionId, response.request_id);
  recordSessionGrants(sessionId, response);
  return true;
}

/**
 * When the CLI asks permission for a file edit, make that edit reviewable while
 * the user decides.
 *
 * The change is always stored, because it is what a review reads. The
 * `diffSurface` setting — read per session working directory, so a project can
 * choose on its own — decides only whether the IDE opens a diff tab for it. Set
 * to the built-in surface, the webview draws the review from the same entry,
 * which is also what happens on a host that has no IDE diff to open at all.
 *
 * Deliberately not awaited by the caller: reading the setting and the file both
 * touch disk, and the permission prompt must reach the WebView immediately.
 */
function maybeOpenPermissionDiff(
  targetSessionId: string,
  event: Record<string, unknown>,
  connections: ConnectionManager,
  bridge: Bridge,
): void {
  if (event.type !== 'control_request') return;
  const request = event.request as Record<string, unknown> | undefined;
  if (request?.subtype !== 'can_use_tool') return;

  const toolName = request.tool_name;
  const input = request.input;
  if (typeof toolName !== 'string' || typeof input !== 'object' || input === null) return;

  const workingDir = connections.getSession(targetSessionId)?.workingDir || undefined;
  const toolUseId = request.tool_use_id as string | undefined;
  const toolInput = input as Record<string, unknown>;

  void preparePermissionReview({
    bridge,
    sessionId: targetSessionId,
    workingDir,
    toolName,
    toolInput,
    toolUseId,
    controlRequestId: String(event.request_id ?? ''),
    request,
    connections,
  }).catch((err) => {
    console.error('[node-backend]', 'Permission diff preview failed:', err);
  });
}

/**
 * Store the proposed change for review, and open the IDE's diff on it when that
 * is where the review happens.
 *
 * Split out from its caller so the storing and the opening can be tested apart:
 * the two used to be one decision, and collapsing them again would take the
 * review away from every host that does not use the IDE's viewer.
 */
export async function preparePermissionReview(params: {
  bridge: Bridge;
  sessionId: string;
  workingDir: string | undefined;
  toolName: string;
  toolInput: Record<string, unknown>;
  toolUseId: string | undefined;
  controlRequestId: string;
  /** The `can_use_tool` request as the CLI sent it; decides whether the review offers "Allow all edits" (#777). */
  request?: Record<string, unknown>;
  /**
   * Who to tell when the reviewed file moves while the question is open (#359).
   * Optional so the existing tests, which only assert what gets stored and
   * opened, do not have to supply one.
   */
  connections?: ConnectionManager;
}): Promise<void> {
  const { settings } = await readMergedSettings(params.workingDir);

  const preview = await resolveDiffPreview(params.toolName, params.toolInput);
  if (!preview) return;

  // Hold the change backend-side so an answer can name hunks rather than ship
  // file contents back: what gets written is then the text we diffed, not
  // something reassembled from what a viewer rendered.
  //
  // Stored whatever the setting says. It decides WHERE the change is reviewed,
  // not whether it is: with the IDE viewer off, the webview draws the review
  // from this same entry, and skipping it would leave that reviewer with
  // nothing to look at.
  if (params.toolUseId) {
    rememberPreview(params.toolUseId, {
      ...preview,
      input: params.toolInput,
      toolName: params.toolName,
      sessionId: params.sessionId,
      controlRequestId: params.controlRequestId,
      sessionAllowHolds: sessionAllowHolds(
        params.request,
        claudeFolderOf(params.toolName, params.toolInput, params.workingDir, process.env.HOME ?? process.env.USERPROFILE ?? homedir()),
      ),
    });

    // Watch from the moment the review exists, so a change that lands while the
    // user is still reading is reported rather than discovered at approval
    // (#359). Not awaited: the permission prompt is what the user is waiting on.
    if (params.connections) {
      void watchReviewBase(
        params.bridge,
        params.connections,
        params.toolUseId,
        preview.filePath,
      );
    }
  }

  /*
   * The review is not opened from here.
   *
   * Storing the change and putting it on screen used to happen together in this
   * function, which made this the second place that decided which surface draws
   * a review — the webview being the first, for the file-name link. The two read
   * their settings for different working directories and disagreed, so a project
   * that asked for the IDE's viewer got the IDE's viewer here and the built-in
   * page from the link, both for the same edit (#359).
   *
   * Now one side asks and one side decides. The webview asks for every review it
   * wants on screen, unprompted ones included (useAutoOpenDiffReview), and
   * openDiffHandler answers with the surface resolveReviewTarget names. This
   * function only stores the change, which is what a review reads.
   *
   * `autoOpenDiffOnPermission` is read by the webview for the same reason: the
   * setting governs whether a review opens without being asked for, and the
   * asking now happens there.
   */
}

function handleStreamEvent(
  targetSessionId: string,
  event: Record<string, unknown>,
  connections: ConnectionManager,
  bridge: Bridge,
  // Needed to find this session's transcript on disk when a turn ends (#356).
  workingDir: string,
): void {
  const eventType = event.type as string;

  // Hand a control_response to whichever backend caller is awaiting it (MCP
  // status, for one). Read-only: the event is still forwarded below unchanged,
  // so a WebView-issued request still matches its own reply exactly as before.
  settleControlResponse(event);

  // Detect files Claude edited and, once each edit completes on disk, ask the
  // IDE to reload them (issue #72 — CLI writes bypass the IDE, and the native
  // file watcher misses changes on Windows). Record intents from assistant
  // events; emit refreshes when the matching tool_result succeeds.
  editedFileTracker.recordEdits(event);
  const pathsToRefresh = editedFileTracker.collectRefreshPaths(event);
  if (pathsToRefresh.length > 0) {
    bridge.refreshFiles({ paths: pathsToRefresh }).catch((err) => {
      console.error('[node-backend]', 'Failed to refresh files in IDE:', err);
    });
  }

  // Open a freshly published Artifact in the browser once its tool_result brings
  // the address. Read-only: the event is still forwarded below unchanged.
  artifactAutoOpener.recordPublishes(event);
  for (const url of artifactAutoOpener.collectUrlsToOpen(event)) {
    bridge.openUrl(url).catch((err) => {
      console.error('[node-backend]', 'Failed to open Artifact in browser:', err);
    });
  }

  // Keep a copy of every file Claude sends, so the chat can still show it once the original is
  // moved or deleted, as Claude Desktop does by uploading it. Read-only for the event.
  for (const path of sentFilePathsOf(event)) void keepSentFile(path);

  // Detect background dynamic workflows and stream their live progress. Pure
  // side-effect — the raw CLI event is still forwarded unchanged below.
  getWorkflowTracker(connections).handleEvent(targetSessionId, event);

  // Show the pending file edit in the IDE's diff viewer while the permission
  // prompt is up, so the user sees what they are approving rather than only the
  // file name (#41, #109). Fire-and-forget: the prompt itself is forwarded
  // below either way, and a diff we cannot open must not delay it.
  // A request about a `.claude` folder this session was already allowed is answered here (see answerGrantedRequest),
  // so there is no review to open for it.
  const grantedAnswer = grantedAnswerFor(targetSessionId, event, workingDir);
  if (!grantedAnswer) maybeOpenPermissionDiff(targetSessionId, event, connections, bridge);

  // Keep the recorded permission mode in step with what the CLI says it is running
  // under. The CLI reports this on `system/init` (spawn) and again on `system/status`
  // when it changes mode by itself — approving an ExitPlanMode plan leaves plan mode
  // with no respawn. Without adopting that, the record would still read `plan`, the
  // user re-picking Plan Mode would compare equal, and the CLI would be reused while
  // actually out of plan — the "Plan Mode turns itself off" report (#172).
  const reportedMode = readReportedMode(event);
  if (reportedMode && reportedMode !== connections.getInputMode(targetSessionId)) {
    logDebug(
      '[node-backend]',
      `CLI reports permission mode "${reportedMode}" for session ${targetSessionId} ` +
        `(was "${connections.getInputMode(targetSessionId)}")`,
    );
    connections.setInputMode(targetSessionId, reportedMode);
  }

  // 백엔드 고유 사이드이펙트 (WebView 전달과 무관한 서버 내부 로직)
  // `/rename` inside the CLI. It only speeds up what the transcript's
  // custom-title entry already says on the next list read.
  const renamedTitle = renamedSessionTitle(event);
  if (renamedTitle !== null) {
    getProjectSessionsPath(workingDir)
      .then((sessionsDir) => removeSessionTitleOverride(sessionsDir, targetSessionId))
      .then(() => {
        // The CLI rename is newer than any GUI rename, so the GUI override goes.
        announceSessionsUpdated(connections, {
          action: 'update',
          session: { sessionId: targetSessionId, title: renamedTitle },
        }, { sessionDirs: [workingDir] });
      })
      .catch((err) => {
        console.error('[node-backend]', 'Failed to apply CLI session rename:', err);
      });
  }

  // A session started, moved or archived through the session-management MCP:
  // the session lists are told, because nothing else passes through here.
  announceSessionToolChanges(event, connections, targetSessionId, workingDir);

  if (eventType === 'result') {
    sessionsWithResult.add(targetSessionId);
    // A program that started this session through this backend may be waiting for the end of the turn.
    recordTurnEnd(targetSessionId);
    // The session's activity is NOT set here, though it used to be. A `result`
    // does end the turn, but the screen showing the session says so itself the
    // moment its animation stops, and it is the only one of the two that also
    // knows when a turn STARTS without us asking for it. Keeping both left the
    // list and the transcript disagreeing in one direction (issue #456). See
    // REPORT_SESSION_ACTIVITY.
    // The turn ended, so the session is the newest of its list: its time of last activity is now.
    announceSessionsUpdated(connections, {
      action: 'update',
      session: {
        sessionId: event.session_id ?? targetSessionId,
        lastTimestamp: new Date().toISOString(),
      },
    }, { sessionDirs: [workingDir] });

    /*
     * Hand the webview the uuid the CLI just recorded for this send (#356).
     *
     * The CLI does not echo user messages back on stdout, so up to this moment
     * the webview only has the id it minted itself — and no CLI command accepts
     * that id. Without this, rewinding the edit you just watched go wrong would
     * mean reopening the session first, which is a strange thing to ask of
     * someone looking straight at it.
     *
     * Read after `result` because that is when the entries are on disk. Failure
     * is silent by design: the actions stay hidden, which is exactly where they
     * were before, and no turn should fail over a menu.
     */
    void readLastRecordedSend(targetSessionId, workingDir).then((recorded) => {
      if (!recorded) return;
      connections.broadcastToSession(targetSessionId, MessageType.SEND_RECORDED, {
        sessionId: targetSessionId,
        uuid: recorded.uuid,
        canRewind: recorded.canRewind,
        text: recorded.text,
      });
    });

    /*
     * Hand the webview the effort level this turn really ran at.
     *
     * The slider is set from what the user picked, and what the CLI then does
     * about it is not always the same (a level the model does not take, an
     * environment override, a change that never reached a running process). The
     * live events do not say; the assistant entry the CLI just wrote does. Read
     * after `result`, for the same reason as the send above: that is when it is on
     * disk. Failure is silent by design: the slider keeps showing the level chosen.
     *
     * Only for a turn that asked the model something. A local command such as
     * `/effort` also ends in a `result`, with `num_turns` of 0, and the newest
     * assistant entry is then an older turn's, which would report a level that was
     * just changed away from.
     */
    if (typeof event.num_turns === 'number' && event.num_turns > 0) {
      void readLastRecordedEffort(targetSessionId, workingDir).then((recorded) => {
        if (!recorded) return;
        // The entry may not have reached the disk yet, which would hand back the
        // previous response's; a repeat of what was already sent says nothing new.
        if (lastReportedEffortEntry.get(targetSessionId) === recorded.uuid) return;
        lastReportedEffortEntry.set(targetSessionId, recorded.uuid);
        connections.broadcastToSession(targetSessionId, MessageType.EFFORT_APPLIED, {
          sessionId: targetSessionId,
          effort: recorded.effort,
          perTurnEffort: recorded.perTurnEffort,
        });
      });
    }

    // 인증 에러 진단 (비동기, 실패해도 무시)
    // Reads `is_error`/`result`/`api_error_status` rather than the `error.message` this
    // used to test, which no CLI result ever carries — see authFailureDetail (#446).
    const failureDetail = authFailureDetail(event);
    if (failureDetail) {
      diagnoseAuthError(targetSessionId, failureDetail, connections).catch(() => {});
    }

    /*
     * Anything that had to wait for this turn to end — see afterTurn.
     *
     * Sent here and nowhere earlier: the CLI clears its own pending-message
     * queue as a turn finishes, so a message written to stdin while the turn
     * was still running is discarded rather than delivered. This is the first
     * moment at which an ordinary user message would survive.
     */
    for (const content of takeMessagesForFinishedTurn(targetSessionId)) {
      const sent = sendMessageToProcess(connections, targetSessionId, content);
      /*
       * Told to the chat as well as to the CLI, the way an ordinary user
       * message is (see sendMessage: it writes to stdin AND broadcasts).
       *
       * Writing to stdin alone puts the message in the transcript and in front
       * of the model, but NOT in the chat's own list: the CLI does not echo
       * user messages back on stdout — measured, only `tool_result` entries
       * come back that way — so the webview never learns about anything it did
       * not send itself. The reminder was reaching Claude and staying invisible
       * to the session it belonged to.
       */
      if (sent) {
        connections.broadcastToSession(targetSessionId, MessageType.USER_MESSAGE_BROADCAST, {
          content,
          sessionId: targetSessionId,
        });
      }
      console.error(
        '[node-backend]',
        `Held message for ${targetSessionId} after turn: ${sent ? 'sent' : 'FAILED to send'}`,
      );
    }

    /*
     * Release the oldest message in the explicit "queue" follow-up queue, if
     * this session has one (see messageQueue.ts). Only the front, not the
     * whole queue — see dequeueNextMessage for why one release per `result`
     * is what keeps every entry visible in this queue rather than falling
     * back to the CLI's own invisible mid-turn buffer for the second one on.
     */
    const nextQueued = dequeueNextMessage(targetSessionId);
    if (nextQueued) {
      const sent = sendMessageToProcess(
        connections,
        targetSessionId,
        nextQueued.content,
        nextQueued.attachments,
      );
      if (sent) {
        connections.broadcastToSession(targetSessionId, MessageType.USER_MESSAGE_BROADCAST, {
          content: nextQueued.content,
          sessionId: targetSessionId,
        });
      }
      connections.broadcastToSession(targetSessionId, MessageType.QUEUED_MESSAGES_CHANGED, {
        sessionId: targetSessionId,
        queue: getQueuedMessages(targetSessionId).map(entry => ({
          id: entry.id,
          content: entry.content,
          queuedAt: entry.queuedAt,
        })),
      });
      console.error(
        '[node-backend]',
        `Released queued message for ${targetSessionId}: ${sent ? 'sent' : 'FAILED to send'}`,
      );
    }
  }

  // The CLI volunteers the usage windows mid-turn. Taking them here keeps the panel
  // current through a conversation without spending a request on it, and a request not
  // made is a request that cannot be rate limited. The event is still forwarded below
  // exactly as it arrived; this only takes a copy.
  // Each account's windows go to that account's numbers only (#766): the one this process was
  // started as, which is not always the one the project has selected by now.
  if (event.type === 'rate_limit_event') {
    const info = event.rate_limit_info as { unifiedWindows?: unknown } | undefined;
    const selected = readSelectedAccount(workingDir);
    if (!selected) {
      void ingestRateLimitWindows(info?.unifiedWindows).catch((err) => {
        console.error('[node-backend]', `Failed to absorb rate_limit_event: ${String(err)}`);
      });
    } else if (selected.kind === 'subscription') {
      ingestAccountUsage(connections.getAccountId(targetSessionId) ?? selected.name, streamUsageWindows(info?.unifiedWindows));
    }
  }

  // A request the session already granted is answered now. The screens hear that it is settled BEFORE they get the
  // event: a screen that saw the question first would put up a card and ring for an answer nobody has to give.
  const answeredHere = grantedAnswer !== null && sendControlResponseToProcess(connections, targetSessionId, grantedAnswer.response);
  if (grantedAnswer && answeredHere) {
    connections.broadcastToSession(targetSessionId, MessageType.PERMISSION_RESOLVED, {
      toolUseId: grantedAnswer.toolUseId,
      controlRequestId: grantedAnswer.response.request_id,
    });
  }

  // A request this app has no way to answer is refused at once: the CLI waits for an answer to every request it makes,
  // so silence would leave the turn running with nothing on screen (#810).
  const refusedSubtype = unansweredSubtype(event);
  if (refusedSubtype !== null) {
    console.error('[node-backend]', `Refusing unsupported control_request "${refusedSubtype}" for ${targetSessionId}`);
    sendControlResponseToProcess(connections, targetSessionId, {
      subtype: 'error',
      request_id: event.request_id,
      error: `Unsupported control request subtype: ${refusedSubtype}`,
    });
  }

  // Keep the CLI's open questions so a screen that attaches later can answer them
  // (see SessionRecord.openRequests). Read-only: the event is still forwarded below.
  if (event.type === 'control_request' && !answeredHere && refusedSubtype === null) {
    connections.rememberOpenRequest(targetSessionId, event);
  } else if (event.type === 'control_cancel_request') {
    connections.forgetOpenRequest(targetSessionId, event.request_id);
  } else if (event.type === 'system' && event.subtype === 'elicitation_complete') {
    // The server says the input it asked for has arrived another way (a sign-in in the browser): nothing to ask now.
    connections.forgetElicitation(targetSessionId, event.mcp_server_name, event.elicitation_id);
  }

  // 모든 CLI 이벤트를 있는 그대로 전달 — 타입별 분기/가공 없음
  connections.broadcastToSession(targetSessionId, MessageType.CLI_EVENT, event);
}

/** The subtype of a `control_request` nothing here will answer, or null for every other event. */
function unansweredSubtype(event: Record<string, unknown>): string | null {
  if (event.type !== 'control_request') return null;
  const subtype = (event.request as Record<string, unknown> | undefined)?.subtype;
  return typeof subtype === 'string' && !ANSWERED_CONTROL_REQUEST_SUBTYPES.includes(subtype) ? subtype : null;
}

/**
 * The answer to a permission request the session already granted and the CLI process does not know about: a file in a
 * `.claude` folder, whose rule no spawn flag brings back (#761). It carries the same rule again, so this process stops
 * asking. Null for every other request, which goes to the user.
 */
function grantedAnswerFor(
  sessionId: string,
  event: Record<string, unknown>,
  workingDir: string,
): { toolUseId: unknown; response: Record<string, unknown> & { request_id: unknown } } | null {
  if (event.type !== 'control_request') return null;
  const request = event.request as Record<string, unknown> | undefined;
  if (request?.subtype !== 'can_use_tool' || typeof request.tool_name !== 'string') return null;
  const input = request.input;
  if (typeof input !== 'object' || input === null) return null;
  const updatedPermissions = claudeFolderGrantFor(
    sessionId,
    request.tool_name,
    input as Record<string, unknown>,
    workingDir,
    process.env.HOME ?? process.env.USERPROFILE ?? homedir(),
  );
  if (!updatedPermissions) return null;
  return {
    toolUseId: request.tool_use_id,
    response: {
      subtype: 'success',
      request_id: event.request_id,
      response: { behavior: 'allow', updatedInput: input, updatedPermissions },
    },
  };
}
