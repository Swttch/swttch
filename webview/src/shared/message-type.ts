/**
 * MessageType — the single source of truth for every IPC message `type` that
 * travels over the WebSocket bridge between the webview and the Node.js backend.
 *
 * Use `MessageType.X` instead of bare string literals everywhere a message
 * `type` is produced or consumed (`bridge.request`, `send`, `subscribe`,
 * `waitFor`, backend routing `switch`, `connections.sendTo`, ...). The member
 * name equals its string value so a value reads identically to the wire format
 * and stays greppable.
 *
 * Naming rule (CLAUDE.md "consistent naming"): one action → one word across all
 * layers. The backend handler, the webview call site, and this enum all share
 * the same token.
 *
 * NOTE: This file is mirrored 1:1 in `backend/src/shared/message-type.ts`.
 * Any edit here MUST be copied there (see `shared/CLAUDE.md`).
 */
export enum MessageType {
  // ───────────────────────────────────────────────────────────────────────
  // Inbound — webview → backend (request/response via ACK, or fire-and-forget)
  // ───────────────────────────────────────────────────────────────────────

  // -- Chat session lifecycle & messaging --
  /** Send a user prompt to the Claude CLI for the active session. */
  SEND_MESSAGE = 'SEND_MESSAGE',
  /** Interrupt the in-flight generation (assistant turn) without ending the session. */
  STOP_GENERATION = 'STOP_GENERATION',
  /** Stop and tear down the CLI process backing a session. */
  STOP_SESSION = 'STOP_SESSION',
  /** Spawn/start the Claude CLI process for a session. */
  START_SESSION = 'START_SESSION',
  /** Switch the active session the backend streams to this connection. */
  SESSION_CHANGE = 'SESSION_CHANGE',
  /** Reply to a tool-permission/tool-use request raised by the CLI. */
  TOOL_RESPONSE = 'TOOL_RESPONSE',
  /** Run a slash command the CLI refuses over stream-json (`/reload-plugins`,
   *  `/btw`) by issuing the equivalent `control_request` on the session's stdin.
   *  The CLI's `control_response` comes back through CLI_EVENT, matched on the
   *  request_id sent here. inbound webview→backend */
  SEND_CONTROL_REQUEST = 'SEND_CONTROL_REQUEST',
  /** Re-attach this connection to an already-running session (e.g. after reconnect). */
  RECLAIM_SESSION = 'RECLAIM_SESSION',
  /**
   * Hold a follow-up message in the session's backend-owned queue instead of
   * writing it to the CLI's stdin, for the "queue" composer follow-up-behavior
   * setting. Released one at a time as the session's current turn ends.
   * inbound webview→backend
   */
  QUEUE_MESSAGE = 'QUEUE_MESSAGE',
  /** Remove one held message from the session's backend-owned queue by id, before it is sent. inbound webview→backend */
  CANCEL_QUEUED_MESSAGE = 'CANCEL_QUEUED_MESSAGE',
  /** Read the session's backend-owned queue of held follow-up messages, for a webview opening or reconnecting to a session that already has messages queued. inbound webview→backend */
  GET_QUEUED_MESSAGES = 'GET_QUEUED_MESSAGES',
  /** Merge the dragged held message (sourceId) into another one (targetId), its text after the target's, in the session's backend-owned queue. inbound webview→backend */
  MERGE_QUEUED_MESSAGES = 'MERGE_QUEUED_MESSAGES',
  /** Move one held message to another position in the session's backend-owned queue. inbound webview→backend */
  MOVE_QUEUED_MESSAGE = 'MOVE_QUEUED_MESSAGE',
  /** Take one held message out of the session's backend-owned queue and send it to the CLI now, mid-turn. inbound webview→backend */
  STEER_QUEUED_MESSAGE = 'STEER_QUEUED_MESSAGE',
  /** Take a message already written to the CLI (by uuid) back before the CLI reads it. inbound webview→backend */
  CANCEL_PENDING_MESSAGE = 'CANCEL_PENDING_MESSAGE',

  // -- Scheduled messages ("send later" engine, session-scoped) --
  /** Create a scheduled message reservation for a session. inbound webview→backend */
  SCHEDULE_MESSAGE = 'SCHEDULE_MESSAGE',
  /** Cancel a scheduled message reservation by id. inbound webview→backend */
  CANCEL_SCHEDULED_MESSAGE = 'CANCEL_SCHEDULED_MESSAGE',
  /** Edit a scheduled message reservation in place (message and/or sendAt) by id. inbound webview→backend */
  UPDATE_SCHEDULED_MESSAGE = 'UPDATE_SCHEDULED_MESSAGE',
  /** List the scheduled message reservations for a session. inbound webview→backend */
  GET_SCHEDULED_MESSAGES = 'GET_SCHEDULED_MESSAGES',
  /**
   * ACK that a webview finished delivering a due reservation (it ran the normal
   * send path). Only on this ACK does the engine remove the reservation, so a
   * tab dying mid-delivery leaves the reservation to be redelivered (at-least-
   * once). inbound webview→backend
   */
  SCHEDULED_MESSAGE_DELIVERED = 'SCHEDULED_MESSAGE_DELIVERED',

  // -- Sessions CRUD --
  /** Create a new session (optionally in a given working directory). */
  CREATE_SESSION = 'CREATE_SESSION',
  /** List all known sessions (optionally scoped to a working directory). */
  GET_SESSIONS = 'GET_SESSIONS',
  /** Load the full message history (JSONL) of one session. */
  LOAD_SESSION = 'LOAD_SESSION',
  /** Load older messages before a specific message cursor (paging). */
  LOAD_OLDER_MESSAGES = 'LOAD_OLDER_MESSAGES',
  /**
   * Load the page of messages AFTER a message cursor (`afterUuid`), toward the
   * newest. The transcript window lets go of pages that are far from the reader,
   * so the reader scrolling back toward the newest entries asks for them again.
   * Answered with SESSION_LOADED carrying `append: true`. inbound webview→backend
   */
  LOAD_NEWER_MESSAGES = 'LOAD_NEWER_MESSAGES',
  /**
   * Load the page of messages centred on one entry (`aroundUuid`), for the find
   * bar or the send index jumping to an entry the webview does not hold. Answered
   * with SESSION_LOADED carrying `around: true`. inbound webview→backend
   */
  LOAD_MESSAGES_AROUND = 'LOAD_MESSAGES_AROUND',
  /**
   * Load the prompts the user typed in one session, newest page first, for the
   * composer's up/down-arrow history. Optional `beforeUuid` cursor pages further
   * back exactly like LOAD_OLDER_MESSAGES does for the transcript.
   *
   * Separate from LOAD_SESSION because the transcript page the webview holds is
   * a poor source for this: a page is 50 *entries*, and entries are dominated by
   * tool_result plumbing, so a session's typed prompts are mostly outside it.
   * inbound webview→backend
   */
  LOAD_PROMPT_HISTORY = 'LOAD_PROMPT_HISTORY',
  /** Delete a session and its on-disk history. */
  DELETE_SESSION = 'DELETE_SESSION',
  /** Rename a session's title. */
  RENAME_SESSION = 'RENAME_SESSION',
  /**
   * Writes the title the session shows into its transcript as a `custom-title` entry, so Claude Desktop reads the same
   * name when the session is opened there by a deep link. Does nothing for a session that already has a `custom-title`.
   * inbound webview→backend
   */
  UPDATE_SESSION_DESKTOP_TITLE = 'UPDATE_SESSION_DESKTOP_TITLE',
  /**
   * Moves the sessions of a project folder that were started before the entrypoint was named (`sdk-cli`) to this
   * app's own entrypoint, so Claude Desktop's session import picks them up (#647). inbound webview→backend
   */
  UPDATE_SESSIONS_ENTRYPOINT = 'UPDATE_SESSIONS_ENTRYPOINT',
  /**
   * Tells the webview the uuid the CLI recorded for the send whose turn just
   * ended, and whether the code can be rewound to it (issue #356).
   *
   * The CLI never echoes user messages back, so until this arrives the webview
   * only has the id it minted itself, which no CLI command accepts. Sent once
   * per turn on `result`. outbound backend→webview
   */
  SEND_RECORDED = 'SEND_RECORDED',
  /**
   * Restore the files a send edited back to their state at that send, using the
   * CLI's own file checkpoints (issue #356). Standalone: it changes files on
   * disk and does not continue the conversation. inbound webview→backend
   */
  REWIND_CODE = 'REWIND_CODE',
  /**
   * Create a branch of a session up to a given send, and answer with the new
   * session id (issue #356). The branch exists on disk by the time this answers,
   * so the webview can open it straight away. inbound webview→backend
   */
  FORK_SESSION = 'FORK_SESSION',

  // -- Workflow agent transcripts (Background tasks detail modal) --
  /** Load one workflow agent's full transcript (agent-<id>.jsonl under transcriptDir). inbound webview→backend */
  GET_AGENT_TRANSCRIPT = 'GET_AGENT_TRANSCRIPT',
  /** Subscribe to a background Bash task's raw output log (task_type 'local_bash', which has no agents) — the backend watches the file and pushes BACKGROUND_TASK_OUTPUT_CHANGED on every change, sending the current content immediately on subscribe. inbound webview→backend */
  WATCH_BACKGROUND_TASK_OUTPUT = 'WATCH_BACKGROUND_TASK_OUTPUT',
  /** Unsubscribe from a background Bash task's output log (e.g. the detail modal closed). inbound webview→backend */
  UNWATCH_BACKGROUND_TASK_OUTPUT = 'UNWATCH_BACKGROUND_TASK_OUTPUT',
  /** Ask for one more page of a watched agent's record, before what the webview holds — the backend answers with BACKGROUND_TASK_OUTPUT_CHANGED carrying the larger window. inbound webview→backend */
  LOAD_EARLIER_BACKGROUND_TASK_OUTPUT = 'LOAD_EARLIER_BACKGROUND_TASK_OUTPUT',
  /** A watched background Bash task's output log changed on disk — carries the full current text. outbound backend→webview */
  BACKGROUND_TASK_OUTPUT_CHANGED = 'BACKGROUND_TASK_OUTPUT_CHANGED',

  // -- A session another program works on --
  /** The transcript of the session a screen shows grew on disk, written by a program this backend does not run (a session woken by the session-management MCP, one run in the desktop app or a terminal) — the screen reads the session again. Not sent for a session this backend runs. outbound backend→webview */
  SESSION_EXTERNALLY_CHANGED = 'SESSION_EXTERNALLY_CHANGED',
  /** The sessions the transcript on screen points at (cards for sessions Claude started): keep what they are doing (running, unread) up to date. Replaces the list of the call before. inbound webview→backend */
  WATCH_SESSIONS = 'WATCH_SESSIONS',
  /** Which of some sessions no longer have a transcript on disk (deleted): answers with `missing`. inbound webview→backend */
  GET_SESSIONS_EXIST = 'GET_SESSIONS_EXIST',

