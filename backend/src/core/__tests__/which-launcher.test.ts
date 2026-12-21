import { describe, it, expect } from 'vitest';
import { isExplicitPath, pickWin32Launcher, resolveExplicitLauncher } from '../which-launcher';

// A representative PATHEXT (Windows default order).
const PATHEXT = '.COM;.EXE;.BAT;.CMD;.VBS;.VBE;.JS;.JSE;.WSF;.WSH;.MSC';

describe('pickWin32Launcher', () => {
  it('skips the extension-less shell script and picks the PATHEXT match in the same dir', () => {
    // `where claude` lists the MSYS/bash script (no extension) BEFORE the .cmd.
    // cmd.exe never runs the extension-less file — it resolves via PATHEXT to .cmd.
    const out = [
      'C:\\Users\\me\\AppData\\Roaming\\npm\\claude',
      'C:\\Users\\me\\AppData\\Roaming\\npm\\claude.cmd',
    ].join('\r\n');
    expect(pickWin32Launcher(out, PATHEXT)).toBe('C:\\Users\\me\\AppData\\Roaming\\npm\\claude.cmd');
  });

  it('respects PATH order across directories — the first executable wins', () => {
    // Two installs (npm then pnpm). npm's dir comes first in PATH, so its .cmd is
    // what cmd.exe actually runs; the pnpm launcher must not be chosen.
    const out = [
      'C:\\Users\\me\\AppData\\Roaming\\npm\\claude',
      'C:\\Users\\me\\AppData\\Roaming\\npm\\claude.cmd',
      'C:\\Users\\me\\AppData\\Local\\pnpm\\claude',
      'C:\\Users\\me\\AppData\\Local\\pnpm\\claude.CMD',
    ].join('\r\n');
    expect(pickWin32Launcher(out, PATHEXT)).toBe('C:\\Users\\me\\AppData\\Roaming\\npm\\claude.cmd');
  });

  it('matches the extension case-insensitively', () => {
    expect(pickWin32Launcher('C:\\tools\\claude.CMD', PATHEXT)).toBe('C:\\tools\\claude.CMD');
  });

  it('falls back to the first line when no line matches PATHEXT', () => {
    const out = ['C:\\weird\\claude', 'C:\\weird\\claude.foo'].join('\r\n');
    expect(pickWin32Launcher(out, PATHEXT)).toBe('C:\\weird\\claude');
  });

  it('ignores blank lines and surrounding whitespace', () => {
    const out = ['', '  C:\\p\\claude  ', 'C:\\p\\claude.cmd', ''].join('\r\n');
    expect(pickWin32Launcher(out, PATHEXT)).toBe('C:\\p\\claude.cmd');
  });

  it('returns null for empty or whitespace-only output', () => {
    expect(pickWin32Launcher('', PATHEXT)).toBeNull();
    expect(pickWin32Launcher('   \r\n  ', PATHEXT)).toBeNull();
  });
});

describe('isExplicitPath', () => {
  it('is false for a bare command name', () => {
    expect(isExplicitPath('claude')).toBe(false);
    expect(isExplicitPath('claude.cmd')).toBe(false);
  });

  it('is true for absolute paths and paths carrying a separator', () => {
    expect(isExplicitPath('C:\\Users\\me\\claude.exe')).toBe(true);
    expect(isExplicitPath('/usr/local/bin/claude')).toBe(true);
    expect(isExplicitPath('./claude')).toBe(true);
    expect(isExplicitPath('tools\\claude.cmd')).toBe(true);
  });
});

describe('resolveExplicitLauncher', () => {
  const WIN_PATHEXT = '.COM;.EXE;.BAT;.CMD';

  it('returns an existing absolute path as-is', () => {
    const exists = (p: string) => p === 'C:\\tools\\claude.exe';
    expect(
      resolveExplicitLauncher('C:\\tools\\claude.exe', {
        platform: 'win32',
        pathext: WIN_PATHEXT,
        exists,
      }),
    ).toBe('C:\\tools\\claude.exe');
  });

  it('returns null when the explicit path does not exist', () => {
    expect(
      resolveExplicitLauncher('C:\\tools\\claude.exe', {
        platform: 'win32',
        pathext: WIN_PATHEXT,
        exists: () => false,
      }),
    ).toBeNull();
  });

  it('win32: prefers the PATHEXT sibling over an extension-less file, as cmd.exe does', () => {
    // Windows paths are case-insensitive; the stub matches like the real fs does.
    const onDisk = new Set(['c:\\npm\\claude', 'c:\\npm\\claude.cmd']);
    expect(
      resolveExplicitLauncher('C:\\npm\\claude', {
        platform: 'win32',
        pathext: WIN_PATHEXT,
        exists: (p) => onDisk.has(p.toLowerCase()),
      }),
    ).toBe('C:\\npm\\claude.CMD');
  });

  it('win32: falls back to the extension-less path when no PATHEXT sibling exists', () => {
    expect(
      resolveExplicitLauncher('C:\\weird\\claude', {
        platform: 'win32',
        pathext: WIN_PATHEXT,
        exists: (p) => p === 'C:\\weird\\claude',
      }),
    ).toBe('C:\\weird\\claude');
  });

  it('posix: returns the path when it exists and null otherwise', () => {
    const onDisk = new Set(['/usr/local/bin/claude']);
    expect(
      resolveExplicitLauncher('/usr/local/bin/claude', {
        platform: 'linux',
        exists: (p) => onDisk.has(p),
      }),
    ).toBe('/usr/local/bin/claude');
    expect(
      resolveExplicitLauncher('/usr/local/bin/claude', {
        platform: 'linux',
        exists: () => false,
      }),
    ).toBeNull();
  });

  it('returns null for a bare command name (PATH lookup is not its job)', () => {
    expect(
      resolveExplicitLauncher('claude', {
        platform: 'win32',
        pathext: WIN_PATHEXT,
        exists: () => true,
      }),
    ).toBeNull();
  });
});
