/**
 * Reaching Windows from a backend inside WSL. The person looks at Windows there, so file windows and
 * opened files are Windows' own.
 */

import { existsSync } from 'fs';

export function insideWsl(): boolean {
  return process.platform === 'linux' && Boolean(process.env.WSL_DISTRO_NAME);
}

const PROGRAMS = {
  'powershell.exe': '/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe',
  'explorer.exe': '/mnt/c/Windows/explorer.exe',
};

/** A distro can leave Windows' folders off the PATH (`appendWindowsPath=false`); the full path still runs. */
export function windowsProgram(name: keyof typeof PROGRAMS): string {
  return existsSync(PROGRAMS[name]) ? PROGRAMS[name] : name;
}