  // -- IDE settings (terminal/theme/etc., ~/.claude GUI settings) --
  /** Read merged or scope-specific GUI settings. */
  GET_SETTINGS = 'GET_SETTINGS',
  /** Persist a single GUI setting at a given scope (global/project). */
  SAVE_SETTINGS = 'SAVE_SETTINGS',

  // -- Claude Code settings (~/.claude/settings.json) --
  /** Read merged or scope-specific Claude Code settings. */
  GET_CLAUDE_SETTINGS = 'GET_CLAUDE_SETTINGS',
  /** Persist a single Claude Code setting at a given scope. */
  SAVE_CLAUDE_SETTINGS = 'SAVE_CLAUDE_SETTINGS',
  /** Read the `permissions.allow` rules of each settings file the CLI reads them from, file by file. inbound webview→backend */
  GET_PERMISSION_RULES = 'GET_PERMISSION_RULES',
  /** Remove one `permissions.allow` rule from one of those files. inbound webview→backend */
  DELETE_PERMISSION_RULE = 'DELETE_PERMISSION_RULE',
  /** Read the effective CLAUDE_CONFIG_DIR: active value, per-scope plugin settings, and the value inherited from the environment at startup. inbound webview→backend */
  GET_CLAUDE_CONFIG_DIR = 'GET_CLAUDE_CONFIG_DIR',
  /** Persist CLAUDE_CONFIG_DIR into the plugin settings `env` map at a scope (global/project) and re-apply it. inbound webview→backend */
  SAVE_CLAUDE_CONFIG_DIR = 'SAVE_CLAUDE_CONFIG_DIR',
  /** Set the active model for the session/CLI. */
  SET_MODEL = 'SET_MODEL',
  /**
   * Tell the session's LIVE CLI to run at a new effort level (and/or turn ultracode on or off) from the
   * next request on. Needed because the CLI reads the effort setting only when it starts, so a level
   * written to the settings file never reaches a CLI that is already running. The ACK says how it was
   * delivered (`via`). inbound webview→backend
   */
  SET_EFFORT = 'SET_EFFORT',
  /**
   * The effort level the CLI actually ran the turn that just ended at, read from the `effort` and
   * `perTurnEffort` fields it wrote on its assistant entry in the transcript. The live stdout events
   * carry no such field. Sent once per model turn on `result`. outbound backend→webview
   */
  EFFORT_APPLIED = 'EFFORT_APPLIED',
  /** Ask a LIVE CLI to switch its permission mode right now, so a mode picked
   *  while Claude is already working takes effect for the rest of that turn
   *  instead of only on the next spawn (#393). Best-effort: a CLI that is not
   *  running, or that refuses, leaves the spawn-time `--permission-mode` path
   *  to carry the change on the next message. inbound webview→backend */
  SET_PERMISSION_MODE = 'SET_PERMISSION_MODE',
  /** Probe whether the current account can select Fable via a real (cached)
   *  `--model fable` call. Surfaces Fable in the picker when the per-account
   *  catalog omits it but the model still works. inbound webview→backend */
  PROBE_FABLE_AVAILABILITY = 'PROBE_FABLE_AVAILABILITY',
  /** Read the CLI control configuration (slash commands, etc.). */
  GET_CLI_CONFIG = 'GET_CLI_CONFIG',

  // -- Telemetry consent --
  /** Read the current telemetry consent state. */
  GET_TELEMETRY_CONSENT = 'GET_TELEMETRY_CONSENT',
  /** Persist the user's telemetry consent decision. */
  SET_TELEMETRY_CONSENT = 'SET_TELEMETRY_CONSENT',
  /** Report what happened on the consent input banner (`{ action: 'show' | 'dismiss' }`), so the accept rate has a denominator: without it we only ever learn about the installs that accepted. Reported regardless of consent, on the same footing as the announcements fetch, and carrying no more than an accepted install already sends. inbound webview→backend */
  TRACK_TELEMETRY_CONSENT_BANNER = 'TRACK_TELEMETRY_CONSENT_BANNER',

  // -- Announcements --
  /** Fetch the current locale's announcement list plus dismissedIds. Backend fetches (cached) from the remote delivery endpoint and returns the raw response. inbound webview→backend */
  GET_ANNOUNCEMENTS = 'GET_ANNOUNCEMENTS',
  /** Persist a `{ id }` dismissal to profile.json and return the updated dismissedIds. inbound webview→backend */
  DISMISS_ANNOUNCEMENT = 'DISMISS_ANNOUNCEMENT',
  /** Read whether the user has announcement delivery enabled (profile.json `announcementsEnabled`, default true). inbound webview→backend */
  GET_ANNOUNCEMENTS_ENABLED = 'GET_ANNOUNCEMENTS_ENABLED',
  /** Persist the announcements on/off toggle; when turned off, the backend stops fetching announcements entirely (no network request). inbound webview→backend */
  SET_ANNOUNCEMENTS_ENABLED = 'SET_ANNOUNCEMENTS_ENABLED',

  // -- Runner game (easter egg) --
  /** Read the runner game's best score from profile.json (0 when never played). inbound webview→backend */
  GET_RUNNER_BEST_SCORE = 'GET_RUNNER_BEST_SCORE',
  /** Report a finished run's score; the backend keeps it only if it beats the stored best, and returns the current best either way. inbound webview→backend */
  SET_RUNNER_BEST_SCORE = 'SET_RUNNER_BEST_SCORE',

  // -- What's new (post-update release notes) --
  /** Ask whether the "What's new" popup should open in this run, and for which version. The backend decided at startup by comparing the version baked into its bundle against the last one it recorded in profile.json, so the answer survives an IDE restart that the webview's own localStorage does not (#453). Answers {version} with the version to show, or {version: null} when there is nothing to show. inbound webview→backend */
  GET_WHATS_NEW = 'GET_WHATS_NEW',
  /** Report that the popup for a version was shown, so it is not raised again on the next launch. inbound webview→backend */
  SET_WHATS_NEW_SEEN = 'SET_WHATS_NEW_SEEN',

  // -- Onboarding checklist (first-run setup steps) --
  /** Ask when the onboarding checklist card was closed, which is the only thing that decides whether it is raised: never closed means raise it once, closed at any point means never again. Kept in profile.json rather than the webview, because a JetBrains webview is served from a new origin on every launch and its localStorage starts empty (#453) — a record stored there would only hold until the next IDE restart. Answers {dismissedAt} as an ISO 8601 string or null. inbound webview→backend */
  GET_ONBOARDING_DISMISSED_AT = 'GET_ONBOARDING_DISMISSED_AT',
  /** Record that the onboarding checklist card was closed, so it is never raised again. Takes no payload: closing is one act with one meaning, and the moment is the backend's to read. Answers {dismissedAt} with the moment recorded. inbound webview→backend */
  DISMISS_ONBOARDING = 'DISMISS_ONBOARDING',

  // -- Sponsor / license --
  /** The webview reports that one feature's sponsor gate was shown or followed, as {gate, step, from?}. Purely a measurement signal: the offer is raised and acted on entirely in the webview and reaches the backend no other way. The gate and step become part of the EVENT NAME rather than properties, because Rybbit counts unique users per event name but not per custom property, and a per-feature conversion rate is a question about people. Never carries text the user typed. inbound webview→backend */
  SPONSOR_GATE_ACTIVITY = 'SPONSOR_GATE_ACTIVITY',
  /** Build the sponsorship (pricing) URL with the install id + account context prefilled, for the webview to open in the external browser. The install id stays backend-side (never exposed to the webview). inbound webview→backend */
  GET_SPONSOR_URL = 'GET_SPONSOR_URL',
  /** Read the current sponsor entitlement (derived from the locally stored license key). inbound webview→backend */
  GET_SPONSOR_STATUS = 'GET_SPONSOR_STATUS',
  /** Verify a sponsor license key against www; persists it locally on success. inbound webview→backend */
  VERIFY_LICENSE = 'VERIFY_LICENSE',
  /** Remove the stored sponsor license (turn sponsorship off on this install). inbound webview→backend */
  DEACTIVATE_LICENSE = 'DEACTIVATE_LICENSE',
  /** Poll www for a sponsor key minted for this install id and auto-activate it (copy/paste-free). inbound webview→backend */
  CHECK_SPONSOR = 'CHECK_SPONSOR',
  /** List the machines this sponsor license is active on. inbound webview→backend */
  GET_SPONSOR_DEVICES = 'GET_SPONSOR_DEVICES',
  /** Sign one machine out of this sponsor license (the key itself stays valid). inbound webview→backend */
  REMOVE_SPONSOR_DEVICE = 'REMOVE_SPONSOR_DEVICE',
  /** List the payments behind this sponsor license, each with its receipt link. inbound webview→backend */
  GET_SPONSOR_INVOICES = 'GET_SPONSOR_INVOICES',
  /** Cancel the recurring payment behind this sponsor license (ends billing, unlike clearing the key). inbound webview→backend */
  CANCEL_SPONSOR_SUBSCRIPTION = 'CANCEL_SPONSOR_SUBSCRIPTION',

  // -- Account / usage / version --
  /** Read the signed-in Claude account info. */
  GET_ACCOUNT = 'GET_ACCOUNT',
  /** List the saved Claude accounts and which one is live now. inbound webview→backend */
  GET_ACCOUNTS = 'GET_ACCOUNTS',
  /** Capture the currently logged-in Claude account into the saved registry. inbound webview→backend */
  SAVE_ACCOUNT = 'SAVE_ACCOUNT',
  /** Switch the live CLI credentials to a saved account by id. inbound webview→backend */
  SWITCH_ACCOUNT = 'SWITCH_ACCOUNT',
  /** Select a usable pool account or prepare its auto-resume fallback. inbound webview→backend */
  PREPARE_ACCOUNT_POOL_RECOVERY = 'PREPARE_ACCOUNT_POOL_RECOVERY',
  /** Remove a saved account (snapshot + registry entry) by id. inbound webview→backend */
  DELETE_ACCOUNT = 'DELETE_ACCOUNT',
  /** Replace the saved Claude account pools. inbound webview→backend */
  UPDATE_ACCOUNT_POOLS = 'UPDATE_ACCOUNT_POOLS',
  /** Replace the order saved accounts are listed in. inbound webview→backend */
  UPDATE_ACCOUNT_ORDER = 'UPDATE_ACCOUNT_ORDER',
  /** Read usage/quota information. */
  GET_USAGE = 'GET_USAGE',
  /** Run `claude -p "/usage"` and return its raw report text for the usage modal. inbound webview→backend */
  GET_USAGE_REPORT = 'GET_USAGE_REPORT',
  /** Install the ccb CLI (npm i -g @swttch/extend-kit) that backs the usage panel. inbound webview→backend */
  INSTALL_CCB = 'INSTALL_CCB',
  /** Remove @swttch/extend-kit with the manager that installed it. inbound webview→backend */
  UNINSTALL_CCB = 'UNINSTALL_CCB',
  /** Platform-correct ccb install command + shells for the not-installed notice. inbound webview→backend */
  GET_CCB_INSTALL_HINT = 'GET_CCB_INSTALL_HINT',

