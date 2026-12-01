import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('child_process', () => ({ execFile: vi.fn() }));
vi.mock('fs', async (original) => ({ ...(await original<typeof import('fs')>()), existsSync: vi.fn(() => false) }));
vi.mock('../../core/win-job', () => ({
  assertPowerShellUsable: vi.fn(),
  isPowerShellUsable: () => true,
}));

import { execFile } from 'child_process';
import { existsSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';
import { pickWithSystemDialog, saveWithSystemDialog } from '../system-file-dialog';
import { assertPowerShellUsable } from '../../core/win-job';

type Done = (err: Error | null, stdout: string, stderr: string) => void;
type Call = { program: string; args: string[]; options: { env?: Record<string, string> } };

const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
const originalEnv = { ...process.env };

function onPlatform(platform: string): void {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true });
}

/** Answers each launched program in turn; the last answer repeats. */
function answers(...list: Array<{ stdout?: string; stderr?: string; code?: number | string }>): void {
  let index = 0;
  vi.mocked(execFile).mockImplementation(((...args: unknown[]) => {
    const answer = list[Math.min(index++, list.length - 1)];
    const done = args[args.length - 1] as Done;
    const err = answer.code === undefined
      ? null
      : Object.assign(new Error(`failed: ${answer.stderr ?? answer.code}`), { code: answer.code });
    done(err, answer.stdout ?? '', answer.stderr ?? '');
  }) as never);
}

