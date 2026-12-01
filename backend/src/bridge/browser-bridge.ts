import type { HostClipboardContents } from '../core/types';
import type { CommitMessageShortcut } from '../shared';
import { execFile, spawn } from 'child_process';
import { writeFile } from 'fs/promises';
import { dirname } from 'path';
import type { Bridge } from './bridge-interface';
import { readMergedSettings } from '../core/features/settings';
import { isBackendDebugOn, setBackendDebugFloor } from '../core/features/debugLogging';
import { Claude } from '../core/claude';
import { assertPowerShellUsable, isPowerShellUsable } from '../core/win-job';
import { detectInstalledEditors } from '../core/features/detectEditors';
import { resolveOpenAtLine } from '../core/features/appDetection/openAtLine';
import {
  parseCustomIntegrationArguments,
  expandTargetPathArgument,
  expandLineArguments,
  TargetPathArgument,
} from '../core/features/appDetection/customIntegration';

/** Sentinel `openFilesWith` value meaning "use the configured custom editor". */
export const OPEN_FILES_WITH_CUSTOM = '$custom';

/**
 * Browser-mode bridge for dev environment.
 * Uses OS-native commands for file opening; other IDE-specific
 * operations are no-ops since there is no IDE host.
 */
export class BrowserBridge implements Bridge {
  // The OS opener (xdg-open/open/explorer) only takes a path, so a line is honored
  // by asking the chosen editor itself (see resolveOpenAtLine). Without a chosen
  // editor, or with one that has no way to take a line, the file opens at the top.
  async openFile(path: string, line?: number, column?: number, workingDir?: string): Promise<void> {
    // Per-project first, global as the fallback: which editor opens a file is an
    // ordinary per-project choice, the same one a terminal user makes (issue #7).
    const { settings } = await readMergedSettings(workingDir);
    const openFilesWith = settings['openFilesWith'] as string | null;
    const custom = settings['openFilesWithCustom'] as
      | { path?: string; arguments?: string }
      | null
      | undefined;

    // 1) Custom editor: a user-provided executable/app + argument template.
    if (openFilesWith === OPEN_FILES_WITH_CUSTOM && custom?.path) {
      const argv = parseCustomIntegrationArguments(custom.arguments || TargetPathArgument);
      const args = expandLineArguments(expandTargetPathArgument(argv, path), line, column);
      return this.launchApp(custom.path, args);
    }

    // 2) A named, detected editor — resolve its launch path, then launch.
    if (openFilesWith && openFilesWith !== OPEN_FILES_WITH_CUSTOM) {
      const editors = await detectInstalledEditors();
      const match = editors.find((e) => e.name === openFilesWith);
      if (match) {
        if (line !== undefined && line > 0) {
          const atLine = await resolveOpenAtLine(match.id, match.path, path, line, column);
          if (atLine?.kind === 'url') return this.launchOsDefault(atLine.url);
          if (atLine?.kind === 'exec') return this.spawnDetached(atLine.command, atLine.args);
        }
        return this.launchApp(match.path, [path]);
      }
      // Uninstalled/renamed → fall through to the OS default opener.
    }

    // 3) OS default opener.
    return this.launchOsDefault(this.toOsPath(path));
  }

  async openFileWithSystemApp(path: string): Promise<void> {
    return this.launchOsDefault(this.toOsPath(path));
  }

  /** Show a file in the OS file manager with the file selected (its folder, where the OS cannot select). */
  async revealFile(path: string): Promise<void> {
    const osPath = this.toOsPath(path);
    return new Promise<void>((resolve, reject) => {
      const done = (err: Error | null) => {
        if (err) {
          console.error('[node-backend]', 'Failed to reveal file:', err.message);
          reject(err);
          return;
        }
        resolve();
      };
      if (process.platform === 'darwin') {
        execFile('open', ['-R', osPath], done);
      } else if (process.platform === 'win32') {
        // explorer exits 1 even when it showed the file, as for opening one.
        execFile('explorer', ['/select,', osPath], (err) => {
          const exitCode = (err as { code?: unknown } | null)?.code;
          done(err && exitCode !== 1 ? err : null);
        });
      } else {
        execFile('xdg-open', [dirname(osPath)], done);
      }
    });
  }

