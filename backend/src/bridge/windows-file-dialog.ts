/**
 * The Windows file window, opened by a PowerShell child of this backend.
 *
 * Both bridges use it: standalone for every pick, and JetBrains mode where the IDE's own use of
 * the same window loses the extensions of several picked files.
 *
 * Two things in the script are there for a reason:
 *
 * - The window is owned by a form that is shown, invisible, and kept on top. A background process
 *   may not take the foreground, so without that owner the window opens behind the browser or the
 *   IDE and nothing seems to happen. The owner stands on the screen the pointer is on.
 * - The paths leave as UTF-8 bytes. The console code page garbles names in other alphabets, and
 *   changing it would change the person's terminal and the language the window is drawn in.
 *
 * The script holds no double quotes: Node quotes it for the command line and they do not survive.
 */

import { execFile } from 'child_process';
import { assertPowerShellUsable } from '../core/win-job';

export type PickMode = 'files' | 'folders' | 'both';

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

function dialogScript(mode: PickMode, multiple: boolean): string {
  // FolderBrowserDialog picks one folder only.
  const dialog = mode === 'folders'
    ? [
        '$dialog = New-Object System.Windows.Forms.FolderBrowserDialog',
        "$dialog.Description = 'Select a folder'",
        "if ($dialog.ShowDialog($owner) -eq 'OK') { $chosen = $dialog.SelectedPath }",
      ]
    : [
        '$dialog = New-Object System.Windows.Forms.OpenFileDialog',
        "$dialog.Title = 'Select files'",
        "$dialog.Filter = 'All files (*.*)|*.*'",
        ...(multiple ? ['$dialog.Multiselect = $true'] : []),
        "if ($dialog.ShowDialog($owner) -eq 'OK') { $chosen = $dialog.FileNames -join [char]10 }",
      ];
  return [...OWNER, ...dialog, ...ANSWER].join('\n');
}

export function pickWithWindowsDialog(mode: PickMode, multiple: boolean): Promise<{ paths: string[] }> {
  return new Promise((resolve, reject) => {
    // Say why instead of answering as if the person had cancelled: an empty answer here
    // reads as "you chose nothing", and the dialog they are waiting for never appears.
    try {
      assertPowerShellUsable('Choosing files');
    } catch (err) {
      reject(err);
      return;
    }
    // The script is one argument (no shell interpolation). `windowsHide` stays off: it would
    // hide the very window this is here to show.
    execFile('powershell', ['-NoProfile', '-STA', '-Command', dialogScript(mode, multiple)], (err, stdout) => {
      if (err) {
        console.error('[node-backend]', 'pickFiles failed:', err.message);
        reject(new Error(`The file dialog could not be opened: ${err.message.split('\n')[0]}`));
        return;
      }
      resolve({ paths: String(stdout).split(/\r?\n/).filter((p) => p.length > 0) });
    });
  });
}
