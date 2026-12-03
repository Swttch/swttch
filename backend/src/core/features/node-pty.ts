import { chmodSync } from 'fs';
import { createRequire } from 'module';
import { dirname, join } from 'path';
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

/**
 * On macOS and Linux the library starts every terminal through a small helper program,
 * `spawn-helper`, and the operating system refuses to run it without the execute bit. The package
 * ships it with the bit, but a copy made on Windows, an archive made there, or a zip unpacked by an
 * IDE can drop it, and then the first terminal fails with a permission error. So the bit is set
 * again before the library is used. Windows has no such bit, and a failure here is not a reason to
 * give up: the load that follows tells whether a terminal can start.
 */
export function ensureSpawnHelperExecutable(
  packageRoot: string,
  platform: string = process.platform,
  arch: string = process.arch,
  chmod: (file: string, mode: number) => void = chmodSync,
): void {
  if (platform === 'win32') return;
  for (const dir of [join('build', 'Release'), join('prebuilds', `${platform}-${arch}`)]) {
    try {
      chmod(join(packageRoot, dir, 'spawn-helper'), 0o755);
    } catch {
      // The file is not there (another platform's folder, or a build that has no helper).
    }
  }
}

export function loadNodePty(): PtyModule | null {
  if (cached !== undefined) return cached;
  const load = createRequire(import.meta.url);
  const candidates = [fileURLToPath(new URL('./vendor/node-pty/lib/index.js', import.meta.url)), PACKAGE_NAME];
  for (const candidate of candidates) {
    try {
      // The package's own folder is two levels above its entry file, `<root>/lib/index.js`.
      const entry = candidate === PACKAGE_NAME ? load.resolve(candidate) : candidate;
      ensureSpawnHelperExecutable(dirname(dirname(entry)));
      cached = load(candidate) as PtyModule;
      return cached;
    } catch {
      // Try the next place.
    }
  }
  cached = null;
  return null;
}
