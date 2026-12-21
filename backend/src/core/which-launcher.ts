import { existsSync } from 'fs';
import { isAbsolute } from 'path';

/**
 * Pick the launcher cmd.exe would ACTUALLY execute from the output of
 * `where <cmd>` on win32.
 *
 * ## Why this exists
 *
 * `where claude` lists every match in PATH order, INCLUDING the extension-less
 * shell script (e.g. `...\npm\claude`, the MSYS/bash wrapper npm ships alongside
 * `claude.cmd`). cmd.exe never runs that extension-less file — it resolves a bare
 * `claude` through PATHEXT (`.COM;.EXE;.BAT;.CMD;...`). So taking the first line
 * of `where` output points at a file that is NOT what actually runs. That desyncs
 * everything derived from it (install-method detection, the update target) from
 * the binary the backend actually spawns. Choosing the first line whose extension
 * is in PATHEXT restores that agreement.
 *
 * `where` already prints matches in PATH-directory order, so the first
 * PATHEXT-matching line corresponds to the directory cmd.exe reaches first. This
 * is a close model of cmd.exe resolution; the only unmodelled case is multiple
 * executable extensions for `claude` inside a SINGLE directory (e.g. both
 * `claude.exe` and `claude.cmd` there), which does not occur for the launchers we
 * drive.
 *
 * Falls back to the first line when no line carries a PATHEXT extension (unusual —
 * e.g. a bare executable with no extension). Returns null for empty output.
 */
export function pickWin32Launcher(
  whereStdout: string,
  pathext: string = process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD',
): string | null {
  const lines = whereStdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) return null;

  const exts = pathext
    .split(';')
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.length > 0);

  const withExt = lines.find((line) => {
    const dot = line.lastIndexOf('.');
    if (dot < 0) return false;
    return exts.includes(line.slice(dot).toLowerCase());
  });

  return withExt ?? lines[0];
}

/**
 * Whether [command] is an explicit file path rather than a bare name to look up
 * on PATH. `where` / `which` only search PATH and do not accept a path as their
 * pattern: win32 `where` exits 2 with `ERROR: Invalid pattern is specified in
 * "path:pattern"`, and POSIX `which` exits 1. So any path handed to them comes
 * back "not found".
 */
export function isExplicitPath(command: string): boolean {
  return isAbsolute(command) || /[\\/]/.test(command);
}

export interface ResolveExplicitLauncherOptions {
  platform?: NodeJS.Platform;
  pathext?: string;
  exists?: (candidate: string) => boolean;
}

/**
 * Resolve an explicit launcher path (a configured `cliPath`, typically
 * absolute) by checking it on disk instead of asking `where` / `which`.
 *
 * This is the other half of {@link pickWin32Launcher}: a path that reaches
 * cmd.exe goes through PATHEXT too. Given `C:\npm\claude` next to `claude.cmd`,
 * cmd.exe runs `claude.cmd`, never the extension-less MSYS script — so the
 * extension-appended candidates are tried first and the exact path is only the
 * fallback. POSIX has no PATHEXT; the path is used as given.
 *
 * Returns null for a non-path (PATH lookup is the caller's job) and when no
 * candidate exists on disk.
 */
export function resolveExplicitLauncher(
  command: string,
  options: ResolveExplicitLauncherOptions = {},
): string | null {
  if (!isExplicitPath(command)) return null;

  const platform = options.platform ?? process.platform;
  const exists = options.exists ?? existsSync;
  const candidates: string[] = [command];

  if (platform === 'win32') {
    const exts = (options.pathext ?? process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD')
      .split(';')
      .map((e) => e.trim())
      .filter((e) => e.length > 0);
    const lower = command.toLowerCase();
    const alreadyHasExt = exts.some((ext) => lower.endsWith(ext.toLowerCase()));
    if (!alreadyHasExt) {
      // PATHEXT matches win over an extension-less file of the same basename.
      candidates.unshift(...exts.map((ext) => `${command}${ext}`));
    }
  }

  return candidates.find((candidate) => exists(candidate)) ?? null;
}
