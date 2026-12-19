import { sep, dirname, join } from 'node:path';
import { realpath, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { Command, ShellKind } from './command';
import { Claude } from './claude';
import { LibraryManager } from '../shared';
import { EXTEND_KIT_PACKAGE } from './global-install-target';
import { launcherFor, npmPrefixFor } from './install-coordinate';

/** The npm package this module loads. Also the name shown when it is missing. */
export { EXTEND_KIT_PACKAGE };
/** The executable the package provides, which is how volta knows it. */
const CCB_BINARY = 'ccb';
/** The second executable the package provides: calls on the user's account (artifacts). */
const EXT_BINARY = 'swttch-ext';

/**
 * Locates the user's global @swttch/extend-kit install and RUNS it as `ccb`.
 *
 * The kit is deliberately not a dependency of this backend, and it is never
 * imported either — not statically, not with a dynamic `import()`. Both would
 * put credential-reading code inside the plugin's own process, which is the
 * exact thing that forced these tools out into a separate package: a JetBrains
 * plugin may not handle credentials, and "the user installed it separately" does
 * not change where the code RUNS. Spawning keeps the token on the other side of
 * a process boundary — we write audio in and read text out.
 *
 * So the only thing this module resolves is a path to execute. Everything else
 * goes over stdin/stdout, the same contract a terminal user gets.
 *
 * Lookups run through a login shell, because a GUI-launched backend inherits a
 * minimal PATH that usually does not include the npm global bin. See
 * {@link lookUpRoots} for why one lookup is not enough.
 */

/** Shape the spawned stream presents to callers. Mirrors the kit's own type. */
export interface SpeechToTextStream {
  sendAudio: (chunk: Uint8Array) => void;
  close: () => Promise<void>;
}

export interface SpeechToTextHandlers {
  onTranscript: (text: string, isFinal: boolean) => void;
  onError: (message: string, info?: { fatal?: boolean }) => void;
  onOpen?: () => void;
}

export interface SpeechToTextOptions {
  language?: string;
  extraKeyterms?: string[];
  typedInterims?: boolean;
}

/** Thrown when the kit is not installed, so callers can prompt for install. */
export class ExtendKitMissingError extends Error {
  constructor() {
    super(`${EXTEND_KIT_PACKAGE} is not installed`);
    this.name = 'ExtendKitMissingError';
  }
}

/**
 * Thrown when the kit is installed but too old for what the caller needs.
 *
 * Its own error rather than a missing kit, because the fix differs: this one is
 * "update the kit", and telling the user to install something they already have
 * is the kind of wrong-problem message that cost us #355. There is no fallback
 * to offer here — the old path was an in-process import, which is the thing
 * being removed.
 */
export class ExtendKitTooOldError extends Error {
  constructor(public readonly version: string | null, missing: string) {
    super(`${EXTEND_KIT_PACKAGE} ${version ?? ''} does not support "${missing}"`.trim());
    this.name = 'ExtendKitTooOldError';
  }
}

/**
 * Thrown when the kit is installed but running it did not produce an answer.
 *
 * Its own error rather than either of the two above, because it is a different
 * event with a different remedy — and because the two used to be reported as one.
 * A probe that cannot run was recorded as "supports nothing", which the caller
 * then re-told as "the kit is missing or too old", so a Windows user whose kit
 * was present and current was sent to install something he already had (#471).
 *
 * The `cause` is the failure verbatim. We do not know what stopped the run, so
 * we relay what the run said instead of summarising it into a guess.
 */
export class ExtendKitProbeFailedError extends Error {
  constructor(public readonly cause: unknown) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    super(`${EXTEND_KIT_PACKAGE} is installed but could not be run: ${detail}`.trim());
    this.name = 'ExtendKitProbeFailedError';
  }
}

/** Capability the kit reports once `ccb stt` exists. */
const STT_CAPABILITY = 'stt.stream';

/**
 * Capability the kit reports once it reads Claude's settings files itself.
 *
 * Required because this backend stopped copying that `env` block into the child's
 * environment once the kit could read it. A kit without this reads neither — so a proxy or a
 * CLAUDE_CODE_OAUTH_TOKEN configured only in settings.json reaches nothing, and the symptom
 * is a 401 or a timeout with nothing pointing at the cause. `stt.stream` cannot stand in for
 * it: 0.7.0 advertises that one too, and 0.7.0 is exactly the version this rules out.
 */
const SETTINGS_ENV_CAPABILITY = 'settings.env';

/**
 * How long to wait for `ccb stt` to exit after its stdin closes.
 *
 * The child is deliberately given a moment to flush the speaker's last words,
 * so this is not a failure budget — it is the point past which we stop waiting
 * and kill it so the stop button cannot hang.
 */
const CLOSE_TIMEOUT_MS = 5_000;

/** Candidate roots per executable name; one lookup serves every package that ships that name. */
const cachedRootsByBinary = new Map<string, string[]>();
/** Lookups still running, so everyone who asks meanwhile waits for that one (#826). */
const runningLookupByBinary = new Map<string, Promise<string[]>>();
let cachedEntry: string | null = null;
let cachedExtEntry: string | null = null;
let cachedExtCapabilities: string[] | null = null;
let cachedExtAt = 0;
/**
 * How long the command's location and its list of calls are trusted. A user who updates the kit
 * from a terminal (the new calls only exist in the new version) must see the new menu items
 * without restarting the IDE; the probe is one short process, so asking again is cheap.
 */
