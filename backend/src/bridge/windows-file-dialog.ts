/**
 * The Explorer file and folder windows, opened by a PowerShell child of this backend. A backend
 * inside WSL opens the same windows through Windows PowerShell.
 *
 * Three things in the scripts are there for a reason:
 *
 * - The window is owned by a form that is shown, invisible, and kept on top. A background process
 *   may not take the foreground, so without that owner the window opens behind the browser or the
 *   IDE and nothing seems to happen. The owner stands on the screen the pointer is on.
 * - The paths leave as UTF-8 bytes. The console code page garbles names in other alphabets, and
 *   changing it would change the person's terminal and the language the window is drawn in.
 * - Anything that is not a fixed line goes in through the environment (the folder window's source,
 *   the suggested name). Node quotes the script for the command line, where double quotes do not
 *   survive, and text after `-Command` would run as script.
 */

import { execFile } from 'child_process';
import { assertPowerShellUsable } from '../core/win-job';
import { toWslPath } from '../core/wsl-path';
import { FOLDER_WINDOW_SOURCE } from './windows-folder-window';
import type { PickMode } from './system-file-dialog';
import { windowsProgram } from './wsl-windows';

const OWNER = [
  'Add-Type -AssemblyName System.Windows.Forms, System.Drawing',
  "$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; FormBorderStyle = 'None'; Opacity = 0; StartPosition = 'Manual'; Width = 1; Height = 1 }",
  '$area = [System.Windows.Forms.Screen]::FromPoint([System.Windows.Forms.Cursor]::Position).WorkingArea',
  '$owner.Location = New-Object System.Drawing.Point(($area.X + [int]($area.Width / 6)), ($area.Y + [int]($area.Height / 8)))',
  '$owner.Show()',
  '$owner.Activate()',
];

const ANSWER = [
  '$owner.Dispose()',
  'if ($chosen) {',
  '  $bytes = [System.Text.Encoding]::UTF8.GetBytes($chosen)',
  '  $out = [Console]::OpenStandardOutput()',
  '  $out.Write($bytes, 0, $bytes.Length)',
  '  $out.Flush()',
  '}',
];

function filesScript(multiple: boolean): string[] {
  return [
    '$dialog = New-Object System.Windows.Forms.OpenFileDialog',
    `$dialog.Title = '${multiple ? 'Select files' : 'Select a file'}'`,
    "$dialog.Filter = 'All files (*.*)|*.*'",
    ...(multiple ? ['$dialog.Multiselect = $true'] : []),
    "if ($dialog.ShowDialog($owner) -eq 'OK') { $chosen = $dialog.FileNames -join [char]10 }",
  ];
}

function foldersScript(multiple: boolean): string[] {
  const title = multiple ? 'Select folders' : 'Select a folder';
  return [
    'try {',
    '  Add-Type -TypeDefinition $env:CCG_DIALOG_CS -ErrorAction Stop',
    `  $picked = [Ccg.FolderWindow]::Show($owner.Handle, $${multiple}, '${title}')`,
    '  if ($picked) { $chosen = $picked -join [char]10 }',
    '} catch {',
    // Where the Explorer folder window cannot be made, the old folder tree still picks one.
    '  $dialog = New-Object System.Windows.Forms.FolderBrowserDialog',
    `  $dialog.Description = '${title}'`,
    "  if ($dialog.ShowDialog($owner) -eq 'OK') { $chosen = $dialog.SelectedPath }",
    '}',
  ];
}

function saveScript(suggestedName: string): string[] {
  // A JSON file is offered as one; anything else is not filtered to a kind it is not.
  const filter = suggestedName.toLowerCase().endsWith('.json')
    ? 'JSON (*.json)|*.json|All files (*.*)|*.*'
    : 'All files (*.*)|*.*';
  return [
    '$dialog = New-Object System.Windows.Forms.SaveFileDialog',
    '$dialog.FileName = $env:CCG_DIALOG_NAME',
    `$dialog.Filter = '${filter}'`,
    "if ($dialog.ShowDialog($owner) -eq 'OK') { $chosen = $dialog.FileName }",
  ];
}

/** Runs [body] between the owner and the answer, and returns the lines it chose. */
function run(what: string, body: string[], extra: Record<string, string>): Promise<string[]> {
  const fromWsl = process.platform === 'linux';
  return new Promise((resolve, reject) => {
    // Say why instead of answering as if the person had cancelled: an empty answer here
    // reads as "you chose nothing", and the dialog they are waiting for never appears.
    if (!fromWsl) {
      try {
        assertPowerShellUsable(what);
      } catch (err) {
        reject(err);
        return;
      }
    }
    const env: NodeJS.ProcessEnv = { ...process.env, ...extra };
    // Windows programs started from WSL see only the variables named here.
    if (fromWsl) env.WSLENV = [process.env.WSLENV, ...Object.keys(extra)].filter(Boolean).join(':');
    // The script is one argument (no shell interpolation). `windowsHide` stays off: it would
    // hide the very window this is here to show.
    execFile(
      fromWsl ? windowsProgram('powershell.exe') : 'powershell',
      ['-NoProfile', '-STA', '-Command', [...OWNER, ...body, ...ANSWER].join('\n')],
      { env },
      (err, stdout) => {
        if (err) {
          console.error('[node-backend]', 'The Explorer window failed:', err.message);
          reject(new Error(`The file dialog could not be opened: ${err.message.split('\n')[0]}`));
          return;
        }
        const lines = String(stdout).split(/\r?\n/).filter((line) => line.length > 0);
        resolve(fromWsl ? lines.map((line) => toWslPath(line) as string) : lines);
      },
    );
  });
}

export async function pickWithWindowsDialog(mode: PickMode, multiple: boolean): Promise<{ paths: string[] }> {
  if (mode === 'folders') {
    return { paths: await run('Choosing a folder', foldersScript(multiple), { CCG_DIALOG_CS: FOLDER_WINDOW_SOURCE }) };
  }
  return { paths: await run('Choosing files', filesScript(multiple), {}) };
}

export async function saveWithWindowsDialog(suggestedName: string): Promise<string | null> {
  const [path] = await run('Choosing where to save', saveScript(suggestedName), { CCG_DIALOG_NAME: suggestedName });
  return path ?? null;
}