  // ───────────────────────────────────────────────────────────────────────
  // Voice input (dictation)
  //
  // The webview records; the backend holds the transcription socket, because
  // reaching that service means sending the account's OAuth token and only the
  // backend (through @swttch/extend-kit) is allowed to touch credentials.
  // ───────────────────────────────────────────────────────────────────────
  /** Open a transcription stream. inbound webview→backend */
  START_DICTATION = 'START_DICTATION',
  /** One chunk of recorded audio (base64 16-bit PCM). inbound webview→backend */
  SEND_DICTATION_AUDIO = 'SEND_DICTATION_AUDIO',
  /** Close the transcription stream and flush the last words. inbound webview→backend */
  STOP_DICTATION = 'STOP_DICTATION',
  /** Transcribed text as it arrives. payload: { text, isFinal }. outbound backend→webview */
  DICTATION_TRANSCRIPT = 'DICTATION_TRANSCRIPT',
  /** Dictation failed. payload: { message, fatal }. outbound backend→webview */
  DICTATION_ERROR = 'DICTATION_ERROR',
  /** Whether this machine can dictate at all (i.e. Claude Code is logged in). inbound webview→backend */
  GET_DICTATION_AVAILABILITY = 'GET_DICTATION_AVAILABILITY',

  // ───────────────────────────────────────────────────────────────────────
  // Read aloud (text to speech)
  //
  // The backend runs `swttch-ext tts` (from @swttch/extend-kit) and relays its audio, because asking for
  // speech sends the account's OAuth token and only the kit may touch credentials. The webview plays it.
  // ───────────────────────────────────────────────────────────────────────
  /** Start reading a text aloud; stops any reading already going on this connection. payload: { text, language?, speed?, workingDir? }. Acks { status, errorKind? }. inbound webview→backend */
  START_READ_ALOUD = 'START_READ_ALOUD',
  /** Stop the reading. inbound webview→backend */
  STOP_READ_ALOUD = 'STOP_READ_ALOUD',
  /** A piece of audio of the reading: base64 of 16-bit little-endian PCM, 16 kHz, mono. payload: { audio }. outbound backend→webview */
  READ_ALOUD_AUDIO = 'READ_ALOUD_AUDIO',
  /** The service said everything it was given; the last audio has been sent. outbound backend→webview */
  READ_ALOUD_DONE = 'READ_ALOUD_DONE',
  /** Reading failed. payload: { message, fatal }. outbound backend→webview */
  READ_ALOUD_ERROR = 'READ_ALOUD_ERROR',
  /** Whether this machine can read aloud (kit with `tts` installed, Claude Code logged in). Acks { available, reason, detail }. inbound webview→backend */
  GET_READ_ALOUD_AVAILABILITY = 'GET_READ_ALOUD_AVAILABILITY',
  /** What the Claude account has chosen for reading aloud, to show beside the settings. Acks { available, voice, speed, language } (each null when not set or not known). inbound webview→backend */
  GET_READ_ALOUD_VOICE_SETTINGS = 'GET_READ_ALOUD_VOICE_SETTINGS',
  /** Installed and latest @swttch/extend-kit versions, for the voice settings section. inbound webview→backend */
  GET_EXTEND_KIT_INFO = 'GET_EXTEND_KIT_INFO',
  /** Companion startup update completed. outbound backend→webview */
  EXTEND_KIT_UPDATED = 'EXTEND_KIT_UPDATED',
  /** Installed and latest @swttch/session-manager-mcp versions, for the Dependencies section. An installed package behind the latest release starts updating on this lookup. Acks { packageName, installed, latest, updatable, updating }. inbound webview→backend */
  GET_SESSION_MCP_INFO = 'GET_SESSION_MCP_INFO',
  /** Install (or update) @swttch/session-manager-mcp globally. Only ever sent from the settings button the user confirmed. inbound webview→backend */
  INSTALL_SESSION_MCP = 'INSTALL_SESSION_MCP',
  /** Remove @swttch/session-manager-mcp from every global store that holds it. inbound webview→backend */
  UNINSTALL_SESSION_MCP = 'UNINSTALL_SESSION_MCP',
  /** Put a session under another session by hand, or take it to the top level (`{ sessionId, parentSessionId }`, parentSessionId null for the top level). Runs the session-management MCP's own `set-parent` command; needs package version 0.3.0 or later. Acks { status, error? }. inbound webview→backend */
  SET_SESSION_PARENT = 'SET_SESSION_PARENT',
  /** Archive a session, bring it back (`{ sessionId, archived: boolean }`), or forget what was chosen so that the Claude desktop app's record shows again (`{ sessionId, inherit: true }`). Runs the session-management MCP's own `set-archived` command; needs package version 0.4.0 or later. Acks { status, error? }. inbound webview→backend */
  SET_SESSION_ARCHIVED = 'SET_SESSION_ARCHIVED',
  /** An automatic update of the session-management MCP is over (at backend startup, or one a version lookup started), so the versions should be read again. outbound backend→webview */
  SESSION_MCP_UPDATED = 'SESSION_MCP_UPDATED',
  /** Read whether the user has answered the one-time "use voice input?" question, and when. Resolves to accepted without asking when the kit is already installed. inbound webview→backend */
  GET_VOICE_PROMPT = 'GET_VOICE_PROMPT',
  /** Record that the one-time voice question was shown (`{ asked: true }`) or answered (`{ accepted }`). inbound webview→backend */
  SET_VOICE_PROMPT = 'SET_VOICE_PROMPT',
  /** Read usage/quota information for all accounts. */
  GET_ALL_USAGE = 'GET_ALL_USAGE',
  /** Read the plugin/backend version info. */
  GET_VERSION = 'GET_VERSION',
  /** Detect the CLI install method + query npm for available versions (stable/latest). inbound webview→backend */
  GET_CLI_UPDATE_INFO = 'GET_CLI_UPDATE_INFO',
  /** Run the install-method-specific update command for the Claude Code CLI. inbound webview→backend */
  UPDATE_CLI = 'UPDATE_CLI',
  /** The CLI version changed since the last background update check. outbound backend→webview */
  CLI_UPDATED = 'CLI_UPDATED',
  /** Read whether Claude Code's own auto-updates are on, and what keeps them off if the toggle cannot. inbound webview→backend */
  GET_CLI_AUTO_UPDATE = 'GET_CLI_AUTO_UPDATE',
  /** Turn Claude Code's own auto-updates on or off through `env.DISABLE_AUTOUPDATER` in the user settings file (`{ enabled }`). inbound webview→backend */
  SET_CLI_AUTO_UPDATE = 'SET_CLI_AUTO_UPDATE',
  /** Read whether Claude Code is limited to essential traffic (`CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC`). inbound webview→backend */
  GET_NONESSENTIAL_TRAFFIC = 'GET_NONESSENTIAL_TRAFFIC',
  /** Limit Claude Code to essential traffic or lift the limit, in the user settings file (`{ disabled }`). inbound webview→backend */
  SET_NONESSENTIAL_TRAFFIC = 'SET_NONESSENTIAL_TRAFFIC',

  // -- Authentication --
  /** Begin the CLI login flow (produces a login URL). */
  LOGIN = 'LOGIN',
  /** Submit the OAuth code pasted back by the user. */
  SUBMIT_LOGIN_CODE = 'SUBMIT_LOGIN_CODE',
  /** Give a project its own Claude account: the user approves in the browser and the backend keeps the long-lived token it receives (`{ workingDir, name }`). Its login URL arrives as LOGIN_URL_AVAILABLE. inbound webview→backend */
  CREATE_PROJECT_ACCOUNT = 'CREATE_PROJECT_ACCOUNT',
  /** Take a project's own Claude account away so it follows the global login again (`{ workingDir }`). inbound webview→backend */
  DELETE_PROJECT_ACCOUNT = 'DELETE_PROJECT_ACCOUNT',
  /** Stop the CREATE_PROJECT_ACCOUNT sign-in this connection has waiting, because the user closed its window. inbound webview→backend */
  CANCEL_PROJECT_ACCOUNT = 'CANCEL_PROJECT_ACCOUNT',
  /** Which part of a CREATE_PROJECT_ACCOUNT the backend is waiting on now: `verify` (the browser signing in as the chosen account) or `approve` (the project's token) (`{ requestId, step }`). outbound backend→webview */
  PROJECT_ACCOUNT_STEP = 'PROJECT_ACCOUNT_STEP',