const EXT_CACHE_MS = 30_000;
function forgetStaleExt(): void {
  if (Date.now() - cachedExtAt < EXT_CACHE_MS) return;
  cachedExtEntry = null;
  cachedExtCapabilities = null;
  cachedExtAt = Date.now();
}
/**
 * What the installed kit says it supports, cached until something changes the install.
 *
 * Asking costs a process spawn — measured at about 120ms — and the usage panel asks on every
 * refresh, which used to mean two `ccb` spawns per reading where one would do. The answer
 * cannot change under a running install, and the one thing that does change it (installing or
 * updating the kit) already goes through {@link resetExtendKitCache}.
 */
let cachedCapabilities: string[] | null = null;

/** Last non-empty line of shell output — rc files print noise before it. */
function lastLine(stdout: string): string | null {
  return (
    stdout
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .pop() ?? null
  );
}

/**
 * Places the kit might be installed, best candidate first.
 *
 * "Where a global npm package lives" has no single answer: volta, pnpm and yarn
 * each keep their own store, none of which is any Node's global folder.
 *
 *   volta  ~/.volta/tools/image/packages/<name>/lib/node_modules
 *   pnpm   ~/Library/pnpm/global/<n>/node_modules
 *   yarn   ~/.config/yarn/global/node_modules
 *   npm    <the active Node's prefix>/lib/node_modules
 *
 * So each manager is asked where it puts things, rather than guessing from a
 * path. The guesses were tried first and each failed on a real machine: `npm
 * root -g` named a different Node's folder than the one running this backend
 * (`/opt/homebrew` while the package sat under `~/.volta`), and following the
 * `ccb` binary hit volta's single shared shim, which is inside no package at
 * all. Both reported an installed, working kit as missing.
 *
 * Every manager is asked, not just the one that would install today: the kit may
 * have been put there by hand, or before this backend had an opinion. A manager
 * that is not installed simply makes its command fail.
 */
