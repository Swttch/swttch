import { createRequire } from 'module';
import { fileURLToPath } from 'url';

/**
 * The pseudo-terminal library, loaded on demand (#766).
 *
 * `claude setup-token` draws its screen with a terminal UI and prints nothing at all when it is
 * not attached to a terminal, so the backend cannot read it through pipes the way it reads
 * `claude auth login`. A pseudo-terminal gives it one.
 *
 * The package is `@homebridge/node-pty-prebuilt-multiarch`: it carries a prebuilt binary for every
 * platform the product runs on (Windows, macOS, Linux; x64 and arm64), so nothing is compiled
 * on the user's machine. It is a native add-on, so it cannot be folded into the esbuild bundle
 * like every other dependency. The build copies the package to `vendor/node-pty/` beside
 * `backend.mjs` (backend/esbuild.mjs), the same place the notifier binaries ship to, and this
 * file looks there first. The source run under tsx has no such folder and falls back to the
 * package in `node_modules`.
 *
 * Loading can fail (a platform the package has no binary for, a copy that did not ship). That is
 * answered with null rather than a throw, so only the feature that needs a terminal is lost.
 */

export interface PtyProcess {
  onData(listener: (data: string) => void): unknown;
  onExit(listener: (event: { exitCode: number }) => void): unknown;
  write(data: string): void;
  kill(): void;
}

export interface PtySpawnOptions {
  name: string;
  cols: number;
  rows: number;
  cwd?: string;
  env: Record<string, string>;
}

export interface PtyModule {
  spawn(file: string, args: string[], options: PtySpawnOptions): PtyProcess;
}

// A variable, not a literal: esbuild follows `require('literal')` into the bundle, and a native
// add-on must not be followed.
const PACKAGE_NAME = '@homebridge/node-pty-prebuilt-multiarch';

let cached: PtyModule | null | undefined;

export function loadNodePty(): PtyModule | null {
  if (cached !== undefined) return cached;
  const load = createRequire(import.meta.url);
  const candidates = [fileURLToPath(new URL('./vendor/node-pty/lib/index.js', import.meta.url)), PACKAGE_NAME];
  for (const candidate of candidates) {
    try {
      cached = load(candidate) as PtyModule;
      return cached;
    } catch {
      // Try the next place.
    }
  }
  cached = null;
  return null;
}