  // -- Diff review (request side) --
  /** Open a proposed diff in the IDE diff viewer. */
  OPEN_DIFF = 'OPEN_DIFF',
  /** Accept a proposed diff (write changes to disk). */
  APPLY_DIFF = 'APPLY_DIFF',
  /** Reject a proposed diff (discard changes). */
  REJECT_DIFF = 'REJECT_DIFF',
  /**
   * Close the review diff opened for a permission request, whichever way the
   * user answered. Distinct from REJECT_DIFF: that one discards a change, this
   * one only dismisses the preview of a question already answered.
   */
  CLOSE_DIFF = 'CLOSE_DIFF',
  /**
   * inbound webview→backend: fetch the stored preview for a pending permission
   * request, so the webview can draw the review diff itself.
   *
   * The IDE reads the same preview through OPEN_DIFF; this is the door for
   * hosts that have no IDE diff to open, where the review would otherwise be
   * unavailable entirely.
   */
  GET_DIFF_PREVIEW = 'GET_DIFF_PREVIEW',
  /**
   * Node→Kotlin: open our own diff page in an editor tab, for a review the IDE's
   * viewer is not drawing (the `diffSurface` setting names the built-in one).
   *
   * Distinct from OPEN_DIFF, which hands the change to the IDE's diff viewer and
   * gets an answer back through its own controls. This one only opens a tab
   * pointed at a WebView route; the page inside fetches the change itself with
   * GET_DIFF_PREVIEW and answers with RESOLVE_DIFF, exactly as it does in a
   * browser.
   */
  OPEN_DIFF_TAB = 'OPEN_DIFF_TAB',
  /**
   * Node→Kotlin: close the editor tab opened by OPEN_DIFF_TAB, once the request
   * it was reviewing has been answered — from that page or anywhere else.
   *
   * Distinct from CLOSE_DIFF, which dismisses the IDE viewer's preview.
   */
  CLOSE_DIFF_TAB = 'CLOSE_DIFF_TAB',
  /**
   * Node↔Kotlin: the IDE reporting which hunks of a pending edit the user kept,
   * so the backend can amend the tool call to just that subset (#109). Sent
   * from the diff viewer's own controls; an empty selection means a refusal.
   *
   * The webview's own review diff answers through the same message.
   */
  RESOLVE_DIFF = 'RESOLVE_DIFF',
  /**
   * outbound backend→webview: a pending permission request was answered
   * elsewhere (the IDE's diff review), so the chat prompt for it should close
   * instead of asking a question that is already settled.
   */
  PERMISSION_RESOLVED = 'PERMISSION_RESOLVED',
  /**
   * inbound webview→backend: the person's answer to an MCP server's input request, as
   * {controlRequestId, action, content?}. `action` is an ElicitationAction; `content` goes with `accept` of a form (#810).
   */
  ELICITATION_RESPONSE = 'ELICITATION_RESPONSE',
  /**
   * Kotlin→Node: a file was saved in the IDE. Sent for every save; the backend
   * decides whether it matters by checking it against the files currently under
   * review.
   *
   * The IDE is the only host that can see a save as it happens, which is why
   * this comes from Kotlin rather than a watcher of ours (#359).
   */
  FILE_SAVED = 'FILE_SAVED',
  /**
   * outbound backend→webview: the file a pending review is about has changed on
   * disk since the review was built, so the proposal is now stated against
   * content that no longer exists.
   *
   * Approving as-is would write the stale snapshot over whatever landed in the
   * meantime, which is the data loss in #359. The review surface shows this and
   * offers to rebuild against the current file.
   *
   * Sent to BOTH surfaces, because either may be the one drawing the review:
   * broadcast to every webview connection, and handed to the bridge for a host
   * drawing its own diff. Each ignores what is not theirs — the payload names
   * the tool_use_id it belongs to.
   */
  REVIEW_BASE_CHANGED = 'REVIEW_BASE_CHANGED',
  /**
   * inbound webview→backend: rebuild a pending review against the file as it is
   * on disk right now, keeping the reviewer's decisions.
   *
   * The answer carries a fresh preview, so the surface redraws from current
   * content and an approval afterwards is stated against what is really there.
   */
  REFRESH_DIFF_PREVIEW = 'REFRESH_DIFF_PREVIEW',
  /**
   * Node→Kotlin: redraw the IDE's own diff for a review that has been rebuilt
   * against the current file.
   *
   * Carries the rebuilt change rather than only an id, because the IDE's viewer
   * is opened with contents — it has no store of its own to re-read. The
   * webview's equivalent is REFRESH_DIFF_PREVIEW, which it asks for itself; the
   * IDE is told, because the button that asked lives on its side (#359).
   */
  REDRAW_REVIEW = 'REDRAW_REVIEW',

  // -- Editor / file / project navigation --
  /** Open a file in an IDE editor tab. */
  OPEN_FILE = 'OPEN_FILE',
  /**
   * Hand a file to the system's default app for its type, even when the IDE has an
   * editor for it. Inbound webview→backend; the backend sends the same type on to
   * the IDE (Node→Kotlin) in JetBrains mode, or opens it itself in a browser.
   */
  OPEN_FILE_WITH_SYSTEM_APP = 'OPEN_FILE_WITH_SYSTEM_APP',
  /**
   * Ask which browser the operating system opens a web address in ("Google Chrome").
   * Inbound webview→backend; ACKed with `{ name: string | null }`.
   */
  GET_DEFAULT_BROWSER = 'GET_DEFAULT_BROWSER',
  /**
   * Ask where a page in a file on this machine is served as a web page of its own, for the Browser pane
   * (`{ path, workingDir?, inject? }`). Inbound webview→backend; ACKed with `{ port, pathname, root }` or `{ error }`.
   */
  GET_PAGE_URL = 'GET_PAGE_URL',
  /**
   * Ask for the icon of a web page (`{ url }`), for a Browser pane tab. Inbound webview→backend; ACKed with
   * `{ icon: string | null }`, a data URL.
   */
  GET_FAVICON = 'GET_FAVICON',
  /**
   * Save a picture the webview made, `{ suggestedName, base64 }`, where the person chooses (the host's own save dialog).
   * Inbound webview→backend; ACKed with `{ path }` (null when cancelled) or `{ error }`.
   */
  SAVE_IMAGE = 'SAVE_IMAGE',
  /**
   * Save a page the webview made (a visual as a file of its own), `{ suggestedName, base64 }`, as SAVE_IMAGE does a
   * picture. Inbound webview→backend; ACKed with `{ path }` (null when cancelled) or `{ error }`.
   */
  SAVE_HTML = 'SAVE_HTML',
  /**
   * Save a file Claude sent where the person chooses (the host's own save dialog), `{ path, suggestedName }`. The backend
   * copies the file itself, so no bytes travel through the webview.
   * Inbound webview→backend; ACKed with `{ path }` (null when cancelled) or `{ error }`.
   */
  SAVE_SENT_FILE = 'SAVE_SENT_FILE',
  /**
   * How much of a file being saved by SAVE_SENT_FILE is written, `{ path, loaded, size }`, sent now and then while the copy
   * runs, so the file card can fill its background as the save goes. `path` is the file's own path, as the request named it.
   * Outbound backend→webview.
   */
  SAVE_SENT_FILE_PROGRESS = 'SAVE_SENT_FILE_PROGRESS',
  /**
   * Save several files Claude sent into one folder the person already chose, `{ files: [{ path, name }], folder }`. A name
   * already taken in the folder gets a number after it; nothing is written over. Progress goes out per file as
   * SAVE_SENT_FILE_PROGRESS.
   * Inbound webview→backend; ACKed with `{ saved: [{ path, savedPath }], failed: [path] }` or `{ error }`.
   */
  SAVE_SENT_FILES = 'SAVE_SENT_FILES',
  /**
   * Save the front log file the webview has just sent up with UPLOAD_FILE_CHUNK where the person chooses (the host's own
   * save dialog), `{ path, suggestedName }`. The uploaded copy is removed whatever the answer.
   * Inbound webview->backend; ACKed with `{ path }` (null when cancelled) or `{ error }`.
   */
  SAVE_FRONTEND_LOG = 'SAVE_FRONTEND_LOG',
  /**
   * Show a file in the system's file manager with the file selected. Inbound
   * webview→backend, then sent on to the IDE (Node→Kotlin) in JetBrains mode, or
   * done by the backend itself in a browser.
   */
  REVEAL_FILE = 'REVEAL_FILE',
  /** Open a tab of its own, whatever is open already (`{ path?, workingDir? }`; no path is a new conversation). inbound webview→backend, Node→Kotlin */
  NEW_TAB = 'NEW_TAB',
  /** Open the page at `path` (`{ path, workingDir? }`), or go to the tab that is already showing it. inbound webview→backend, Node→Kotlin */
  OPEN_TAB = 'OPEN_TAB',
  /** Open a terminal at the working directory. */
  OPEN_TERMINAL = 'OPEN_TERMINAL',
  /**
   * Open the IDE's embedded-browser DevTools for the chat webview, in its own
   * window. JetBrains mode only — a browser has its own DevTools, so the browser
   * bridge rejects this rather than pretending to honour it.
   *
   * Reachable ONLY from the settings screen. The plugin deliberately binds no
   * key to it: F12 used to, which meant the chat swallowed the IDE's own F12
   * shortcuts (Alt+F12 opens the Terminal tool window in WebStorm) with no way
   * to turn it off — issue #333.
   */
  OPEN_DEV_TOOLS = 'OPEN_DEV_TOOLS',
  /**
   * webview→backend and Node→Kotlin: ask whether the IDE can open those DevTools
   * without harm. Answered with `{ available }`: false where opening them would
   * suspend every embedded browser in the IDE until it restarts (#690).
   */
  GET_DEV_TOOLS_AVAILABLE = 'GET_DEV_TOOLS_AVAILABLE',
  /**
   * webview→backend and Node→Kotlin: read the IDE keymap's shortcut for "Generate
   * Commit Message". Answered with a CommitMessageShortcut (#763).
   */
  GET_COMMIT_MESSAGE_SHORTCUT = 'GET_COMMIT_MESSAGE_SHORTCUT',
  /**
   * webview→backend and Node→Kotlin: set that shortcut in the IDE keymap, or remove
   * it with null. Answered with the resulting CommitMessageShortcut (#763).
   */
  SET_COMMIT_MESSAGE_SHORTCUT = 'SET_COMMIT_MESSAGE_SHORTCUT',
  /** Open a URL in the external browser. */
  OPEN_URL = 'OPEN_URL',
  /** Open the native folder-picker dialog. */
  OPEN_FOLDER_DIALOG = 'OPEN_FOLDER_DIALOG',
  /** List files under the project for autocomplete/mentions. */
  LIST_PROJECT_FILES = 'LIST_PROJECT_FILES',
  /** Native multi-file picker. */
  PICK_FILES = 'PICK_FILES',
  /** One chunk of a file the webview uploads because the browser cannot expose its disk path; the last chunk's ACK carries the saved absolute path. With `directory: true` it makes an empty folder instead. */
  UPLOAD_FILE_CHUNK = 'UPLOAD_FILE_CHUNK',
  /** Ask what an attachment card can show of a file: its first lines, the picture, or a video's bytes. Answered with kind 'none' when the icon is all there is. */
  GET_FILE_PREVIEW = 'GET_FILE_PREVIEW',
  /** Ask for one piece of a file the preview pane shows next to the chat (a page, a picture, a PDF or a video), starting at an offset. Answered with base64 bytes and the whole size, or with a reason the file cannot be shown. */
  GET_FILE_CONTENT = 'GET_FILE_CONTENT',
  /** Ask for one piece of any file, as {path, offset}, so the chat can save it to disk (the download button on a file Claude sent). Answered with base64 bytes and the whole size, or with the reason it cannot be read. A file Claude sent is read from the copy kept when it was sent once the original is gone. inbound webview→backend */
  GET_FILE_BYTES = 'GET_FILE_BYTES',
  /** Ask what the kit's `swttch-ext` command can do on this machine, as {workingDir?}. Answered with {status, installed, capabilities, version}; installed is false when the kit is missing or has no such command, and the capabilities then are empty. The chat offers only the artifact menu items the capabilities name. inbound webview→backend */
  GET_EXT_CAPABILITIES = 'GET_EXT_CAPABILITIES',
  /** Run one `swttch-ext api` call, as {service, call, params, yes?, workingDir?}: renaming, pinning or deleting an artifact. Answered with the kit's own {ok:true, data} or {ok:false, error:{code, message, status?, hint?}}; the codes extend_kit_missing and extend_kit_too_old say the kit cannot do it. inbound webview→backend */
  RUN_EXT_API = 'RUN_EXT_API',
  /** Ask what a web page looks like on a card, as {url}: its title, its site and a picture that stands for it (the page's own preview image). Answered with those, or with only what could be read; never an error for a page that cannot be reached. inbound webview→backend */
  GET_LINK_PREVIEW = 'GET_LINK_PREVIEW',
  /** Ask for the icon the operating system draws for a file extension. Answered with a base64 PNG, or with nothing where the system cannot be asked. */
  GET_FILE_ICON = 'GET_FILE_ICON',
  /** Native save dialog; writes the given contents to the chosen path. Node↔Kotlin */
  SAVE_FILE = 'SAVE_FILE',
  /** List recent/known projects. */
  GET_PROJECTS = 'GET_PROJECTS',
  /**
   * Pin or unpin one project so it sorts to the top of the picker.
   * inbound webview→backend; the updated path list comes back on the ACK.
   */
  SET_PROJECT_FAVORITE = 'SET_PROJECT_FAVORITE',
  /**
   * Delete a project's session records under ~/.claude/projects, including one
   * whose working directory no longer exists on disk. inbound webview→backend.
   */
  DELETE_PROJECT = 'DELETE_PROJECT',
  /**
   * Set (or clear) a project's display alias and/or description, never
   * touching the real folder or ~/.claude/projects. inbound webview→backend;
   * the updated overlay comes back on the ACK.
   */
  SET_PROJECT_META = 'SET_PROJECT_META',
  /** Read the current working directory the backend resolved. */
  GET_WORKING_DIR = 'GET_WORKING_DIR',
  /** Ask whether a working directory is still on disk (inbound webview→backend; answered with WORKING_DIR_STATUS). */
  GET_WORKING_DIR_STATUS = 'GET_WORKING_DIR_STATUS',
  /** Resolve the IDE project root containing the working directory. */
  GET_IDE_ROOT = 'GET_IDE_ROOT',
  /** Resolve the on-disk output path of a background task. */
  FIND_BG_TASK_OUTPUT_PATH = 'FIND_BG_TASK_OUTPUT_PATH',