async function lookUpRoots(binary: string): Promise<string[]> {
  const roots: string[] = [];

  // 1. Ask volta where it put the package.
  //
  // volta does not install into any Node's global folder: each package gets its
  // own directory under ~/.volta/tools/image/packages/<name>/lib/node_modules,
  // and only the bin is linked out. So a volta install is invisible to every
  // other lookup here — which is exactly what happened after we started
  // installing through volta: the install succeeded and the version on screen
  // never moved.
  //
  // `volta which` resolves to the real executable rather than the shared shim
  // that `which` returns, and the package root is two levels above its bin.
  try {
    const { stdout } = await new Command('volta', ['which', binary], {
      timeout: 15000,
      shell: ShellKind.LoginInteractive,
    }).exec();
    const binPath = lastLine(stdout);
    if (binPath) {
      // …/packages/@swttch/extend-kit/bin/ccb → …/packages/@swttch/extend-kit
      const pkgRoot = dirname(dirname(binPath));
      const root = join(pkgRoot, 'lib', 'node_modules');
      if (!roots.includes(root)) roots.push(root);
    }
  } catch {
    // No volta on this machine, or it does not know the command.
  }

  // 2. Ask pnpm and yarn, which keep their own global stores.
  //
  // Neither installs into a Node's global folder either: pnpm answers
  // ~/Library/pnpm/global/<n>/node_modules and yarn ~/.config/yarn/global. A
  // machine where the installer chose one of them would otherwise hit exactly
  // the volta problem — installed, working, and reported missing.
  //
  // Both are asked regardless of which one the installer would pick, since the
  // kit may predate this backend's involvement, and an absent command simply
  // rejects.
  const stores: Array<{ command: string; args: string[]; suffix: string | null }> = [
    { command: 'pnpm', args: ['root', '-g'], suffix: null },
    // `yarn global dir` names the folder ABOVE node_modules, unlike pnpm.
    { command: 'yarn', args: ['global', 'dir'], suffix: 'node_modules' },
  ];
  for (const { command, args, suffix } of stores) {
    try {
      const { stdout } = await new Command(command, args, {
        timeout: 15000,
        shell: ShellKind.LoginInteractive,
      }).exec();
      const dir = lastLine(stdout);
      if (dir) {
        const root = suffix ? join(dir, suffix) : dir;
        if (!roots.includes(root)) roots.push(root);
      }
    } catch {
      // Not installed on this machine.
    }
  }

  // 3. The global folder belonging to the Node running this backend.
  //
  // No command to run and nothing to resolve: `npm i -g` installs into the
  // global folder of whichever Node is active, and that is the Node executing
  // this code. Under volta both other lookups miss it — `npm root -g` through a
  // login shell answered /opt/homebrew (a different Node entirely), and the
  // `ccb` binary resolves to volta's shared shim rather than to a package
  // directory. So the kit sat here, installed, while both answers said no.
  //
  // <prefix>/bin/node → <prefix>/lib/node_modules, which is the layout on
  // macOS/Linux. On Windows node lives at <prefix>/node.exe with modules in
  // <prefix>/node_modules, so both shapes are offered and the miss costs a
  // failed file read.
  try {
    const binDir = dirname(process.execPath);
    roots.push(join(dirname(binDir), 'lib', 'node_modules'));
    roots.push(join(binDir, 'node_modules'));
  } catch {
    // execPath is always set in practice; a failure here just means we rely on
    // the lookups below.
  }

  // 3b. Windows' real npm global prefix.
  //
  // Neither shape above is where `npm i -g` actually writes on Windows. With
  // node at C:\Program Files\nodejs\node.exe they resolve to
  // `C:\Program Files\lib\node_modules` (a path that does not exist at all) and
  // `C:\Program Files\nodejs\node_modules` (node's own bundled modules, not the
  // global folder). npm's default prefix on Windows is %APPDATA%\npm, so the
  // packages live in %APPDATA%\npm\node_modules — the location `candidateBinDirs`
  // already knows about for finding the `claude` launcher.
  //
  // Without this entry a Windows install can only be found by lookups 4 and 5,
  // both of which spawn a process and can fail on a GUI-launched backend. That
  // is the same "installed, working, reported missing" shape as #298.
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA;
    if (appData) {
      const root = join(appData, 'npm', 'node_modules');
      if (!roots.includes(root)) roots.push(root);
    }
  }

  // 4. Follow the ccb binary — survives version managers.
  //
  // `which` gives the shim, not the file it points at, so we resolve the link
  // ourselves rather than passing a quoted `node -e` script through the shell:
  // this project's rule is to avoid shell tokenisation, and a script full of
  // quotes is exactly what breaks across cmd / PowerShell / bash.
  try {
    const ccbPath = await new Command(binary).which();
    if (ccbPath) {
      const real = await realpath(ccbPath);
      // …/node_modules/@swttch/extend-kit/dist/cli/index.js → …/node_modules
      const marker = `${sep}node_modules${sep}`;
      const at = real.lastIndexOf(marker);
      const root = at > 0 ? real.slice(0, at + marker.length - 1) : null;
      if (root && !roots.includes(root)) roots.push(root);
    }
  } catch {
    // ccb not installed, or the link could not be read — try npm next.
  }

  // 5. Whatever npm considers global, for installs that did not link a bin.
  //
  // Asked of the npm sitting NEXT TO the running Node first, and only then of
  // whichever npm the PATH surfaces. The two are not always the same program,
  // and the sibling is the one whose global folder this Node actually resolves
  // from — which is the folder the installer now writes to. Asking only PATH's
  // npm is how an install could land somewhere real, report success, and still
  // be invisible here (#298).
  // The absolute sibling is asked with ShellKind.Direct, NOT LoginInteractive:
  // the login-shell form builds its command line by joining argv with spaces
  // (`sh -l -i -c "<bin> <args>"`), so an absolute path containing a space —
  // fnm's default on macOS is under `~/Library/Application Support/fnm/...` —
  // would be torn apart at that space. Direct passes argv without a shell, which
  // is this project's shell-tokenisation rule. The bare name still uses the
  // login shell, since a bare `npm` needs the rc-file PATH to resolve at all.
  // `--prefix` pins the sibling lookup to THIS Node's global folder. Without it
  // an inherited `npm_config_prefix` silently redirects `npm root -g` to some
  // other prefix — measured: it answered another project's `backend/lib/
  // node_modules` — so the loader would look for the kit in a folder nothing
  // installs into.
  const npmLookups: Array<{ bin: string; args: string[]; shell: ShellKind }> = [];
  const sibling = launcherFor(LibraryManager.NPM, process.execPath, process.platform, existsSync);
  const prefix = npmPrefixFor(LibraryManager.NPM, process.execPath);
  const bareNpm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  if (sibling !== bareNpm) {
    npmLookups.push({
      bin: sibling,
      args: prefix ? ['root', '-g', '--prefix', prefix] : ['root', '-g'],
      shell: ShellKind.Direct,
    });
  }
  npmLookups.push({ bin: bareNpm, args: ['root', '-g'], shell: ShellKind.LoginInteractive });

  for (const { bin, args, shell } of npmLookups) {
    try {
      const { stdout } = await new Command(bin, args, {
        timeout: 15000,
        shell,
      }).exec();
      const root = lastLine(stdout);
      if (root && !roots.includes(root)) roots.push(root);
    } catch {
      // Neither path worked; the caller reports it as missing.
    }
  }

  return roots;
}

/**
 * {@link lookUpRoots}, run once and remembered.
 *
 * The lookup starts several shells one after another, and the session list, a chat start and the
 * usage panel can all ask while it runs. Each used to start a lookup of its own, so a slow one
 * multiplied (#826).
 */
function candidateRoots(binary: string = CCB_BINARY): Promise<string[]> {
  const cached = cachedRootsByBinary.get(binary);
  if (cached) return Promise.resolve(cached);
  const running = runningLookupByBinary.get(binary);
  if (running) return running;

  const lookup: Promise<string[]> = lookUpRoots(binary)
    .then((roots) => {
      // A reset in between means the install changed, so what this lookup saw is out of date.
      if (runningLookupByBinary.get(binary) === lookup) cachedRootsByBinary.set(binary, roots);
      return roots;
    })
    .finally(() => {
      if (runningLookupByBinary.get(binary) === lookup) runningLookupByBinary.delete(binary);
    });
  runningLookupByBinary.set(binary, lookup);
  return lookup;
}

/**
 * Absolute path of the kit's CLI script, to be run under THIS Node.
 *
 * The path comes from the installed package's own `bin.ccb` rather than a
 * hardcoded `dist/cli/index.js`, so the kit can move its entry point without
 * silently breaking dictation on machines that already updated.
 *
 * @throws ExtendKitMissingError when the package is not installed globally.
 */
async function resolveCcbEntry(): Promise<string> {
  if (cachedEntry) return cachedEntry;
  cachedEntry = await resolveBinEntry(CCB_BINARY);
  return cachedEntry;
}

