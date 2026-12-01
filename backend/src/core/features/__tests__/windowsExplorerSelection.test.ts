import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('child_process', () => ({ execFile: vi.fn() }));
vi.mock('fs', async (original) => ({ ...(await original<typeof import('fs')>()), existsSync: vi.fn(() => true) }));
vi.mock('../../win-job', () => ({ isPowerShellUsable: vi.fn(() => true) }));

import { execFile } from 'child_process';
import { isPowerShellUsable } from '../../win-job';
import { readWindowsExplorerSelection } from '../windowsExplorerSelection';
import { resolveDroppedPaths } from '../macDragPasteboard';

type Done = (err: Error | null, stdout: string) => void;

function answers(stdout: string, err: Error | null = null): void {
  vi.mocked(execFile).mockImplementation(((...args: unknown[]) => {
    (args[args.length - 1] as Done)(err, stdout);
  }) as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(isPowerShellUsable).mockReturnValue(true);
});

describe('readWindowsExplorerSelection', () => {
  // The files being dragged out of Explorer or off the desktop are the selected ones.
  it('answers with what is selected in the open Explorer windows and on the desktop', async () => {
    answers('C:\\work\\a.txt\nC:\\work\\\uC601\uC218\uC99D.txt\n');

    await expect(readWindowsExplorerSelection()).resolves.toEqual([
      { path: 'C:\\work\\a.txt', name: 'a.txt' },
      { path: 'C:\\work\\\uC601\uC218\uC99D.txt', name: '\uC601\uC218\uC99D.txt' },
    ]);

    const [program, args] = vi.mocked(execFile).mock.calls[0] as unknown as [string, string[]];
    expect(program).toBe('powershell');
    const script = args[args.length - 1];
    expect(script).toContain('Shell.Application');
    expect(script).toContain('FindWindowSW');
    expect(script).toContain('[System.Text.Encoding]::UTF8');
    expect(script).not.toContain('"');
  });

  it('answers with nothing where PowerShell cannot be launched', async () => {
    vi.mocked(isPowerShellUsable).mockReturnValue(false);

    await expect(readWindowsExplorerSelection()).resolves.toEqual([]);
    expect(execFile).not.toHaveBeenCalled();
  });
});

describe('a dropped name on Windows', () => {
  it('gets its full path from the Explorer selection', async () => {
    answers('C:\\work\\receipt memo.txt\n');

    const resolved = await resolveDroppedPaths([{ path: 'receipt memo.txt', type: 'file' }], {
      platform: 'win32',
      isFolder: async () => false,
    });

    expect(resolved).toEqual([{ path: 'C:\\work\\receipt memo.txt', type: 'file' }]);
  });
});

// An IDE on a WSL project: the drag comes from Explorer, the backend runs inside the distro.
describe('a dropped name on a WSL project', () => {
  const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
  const originalEnv = { ...process.env };

  beforeEach(() => {
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
    process.env.WSL_DISTRO_NAME = 'Ubuntu';
  });

  afterEach(() => {
    if (originalPlatform) Object.defineProperty(process, 'platform', originalPlatform);
    process.env = { ...originalEnv };
  });

  it('gets its path inside the distro from the Explorer selection', async () => {
    answers('\\\\wsl.localhost\\Ubuntu\\home\\me\\folder-w\nC:\\work\\a.txt\n');

    const resolved = await resolveDroppedPaths(
      [{ path: 'folder-w', type: 'file' }, { path: 'a.txt', type: 'file' }],
      { isFolder: async (path) => path.endsWith('folder-w') },
    );

    expect(resolved).toEqual([
      { path: '/home/me/folder-w', type: 'folder' },
      { path: '/mnt/c/work/a.txt', type: 'file' },
    ]);
    expect(vi.mocked(execFile).mock.calls[0][0]).toBe('/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe');
    expect(isPowerShellUsable).not.toHaveBeenCalled();
  });
});