  // -- Backend / process control --
  /** Restart the Node.js backend process. */
  RESTART_BACKEND = 'RESTART_BACKEND',

  // -- Terminal / CLI & node path detection --
  /** List terminal emulators available on the host. */
  GET_AVAILABLE_TERMINALS = 'GET_AVAILABLE_TERMINALS',
  /** inbound webview→backend: list code editors available on the host (for the "open files with" setting). */
  GET_AVAILABLE_EDITORS = 'GET_AVAILABLE_EDITORS',
  /** Detect the path to the `claude` CLI binary. */
  GET_DETECTED_CLI_PATH = 'GET_DETECTED_CLI_PATH',
  /** Detect the path to the `node` binary. */
  GET_DETECTED_NODE_PATH = 'GET_DETECTED_NODE_PATH',

  // -- Context window --
  /** Ask for the `/context` report of a saved session, run as a one-shot CLI that writes nothing to the session file. Carries the context window size before the session has had a reply. inbound webview→backend */
  GET_CONTEXT_USAGE = 'GET_CONTEXT_USAGE',

  // -- MCP server management --
  /** List all MCP servers with status, scope, and config. inbound webview→backend */
  GET_MCP_SERVERS = 'GET_MCP_SERVERS',
  /** Reconnect (restart) a named MCP server. inbound webview→backend */
  RECONNECT_MCP_SERVER = 'RECONNECT_MCP_SERVER',
  /** Trigger the OAuth/auth flow for a named MCP server. inbound webview→backend */
  AUTHENTICATE_MCP_SERVER = 'AUTHENTICATE_MCP_SERVER',
  /** Clear saved authentication for a named MCP server. inbound webview→backend */
  CLEAR_MCP_SERVER_AUTH = 'CLEAR_MCP_SERVER_AUTH',
  /** Enable or disable a named MCP server (edits disabledMcpServers in config). inbound webview→backend */
  SET_MCP_SERVER_ENABLED = 'SET_MCP_SERVER_ENABLED',
  /** Submit a manual OAuth callback URL after a failed redirect. inbound webview→backend */
  SUBMIT_MCP_OAUTH_CALLBACK_URL = 'SUBMIT_MCP_OAUTH_CALLBACK_URL',
  /** Add a new MCP server via `claude mcp add-json`. inbound webview→backend */
  ADD_MCP_SERVER = 'ADD_MCP_SERVER',
  /** Remove a named MCP server via `claude mcp remove`. inbound webview→backend */
  REMOVE_MCP_SERVER = 'REMOVE_MCP_SERVER',
  /** Search the official MCP registry for installable servers. inbound webview→backend */
  SEARCH_MCP_REGISTRY = 'SEARCH_MCP_REGISTRY',
  /** Fetch the tool list of one MCP server by connecting to it (MCP tools/list). inbound webview→backend */
  GET_MCP_SERVER_TOOLS = 'GET_MCP_SERVER_TOOLS',

  // -- Other live Claude sessions (the `@@` composer panel) --
  /**
   * List the Claude sessions running on this machine right now, via the official
   * `claude agents --json`, each paired with the session-list row that names it.
   * inbound webview→backend
   */
  GET_ACTIVE_SESSIONS = 'GET_ACTIVE_SESSIONS',

  /**
   * What every non-idle session is doing right now, so a session list can mark
   * its rows (issue #449). Answered with `{ activity: SessionActivityMap }`,
   * and pushed again as SESSION_ACTIVITY_CHANGED whenever any of it moves.
   * inbound webview→backend
   */
  GET_SESSION_ACTIVITY = 'GET_SESSION_ACTIVITY',
  /**
   * Which backend holds this session's CLI and what it is doing: `{ holder: { activity, workingDir, ownerPid } | null }`
   * (null when no other backend holds it). The take-over bar reads it to word its confirmation.
   * inbound webview→backend
   */
  GET_SESSION_HOLDER = 'GET_SESSION_HOLDER',
  /**
   * Take a session's CLI over from the backend that holds it: that backend stops its CLI, and this one starts its own.
   * `{ sessionId, mode: 'now' | 'afterTurn' }`: `now` interrupts a turn in flight first, `afterTurn` waits for it to end.
   * Answered once the CLI here is running (or with the reason it could not be taken). inbound webview→backend
   */
  TAKE_OVER_SESSION = 'TAKE_OVER_SESSION',
  /**
   * Stop waiting in a TAKE_OVER_SESSION of mode `afterTurn`. `{ sessionId }`. inbound webview→backend
   */
  CANCEL_TAKE_OVER_SESSION = 'CANCEL_TAKE_OVER_SESSION',
  /**
   * The user has now looked at this session, so a finished turn stops counting
   * as unread. Each host sends it under the condition it already uses for its
   * own unread badge: a browser tab becoming visible, a JetBrains editor tab
   * becoming the selected one. inbound webview→backend
   */
  MARK_SESSION_READ = 'MARK_SESSION_READ',
  /**
   * What the chat screen showing this session is doing right now, as
   * `{ sessionId, activity }` where activity is `running`, `awaiting` or `idle`.
   *
   * The screen reports rather than the backend guessing, because the screen is
   * where the answer already exists: `running` is the exact condition the
   * streaming animation is drawn under, and `awaiting` is the exact condition a
   * panel is asking the user to answer something. The backend used to derive its
   * own copy from "we just wrote to stdin", which is blind to every turn the CLI
   * starts by itself — a background task finishing, a Stop hook, a peer message.
   * The animation resumed and the session list did not (issue #456).
   *
   * `done` never arrives here: whether a finished turn is still unread is not
   * something a chat screen knows about itself. inbound webview→backend
   */
  REPORT_SESSION_ACTIVITY = 'REPORT_SESSION_ACTIVITY',
  /**
   * A chat screen saying whether it is showing: `{ visible: boolean }`. Sent when the screen
   * becomes hidden (another editor tab in front, a collapsed tool window) and when it shows
   * again. The backend stops the CLI of a session whose every screen has been hidden for a
   * minute, once the last turn is over and nothing waits on a person. inbound webview→backend
   */
  REPORT_PANEL_VISIBILITY = 'REPORT_PANEL_VISIBILITY',

  // -- Plugin updates --
  /** Check for available plugin updates. */
  GET_PLUGIN_UPDATES = 'GET_PLUGIN_UPDATES',
  /** Trigger a plugin update. */
  UPDATE_PLUGIN = 'UPDATE_PLUGIN',

  // -- Remote-control tunnel (cloudflared) --
  /** Start the remote-control tunnel. */
  TUNNEL_START = 'TUNNEL_START',
  /** Stop the remote-control tunnel. */
  TUNNEL_STOP = 'TUNNEL_STOP',
  /** Read the current tunnel status. */
  GET_TUNNEL_STATUS = 'GET_TUNNEL_STATUS',
  /** Read whether tunnel prerequisites (cloudflared, etc.) are satisfied. With { version: true } the ack also carries cloudflaredVersion, for the Dependencies list. */
  GET_TUNNEL_PREREQS = 'GET_TUNNEL_PREREQS',
  /** Install the cloudflared binary. */
  INSTALL_CLOUDFLARED = 'INSTALL_CLOUDFLARED',
  /**
   * inbound webview→backend. Issue a fresh single-use, short-lived pairing code
   * for the running tunnel and return the QR pairing URL
   * (`https://<sub>.trycloudflare.com/?pair=<code>`). Carries only the code —
   * never the auth token. Re-callable to rotate an expired code.
   */
  ISSUE_TUNNEL_PAIRING = 'ISSUE_TUNNEL_PAIRING',
  /**
   * inbound webview→backend. Issue a fresh single-use pairing code for opening
   * the current session in the SYSTEM BROWSER (a separate storage partition from
   * JCEF, so it cannot reuse the JCEF token). Returns { code }; the webview builds
   * the localhost `?pair=` URL itself. Carries only the code — never the auth
   * token. Unlike ISSUE_TUNNEL_PAIRING this does NOT require a running tunnel.
   */
  ISSUE_LOCAL_PAIRING = 'ISSUE_LOCAL_PAIRING',

  // -- Sleep guard (keep-awake) --
  /** Enable the system sleep guard. */
  SLEEP_GUARD_ENABLE = 'SLEEP_GUARD_ENABLE',
  /** Disable the system sleep guard. */
  SLEEP_GUARD_DISABLE = 'SLEEP_GUARD_DISABLE',

  // -- System sounds --
  /** List available system notification sounds. */
  LIST_SYSTEM_SOUNDS = 'LIST_SYSTEM_SOUNDS',
  /** Play one named system sound, carrying { soundId }. Used for the settings preview, where the point is to hear the sound the user is pointing at right now. inbound webview->backend */
  PLAY_SYSTEM_SOUND = 'PLAY_SYSTEM_SOUND',
  /** Play the notification sound, carrying { workingDir? } and NO sound name. The backend reads the `notificationSound` plugin setting when the request arrives, so every screen rings whatever is saved at that moment instead of whatever it happened to read when it mounted. inbound webview->backend */
  PLAY_NOTIFICATION_SOUND = 'PLAY_NOTIFICATION_SOUND',