  /**
   * Launch an app with args. On macOS a `.app` bundle is opened via `open -a`
   * (the OS resolves the real executable); elsewhere the path is spawned
   * directly, detached so it outlives the backend.
   */
  private launchApp(appPath: string, args: string[]): Promise<void> {
    return new Promise<void>((resolve) => {
      const done = (err: Error | null) => {
        if (err) {
          console.error('[node-backend]', 'Failed to open file:', err.message);
        }
        resolve();
      };
      if (process.platform === 'darwin' && appPath.endsWith('.app')) {
        execFile('open', ['-a', appPath, ...args], done);
      } else {
        try {
          spawn(appPath, args, { stdio: 'ignore', detached: true }).unref();
          resolve();
        } catch (e) {
          done(e as Error);
        }
      }
    });
  }

  /** Run an editor's launcher directly, detached so it outlives the backend. */
  private spawnDetached(command: string, args: string[]): Promise<void> {
    try {
      const child = spawn(command, args, { stdio: 'ignore', detached: true });
      // A launcher that is missing reports it on the child, not by throwing.
      child.on('error', (err) => {
        console.error('[node-backend]', 'Failed to open file:', err.message);
      });
      child.unref();
    } catch (e) {
      console.error('[node-backend]', 'Failed to open file:', (e as Error).message);
    }
    return Promise.resolve();
  }

