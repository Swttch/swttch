import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('child_process', () => ({ execFile: vi.fn() }));
vi.mock('../../core/win-job', () => ({
  assertPowerShellUsable: vi.fn(),
  isPowerShellUsable: () => true,
}));

import { execFile } from 'child_process';
import { pickWithWindowsDialog } from '../windows-file-dialog';

type Done = (err: Error | null, stdout: string) => void;

function answer(stdout: string, err: Error | null = null): void {
  vi.mocked(execFile).mockImplementation(((...args: unknown[]) => {
    (args[args.length - 1] as Done)(err, stdout);
  }) as never);
}

function launched(): { script: string; args: string[]; options: Record<string, unknown> } {
  const call = vi.mocked(execFile).mock.calls[0] as unknown as [string, string[], unknown];
  const args = call[1];
  const options = typeof call[2] === 'function' ? {} : (call[2] as Record<string, unknown>);
  return { script: args[args.length - 1], args, options };
}

describe('pickWithWindowsDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    answer('');
  });

  // A background process may not take the foreground, so the window opened behind the browser or
  // the IDE. An owner that is shown and kept on top is what brings it in front.
  it('opens the window over whatever the person clicked in', async () => {
    await pickWithWindowsDialog('files', true);

    const { script } = launched();
    expect(script).toContain('TopMost = $true');
    expect(script).toContain('$owner.Show()');
    expect(script).toContain('$dialog.ShowDialog($owner)');
  });

  it('opens the folder window the same way', async () => {
    await pickWithWindowsDialog('folders', true);

    const { script } = launched();
    expect(script).toContain('FolderBrowserDialog');
    expect(script).toContain('$owner.Show()');
    expect(script).toContain('$dialog.ShowDialog($owner)');
  });

  it('lets several files be picked only when several were asked for', async () => {
    await pickWithWindowsDialog('files', true);
    expect(launched().script).toContain('$dialog.Multiselect = $true');

    vi.clearAllMocks();
    answer('');
    await pickWithWindowsDialog('files', false);
    expect(launched().script).not.toContain('Multiselect');
  });

  // The console code page garbles names in other alphabets, and changing it would change the
  // person's terminal and the language of the window, so the paths go out as bytes.
  it('writes the paths as UTF-8 without touching the console', async () => {
    await pickWithWindowsDialog('files', true);

    const { script } = launched();
    expect(script).toContain('[System.Text.Encoding]::UTF8.GetBytes');
    expect(script).toContain('OpenStandardOutput');
    expect(script).not.toContain('OutputEncoding');
    expect(script).not.toContain('Write-Output');
  });

  // Node quotes the script for the command line, and a double quote inside it does not survive.
  it('keeps double quotes out of the script', async () => {
    await pickWithWindowsDialog('files', true);

    expect(launched().script).not.toContain('"');
  });

  // Hiding the process would hide the window it exists to show.
  it('does not hide the process', async () => {
    await pickWithWindowsDialog('files', true);

    const { args, options } = launched();
    expect(args).toContain('-STA');
    expect(options.windowsHide).toBeUndefined();
  });

  it('returns every chosen path', async () => {
    answer('C:\\work\\영수증.txt\nC:\\work\\receipt photo.png');

    await expect(pickWithWindowsDialog('files', true)).resolves.toEqual({
      paths: ['C:\\work\\영수증.txt', 'C:\\work\\receipt photo.png'],
    });
  });

  it('returns nothing when the person cancels', async () => {
    await expect(pickWithWindowsDialog('files', true)).resolves.toEqual({ paths: [] });
  });

  it('says that the window could not be opened, instead of answering as if the person cancelled', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    answer('', new Error('Add-Type failed'));

    await expect(pickWithWindowsDialog('files', true)).rejects.toThrow('The file dialog could not be opened');
  });
});