  // -- Host-native desktop notifications --
  /** Ask the host (IDE) to raise a native desktop notification, carrying { title, body, workingDir?, panelId? }. inbound webview→backend */
  SHOW_NOTIFICATION = 'SHOW_NOTIFICATION',
  /** Tell the IDE that a desktop notification's banner was clicked, carrying { panelId? }, so it raises that window and reveals that session. Node→Kotlin */
  FOCUS_SESSION = 'FOCUS_SESSION',
  /** Ask whether the OS keeps our banners on screen: replies { persistence: 'persistent' | 'transient' | 'unknown' }. inbound webview→backend */
  GET_BANNER_PERSISTENCE = 'GET_BANNER_PERSISTENCE',
  /** Open the OS settings page where the banner-persistence switch lives. inbound webview→backend */
  OPEN_NOTIFICATION_SETTINGS = 'OPEN_NOTIFICATION_SETTINGS',

  // -- Native drag & drop --
  /** Flush buffered native-drop entries for the active drag. */
  NATIVE_DROP_FLUSH = 'NATIVE_DROP_FLUSH',
  /** CEF saw a file drag ENTER the panel, carrying { panelId, viewId, entries } (viewId names which view of a split tab). Buffered rather than attached, because the pointer is still holding the file and may leave again; the page's flush is what releases it. Kotlin→Node */
  NATIVE_DROP = 'NATIVE_DROP',
  /** A file drop already LANDED, at the Swing or IDE layer rather than in the page, carrying { panelId, viewId, entries }. Attached immediately: on Windows the page never receives a drop event, so there is no flush coming to release a buffer. Kotlin→Node */
  NATIVE_DROP_DELIVER = 'NATIVE_DROP_DELIVER',
  /** A drop landed at the Swing layer carrying data the IDE could not turn into files, carrying { panelId, viewId }. Kotlin→Node. The backend relays it with no payload to that panel's webview (outbound backend→webview), which tells the person instead of leaving the drop silent. */
  NATIVE_DROP_FAILED = 'NATIVE_DROP_FAILED',

  // -- Panel focus routing --
  /** The webview reports its IDE panel (JCEF tab) gained window focus, carrying { panelId }, so the backend routes panel-scoped pushes (editor-context / ide-selection) to only the last-focused panel instead of every open Claude panel. inbound webview→backend */
  PANEL_FOCUSED = 'PANEL_FOCUSED',

  // -- Session assets --
  /** Ask for the index of every image the USER attached in one session, as {workingDir, sessionId}. The reply carries coordinates and metadata only, never the base64: a heavy session holds ~20MB of it, and the viewer needs one image at a time. inbound webview→backend */
  GET_SESSION_ASSETS = 'GET_SESSION_ASSETS',
  /** Ask for one attached image's bytes by its coordinate, as {workingDir, sessionId, entryUuid, blockIndex}. The reply is the block's own `source` object, passed through unedited. inbound webview→backend */
  GET_SESSION_ASSET_DATA = 'GET_SESSION_ASSET_DATA',
  /** Ask for the index of everything the session made or was handed back, as {workingDir, sessionId}: pictures tools returned, files sent with SendUserFile and published Artifact pages. The reply carries coordinates and metadata only, never the base64. inbound webview→backend */
  GET_SESSION_OUTPUTS = 'GET_SESSION_OUTPUTS',
  /** Ask for one tool-returned picture's bytes by its coordinate, as {workingDir, sessionId, entryUuid, blockIndex, partIndex}. The reply is the image block's own `source` object, passed through unedited. inbound webview→backend */
  GET_SESSION_OUTPUT_DATA = 'GET_SESSION_OUTPUT_DATA',

  // -- Session sends --
  /** Ask for the index of every send the USER typed in one session, as {workingDir, sessionId}. The reply carries one row per send — uuid, timestamp and a truncated preview — so the send index can draw a tick for the whole session while the transcript itself is still paged. Never carries the entries: a prompt drags whatever was pasted into it, up to 21MB of base64 in the worst session measured here. inbound webview→backend */
  GET_SESSION_SENDS = 'GET_SESSION_SENDS',
  /**
   * Read a session's composer draft (`{ sessionId, have }`; `have` names the pictures the asker holds already).
   * Resolves to `{ status, draft, editedAt, blobs }`, with `draft` null when there is none. inbound webview→backend
   */
  GET_COMPOSER_DRAFT = 'GET_COMPOSER_DRAFT',
  /**
   * Keep a session's composer draft (`{ workingDir, sessionId, draft, blobs }`). The backend stamps it with the time
   * it received it and resolves to `{ status, editedAt }`. inbound webview→backend
   */
  SAVE_COMPOSER_DRAFT = 'SAVE_COMPOSER_DRAFT',
  /**
   * The chat view to show a session in (`{ sessionId, workingDir }`). A session shown for the first time keeps the
   * default in effect then. inbound webview→backend
   */
  GET_SESSION_VIEW = 'GET_SESSION_VIEW',
  /** Keep the chat view a screen switched a session to (`{ sessionId, viewMode }`). Changes no setting. inbound webview→backend */
  SAVE_SESSION_VIEW = 'SAVE_SESSION_VIEW',
  /**
   * The chat screen the user is on (`{ sessionId, workingDir }`, `sessionId` null for a chat not started yet), sent
   * whenever it gains focus. A change of the default view releases that screen's own view. Not answered.
   * inbound webview→backend
   */
  SET_CURRENT_CHAT = 'SET_CURRENT_CHAT',
  /**
   * A session's own chat view was dropped, so it is shown in the default again (`{ sessionId }`). With `sessionId`
   * null it is for the one screen holding a chat not started yet: its waiting pick is dropped. outbound backend→webview
   */
  SESSION_VIEW_DELETED = 'SESSION_VIEW_DELETED',
  /** Another window kept a new composer draft (`{ sessionId, draft, editedAt }`, without picture bytes). outbound backend→webview */
  COMPOSER_DRAFT_CHANGED = 'COMPOSER_DRAFT_CHANGED',
  /** Ask for the newest entries of one session without opening it, as {workingDir, sessionId, limit?}. The reply carries {messages}, the entries exactly as the session's record holds them, so the card of a session another session started can say what that session is doing or did last. It does not subscribe this connection to the session and does not mark it as spawned. inbound webview→backend */
  GET_SESSION_TAIL = 'GET_SESSION_TAIL',
  /** Ask for the title of the Claude Desktop session that started this one, as {sessionId} (the CLI session id). The reply is {title} when Desktop's own session files name a starter with a title, and carries no title otherwise. The first message of a session another session started shows it in the line over its Task and Context cards. inbound webview→backend */
  GET_SESSION_PARENT_TITLE = 'GET_SESSION_PARENT_TITLE',
  /** Ask what Claude Desktop's own file says about a session named by its Desktop id, as {desktopSessionId} (`local_…`). The reply is {session: {title?, cliSessionId?, cwd?, isArchived?, lastActivityAt?}}, with no `session` when there is no such file. The chat text that links to a session and the card for a message sent to one use it to name the session and to open it. inbound webview→backend */
  GET_DESKTOP_SESSION = 'GET_DESKTOP_SESSION',

  // -- Session search --
  /** Search one session's whole history for a piece of text, as {workingDir, sessionId, query}. The reply lists, newest entry first, which entries contain the text and how many times each does — {uuid, count} rows and a total, never the entries. The find bar uses it so that looking for something does not mean loading the whole transcript: the count is known at once, and the transcript is only loaded back as far as the match the person moves to (LOAD_MESSAGES_AROUND). inbound webview→backend */
  SEARCH_SESSION = 'SEARCH_SESSION',

  // -- Assets telemetry --
  /** The webview reports something that happened on the Assets surfaces, as {kind, ...}. Purely a measurement signal: everything it describes (a gate shown, an invitation followed, the screen opened) happens in the webview and reaches the backend no other way. The kind — and, for a screen open, the entry point — become part of the EVENT NAME rather than properties, because Rybbit counts unique users per event name but not per custom property, and a conversion rate needs people. Never carries text the user typed. inbound webview→backend */
  ASSET_ACTIVITY = 'ASSET_ACTIVITY',

  // -- Prompt library --
  /** Ask for the saved prompts of one scope, as {scope, workingDir}. `scope` is 'global' (rows with no cwd) or 'project' (rows whose cwd is {workingDir}). The reply carries {scope, prompts, orderByCategory}: the prompts in the library's own ("All") order, each with its uuid as `id` and its category uuids as `categories`, and `orderByCategory` mapping a category uuid to the uuids of this scope's prompts in that category's own order. inbound webview→backend */
  GET_PROMPTS = 'GET_PROMPTS',
  /** Create one saved prompt, as {scope, workingDir, name, content}. The backend assigns the id and timestamps and replies with the created entry. inbound webview→backend */
  CREATE_PROMPT = 'CREATE_PROMPT',
  /** Edit one saved prompt, as {scope, workingDir, id, name, content}. inbound webview→backend */
  UPDATE_PROMPT = 'UPDATE_PROMPT',
  /** Remove one saved prompt, as {scope, workingDir, id}. inbound webview→backend */
  DELETE_PROMPT = 'DELETE_PROMPT',
  /** Write the chosen saved prompts to a file the user picks, as {scope, workingDir, ids}. Empty `ids` means every prompt of that scope. The reply carries {path} or {path: null} when the save dialog was cancelled. inbound webview→backend */
  EXPORT_PROMPTS = 'EXPORT_PROMPTS',
  /** Read a prompt file the user picks and answer with a preview of what importing it would do, as {scope, workingDir}. The reply carries {items, newCount, updateCount} or {error}. Accepts our own export file, our on-disk store, and another tool's id-keyed store. inbound webview→backend */
  PREVIEW_PROMPT_IMPORT = 'PREVIEW_PROMPT_IMPORT',
  /** Apply a previewed import, as {scope, workingDir, prompts, strategy}. `strategy` is 'skip' | 'overwrite' | 'duplicate' and decides what happens to an id already stored. inbound webview→backend */
  IMPORT_PROMPTS = 'IMPORT_PROMPTS',
  /** Ask for every prompt category that exists, as {workingDir}. The reply carries {categories}: the stored name list folded together with any name still only written on a prompt. inbound webview→backend */
  GET_PROMPT_CATEGORIES = 'GET_PROMPT_CATEGORIES',
  /** Add a category with no prompts in it yet, as {workingDir, name}. The reply carries the full list. inbound webview→backend */
  CREATE_PROMPT_CATEGORY = 'CREATE_PROMPT_CATEGORY',
  /** Rename a category everywhere it appears, as {workingDir, from, to}. Every prompt of both scopes that carries the old name is rewritten. inbound webview→backend */
  RENAME_PROMPT_CATEGORY = 'RENAME_PROMPT_CATEGORY',
  /** Remove a category, as {workingDir, name}. Its prompts are kept and fall back to uncategorised. inbound webview→backend */
  DELETE_PROMPT_CATEGORY = 'DELETE_PROMPT_CATEGORY',
  /** Save a new order for the prompts of one scope, as {scope, workingDir, ids, categoryId?}. `ids` are prompt uuids, top first. Without `categoryId` the order is the library's own ("All") order; with it, only that category's own order changes. Prompts the list leaves out keep their relative places below the named ones. The reply carries {scope}. inbound webview→backend */
  REORDER_PROMPTS = 'REORDER_PROMPTS',
  /** Save a new order for the category column, as {ids}, category uuids top first. The "All" row is part of the column: the string '__all__' stands for it at the place it should sit, and the categories above it are stored with negative priorities and the ones below with positive ones. Without it "All" stays on top. Categories the list leaves out keep their relative places below the named ones. The reply carries the full {categories} list in the new order. inbound webview→backend */
  REORDER_PROMPT_CATEGORIES = 'REORDER_PROMPT_CATEGORIES',

