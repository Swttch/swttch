import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('child_process', () => ({ execFile: vi.fn(), spawn: vi.fn(() => ({ unref: vi.fn() })) }));
vi.mock('fs', async (original) => ({ ...(await original<typeof import('fs')>()), existsSync: vi.fn(() => true) }));
vi.mock('../../core/features/settings', () => ({ readMergedSettings: vi.fn(async () => ({ settings: {} })) }));

import { execFile } from 'child_process';
import { existsSync } from 'fs';
import { BrowserBridge } from '../browser-bridge';

const EXPLORER = '/mnt/c/Windows/explorer.exe';
const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
const originalEnv = { ...process.env };

type Done = (err: Error | null, stdout: string) => void;

/** wslpath answers the Windows spelling; explorer exits 1 even when it showed the file. */
beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
  process.env.WSL_DISTRO_NAME = 'Ubuntu';
  vi.mocked(execFile).mockImplementation(((program: string, _args: string[], done: Done) => {
    if (program === 'wslpath') done(null, '\\\\wsl.localhost\\Ubuntu\\home\\me\\a.txt\n');
    else done(Object.assign(new Error('exit 1'), { code: 1 }), '');
  }) as never);
});

afterEach(() => {
  if (originalPlatform) Object.defineProperty(process, 'platform', originalPlatform);
  process.env = { ...originalEnv };
});

const calls = () => vi.mocked(execFile).mock.calls.map((c) => [c[0], c[1]]);

// A distro has no desktop of its own to open a file on: the person looks at Windows.
describe('opening files from a backend inside WSL', () => {
  it('opens a file with Windows, in the spelling Windows knows', async () => {
    await new BrowserBridge().openFile('/home/me/a.txt');

    expect(calls()).toEqual([
      ['wslpath', ['-w', '/home/me/a.txt']],
      [EXPLORER, ['\\\\wsl.localhost\\Ubuntu\\home\\me\\a.txt']],
    ]);
  });

  it('shows a file selected in Explorer', async () => {
    await new BrowserBridge().revealFile('/home/me/a.txt');

    expect(calls()[1]).toEqual([EXPLORER, ['/select,', '\\\\wsl.localhost\\Ubuntu\\home\\me\\a.txt']]);
  });

  it('finds Explorer on the PATH where the Windows drive is mounted elsewhere', async () => {
    vi.mocked(existsSync).mockReturnValueOnce(false);

    await new BrowserBridge().openFile('/home/me/a.txt');

    expect(calls()[1][0]).toBe('explorer.exe');
  });

  it('says that the file could not be opened', async () => {
    vi.mocked(execFile).mockImplementation(((_program: string, _args: string[], done: Done) => {
      done(Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }), '');
    }) as never);

    await expect(new BrowserBridge().openFile('/home/me/a.txt')).rejects.toThrow('ENOENT');
  });
});
