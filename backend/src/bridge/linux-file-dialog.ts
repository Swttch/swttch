/**
 * The desktop's file windows on Linux: `kdialog` on KDE, `zenity` elsewhere, each standing in for
 * the other when it is not installed.
 */

import { execFile } from 'child_process';
import { homedir } from 'os';
import { join } from 'path';
import type { PickMode } from './system-file-dialog';

type Tool = 'zenity' | 'kdialog';

function preferred(): Tool[] {
  return /KDE/i.test(process.env.XDG_CURRENT_DESKTOP ?? '') ? ['kdialog', 'zenity'] : ['zenity', 'kdialog'];
}

/**
 * Both programs print the chosen paths in the locale's character set. A backend started without a
 * UTF-8 locale would get `?` for every letter of a Korean name, so it asks for UTF-8 itself.
 */
function utf8Env(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  if (/utf-?8/i.test(env.LC_ALL || env.LC_CTYPE || env.LANG || '')) return env;
  delete env.LC_ALL;
  env.LC_CTYPE = 'C.UTF-8';
  return env;
}

/** The chosen lines, or null when the person cancelled. */
async function run(tools: Tool[], args: (tool: Tool) => string[]): Promise<string[] | null> {
  let reason = 'neither zenity nor kdialog is installed';
  for (const tool of tools) {
    const outcome = await new Promise<{ lines: string[] | null } | { failed: string }>((resolve) => {
      // Not the backend's own folder, which is the plugin's: the window would start there.
      execFile(tool, args(tool), { env: utf8Env(), cwd: homedir() }, (err, stdout, stderr) => {
        if (!err) {
          resolve({ lines: String(stdout).split('\n').filter((line) => line.length > 0) });
          return;
        }
        // A number is the program's exit code; a string such as ENOENT means it never ran.
        const code = (err as { code?: number | string }).code;
        // Exit code 1 is a cancel, unless the program could not reach a screen at all.
        if (code === 1 && !/cannot open display|could not connect to display/i.test(String(stderr))) {
          resolve({ lines: null });
          return;
        }
        resolve({ failed: `${tool}: ${String(stderr).trim() || err.message}` });
      });
    });
    if ('lines' in outcome) return outcome.lines;
    console.error('[node-backend]', 'The file window failed:', outcome.failed);
    if (!outcome.failed.includes('ENOENT')) reason = outcome.failed;
  }
  throw new Error(`The file dialog could not be opened: ${reason}`);
}

export async function pickWithLinuxDialog(mode: PickMode, multiple: boolean): Promise<{ paths: string[] }> {
  const folders = mode === 'folders';
  const noun = folders ? 'folder' : 'file';
  // kdialog picks one folder only.
  const tools: Tool[] = folders && multiple ? ['zenity', 'kdialog'] : preferred();
  const lines = await run(tools, (tool) => {
    if (tool === 'zenity') {
      return [
        '--file-selection',
        `--title=${multiple ? `Select ${noun}s` : `Select a ${noun}`}`,
        ...(folders ? ['--directory'] : []),
        ...(multiple ? ['--multiple', '--separator=\n'] : []),
      ];
    }
    if (folders) return ['--getexistingdirectory', homedir()];
    return ['--getopenfilename', homedir(), ...(multiple ? ['--multiple', '--separate-output'] : [])];
  });
  return { paths: lines ?? [] };
}

export async function saveWithLinuxDialog(suggestedName: string): Promise<string | null> {
  const lines = await run(preferred(), (tool) =>
    tool === 'zenity'
      ? ['--file-selection', '--save', '--confirm-overwrite', '--title=Save File', `--filename=${join(homedir(), suggestedName)}`]
      : ['--getsavefilename', join(homedir(), suggestedName)],
  );
  return lines?.[0] ?? null;
}