  // -- Attachments --
  /** The webview reports that the user attached an image, carrying { source, mimeType, size }. Purely a telemetry signal: the image itself still travels inline with SEND_MESSAGE, so the backend does nothing but record it. All three attach paths (button / paste / drop) are handled in the webview and never reach the backend otherwise, which is why attaching was invisible to telemetry until this. Never carries the file NAME. inbound webview→backend */
  IMAGE_ATTACHED = 'IMAGE_ATTACHED',

  // -- Client diagnostics --
  /** Report client (webview) environment info to the backend. */
  CLIENT_INFO = 'CLIENT_INFO',
  /** Report a client-side (webview) error to the backend. */
  CLIENT_ERROR = 'CLIENT_ERROR',

  // ───────────────────────────────────────────────────────────────────────
  // Outbound — backend → webview (push events & request acknowledgements)
  // ───────────────────────────────────────────────────────────────────────

  // -- Protocol envelopes --
  /** Successful response to a request, matched by `requestId`. */
  ACK = 'ACK',
  /** Error response to a request, matched by `requestId`. */
  ERROR = 'ERROR',
  /** Backend announces it is ready to accept requests. */
  BRIDGE_READY = 'BRIDGE_READY',
  /**
   * Periodic "the backend is still here" beat, sent to every connection on the
   * backend's liveness tick. payload: { intervalMs: number } — how often the
   * next one is due, so a client sizes its own silence deadline from the
   * interval the backend is actually running rather than from a copied constant.
   *
   * Exists for the direction a WebSocket ping frame cannot serve: a browser
   * answers pings below the JavaScript API, so the page itself learns nothing
   * from them and a socket whose return path has died still reads as connected.
   * A client that has seen one of these knows the backend speaks them, and can
   * treat a long silence as a dead socket instead of waiting forever for events
   * that can no longer arrive (issue #479). outbound backend→webview
   */
  HEARTBEAT = 'HEARTBEAT',

  // -- Streaming (Claude CLI process → webview) --
  /** A streamed assistant turn has started. */
  STREAM_START = 'STREAM_START',
  /** A streamed assistant turn has ended. */
  STREAM_END = 'STREAM_END',
  /** Raw CLI stdout event envelope; the webview fans this out into the events below. */
  CLI_EVENT = 'CLI_EVENT',
  /** Session/assistant state transition (idle/streaming/waiting-permission/...). */
  STATE_CHANGE = 'STATE_CHANGE',
  /** A tool invocation began. */
  TOOL_USE = 'TOOL_USE',
  /** A tool invocation completed (with result). */
  TOOL_COMPLETE = 'TOOL_COMPLETE',
  /** Live progress of a background dynamic workflow; payload is a WorkflowTask. */
  WORKFLOW_PROGRESS = 'WORKFLOW_PROGRESS',

  // -- Diff push --
  /** A diff is available to review. */
  DIFF_AVAILABLE = 'DIFF_AVAILABLE',
  /** A diff was proposed by a tool and awaits the user's decision. */
  DIFF_PROPOSED = 'DIFF_PROPOSED',

  // -- Session push --
  /** Full session history payload in response to LOAD_SESSION. */
  SESSION_LOADED = 'SESSION_LOADED',
  /**
   * News about sessions, for every connected screen: `{ action, session?, ts }`.
   * `ts` is where the news stands among the others, from the backend's clock, and a list answer
   * (GET_SESSIONS) carries the `ts` of when its read began, so a screen can tell what the answer
   * already holds. `action` is `update` (some items of `session` changed; `session` is `sessionId`
   * and the changed items), `create` (a session came to exist; `session` is its row), `delete`, or
   * `refresh` (read the list again). A session's news goes only to the screens whose list can hold it.
   * outbound backend→webview
   */
  SESSIONS_UPDATED = 'SESSIONS_UPDATED',
  /**
   * A session was just created, carrying the row the creating tab drew for it.
   *
   * Sent by the tab that started the session so every OTHER list can show the
   * same row at the same moment. Until this existed, only the creating tab had
   * it: the row is built locally from the prompt the user just typed, and the
   * transcript the lists read does not exist for several seconds yet.
   *
   * The row travels rather than being rebuilt on each side, so the dropdown and
   * the side panel cannot describe one session differently. Relayed to other
   * connections as SESSIONS_UPDATED with action 'started'. inbound webview→backend
   */
  SESSION_STARTED = 'SESSION_STARTED',
  /**
   * What the sessions are doing, and which ones a tab has open, changed; carries
   * both whole as `{ activity: SessionActivityMap, open: string[] }` rather than
   * as deltas, so a client that missed a message still ends up correct. Sent to
   * every connection, not just a session's subscribers: a session list shows
   * rows nobody is subscribed to. outbound backend→webview
   */
  SESSION_ACTIVITY_CHANGED = 'SESSION_ACTIVITY_CHANGED',
  /** A user message was broadcast to all connections viewing the session. */
  USER_MESSAGE_BROADCAST = 'USER_MESSAGE_BROADCAST',
  /**
   * The session's backend-owned queue of held follow-up messages changed
   * (one was added, cancelled, or released to the CLI); carries the queue's
   * current contents so every connection watching the session draws the same
   * stack. outbound backend→webview
   */
  QUEUED_MESSAGES_CHANGED = 'QUEUED_MESSAGES_CHANGED',
  /** A session's scheduled-message reservations changed (created/cancelled/fired/failed); carries the session's current reservation list so clients refresh. outbound backend→webview */
  SCHEDULED_MESSAGE_UPDATED = 'SCHEDULED_MESSAGE_UPDATED',
  /** Live progress of an AUTO_RESUME reservation's pre-send quota poll; carries { sessionId, scheduleId, phase, attempt, nextCheckInMs?, error? } (phase = AutoResumeStatusPhase) so the webview can show "waiting for quota reset" / "gave up" status. outbound backend→webview */
  AUTO_RESUME_STATUS = 'AUTO_RESUME_STATUS',
  /**
   * A due reservation should be delivered NOW by this ONE tab (the engine sends
   * this to a single chosen connection, never a broadcast, so the message isn't
   * sent multiple times). The tab runs the same send path a person does. Carries
   * { id, sessionId, message, needsSessionSwitch } — when needsSessionSwitch, the
   * tab first loads sessionId before sending. The tab ACKs with
   * SCHEDULED_MESSAGE_DELIVERED once sent. outbound backend→webview (one connection)
   */
  DELIVER_SCHEDULED_MESSAGE = 'DELIVER_SCHEDULED_MESSAGE',

  // -- Error / diagnosis push --
  /** A backend service-level error occurred. */
  SERVICE_ERROR = 'SERVICE_ERROR',
  /** Failed to spawn the CLI process. */
  SPAWN_ERROR = 'SPAWN_ERROR',
  /** The CLI process exited with an error. */
  CLI_EXIT_ERROR = 'CLI_EXIT_ERROR',
  /** An answer to a permission or question card reached no CLI (the session runs under another backend, or not at all). SERVICE_ERROR payload type, outbound backend→webview; the reason is plain text for the user. */
  ANSWER_NOT_DELIVERED = 'ANSWER_NOT_DELIVERED',
  /** WSL host/path mismatch detected (Windows + WSL). */
  WSL_HOST_MISMATCH = 'WSL_HOST_MISMATCH',
  /** The project's working directory is no longer on disk, so the CLI cannot be started in it. */
  WORKING_DIR_MISSING = 'WORKING_DIR_MISSING',
  /** Whether a working directory is still on disk, in response to GET_WORKING_DIR_STATUS (outbound backend→webview; payload { workingDir, gone }). */
  WORKING_DIR_STATUS = 'WORKING_DIR_STATUS',
  /** Structured diagnosis of an authentication failure. */
  AUTH_ERROR_DIAGNOSIS = 'AUTH_ERROR_DIAGNOSIS',
  /**
   * inbound webview→backend: ask where an environment variable is assigned, so an
   * auth failure can point the user at the file that sets the credential it used.
   * Answered on ACK with locations only — never the value.
   */
  TRACE_ENV_ORIGIN = 'TRACE_ENV_ORIGIN',