/** The script a `bin` entry of the installed package names, or {@link ExtendKitMissingError}. */
async function resolveBinEntry(binary: string): Promise<string> {
  const install = await getExtendKitInstallation();
  if (!install) throw new ExtendKitMissingError();

  const packageDir = join(install.root, ...EXTEND_KIT_PACKAGE.split('/'));
  let relative: string | undefined;
  try {
    const manifest = JSON.parse(
      await readFile(join(packageDir, 'package.json'), 'utf8'),
    ) as { bin?: string | Record<string, string> };
    relative = typeof manifest.bin === 'string' ? manifest.bin : manifest.bin?.[binary];
  } catch {
    throw new ExtendKitMissingError();
  }
  if (!relative) throw new ExtendKitMissingError();

  const entry = join(packageDir, relative);
  if (!existsSync(entry)) throw new ExtendKitMissingError();
  return entry;
}

/**
 * Run the kit's CLI under this Node rather than through the `ccb` shim.
 *
 * `process.execPath` is the Node already running this backend, so no PATH
 * lookup can fail and no shell is involved — which matters because the audio
 * stream writes raw bytes into stdin, and a shell in between is one more thing
 * that can transform them.
 */
function ccbCommand(
  entry: string,
  args: string[],
  timeout?: number,
  cwd?: string,
  env?: NodeJS.ProcessEnv,
): Command {
  // `cwd` is how the child learns which project it is answering for. It reads Claude's
  // settings files itself, and the project half of those lives under the working directory,
  // so without this a project's proxy or CLAUDE_CODE_OAUTH_TOKEN is simply not seen.
  return new Command(process.execPath, [entry, ...args], {
    ...(timeout ? { timeout } : {}),
    cwd,
    env,
  });
}

/**
 * The env overrides handed to a `ccb` child, matching what a `claude` child gets.
 *
 * `ccb` authenticates with the same credential `claude` does, so it has to be handed the same
 * environment — otherwise the usage panel reports for one account while the chat talks to
 * another, and dictation authenticates as a third. The strip is the part that matters: an
 * OAuth token inherited from whatever launched the IDE is discarded for `claude` unless the
 * user pinned it in settings.json, and a `ccb` that kept it would be answering for a
 * credential the chat never uses.
 *
 * Whatever else the chat spawn adds rides along without being filtered. Which of them mean
 * anything to `ccb` is `ccb`'s business, and a list of "the ones we thought were relevant" is
 * the same shape of mistake as the proxy allow-list this branch removed.
 */
async function ccbEnv(workingDir?: string): Promise<NodeJS.ProcessEnv> {
  return {
    TERM: 'dumb',
    CI: 'true',
    CLAUDECODE: undefined,
    ...(await Claude.authEnv(workingDir)),
  };
}

/**
 * What the installed kit says it supports.
 *
 * Asked through `--capabilities` rather than by comparing version numbers: the
 * capability list is the kit's own statement about what it supports, and a
 * version comparison here would have to be updated in lockstep with a package
 * that ships on its own schedule.
 *
 * Two outcomes, deliberately kept apart:
 *
 *   - the kit ANSWERED, and the answer names some capabilities or none. That is
 *     a fact about the kit, it cannot change under a running install, and it is
 *     cached (a probe costs a process spawn, measured at about 120ms, and the
 *     usage panel asks on every refresh).
 *   - the run FAILED, so there is no answer. That is a fact about this machine
 *     right now, it says nothing about what the kit supports, and it is neither
 *     reported as an empty list nor cached. Caching it would keep answering with
 *     a failure that has since been fixed, and reporting it as an empty list is
 *     what turned a torn command line into "your kit is too old" (#471).
 *
 * @throws ExtendKitProbeFailedError when the kit could not be run or its answer
 *         could not be read.
 */
async function readCapabilities(entry: string, workingDir?: string): Promise<string[]> {
  if (cachedCapabilities) return cachedCapabilities;

  let capabilities: string[];
  try {
    const { stdout } = await ccbCommand(entry, ['--capabilities'], 15_000, workingDir, await ccbEnv(workingDir)).exec();
    const parsed = JSON.parse(lastLine(stdout) ?? '{}') as { capabilities?: string[] };
    capabilities = parsed.capabilities ?? [];
  } catch (err) {
    throw new ExtendKitProbeFailedError(err);
  }

  cachedCapabilities = capabilities;
  return capabilities;
}

/**
 * The kit command that serves a capability, and what it can do.
 *
 * `swttch-ext` is asked first: it is the kit's command, and `ccb` is its deprecated former name.
 * A kit installed before `swttch-ext` learned the capability (or before it existed) answers
 * without it, and then `ccb` serves, so an older install keeps working. The fallback goes when
 * kits old enough to need it are gone.
 *
 * @throws ExtendKitMissingError when neither command is installed.
 */
async function resolveKit(
  capability: string,
  workingDir?: string,
): Promise<{ entry: string; ext: boolean; capabilities: string[] }> {
  try {
    const ext = await getExtCapabilities(workingDir);
    if (ext.installed && ext.capabilities.includes(capability)) {
      return { entry: cachedExtEntry ?? (cachedExtEntry = await resolveBinEntry(EXT_BINARY)), ext: true, capabilities: ext.capabilities };
    }
  } catch {
    // swttch-ext could not be run: ccb may still be able to.
  }
  const entry = await resolveCcbEntry();
  return { entry, ext: false, capabilities: await readCapabilities(entry, workingDir) };
}

/**
 * Whether `swttch-ext` itself can do `capability`. False when it is missing, too old, or cannot
 * be run; callers that have a `ccb` route fall back to it on false.
 */
