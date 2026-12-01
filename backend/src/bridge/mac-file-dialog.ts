/**
 * The Finder file and folder windows, opened with `osascript`. The scripts activate themselves
 * first: a background process otherwise opens its window behind the browser or the IDE.
 */

import { execFile } from 'child_process';
import type { PickMode } from './system-file-dialog';

/** The script's output lines, or null when the person cancelled. */
function run(script: string, args: string[] = []): Promise<string[] | null> {
  return new Promise((resolve, reject) => {
    execFile('osascript', ['-e', script, ...args], (err, stdout, stderr) => {
      if (err) {
        // -128 is AppleScript's "User canceled".
        if (String(stderr).includes('-128')) {
          resolve(null);
          return;
        }
        console.error('[node-backend]', 'The Finder window failed:', err.message);
        reject(new Error(`The file dialog could not be opened: ${String(stderr).trim() || err.message}`));
        return;
      }
      resolve(String(stdout).split('\n').filter((line) => line.length > 0));
    });
  });
}

export async function pickWithMacDialog(mode: PickMode, multiple: boolean): Promise<{ paths: string[] }> {
  // 'both' picks files: a Finder window takes one of the two kinds.
  const kind = mode === 'folders' ? 'folder' : 'file';
  const script = multiple
    ? [
        'activate',
        `set chosen to choose ${kind} with prompt "Select ${kind}s" with multiple selections allowed`,
        'set posixPaths to ""',
        'repeat with f in chosen',
        '  set posixPaths to posixPaths & POSIX path of f & "\\n"',
        'end repeat',
        'return posixPaths',
      ].join('\n')
    : ['activate', `return POSIX path of (choose ${kind} with prompt "Select a ${kind}")`].join('\n');
  return { paths: (await run(script)) ?? [] };
}

export async function saveWithMacDialog(suggestedName: string): Promise<string | null> {
  // The name is passed as an argument rather than interpolated into the script, so a quote in it
  // cannot end the string and run as AppleScript.
  const script = [
    'on run argv',
    '  activate',
    '  set chosen to choose file name with prompt "Save File" default name (item 1 of argv)',
    '  return POSIX path of chosen',
    'end run',
  ].join('\n');
  const lines = await run(script, [suggestedName]);
  return lines?.[0] ?? null;
}