  /**
   * Open a path or URL with the OS default handler. Rejects when the opener itself
   * fails, so a click that opened nothing is reported instead of acked as a success.
   */
  private launchOsDefault(target: string): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const done = (err: Error | null) => {
        if (err) {
          console.error('[node-backend]', 'Failed to open file:', err.message);
          reject(err);
          return;
        }
        resolve();
      };
      if (process.platform === 'darwin') {
        execFile('open', [target], done);
      } else if (process.platform === 'win32') {
        // 'explorer' avoids cmd's & / special-char parsing issues. It exits 1 even when
        // it opened the file, so only a failure to start it counts as an error.
        execFile('explorer', [target], (err) => {
          // execFile reports a non-zero exit as `code: <number>` and a failed start as `code: 'ENOENT'`.
          const exitCode = (err as { code?: unknown } | null)?.code;
          done(err && exitCode !== 1 ? err : null);
        });
      } else {
        execFile('xdg-open', [target], done);
      }
    });
  }

  /**
   * A file path in the spelling the OS opener expects. Windows' explorer reads a
   * forward-slash path as something else (it opens the Documents folder instead of the
   * file), so a path the webview normalized to `C:/…` must go back to backslashes.
   */
  private toOsPath(path: string): string {
    return process.platform === 'win32' ? path.replace(/\//g, '\\') : path;
  }

  async openDiff(): Promise<void> {
    // no-op: diff viewer not available in browser mode
  }

  // no-op both ways: in a browser the webview opens and closes the diff itself
  // (a tab of its own or an overlay), so there is no window on this side to act
  // on. The backend still calls these unconditionally — which surface is in use
  // is the setting's business, not the caller's.
  async openDiffTab(): Promise<void> {
    // no-op
  }

  async closeDiffTab(): Promise<void> {
    // no-op
  }

  async applyDiff(): Promise<{ applied: boolean }> {
    return { applied: false };
  }

  async rejectDiff(): Promise<void> {
    // no-op
  }

  async closeDiff(): Promise<void> {
    // no-op: nothing was opened, since openDiff is a no-op here too
  }

  async refreshFiles(): Promise<void> {
    // no-op: browser mode has no IDE editor tabs to reload
  }

  /**
   * no-op: standalone has no host drawing a review of its own.
   *
   * A genuine no-op, unlike watchFile below. The review here is always drawn by
   * the webview, which is told over its own WebSocket — there is no second
   * surface to notify, so nothing is missing. The judgement is "would a user of
   * this environment be worse off without it": they would not.
   */
  async notifyReviewBaseChanged(): Promise<void> {
    // no-op
  }

  /** no-op, for the same reason: the webview redraws its own review. */
  async redrawReview(): Promise<void> {
    // no-op
  }

  /**
   * Watch the file ourselves, because standalone has no host to ask (#359).
   *
   * NOT a no-op like the rest of this class. The others are no-ops because the
   * thing they do — open an editor tab, reload one — only exists inside an IDE.
   * Noticing that a file changed is not like that: it matters just as much to
   * someone running the backend from a terminal, and the first cut of #359
   * shipped with only the IDE path wired up, so standalone users had no warning
   * at all until an approval was already blocked.
   *
   * `fs.watch` fires more than once for a single save on some platforms, and
   * fires for metadata changes too, so the content is compared before the
   * caller is told. That keeps a save that rewrote identical bytes from
   * interrupting a review that is still valid.
   */
  async watchFile(filePath: string, onChanged: () => void): Promise<() => void> {
    const { watch } = await import('fs');
    const { readFile } = await import('fs/promises');

    let lastSeen: string | null = null;
    try {
      lastSeen = await readFile(filePath, 'utf8');
    } catch {
      // Unreadable now (a Write creating a new file): a later create still
      // counts as a change, which is what leaving this null expresses.
    }

    let closed = false;
    let watcher: import('fs').FSWatcher | undefined;

    try {
      watcher = watch(filePath, { persistent: false }, () => {
        if (closed) return;
        void readFile(filePath, 'utf8')
          .then((current) => {
            if (closed || current === lastSeen) return;
            lastSeen = current;
            onChanged();
          })
          .catch(() => {
            // Deleted or briefly replaced mid-save. The approval gate reads the
            // file itself and will report it properly; guessing here would fire
            // on every editor that saves via rename.
          });
      });
      watcher.on('error', (err) => {
        console.error('[node-backend]', `Stopped watching ${filePath}:`, err);
      });
    } catch (err) {
      // Watching is best effort by contract — the gate is what protects the
      // file — so a platform that refuses gets no warning rather than an error.
      console.error('[node-backend]', `Could not watch ${filePath}:`, err);
    }

    return () => {
      closed = true;
      watcher?.close();
    };
  }

  async createSession(_workingDir?: string): Promise<void> {
    // no-op: handled by session reset in browser mode
  }

  async newTab(_workingDir?: string, _path?: string): Promise<void> {
    // no-op here: a browser tab is the page's own to open (window.open in BrowserAdapter),
    // so the request that reaches this backend came from a client that already did it.
  }

  async openTab(_path: string, _workingDir?: string): Promise<void> {
    // no-op here for the same reason: the page opens or reuses its own browser tab.
  }

  async setTabName(_panelId: string, _name: string): Promise<void> {
    // no-op: the name labels an IDE tab, and browser mode has none. A browser
    // client can still be told to rename (the tunnel shares one session with
    // the IDE), so this is silent rather than an error.
  }

  async openUrl(url: string): Promise<void> {
    return new Promise<void>((resolve) => {
      const cb = (err: Error | null) => {
        if (err) {
          console.error('[node-backend]', 'Failed to open URL:', err.message);
        }
        resolve();
      };

      if (process.platform === 'darwin') {
        execFile('open', [url], cb);
      } else if (process.platform === 'win32') {
        // Use rundll32 to open URL — avoids cmd.exe & character parsing issues
        execFile('rundll32', ['url.dll,FileProtocolHandler', url], cb);
      } else {
        execFile('xdg-open', [url], cb);
      }
    });
  }

  async pickFiles(options: {
    mode: 'files' | 'folders' | 'both';
    multiple?: boolean;
  }): Promise<{ paths: string[] }> {
    const { mode, multiple = true } = options;

    if (process.platform === 'darwin') {
      return this.pickFilesMacOS(mode, multiple);
    } else if (process.platform === 'win32') {
      return this.pickFilesWindows(mode, multiple);
    } else {
      return this.pickFilesLinux(mode, multiple);
    }
  }

  private pickFilesMacOS(mode: string, multiple: boolean): Promise<{ paths: string[] }> {
    return new Promise((resolve) => {
      let script: string;
      const multipleClause = multiple ? ' with multiple selections allowed' : '';

      if (mode === 'folders') {
        if (multiple) {
          script = `
            set chosen to choose folder with prompt "Select folders"${multipleClause}
            set posixPaths to ""
            repeat with f in chosen
              set posixPaths to posixPaths & POSIX path of f & "\\n"
            end repeat
            return posixPaths
          `;
        } else {
          script = `return POSIX path of (choose folder with prompt "Select a folder")`;
        }
      } else {
        // mode === 'files' or 'both'
        if (multiple) {
          script = `
            set chosen to choose file with prompt "Select files"${multipleClause}
            set posixPaths to ""
            repeat with f in chosen
              set posixPaths to posixPaths & POSIX path of f & "\\n"
            end repeat
            return posixPaths
          `;
        } else {
          script = `return POSIX path of (choose file with prompt "Select a file")`;
        }
      }

      // osascript -e requires shell for proper AppleScript escaping
      // but the script content is fully controlled (no user input in the script itself)
      execFile('osascript', ['-e', script], (err, stdout) => {
        if (err) {
          // 사용자가 취소하면 에러가 발생 — 빈 배열 반환
          console.error('[node-backend]', 'pickFiles cancelled or failed:', err.message);
          resolve({ paths: [] });
          return;
        }

        const paths = stdout.trim().split('\n').filter((p) => p.length > 0);
        resolve({ paths });
      });
    });
  }

  private pickFilesWindows(mode: string, multiple: boolean): Promise<{ paths: string[] }> {
    return new Promise((resolve, reject) => {
      // Say why instead of answering as if the person had cancelled: an empty answer here
      // reads as "you chose nothing", and the dialog they are waiting for never appears.
      try {
        assertPowerShellUsable('Choosing files');
      } catch (err) {
        reject(err);
        return;
      }
      let script: string;

      if (mode === 'folders') {
        // FolderBrowserDialog — 단일 선택만 지원
        script = `
Add-Type -AssemblyName System.Windows.Forms
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = "Select a folder"
if ($dialog.ShowDialog() -eq 'OK') {
  Write-Output $dialog.SelectedPath
}`;
      } else {
        // OpenFileDialog
        script = `
Add-Type -AssemblyName System.Windows.Forms
$dialog = New-Object System.Windows.Forms.OpenFileDialog
$dialog.Title = "Select files"
$dialog.Filter = "All files (*.*)|*.*"
${multiple ? '$dialog.Multiselect = $true' : ''}
if ($dialog.ShowDialog() -eq 'OK') {
  $dialog.FileNames | ForEach-Object { Write-Output $_ }
}`;
      }

      // Use -Command with script passed as argument (no shell interpolation)
      execFile('powershell', ['-NoProfile', '-Command', script], (err, stdout) => {
        if (err) {
          console.error('[node-backend]', 'pickFiles cancelled or failed:', err.message);
          resolve({ paths: [] });
          return;
        }
        const paths = stdout.trim().split('\r\n').filter((p) => p.length > 0);
        resolve({ paths });
      });
    });
  }

  private pickFilesLinux(mode: string, multiple: boolean): Promise<{ paths: string[] }> {
    return new Promise((resolve) => {
      const args: string[] = ['--file-selection'];

      if (mode === 'folders') {
        args.push('--directory');
        args.push('--title=Select folders');
      } else {
        args.push('--title=Select files');
      }

      if (multiple) {
        args.push('--multiple');
        args.push('--separator=\\n');
      }

      // Use execFile with array args instead of exec with string interpolation
      execFile('zenity', args, (err, stdout) => {
        if (err) {
          // 사용자 취소 시 exit code 1
          console.error('[node-backend]', 'pickFiles cancelled or failed:', err.message);
          resolve({ paths: [] });
          return;
        }
        const paths = stdout.trim().split('\n').filter((p) => p.length > 0);
        resolve({ paths });
      });
    });
  }

  /**
   * Ask where to write [contents] using the platform's own save dialog.
   *
   * There is no IDE here to hand the job to, so this reaches for the same
   * native dialogs pickFiles does. The dialog only names a path; the write is
   * ours either way, which keeps the file identical to the one JetBrains mode
   * produces.
   */
  async saveFile(options: {
    suggestedName: string;
    contents: string;
  }): Promise<{ path: string | null }> {
    const path = await this.askForSavePath(options.suggestedName);
    if (path === null) return { path: null };
    await writeFile(path, options.contents, 'utf-8');
    return { path };
  }

  private askForSavePath(suggestedName: string): Promise<string | null> {
    if (process.platform === 'darwin') return this.askForSavePathMacOS(suggestedName);
    if (process.platform === 'win32') return this.askForSavePathWindows(suggestedName);
    return this.askForSavePathLinux(suggestedName);
  }

  private askForSavePathMacOS(suggestedName: string): Promise<string | null> {
    return new Promise((resolve) => {
      // The name is passed as an argument rather than interpolated into the
      // script, so a quote in it cannot end the string and run as AppleScript.
      const script =
        'on run argv\n' +
        '  set defaultName to item 1 of argv\n' +
        '  set chosen to choose file name with prompt "Save File" default name defaultName\n' +
        '  return POSIX path of chosen\n' +
        'end run';
      execFile('osascript', ['-e', script, suggestedName], (err, stdout) => {
        // A cancelled dialog exits non-zero, which is not a failure worth
        // reporting: the user said no.
        resolve(err ? null : stdout.trim() || null);
      });
    });
  }

  private askForSavePathWindows(suggestedName: string): Promise<string | null> {
    return new Promise((resolve, reject) => {
      try {
        assertPowerShellUsable('Choosing where to save');
      } catch (err) {
        reject(err);
        return;
      }
      // A JSON file is offered as one; anything else is not filtered to a kind it is not.
      const filter = suggestedName.toLowerCase().endsWith('.json')
        ? 'JSON (*.json)|*.json|All files (*.*)|*.*'
        : 'All files (*.*)|*.*';
      const script = [
        'Add-Type -AssemblyName System.Windows.Forms',
        '$dialog = New-Object System.Windows.Forms.SaveFileDialog',
        '$dialog.FileName = $args[0]',
        `$dialog.Filter = '${filter}'`,
        'if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { $dialog.FileName }',
      ].join('; ');
      execFile(
        'powershell',
        ['-NoProfile', '-STA', '-Command', script, suggestedName],
        (err, stdout) => {
          resolve(err ? null : stdout.trim() || null);
        },
      );
    });
  }

  private askForSavePathLinux(suggestedName: string): Promise<string | null> {
    return new Promise((resolve) => {
      execFile(
        'zenity',
        ['--file-selection', '--save', '--confirm-overwrite', `--filename=${suggestedName}`],
        (err, stdout) => {
          resolve(err ? null : stdout.trim() || null);
        },
      );
    });
  }

  async updatePlugin(): Promise<void> {
    return new Promise<void>((resolve) => {
      const url = 'https://plugins.jetbrains.com/plugin/30313-claude-code-with-gui';
      const cb = (err: Error | null) => {
        if (err) {
          console.error('[node-backend]', 'Failed to open plugin marketplace URL:', err.message);
        }
        resolve();
      };

      if (process.platform === 'darwin') {
        execFile('open', [url], cb);
      } else if (process.platform === 'win32') {
        execFile('rundll32', ['url.dll,FileProtocolHandler', url], cb);
      } else {
        execFile('xdg-open', [url], cb);
      }
    });
  }

  // A keymap is the IDE's own: with no IDE there is no Commit window to press a key in (#763).
  async getCommitMessageShortcut(): Promise<CommitMessageShortcut> {
    return { available: false, text: null, conflicts: [] };
  }

  async setCommitMessageShortcut(): Promise<CommitMessageShortcut> {
    return { available: false, text: null, conflicts: [] };
  }

  async requiresRestart(): Promise<boolean> {
    return true;
  }

  // Standalone has no host log. The backend's own log floor is the one place debug
  // lines are recorded here, so it is what the setting switches (issue #723).
  async getDebugLogging(): Promise<boolean> {
    return isBackendDebugOn();
  }

  async setDebugLogging(enabled: boolean): Promise<void> {
    setBackendDebugFloor(enabled);
  }

  async getIdeRoot(_workingDir?: string): Promise<string | null> {
    // Browser mode has no IDE host, so ancestor traversal is unbounded.
    return null;
  }

  async openDevTools(): Promise<void> {
    // no-op: there is no JCEF window to open here, and the browser already has
    // its own DevTools. The settings button that would call this renders
    // disabled without an IDE attached, so this is only a backstop.
  }

  async getDevToolsAvailable(): Promise<boolean> {
    // There is no JCEF window to open here (see openDevTools).
    return false;
  }

  async showNotification(_params: {
    title: string;
    body: string;
    workingDir?: string;
    panelId?: string;
  }): Promise<{ shown: boolean; ideFocused: boolean; activateBundleId?: string }> {
    // no-op: browser mode raises notifications via the webview's own
    // Notification API, so the backend is never asked to show one. Report
    // ideFocused=true so the caller never raises an OS notification here.
    // activateBundleId stays undefined: there is no IDE to bring forward, and
    // the browser's own notification already focuses its tab when clicked.
    return { shown: false, ideFocused: true, activateBundleId: undefined };
  }

  async focusSession(_params: { panelId?: string }): Promise<void> {
    // Nothing for the backend to raise: in browser mode the banner was drawn by
    // the browser itself, from the webview's own Notification API, and clicking
    // one already focuses the tab that created it. The backend is never the one
    // that raised it, so it is never the one asked to bring it back.
    //
    // Not a gap in this environment's abilities — the work is simply done
    // before it ever reaches here.
  }

  async setPrimarySelection(_params: { text: string; workingDir?: string }): Promise<void> {
    // Nothing for the backend to fill: a real browser puts whatever the user
    // selects into the PRIMARY selection on its own, for every page it shows.
    // The IDE needs this call only because its embedded browser (2026.2 and
    // later, running in a process of its own) stopped doing that (#513).
    //
    // Not a gap: a standalone user loses nothing without it, which is what
    // separates this no-op from a feature that was merely left out here.
  }

  async getPrimarySelection(_params: { workingDir?: string }): Promise<string | null> {
    // Nothing to read on the webview's behalf: a real browser pastes the
    // selection itself on a middle click. The IDE needs this call only because its
    // embedded browser can hold an old selection on a Wayland desktop (#754).
    //
    // Not a gap: a standalone user loses nothing without it.
    return null;
  }

  async getClipboard(_params: { workingDir?: string }): Promise<HostClipboardContents> {
    // Nothing to read on the webview's behalf: a real browser reads its own
    // clipboard, and the paste event it fires carries what the user copied. The
    // IDE needs this call only because its embedded browser, a separate X11
    // process, can be handed an empty clipboard on a Wayland desktop (#278).
    //
    // Not a gap: a standalone user loses nothing without it, which is what
    // separates this no-op from a feature that was merely left out here.
    return { text: null, image: null, files: [] };
  }

  async setClipboard(_params: { text: string; html?: string; workingDir?: string }): Promise<void> {
    // A real browser owns the clipboard that performed the copy. The host
    // bridge is only needed for JCEF, where the IDE owns a separate process.
  }

  async openTerminal(workingDir: string): Promise<void> {
    // The terminal is opened *in* this project, so its choice is resolved per
    // project too — global still applies when the project sets none (issue #7).
    const { settings } = await readMergedSettings(workingDir);
    const terminalApp = settings['terminalApp'] as string | null;

    // Resolve via Claude.which() (augmented PATH + PATHEXT-correct launcher on
    // win32) instead of a second, ad-hoc `where claude` — this keeps the
    // terminal's claude the SAME binary the backend itself resolves. Falls back
    // to a bare `claude` so the opened shell can still resolve it from its PATH.
    const claudePath = (await Claude.which()) ?? 'claude';

    if (process.platform === 'darwin') {
      const app = terminalApp || 'Terminal';
      // Escape both double quotes and backslashes for AppleScript string embedding
      const escapedDir = workingDir.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      const escapedClaudePath = claudePath.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      const isITerm = app === 'iTerm' || app === 'iTerm2' || app.toLowerCase().includes('iterm');
      const script = isITerm
        ? `tell application "${app}"
             activate
             set newWindow to (create window with default profile)
             tell current session of newWindow
               write text "cd \\"${escapedDir}\\" && \\"${escapedClaudePath}\\""
             end tell
           end tell`
        : `tell application "${app}"
             activate
             do script "cd \\"${escapedDir}\\" && \\"${escapedClaudePath}\\""
           end tell`;

      // Pass script as argument to osascript (no shell interpolation)
      execFile('osascript', ['-e', script], (err) => {
        if (err) {
          console.error('[node-backend]', 'Failed to open terminal:', err.message);
        }
      });
    } else if (process.platform === 'win32') {
      const app = terminalApp ?? '';

      if (!app) {
        // Use spawn with shell:true + proper quoting for cmd.exe start
        spawn('cmd', ['/c', 'start', '""', 'cmd', '/k', `cd /d "${workingDir}" && claude`], {
          stdio: 'ignore',
          detached: true,
          shell: false,
        }).unref();
      } else if (app === 'Windows Terminal' || app === 'wt') {
        spawn('wt', ['-d', workingDir, 'cmd', '/k', 'claude'], {
          stdio: 'ignore',
          detached: true,
        }).unref();
      } else if (app === 'PowerShell' || app === 'powershell') {
        if (isPowerShellUsable()) {
          spawn('powershell', ['-NoExit', '-Command', `Set-Location -LiteralPath '${workingDir.replace(/'/g, "''")}'; claude`], {
            stdio: 'ignore',
            detached: true,
          }).unref();
        } else {
          // PowerShell cannot be launched here, and a terminal that never opens is worse than
          // the Command Prompt one: it runs the same `claude` in the same folder.
          console.error('[node-backend]', 'PowerShell cannot be launched on this computer — opening Command Prompt instead');
          spawn('cmd', ['/c', 'start', '""', 'cmd', '/k', `cd /d "${workingDir}" && claude`], {
            stdio: 'ignore',
            detached: true,
            shell: false,
          }).unref();
        }
      } else if (app === 'Git Bash' || app === 'bash') {
        const gitBashPath = `${process.env['PROGRAMFILES'] ?? 'C:\\Program Files'}\\Git\\bin\\bash.exe`;
        spawn(gitBashPath, [`--cd=${workingDir}`, '-c', 'claude; exec bash'], {
          stdio: 'ignore',
          detached: true,
        }).unref();
      } else {
        spawn(app, [workingDir], {
          stdio: 'ignore',
          detached: true,
        }).unref();
      }
    } else {
      const terminal = terminalApp || 'x-terminal-emulator';
      // Must use 'bash -c' wrapper — terminal -e doesn't interpret shell syntax
      execFile(terminal, ['-e', 'bash', '-c', `cd '${workingDir.replace(/'/g, "'\\''")}' && exec '${claudePath.replace(/'/g, "'\\''")}'`], (err) => {
        if (err) {
          console.error('[node-backend]', 'Failed to open terminal:', err.message);
        }
      });
    }
  }
}