export async function extHasCapability(capability: string, workingDir?: string): Promise<boolean> {
  try {
    const ext = await getExtCapabilities(workingDir);
    return ext.installed && ext.capabilities.includes(capability);
  } catch {
    return false;
  }
}

/** A kit failure in the JSON shape `ccb` printed, which is what the usage classifier reads. */
function failureText(error: { code: string; message: string; hint?: string }): string {
  const retry = /Retry after (\d+)s/.exec(error.hint ?? '');
  return JSON.stringify({
    error: {
      code: error.code,
      message: error.message,
      ...(error.hint && { hint: error.hint }),
      ...(retry && { details: { retryAfterSec: Number(retry[1]) } }),
    },
  });
}

/**
 * `swttch-ext api oauth usage` for the active login, or for a saved-account snapshot.
 *
 * Returns the usage payload itself (the `data` of the kit's envelope). A refusal throws an Error
 * whose message is the failure as JSON, the same text `ccb` printed, so the one classifier that
 * reads usage failures reads both routes.
 */
export async function runExtOauthUsage(
  options: { accountFile?: string; workingDir?: string; timeoutMs?: number; requestBudgetMs?: number } = {},
): Promise<unknown> {
  const answer = await runExtApi(
    'oauth',
    'usage',
    options.accountFile ? { 'account-file': options.accountFile } : {},
    {
      workingDir: options.workingDir,
      timeoutMs: options.timeoutMs,
      ...(options.requestBudgetMs && { env: { CCB_REQUEST_TIMEOUT_MS: String(options.requestBudgetMs) } }),
    },
  );
  if (answer.ok) return answer.data;
  throw new Error(failureText(answer.error));
}

/**
 * Whether the installed kit is new enough to stream dictation.
 *
 * @throws ExtendKitTooOldError when the kit answers without a capability
 *         dictation needs.
 * @throws ExtendKitProbeFailedError when the kit could not be asked at all.
 */
async function assertSttCapable(capabilities: string[]): Promise<void> {
  for (const required of [STT_CAPABILITY, SETTINGS_ENV_CAPABILITY]) {
    if (!capabilities.includes(required)) {
      throw new ExtendKitTooOldError(await getExtendKitVersion(), required);
    }
  }
}

/**
 * Everything dictation needs from the kit, checked in one call.
 *
 * Exported so the installer can define "the install worked" as "dictation can
 * actually run now" rather than "a version string exists on disk". Those two
 * answers disagreed on the reporter's machine: the version was read straight out
 * of package.json and said 0.7.3, while every attempt to RUN the kit failed, so
 * Install reported success and the microphone failed immediately afterwards
 * (#471). Asking the same way dictation asks is the only way the two can agree.
 *
 * @throws ExtendKitMissingError when the package is not installed.
 * @throws ExtendKitTooOldError when it lacks a capability dictation needs.
 * @throws ExtendKitProbeFailedError when it is there and cannot be run.
 */
export async function assertDictationCapable(workingDir?: string): Promise<void> {
  const kit = await resolveKit(STT_CAPABILITY, workingDir);
  await assertSttCapable(kit.capabilities);
}

/**
 * Whether the installed kit reads Claude's settings files itself.
 *
 * Separate from {@link assertSttCapable} because the usage panel needs the same guarantee and
 * has nothing to do with dictation. A kit that ANSWERS without the capability is answered with
 * a plain false: the usage handler turns that into "update ccb", which is the right next step.
 *
 * A kit that could not be RUN is not answered at all — {@link ExtendKitProbeFailedError} travels
 * on. "Update ccb" is a wrong instruction for a kit that is already current and simply could not
 * be started, and sending a Windows user to press an update button that changes nothing is the
 * same wasted afternoon dictation handed out in #471.
 *
 * @throws ExtendKitProbeFailedError when the kit is installed and could not be run.
 */
export async function hasSettingsEnvCapability(workingDir?: string): Promise<boolean> {
  let entry: string;
  try {
    entry = await resolveCcbEntry();
  } catch {
    // Not installed. It does not have the capability, and the panel's own
    // install affordance is the way out of that.
    return false;
  }
  return (await readCapabilities(entry, workingDir)).includes(SETTINGS_ENV_CAPABILITY);
}

/**
 * Open a dictation stream by SPAWNING `ccb stt`.
 *
 * Audio goes in on stdin as raw PCM; transcripts come back on stdout as one
 * JSON object per line. The credential that authorizes the transcription is
 * read inside that child process and never crosses back — this process only
 * ever holds audio and text.
 *
 * @throws ExtendKitMissingError when the package is not installed globally.
 * @throws ExtendKitTooOldError when the installed kit has no `stt` command.
 * @throws ExtendKitProbeFailedError when the installed kit could not be run.
 */
