/*
 * A file dropped on the chat in a Windows IDE can reach us as a bare name: the browser inside
 * IDEA 2024.2 hands the plugin the name of each dragged file and not where it is. The files being
 * dragged out of Explorer, or off the desktop, are the ones selected there, so their full paths
 * are read from the shell. An IDE on a WSL project asks from inside the distro, and gets the paths
 * as the distro sees them.
 */

import { execFile } from 'child_process';
import { win32 } from 'path';
import { insideWsl, windowsProgram } from '../../bridge/wsl-windows';
import { isPowerShellUsable } from '../win-job';
import { toWslPath } from '../wsl-path';
import type { DraggedFile } from './macDragPasteboard';

const READ_TIMEOUT_MS = 10_000;

// No double quotes: Node quotes the script for the command line and they do not survive. The paths
// leave as UTF-8 bytes, because the console code page garbles names in other alphabets.
const SCRIPT = [
  '$shell = New-Object -ComObject Shell.Application',
  '$paths = New-Object System.Collections.Generic.List[string]',
  'foreach ($window in $shell.Windows()) {',
  '  try { foreach ($item in $window.Document.SelectedItems()) { $paths.Add($item.Path) } } catch { }',
  '}',
  'try {',
  // 8 is the desktop's window class; the desktop is not among the Explorer windows.
  '  $handle = 0',
  '  $desktop = $shell.Windows().FindWindowSW(0, 0, 8, [ref]$handle, 1)',
  '  foreach ($item in $desktop.Document.SelectedItems()) { $paths.Add($item.Path) }',
  '} catch { }',
  '$bytes = [System.Text.Encoding]::UTF8.GetBytes(($paths -join [char]10))',
  '$out = [Console]::OpenStandardOutput()',
  '$out.Write($bytes, 0, $bytes.Length)',
  '$out.Flush()',
].join('\n');

/** The files selected in Explorer and on the desktop; none where PowerShell cannot be launched. */
export function readWindowsExplorerSelection(): Promise<DraggedFile[]> {
  const fromWsl = insideWsl();
  // The check is about this Windows computer's own PowerShell; from a distro the launch itself tells.
  if (!fromWsl && !isPowerShellUsable()) return Promise.resolve([]);
  return new Promise((resolve, reject) => {
    execFile(
      fromWsl ? windowsProgram('powershell.exe') : 'powershell',
      ['-NoProfile', '-STA', '-Command', SCRIPT],
      { timeout: READ_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
      (error, stdout) => {
        if (error) {
          reject(error);
          return;
        }
        const paths = String(stdout).split(/\r?\n/).filter((line) => line.length > 0);
        resolve(
          paths.map((path) => ({
            path: fromWsl ? (toWslPath(path) as string) : path,
            name: win32.basename(path),
          })),
        );
      },
    );
  });
}