function calls(): Call[] {
  return vi.mocked(execFile).mock.calls.map((raw) => {
    const [program, args, options] = raw as unknown as [string, string[], unknown];
    return { program, args, options: typeof options === 'function' ? {} : (options as Call['options']) };
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.WSL_DISTRO_NAME;
  delete process.env.XDG_CURRENT_DESKTOP;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  answers({ stdout: '' });
});

afterEach(() => {
  if (originalPlatform) Object.defineProperty(process, 'platform', originalPlatform);
  process.env = { ...originalEnv };
  vi.restoreAllMocks();
});

describe('the Windows system dialog', () => {
  beforeEach(() => onPlatform('win32'));

  const script = () => calls()[0].args[calls()[0].args.length - 1];

  // The old folder tree window is only for a computer where Explorer's folder window cannot be made.
  it('picks folders in the Explorer window, several at once', async () => {
    await pickWithSystemDialog('folders', true);

    expect(script()).toContain('Add-Type -TypeDefinition $env:CCG_DIALOG_CS');
    expect(script()).toContain('$owner.Handle, $true');
    expect(script()).toContain('FolderBrowserDialog');
    expect(script().indexOf('Ccg.FolderWindow')).toBeLessThan(script().indexOf('FolderBrowserDialog'));
    expect(calls()[0].options.env?.CCG_DIALOG_CS).toContain('FOS_PICKFOLDERS');
  });

  it('picks one folder when one was asked for', async () => {
    await pickWithSystemDialog('folders', false);

    expect(script()).toContain('$owner.Handle, $false');
  });

  // The name goes in through the environment: text after -Command joins the script and would run.
  it('names a file to save in the Explorer window, over whatever the person clicked in', async () => {
    answers({ stdout: 'C:\\work\\prompts.json' });

    await expect(saveWithSystemDialog('prompts.json')).resolves.toBe('C:\\work\\prompts.json');

    expect(script()).toContain('SaveFileDialog');
    expect(script()).toContain('$dialog.ShowDialog($owner)');
    expect(script()).toContain('$dialog.FileName = $env:CCG_DIALOG_NAME');
    expect(calls()[0].args.join(' ')).not.toContain('prompts.json');
    expect(calls()[0].options.env?.CCG_DIALOG_NAME).toBe('prompts.json');
  });

  // One file asked for must not be titled as if several could be taken.
  it('titles the file window for as many files as were asked for', async () => {
    await pickWithSystemDialog('files', false);
    await pickWithSystemDialog('files', true);

    expect(calls()[0].args.at(-1)).toContain("$dialog.Title = 'Select a file'");
    expect(calls()[1].args.at(-1)).toContain("$dialog.Title = 'Select files'");
  });

  it('returns no path when the save window is cancelled', async () => {
    await expect(saveWithSystemDialog('prompts.json')).resolves.toBeNull();
  });

  it('keeps double quotes out of every script', async () => {
    await pickWithSystemDialog('folders', true);
    await saveWithSystemDialog('a.txt');

    for (const call of calls()) expect(call.args[call.args.length - 1]).not.toContain('"');
  });
});

describe('the Windows system dialog from a WSL backend', () => {
  beforeEach(() => {
    onPlatform('linux');
    process.env.WSL_DISTRO_NAME = 'Ubuntu';
  });

  // The person looks at Windows, so the window is Explorer's; the paths come back as the distro sees them.
  it('opens Explorer through Windows PowerShell and answers with Linux paths', async () => {
    answers({ stdout: '\\\\wsl.localhost\\Ubuntu\\home\\me\\a.txt\nC:\\work\\b.txt' });

    await expect(pickWithSystemDialog('files', true)).resolves.toEqual({
      paths: ['/home/me/a.txt', '/mnt/c/work/b.txt'],
    });

    expect(calls()[0].program).toBe('powershell.exe');
    expect(assertPowerShellUsable).not.toHaveBeenCalled();
  });

  // A distro with `appendWindowsPath=false` finds no powershell.exe by name.
  it('starts Windows PowerShell by its full path when the distro has it there', async () => {
    vi.mocked(existsSync).mockReturnValueOnce(true);

    await pickWithSystemDialog('files', true);

    expect(calls()[0].program).toBe('/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe');
  });

  // A Windows program started from WSL sees only the variables WSLENV names.
  it('hands the folder window its source across the boundary', async () => {
    await pickWithSystemDialog('folders', true);

    expect(calls()[0].options.env?.WSLENV).toContain('CCG_DIALOG_CS');
  });
});

describe('the macOS system dialog', () => {
  beforeEach(() => onPlatform('darwin'));

  const script = () => calls()[0].args[1];

  // A background process opens its window behind the others unless it activates itself.
  it('opens the Finder window in front', async () => {
    await pickWithSystemDialog('files', true);

    expect(calls()[0].program).toBe('osascript');
    expect(script()).toContain('activate');
    expect(script()).toContain('choose file');
    expect(script()).toContain('multiple selections allowed');
  });

  it('picks folders in the Finder window', async () => {
    await pickWithSystemDialog('folders', false);

    expect(script()).toContain('choose folder');
    expect(script()).not.toContain('multiple selections allowed');
  });

  it('passes a suggested name as an argument, never as script text', async () => {
    await saveWithSystemDialog('a".txt');

    expect(script()).toContain('activate');
    expect(script()).not.toContain('a".txt');
    expect(calls()[0].args[2]).toBe('a".txt');
  });

  it('returns nothing when the person cancels', async () => {
    answers({ code: 1, stderr: 'execution error: User canceled. (-128)' });

    await expect(pickWithSystemDialog('files', true)).resolves.toEqual({ paths: [] });
    await expect(saveWithSystemDialog('a.txt')).resolves.toBeNull();
  });

  it('says that the window could not be opened', async () => {
    answers({ code: 1, stderr: 'execution error: no user interaction allowed (-1713)' });

    await expect(pickWithSystemDialog('files', true)).rejects.toThrow('The file dialog could not be opened');
  });
});

describe('the Linux system dialog', () => {
  beforeEach(() => onPlatform('linux'));

  it('opens the desktop file window and splits several paths at line breaks', async () => {
    answers({ stdout: '/home/me/a.txt\n/home/me/b.txt\n' });

    await expect(pickWithSystemDialog('files', true)).resolves.toEqual({
      paths: ['/home/me/a.txt', '/home/me/b.txt'],
    });

    expect(calls()[0].program).toBe('zenity');
    expect(calls()[0].args).toContain('--separator=\n');
  });

  it('titles the window for as many files as were asked for', async () => {
    await pickWithSystemDialog('files', false);
    await pickWithSystemDialog('folders', true);

    expect(calls()[0].args).toContain('--title=Select a file');
    expect(calls()[1].args).toContain('--title=Select folders');
  });

  // The backend runs from the plugin's own folder, which is no place to offer someone's file.
  it("starts in the person's home folder", async () => {
    await pickWithSystemDialog('folders', false);

    expect((calls()[0].options as { cwd?: string }).cwd).toBe(homedir());
  });

  // Both programs print the chosen paths in the locale's character set, so an IDE started
  // without one would receive `???.txt` for a Korean file name.
  it('asks for UTF-8 paths when the backend runs without a UTF-8 locale', async () => {
    delete process.env.LANG;
    delete process.env.LC_CTYPE;
    process.env.LC_ALL = 'C';

    await pickWithSystemDialog('files', true);

    expect(calls()[0].options.env?.LC_CTYPE).toBe('C.UTF-8');
    expect(calls()[0].options.env?.LC_ALL).toBeUndefined();
  });

  it("leaves the person's own UTF-8 locale alone", async () => {
    delete process.env.LC_ALL;
    delete process.env.LC_CTYPE;
    process.env.LANG = 'ko_KR.UTF-8';

    await saveWithSystemDialog('a.txt');

    expect(calls()[0].options.env?.LC_CTYPE).toBeUndefined();
    expect(calls()[0].options.env?.LANG).toBe('ko_KR.UTF-8');
  });

  it('uses the KDE window on KDE', async () => {
    process.env.XDG_CURRENT_DESKTOP = 'KDE';

    await pickWithSystemDialog('files', true);

    expect(calls()[0].program).toBe('kdialog');
    expect(calls()[0].args).toContain('--getopenfilename');
  });

  // kdialog picks one folder only.
  it('picks several folders with zenity, even on KDE', async () => {
    process.env.XDG_CURRENT_DESKTOP = 'KDE';

    await pickWithSystemDialog('folders', true);

    expect(calls()[0].program).toBe('zenity');
    expect(calls()[0].args).toContain('--directory');
  });

  it('tries the other program when the first is not installed', async () => {
    answers({ code: 'ENOENT' }, { stdout: '/home/me\n' });

    await expect(pickWithSystemDialog('folders', false)).resolves.toEqual({ paths: ['/home/me'] });
    expect(calls().map((c) => c.program)).toEqual(['zenity', 'kdialog']);
  });

  it('returns nothing when the person cancels', async () => {
    answers({ code: 1 });

    await expect(pickWithSystemDialog('files', true)).resolves.toEqual({ paths: [] });
    expect(calls()).toHaveLength(1);
  });

  it('says that no window could be opened, instead of answering as if the person cancelled', async () => {
    answers({ code: 'ENOENT' });
    await expect(pickWithSystemDialog('files', true)).rejects.toThrow('The file dialog could not be opened');

    answers({ code: 1, stderr: 'Gtk-WARNING **: cannot open display: ' });
    await expect(saveWithSystemDialog('a.txt')).rejects.toThrow('The file dialog could not be opened');
  });

  it('names a file to save', async () => {
    answers({ stdout: '/home/me/a.txt\n' });

    await expect(saveWithSystemDialog('a.txt')).resolves.toBe('/home/me/a.txt');
    // Without a title the window comes up with an empty title bar.
    expect(calls()[0].args).toEqual(
      ['--file-selection', '--save', '--confirm-overwrite', '--title=Save File', `--filename=${join(homedir(), 'a.txt')}`],
    );
  });
});