export async function spawnSpeechToText(
  handlers: SpeechToTextHandlers,
  options: SpeechToTextOptions = {},
  workingDir?: string,
): Promise<SpeechToTextStream> {
  const kit = await resolveKit(STT_CAPABILITY, workingDir);
  await assertSttCapable(kit.capabilities);
  const { entry } = kit;

  // Settle the Claude data directory before the child exists to inherit it. Dictation was
  // the one feature that never did this, so the login it authenticated with was whichever
  // project had most recently loaded — in a second project, somebody else's.
  await Claude.applyConfigDir(workingDir);

  const args = ['stt'];
  if (options.language) args.push(`--language=${options.language}`);
  if (options.extraKeyterms?.length) args.push(`--keyterms=${options.extraKeyterms.join(',')}`);
  if (options.typedInterims) args.push('--interims');

  const child = ccbCommand(entry, args, undefined, workingDir, await ccbEnv(workingDir)).spawn({
    stdio: ['pipe', 'pipe', 'pipe'],
    // Never a shell: stdin carries raw audio bytes.
    shell: false,
  });

  let closed = false;

  // stdout arrives in chunks that do not respect line boundaries, so a partial
  // line is held until its newline shows up. Dropping it instead would corrupt
  // exactly the long transcripts that matter most.
  let buffer = '';
  child.stdout?.on('data', (chunk: Buffer) => {
    buffer += chunk.toString('utf8');
    let newline = buffer.indexOf('\n');
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf('\n');
      if (!line) continue;
      try {
        const event = JSON.parse(line) as {
          type?: string;
          text?: string;
          isFinal?: boolean;
          message?: string;
          fatal?: boolean;
        };
        if (event.type === 'transcript' && typeof event.text === 'string') {
          handlers.onTranscript(event.text, event.isFinal ?? false);
        } else if (event.type === 'error') {
          handlers.onError(event.message ?? 'Dictation failed', { fatal: event.fatal ?? false });
        } else if (event.type === 'open') {
          handlers.onOpen?.();
        }
        // Any other type is ignored on purpose: a kit that starts emitting a new
        // event must not break dictation on an older plugin.
      } catch {
        // A line that is not JSON is noise from the child's runtime, not a
        // transcript. Reporting it as an error would put runtime warnings in
        // the user's text field.
      }
    }
  });

  child.on('error', (err: Error) => {
    if (closed) return;
    handlers.onError(err.message, { fatal: true });
  });

  child.on('close', (code: number | null) => {
    if (closed) return;
    // The child ended without us asking. Its own error line, if it managed one,
    // has already been delivered above; this covers a silent death.
    closed = true;
    if (code !== 0) {
      handlers.onError(`Dictation stopped unexpectedly (exit ${code ?? 'signal'})`, {
        fatal: true,
      });
    }
  });

  return {
    sendAudio: (chunk: Uint8Array) => {
      if (closed) return;
      child.stdin?.write(Buffer.from(chunk));
    },
    close: () =>
      new Promise<void>((resolve) => {
        if (closed) {
          resolve();
          return;
        }
        closed = true;

        // Closing stdin is what tells the child the speaker is done; it then
        // waits for the service to flush the last words before exiting, so the
        // trailing transcript still arrives on stdout.
        const settle = (): void => {
          clearTimeout(guard);
          resolve();
        };
        const guard = setTimeout(() => {
          // A child that will not exit must not hang the UI's stop button.
          child.kill();
          resolve();
        }, CLOSE_TIMEOUT_MS);

        child.once('close', settle);
        child.stdin?.end();
      }),
  };
}

/**
 * Whether this machine can dictate — that is, whether a Claude Code login is
 * available to the kit.
 *
 * @throws ExtendKitMissingError when the package is not installed globally.
 * @throws ExtendKitTooOldError when the installed kit has no `stt` command.
 * @throws ExtendKitProbeFailedError when the installed kit could not be run.
 */
export async function probeSpeechToTextAvailable(workingDir?: string): Promise<boolean> {
  const kit = await resolveKit(STT_CAPABILITY, workingDir);
  await assertSttCapable(kit.capabilities);
  const { entry } = kit;

  // The same project the stream will run against, or the answer describes a different one.
  await Claude.applyConfigDir(workingDir);

  // `swttch-ext stt --check` answers in words, `ccb stt --check --json` in JSON. Either says
  // "available" only when a login is there, so read both.
  const checkArgs = kit.ext ? ['stt', '--check'] : ['stt', '--check', '--json'];
  const { stdout } = await ccbCommand(entry, checkArgs, 20_000, workingDir, await ccbEnv(workingDir)).exec();
  const last = lastLine(stdout) ?? '';
  if (last.startsWith('{')) return (JSON.parse(last) as { available?: boolean }).available === true;
  return last === 'available';
}

/**
 * The version installed on this machine, or null when the kit is not installed.
 *
 * Read from the package's own package.json through the same root resolution the
 * loader uses, rather than by running `ccb --version`: a version manager can put
 * the binary somewhere npm does not report, and this way both answers come from
 * the same place — so the version shown can never describe a different install
 * than the one dictation actually loads.
 */
export async function getExtendKitInstallation(): Promise<{ root: string; version: string } | null> {
  return getGlobalPackageInstallation(EXTEND_KIT_PACKAGE, CCB_BINARY);
}

/**
 * The same lookup for any globally installed package, found through one of the executables it
 * provides (volta and `which` can only be asked by executable name). Used by companions that are
 * installed the way the extend kit is: by the user, outside this backend's own bundle.
 */
export async function getGlobalPackageInstallation(
  packageName: string,
  binary: string,
): Promise<{ root: string; version: string } | null> {
  for (const root of await candidateRoots(binary)) {
    try {
      // Read the manifest as a plain file rather than resolving it as a subpath:
      // the package's `exports` map does not list "./package.json" (few do), so
      // asking node to resolve it throws ERR_PACKAGE_PATH_NOT_EXPORTED and an
      // installed kit reports as missing.
      const manifest = `${root}${sep}${packageName.split('/').join(sep)}${sep}package.json`;
      const { version } = JSON.parse(await readFile(manifest, 'utf8')) as { version?: string };
      if (typeof version === 'string' && version) return { root, version };
    } catch {
      // Not under this root, or an unreadable manifest — try the next one.
    }
  }
  return null;
}

