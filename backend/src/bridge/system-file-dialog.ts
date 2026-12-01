/**
 * The operating system's own windows for choosing files and folders: Explorer, Finder, or the
 * Linux desktop's. Both bridges use them, so a pick looks the same in every IDE version and in
 * standalone mode. The IDE draws its own window only where these cannot serve (see
 * `JetBrainsBridge.pickFiles`).
 */

import { isPowerShellUsable } from '../core/win-job';
import { pickWithLinuxDialog, saveWithLinuxDialog } from './linux-file-dialog';
import { pickWithMacDialog, saveWithMacDialog } from './mac-file-dialog';
import { pickWithWindowsDialog, saveWithWindowsDialog } from './windows-file-dialog';
import { insideWsl } from './wsl-windows';

export type PickMode = 'files' | 'folders' | 'both';

/** False only where it is already known that no window can be opened; a later failure still throws. */
export function canOpenSystemDialog(): boolean {
  return process.platform !== 'win32' || isPowerShellUsable();
}

export function pickWithSystemDialog(mode: PickMode, multiple: boolean): Promise<{ paths: string[] }> {
  if (process.platform === 'darwin') return pickWithMacDialog(mode, multiple);
  if (process.platform === 'win32' || insideWsl()) return pickWithWindowsDialog(mode, multiple);
  return pickWithLinuxDialog(mode, multiple);
}

export function saveWithSystemDialog(suggestedName: string): Promise<string | null> {
  if (process.platform === 'darwin') return saveWithMacDialog(suggestedName);
  if (process.platform === 'win32' || insideWsl()) return saveWithWindowsDialog(suggestedName);
  return saveWithLinuxDialog(suggestedName);
}