  // -- IDE / editor push --
  /** The resolved IDE project root for the current working directory. */
  IDE_ROOT = 'IDE_ROOT',
  /** The IDE's current editor context (open file/selection). */
  EDITOR_CONTEXT = 'EDITOR_CONTEXT',
  /**
   * outbound backend→webview. The IDE's active editor / selection changed and is
   * pushed automatically (not via an explicit action) so the composer can show a
   * toggleable context chip. Distinct from EDITOR_CONTEXT, which inserts an
   * @mention into the input on an explicit "Add to Claude" (Alt+K) action.
   */
  IDE_SELECTION = 'IDE_SELECTION',
  /** A folder was chosen in the native folder dialog. */
  FOLDER_SELECTED = 'FOLDER_SELECTED',
  /** Resolved entries from a native file/folder drop. */
  NATIVE_DROP_ENTRIES = 'NATIVE_DROP_ENTRIES',
  /**
   * outbound backend→webview. The user picked "Rename Session..." on this tab's
   * IDE context menu, and the webview should open its own rename prompt. The IDE
   * action deliberately does no renaming itself: the platform's in-place popup is
   * a Swing balloon, and over a JCEF browser it takes neither clicks nor
   * keystrokes, so the tab's own UI has to ask instead (issue #301). Carries
   * { currentName }, the label the tab is showing: once a tab has a name of its
   * own the webview's document.title is still the conversation's, so only the
   * IDE can say what the field should open on.
   */
  TAB_RENAME_REQUESTED = 'TAB_RENAME_REQUESTED',
  /**
   * Node↔Kotlin notification, then outbound backend→webview. The user pressed
   * one of the macOS Emacs-style text keys (the Ctrl+letter bindings macOS
   * gives every native text field: Ctrl+A/B/D/E/F/H/K/L/N/O/P/T/V/Y) in this
   * tab's webview. Carries { key, shift }: the lowercase letter (see
   * EmacsTextKey) and whether Shift was held, both read by the IDE from its
   * own key event; Kotlin also sends { panelId, viewId } so the backend can
   * route it to that view only. It exists because JCEF off-screen rendering on macOS
   * reports every Ctrl+letter to the page as Ctrl+A, so a DOM keydown cannot
   * tell B from F and only the IDE side can say which letter was pressed. The
   * webview performs the caret move or the edit itself.
   */
  EMACS_TEXT_KEY_PRESSED = 'EMACS_TEXT_KEY_PRESSED',
  /**
   * Node↔Kotlin notification, then outbound backend→webview. The user pressed
   * the IDE's Undo or Redo keystroke (Cmd+Z / Cmd+Shift+Z on macOS; Ctrl+Z /
   * Ctrl+Shift+Z and Ctrl+Y elsewhere) while this tab's webview had focus.
   * Carries { command }: 'undo' or 'redo' (see EditHistoryCommand); Kotlin also
   * sends { panelId, viewId } so the backend can route it to that view only. It
   * exists because the IDE's keymap runs its own Undo/Redo action before the
   * page sees the keystroke whenever the IDE has an undoable change, so a file
   * move elsewhere in the IDE was undone instead of the text in the prompt
   * (issue #495). The IDE now claims the keystroke for the webview, and the
   * webview applies the command to the focused text field.
   */
  EDIT_HISTORY_COMMAND_REQUESTED = 'EDIT_HISTORY_COMMAND_REQUESTED',
  /**
   * Node↔Kotlin notification, then outbound backend→webview. The user pressed
   * Ctrl+Alt+I, the keystroke that cycles the chat's Transcript view (Normal,
   * Thinking, Verbose, classic), while this tab's webview had focus. Carries
   * nothing but the { panelId, viewId } Kotlin sends so the backend can route
   * it to that view only. It exists because the IDE's keymap binds Ctrl+Alt+I to its
   * own action ("Auto-Indent Lines" in an editor) and JCEF off-screen
   * rendering reports every Ctrl+letter to the page as Ctrl+A, so a DOM keydown
   * never says Ctrl+Alt+I was pressed. The IDE claims the keystroke for the
   * webview, and the webview cycles the view of the session on screen.
   */
  CYCLE_TRANSCRIPT_VIEW = 'CYCLE_TRANSCRIPT_VIEW',
  /**
   * The webview reports the name the user confirmed for this tab, carrying
   * { name }. An empty name clears the manual name, returning the tab to
   * following its conversation title. The IDE side owns the value: it is what
   * persists to disk and what labels a restored tab before any webview has
   * mounted. inbound webview→backend, then Node↔Kotlin
   */
  SET_TAB_NAME = 'SET_TAB_NAME',
  /**
   * The webview reports the text the user just selected, carrying { text,
   * workingDir }, so the host can put it into the Linux PRIMARY selection (the
   * buffer a middle click pastes from). Reported by the webview because the
   * embedded browser of IDE 2026.2 and later runs in its own process and no
   * longer fills that buffer itself; the browser bridge has nothing to do, as
   * a browser fills it on its own. Fire-and-forget: nothing is answered, and a
   * selection that cannot be placed is simply not placed. inbound
   * webview→backend, then Node↔Kotlin
   */
  SET_PRIMARY_SELECTION = 'SET_PRIMARY_SELECTION',
  /**
   * The webview asks the host for what is on the system clipboard, carrying
   * { workingDir, textOnly? }, when a paste arrived with nothing on its own
   * clipboard (#278) or to check one the browser performed (#715). The ACK carries
   * { text, image }, each null when the clipboard holds none of it, and image is
   * { mimeType, base64 }. With textOnly, sent for a plain text field (#752), only
   * the text is answered and files are not handed to the chat. Asked by the webview because on a
   * Wayland desktop the embedded browser (a separate X11 process since IDE 2025.3)
   * is not handed the clipboard of the IDE window, while the IDE process can read
   * it. The browser bridge answers with nothing: a browser reads its own
   * clipboard. inbound webview→backend, then Node↔Kotlin
   */
  GET_CLIPBOARD = 'GET_CLIPBOARD',
  /**
   * The webview asks the host for the text of the Linux PRIMARY selection, carrying
   * { workingDir }, after a middle-click paste: the reading counterpart of
   * SET_PRIMARY_SELECTION (#754). The ACK carries { text }, null where there is no
   * such buffer or it holds no text. inbound webview→backend, then Node↔Kotlin
   */
  GET_PRIMARY_SELECTION = 'GET_PRIMARY_SELECTION',
  /**
   * The webview asks the host to put text on the system clipboard, carrying
   * { text, workingDir }, when the user copies something in the chat (a copy
   * button, Ctrl+C, cut or Copy in the context menu). Asked by the webview because
   * the embedded browser (a separate X11 process on a Wayland desktop) writes a
   * clipboard of its own that the IDE window and other programs never see (#581).
   * The ACK is empty once the host placed the text and an error when it could not,
   * so a failed copy can be reported. The browser bridge has nothing to do: a
   * browser writes its own clipboard. inbound webview→backend, then Node↔Kotlin
   */
  SET_CLIPBOARD = 'SET_CLIPBOARD',
  /** The project list payload in response to GET_PROJECTS. */
  PROJECTS_LIST = 'PROJECTS_LIST',

  // -- Auth push --
  /** The login URL became available during the LOGIN flow. */
  LOGIN_URL_AVAILABLE = 'LOGIN_URL_AVAILABLE',
  /** The saved-account registry or live account changed; clients should refetch GET_ACCOUNT and GET_ACCOUNTS. outbound backend→webview */
  ACCOUNTS_CHANGED = 'ACCOUNTS_CHANGED',

  // -- Tunnel push --
  /** Tunnel status changed. */
  TUNNEL_STATUS = 'TUNNEL_STATUS',
  /** Progress/result of a cloudflared installation. */
  CLOUDFLARED_INSTALL_STATUS = 'CLOUDFLARED_INSTALL_STATUS',

  // -- Sleep guard push --
  /** Sleep-guard state changed. */
  SLEEP_GUARD_STATUS = 'SLEEP_GUARD_STATUS',

  // -- Data migration status --
  /** Ask for the current state of the data migrations run at backend start. Inbound (webview to backend). */
  GET_MIGRATION_STATUS = 'GET_MIGRATION_STATUS',
  /** Read again the old folders a migration could not read, because access may just have been allowed. Sent when the window becomes active while some are unread. Inbound (webview to backend). */
  RETRY_UNREAD_FOLDERS = 'RETRY_UNREAD_FOLDERS',
  /** Run the data migrations again after a run failed, in the running backend. Sent by the "Try again" button of the failure notice, and when the window becomes active while a run is failed. Answers once the run is over; its outcome reaches the window through MIGRATION_STATUS. Inbound (webview to backend). */
  RETRY_MIGRATIONS = 'RETRY_MIGRATIONS',
  /**
   * State of the data migrations: running (and taking long enough to be worth
   * showing), failed, or done with some old files that could not be read. Outbound,
   * pushed to every client and sent in answer to GET_MIGRATION_STATUS.
   */
  MIGRATION_STATUS = 'MIGRATION_STATUS',

  // -- Settings change push --
  /** GUI settings changed on disk/externally; clients should refresh. */
  SETTINGS_CHANGED = 'SETTINGS_CHANGED',
  /** Claude Code settings changed on disk/externally; clients should refresh. */
  CLAUDE_SETTINGS_CHANGED = 'CLAUDE_SETTINGS_CHANGED',

  // ───────────────────────────────────────────────────────────────────────
  // Node.js backend ↔ Kotlin (IDE-native JSON-RPC bridge channel)
  //
  // Dispatched between the backend and the KotlinBridge for IDE-only
  // capabilities. The webview never sends these directly; many IDE actions
  // (OPEN_FILE, APPLY_DIFF, CREATE_SESSION, ...) reuse the inbound members
  // above as pass-through, so only the Kotlin-exclusive ones are listed here.
  // ───────────────────────────────────────────────────────────────────────
  /** Ask the IDE to refresh/sync the given file paths in its virtual file system. */
  REFRESH_FILES = 'REFRESH_FILES',
  /** Kotlin → backend notification registering the IDE project root paths. */
  REGISTER_PROJECT_ROOTS = 'REGISTER_PROJECT_ROOTS',
  /** Query the IDE whether a plugin restart is required (e.g. after an update). */
  REQUIRES_RESTART = 'REQUIRES_RESTART',
  /**
   * Node → Kotlin notification carrying the current `hostMode` value
   * (`editor-tab` | `tool-window`). The backend is the single source of truth for
   * settings; on WSL2 the IDE-side JVM home and the Linux home diverge, so Kotlin
   * cannot read the settings file reliably. The backend pushes this on RPC connect
   * and whenever `hostMode` is saved, and Kotlin caches it for synchronous host
   * routing. params: { hostMode: string }.
   */
  HOST_MODE_CHANGED = 'HOST_MODE_CHANGED',
  /**
   * Kotlin → Node notification toggling the idle-shutdown gate ("keep backend
   * running"). Kotlin pushes the desired state on every RPC (re)connect
   * and on user toggle; the backend's parent watchdog flips the gate back off
   * when the IDE process dies. params: { enabled: boolean }.
   */
  SET_KEEP_ALIVE = 'SET_KEEP_ALIVE',

  /**
   * Ask the host whether its own debug-log switch is on (Node→host RPC; answered with
   * { enabled: boolean }). In the IDE the switch is the DEBUG level of the plugin's log
   * categories in idea.log; the backend asks it when a panel opens, to learn whether
   * the user turned debug logging on from the IDE's side (issue #723).
   */
  GET_DEBUG_LOGGING = 'GET_DEBUG_LOGGING',
  /**
   * Turn the host's debug-log switch on or off (Node→host RPC). params: { enabled: boolean }.
   * Sent when the "Debug Mode" setting is saved.
   */
  SET_DEBUG_LOGGING = 'SET_DEBUG_LOGGING',
  /**
   * The host's debug-log switch moved by itself (host→Node notification), e.g. the user
   * changed it in the IDE's Debug Log Settings. params: { enabled: boolean }. The backend
   * saves it as the "Debug Mode" setting so both stay one switch.
   */
  DEBUG_LOGGING_CHANGED = 'DEBUG_LOGGING_CHANGED',

  // ───────────────────────────────────────────────────────────────────────
  // Logging channel (webview LogForwarder → backend log-ws)
  //
  // A dedicated WebSocket channel separate from the IPCMessage envelope, used
  // to ship batched client-side log entries to the backend.
  // ───────────────────────────────────────────────────────────────────────
  /** A batch of forwarded client (webview) log entries. */
  LOG_BATCH = 'LOG_BATCH',
}