export async function getExtendKitVersion(): Promise<string | null> {
  return (await getExtendKitInstallation())?.version ?? null;
}

/** Forget where one executable's package was found, without touching the kit's other caches. */
export function resetGlobalPackageRoots(binary: string): void {
  cachedRootsByBinary.delete(binary);
  runningLookupByBinary.delete(binary);
}

/** Forget the cached resolution so a fresh install is picked up without a restart. */
export function resetExtendKitCache(): void {
  cachedRootsByBinary.clear();
  runningLookupByBinary.clear();
  cachedEntry = null;
  cachedCapabilities = null;
  cachedExtEntry = null;
  cachedExtCapabilities = null;
  cachedExtAt = 0;
}

/** What `swttch-ext api` answers: one object, whatever happened. Mirrors the kit's own shape. */
export type ExtApiAnswer =
  | { ok: true; data: unknown }
  | { ok: false; error: { code: string; message: string; status?: number; hint?: string } };

/** How long one `swttch-ext` call may take, a little over the kit's own 15-second budget per request plus its retry. */
const EXT_CALL_TIMEOUT_MS = 40_000;

/**
 * What the installed kit's `swttch-ext` can do, as capability names (`api.frame.retitle`, ...).
 *
 * `installed` is false when the kit is missing or is older than the version that has the command;
 * the capabilities are then empty, and the menu offers nothing it cannot do. A kit that is there
 * and could not be run is reported as an error to the caller, not as "no capabilities": that is
 * the distinction {@link readCapabilities} draws for `ccb`, for the same reason.
 *
 * @throws ExtendKitProbeFailedError when the command exists and could not be run.
 */
export async function getExtCapabilities(workingDir?: string): Promise<{ installed: boolean; capabilities: string[]; version: string | null }> {
  forgetStaleExt();
  const version = await getExtendKitVersion();
  let entry: string;
  try {
    entry = cachedExtEntry ?? (cachedExtEntry = await resolveBinEntry(EXT_BINARY));
  } catch {
    return { installed: false, capabilities: [], version };
  }
  if (!cachedExtCapabilities) {
    try {
      const { stdout } = await ccbCommand(entry, ['--capabilities'], 15_000, workingDir, await ccbEnv(workingDir)).exec();
      const parsed = JSON.parse(lastLine(stdout) ?? '{}') as { capabilities?: string[] };
      cachedExtCapabilities = parsed.capabilities ?? [];
    } catch (err) {
      throw new ExtendKitProbeFailedError(err);
    }
  }
  return { installed: true, capabilities: cachedExtCapabilities, version };
}

/**
 * Run one `swttch-ext api` call and return its answer.
 *
 * The call runs in a child process, like every other use of the kit: the login that authorizes it
 * is read over there and never crosses back, and this process sees only the JSON that comes out.
 * Parameters go in as separate arguments, with no shell between, so a value cannot be read as
 * anything but a value.
 *
 * The answer is the kit's own {ok, data} / {ok:false, error}. Two more codes are added for what
 * the kit cannot say about itself: `extend_kit_missing` and `extend_kit_too_old`.
 */
export async function runExtApi(
  service: string,
  call: string,
  params: Record<string, string>,
  options: { yes?: boolean; workingDir?: string; timeoutMs?: number; env?: NodeJS.ProcessEnv } = {},
): Promise<ExtApiAnswer> {
  const fail = (code: string, message: string): ExtApiAnswer => ({ ok: false, error: { code, message } });

  let caps: Awaited<ReturnType<typeof getExtCapabilities>>;
  try {
    caps = await getExtCapabilities(options.workingDir);
  } catch (err) {
    return fail('extend_kit_unrunnable', err instanceof Error ? err.message : String(err));
  }
  if (!caps.installed) {
    return fail('extend_kit_missing', `${EXTEND_KIT_PACKAGE} with swttch-ext is not installed`);
  }
  if (!caps.capabilities.includes(`api.${service}.${call}`)) {
    return fail('extend_kit_too_old', `${EXTEND_KIT_PACKAGE} ${caps.version ?? ''} does not support "${service} ${call}"`.trim());
  }

  const entry = cachedExtEntry ?? (cachedExtEntry = await resolveBinEntry(EXT_BINARY));
  const args = ['api', service, call];
  for (const [name, value] of Object.entries(params)) args.push(`--${name}`, value);
  if (options.yes) args.push('--yes');

  let stdout = '';
  try {
    ({ stdout } = await ccbCommand(
      entry,
      args,
      options.timeoutMs ?? EXT_CALL_TIMEOUT_MS,
      options.workingDir,
      { ...(await ccbEnv(options.workingDir)), ...options.env },
    ).exec());
  } catch (err) {
    // A call the server refused exits non-zero and still prints its JSON answer.
    stdout = (err as { stdout?: string }).stdout ?? '';
    if (!lastLine(stdout)) return fail('extend_kit_unrunnable', err instanceof Error ? err.message : String(err));
  }
  try {
    const answer = JSON.parse(lastLine(stdout) ?? '') as ExtApiAnswer;
    if (typeof answer === 'object' && answer !== null && 'ok' in answer) return answer;
  } catch {
    // Fall through: not an answer this module can read.
  }
  return fail('extend_kit_unreadable', 'swttch-ext answered with something that is not JSON');
}

/** What a read-aloud stream presents to callers: audio in order, then done or an error. */
export interface TextToSpeechHandlers {
  /** A piece of audio: 16-bit little-endian PCM, 16 kHz, mono. Always a whole number of samples. */
  onAudio: (pcm: Buffer) => void;
  onDone: () => void;
  onError: (message: string, info?: { fatal?: boolean }) => void;
}

