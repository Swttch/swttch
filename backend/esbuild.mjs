import { build } from 'esbuild';
import { readFileSync, copyFileSync, cpSync, rmSync } from 'fs';

const pkg = JSON.parse(readFileSync('package.json', 'utf-8'));

// ─── Build-time env injection ───────────────────────────────────────────────
// Build-time injection is opt-in via a leading underscore: only root-.env keys
// named `_FOO` are baked into the bundle. scripts/build.sh (and the gradle
// buildNodeBackend task) collect those `_`-prefixed key names into
// BUILD_INJECT_KEYS, so esbuild replaces `process.env._FOO` with the literal
// value. Plain keys stay runtime-only; nothing unrelated (PATH etc.) is swept in.
const injectKeys = (process.env.BUILD_INJECT_KEYS ?? '')
  .split(/\s+/)
  .filter(Boolean);

const injectedDefine = Object.fromEntries(
  injectKeys.map((key) => [
    `process.env.${key}`,
    JSON.stringify(process.env[key] ?? ''),
  ]),
);

// Shared esbuild options. Both the WebSocket server and the standalone account
// CLI are bundled with the SAME platform/format/banner so the account helper —
// which imports the same account-manager code (keychain via child_process under
// ESM needs the createRequire shim) — runs identically to the backend.
const common = {
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'esm',
  sourcemap: true,
  minify: false,
  external: [],
  define: {
    '__PLUGIN_VERSION__': JSON.stringify(pkg.version),
    // The esbuild bundle (backend.mjs) is by definition the shipped, production
    // artifact — dev runs `src/server.ts` through tsx (`pnpm dev`) and never the
    // bundle. Bake NODE_ENV=production so isDev()/isProd() are reliable at
    // runtime even though the launchers (Kotlin spawn, ccg foreground.sh) clear
    // or omit NODE_ENV. This is what lets the per-launch auth token default to a
    // RANDOM secret in production (never the shared dev token) when
    // CCG_AUTH_TOKEN is somehow unset — see backend/src/config/environment.ts.
    'process.env.NODE_ENV': JSON.stringify('production'),
    // Keys defined in the root .env, injected at build time — never committed
    // as source constants.
    ...injectedDefine,
  },
  banner: {
    // Prepended verbatim to the top of every bundle, so these run before any
    // bundled module body (including the MCP SDK → eventsource-parser code below).
    js: [
      // Aliased, like the stream globals below: a bundled module that imports
      // `createRequire` under its own name (backend/src/core/extend-kit.ts does,
      // to resolve from a root other than this file) would otherwise collide with
      // this declaration and kill the bundle with "Identifier 'createRequire' has
      // already been declared" before it prints its PORT line.
      `import { createRequire as __ccgCreateRequire } from 'node:module';`,
      `const require = __ccgCreateRequire(import.meta.url);`,
      // Web Streams globals (TransformStream/Readable/Writable) are only guaranteed
      // on the global scope in newer Node runtimes; older or non-standard nodes that
      // the plugin may end up launching expose them only on `node:stream/web`. The
      // bundled MCP SDK pulls in eventsource-parser, whose `class extends
      // TransformStream` is evaluated at module load — a missing global there kills
      // the backend before it can even print its PORT line (#159). Pull them from
      // the module and fill any gap so the bundle loads on any Node >= 16.5.
      `import { TransformStream as __ccgTransformStream, ReadableStream as __ccgReadableStream, WritableStream as __ccgWritableStream } from 'node:stream/web';`,
      `globalThis.TransformStream ??= __ccgTransformStream;`,
      `globalThis.ReadableStream ??= __ccgReadableStream;`,
      `globalThis.WritableStream ??= __ccgWritableStream;`,
    ].join('\n'),
  },
};

// Main backend (WebSocket server). Name stays `backend.mjs` — cli/lib/runtime.sh
// keys the runtime cache off it.
await build({ ...common, entryPoints: ['src/server.ts'], outfile: 'dist/backend.mjs' });

// Terminal account-switch helper, shipped beside backend.mjs in the standalone
// runtime and invoked by `ccg account …`.
await build({ ...common, entryPoints: ['src/cli/account.ts'], outfile: 'dist/account-cli.mjs' });

// Ship the win32 Job Object wrapper next to the bundle. It's a runtime asset (not
// JS to bundle): win-job.ts resolves it via `new URL('./win-job-wrapper.ps1',
// import.meta.url)`, i.e. beside backend.mjs. Both distributables (plugin
// syncResources, standalone tgz) copy it from dist/ alongside backend.mjs.
copyFileSync('src/core/win-job-wrapper.ps1', 'dist/win-job-wrapper.ps1');

// Same deal for the BASH_ENV script the CLI's bash sources on every non-interactive
// start (win-job.ts `utf8BashEnv`). It is what keeps CJK console output from reaching
// the chat as U+FFFD, and utf8BashEnv stays SILENT when the file is absent — so a
// distributable that forgets to carry it degrades invisibly. Keep all three copy
// sites (here, gradle syncResources, standalone tgz) in step. The IDE's fourth
// step — unpacking the plugin JAR onto the user's machine — takes the whole
// `/backend/` tree and needs no entry per file; see vendor/README.md.
copyFileSync('src/core/win-bash-env.sh', 'dist/win-bash-env.sh');

// The bundled desktop-notification executables (macOS terminal-notifier.app,
// Windows ntfytoast.exe). system-notifications/notifier.ts resolves them via
// `new URL('./vendor/…', import.meta.url)`, i.e. a `vendor/` directory beside
// backend.mjs — which is also where they sit relative to notifier.ts in the
// source tree, so the dev (tsx) and bundled runs take the same path. Wiped
// first so a vendor file dropped upstream does not linger in dist/.
// `vendor/README.md` explains what these are; it is copied along with them so
// the answer travels with the files.
// Keep all three copy sites (here, gradle syncResources, standalone tgz) in step.
// The IDE's fourth step — unpacking the plugin JAR onto the user's machine —
// takes the whole `/backend/` tree, so a file added to vendor/ follows there on
// its own. It did not always: it used to copy two names and this directory never
// reached a single Marketplace install. See vendor/README.md.
rmSync('dist/vendor', { recursive: true, force: true });
cpSync('src/system-notifications/vendor', 'dist/vendor', { recursive: true });

// The pseudo-terminal add-on that runs `claude setup-token` (features/node-pty.ts). A native
// add-on cannot be folded into the bundle, so the package is copied whole, with the prebuilt
// binary of every platform it ships (about 4 MB), to `vendor/node-pty/`, where node-pty.ts looks
// first. `vendor/` reaches the plugin and the standalone runtime through the copies above.
const ptyPackage = 'node_modules/@homebridge/node-pty-prebuilt-multiarch';
for (const entry of ['package.json', 'LICENSE', 'lib', 'prebuilds']) {
  cpSync(`${ptyPackage}/${entry}`, `dist/vendor/node-pty/${entry}`, { recursive: true, dereference: true });
}

console.log('Backend bundled successfully');