export interface TextToSpeechOptions {
  language?: string;
  speed?: number;
  voice?: string;
}

export interface TextToSpeechStream {
  /** Stop reading now. No handler fires after this. */
  cancel: () => void;
}

/** The capability name `swttch-ext --capabilities` lists for reading aloud. */
const TEXT_TO_SPEECH_CAPABILITY = 'tts';

/**
 * Read `text` aloud by SPAWNING `swttch-ext tts`.
 *
 * The text goes in on stdin; audio comes back on stdout as raw PCM. The credential that authorizes the
 * reading is read inside that child and never crosses back: this process holds text going out and audio
 * coming in, the same boundary dictation keeps.
 *
 * @throws ExtendKitMissingError when the package is not installed globally.
 * @throws ExtendKitTooOldError when the installed kit has no `tts` command.
 * @throws ExtendKitProbeFailedError when the installed kit could not be run.
 */
export async function spawnTextToSpeech(
  text: string,
  handlers: TextToSpeechHandlers,
  options: TextToSpeechOptions = {},
  workingDir?: string,
): Promise<TextToSpeechStream> {
  const caps = await getExtCapabilities(workingDir);
  if (!caps.installed) throw new ExtendKitMissingError();
  if (!caps.capabilities.includes(TEXT_TO_SPEECH_CAPABILITY)) {
    throw new ExtendKitTooOldError(caps.version, 'tts');
  }
  const entry = cachedExtEntry ?? (cachedExtEntry = await resolveBinEntry(EXT_BINARY));

  await Claude.applyConfigDir(workingDir);

  const args = ['tts'];
  if (options.language) args.push(`--language=${options.language}`);
  if (options.speed !== undefined) args.push(`--speed=${options.speed}`);
  if (options.voice) args.push(`--voice=${options.voice}`);

  const child = ccbCommand(entry, args, undefined, workingDir, await ccbEnv(workingDir)).spawn({
    stdio: ['pipe', 'pipe', 'pipe'],
    // Never a shell: stdout carries raw audio bytes.
    shell: false,
  });

  let ended = false;
  let carry: Buffer | null = null;
  let stderr = '';

  child.stdout?.on('data', (chunk: Buffer) => {
    if (ended) return;
    // A chunk may end in the middle of a 16-bit sample; the odd byte waits for its other half.
    let data = carry ? Buffer.concat([carry, chunk]) : chunk;
    carry = null;
    if (data.length % 2 === 1) {
      carry = data.subarray(data.length - 1);
      data = data.subarray(0, data.length - 1);
    }
    if (data.length > 0) handlers.onAudio(data);
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8');
  });

  child.on('error', (err: Error) => {
    if (ended) return;
    ended = true;
    handlers.onError(err.message, { fatal: true });
  });
  child.on('close', (code: number | null) => {
    if (ended) return;
    ended = true;
    if (code === 0) {
      handlers.onDone();
      return;
    }
    // The kit writes one JSON line of its own on failure; its words are the ones worth showing.
    const line = lastLine(stderr);
    let message = `Reading aloud stopped unexpectedly (exit ${code ?? 'signal'})`;
    let fatal = false;
    if (line) {
      try {
        const parsed = JSON.parse(line) as { error?: { message?: string; fatal?: boolean } };
        if (parsed.error?.message) message = parsed.error.message;
        fatal = parsed.error?.fatal ?? false;
      } catch {
        // Not the kit's line: a runtime warning is no reason to show raw stderr.
      }
    }
    handlers.onError(message, { fatal });
  });

  child.stdin?.on('error', () => {
    // The child ended before it read everything; its exit reports why.
  });
  child.stdin?.end(Buffer.from(text, 'utf8'));

  return {
    cancel: () => {
      if (ended) return;
      ended = true;
      child.kill();
    },
  };
}

/** The voice, speed and language the Claude account has chosen for reading aloud; null for what is not set. */
export interface AccountVoiceSettings {
  voice: string | null;
  speed: number | null;
  language: string | null;
}

/**
 * Ask the kit what the Claude account has chosen for reading aloud (`swttch-ext tts --settings`).
 *
 * Answers null when it cannot be known: the kit is missing, is older than the version that has `--settings`, or
 * could not be run. A caller shows its own defaults then, which is the same thing reading aloud will do.
 */
export async function getAccountVoiceSettings(workingDir?: string): Promise<AccountVoiceSettings | null> {
  try {
    const caps = await getExtCapabilities(workingDir);
    if (!caps.installed || !caps.capabilities.includes('tts.settings')) return null;
    const entry = cachedExtEntry ?? (cachedExtEntry = await resolveBinEntry(EXT_BINARY));
    await Claude.applyConfigDir(workingDir);
    const { stdout } = await ccbCommand(entry, ['tts', '--settings'], 20_000, workingDir, await ccbEnv(workingDir)).exec();
    const parsed = JSON.parse(lastLine(stdout) ?? '') as { ok?: boolean; data?: Partial<AccountVoiceSettings> };
    if (!parsed.ok || !parsed.data) return null;
    return {
      voice: typeof parsed.data.voice === 'string' ? parsed.data.voice : null,
      speed: typeof parsed.data.speed === 'number' ? parsed.data.speed : null,
      language: typeof parsed.data.language === 'string' ? parsed.data.language : null,
    };
  } catch {
    // Whatever went wrong, there is no answer, and the screen shows its own defaults.
    return null;
  }
}

