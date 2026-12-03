import { describe, it, expect, vi } from 'vitest';
import { join } from 'path';
import { ensureSpawnHelperExecutable } from '../node-pty';

describe('ensureSpawnHelperExecutable (#766)', () => {
  const root = join('/app', 'vendor', 'node-pty');

  it('sets the execute bit on the helper of the running platform, in both places the library looks', () => {
    const chmod = vi.fn();
    ensureSpawnHelperExecutable(root, 'darwin', 'arm64', chmod);
    expect(chmod).toHaveBeenCalledWith(join(root, 'prebuilds', 'darwin-arm64', 'spawn-helper'), 0o755);
    expect(chmod).toHaveBeenCalledWith(join(root, 'build', 'Release', 'spawn-helper'), 0o755);
    expect(chmod).toHaveBeenCalledTimes(2);
  });

  it('does nothing on Windows, which has no execute bit', () => {
    const chmod = vi.fn();
    ensureSpawnHelperExecutable(root, 'win32', 'x64', chmod);
    expect(chmod).not.toHaveBeenCalled();
  });

  it('keeps going when a helper is missing, so the other place is still tried', () => {
    const chmod = vi.fn().mockImplementationOnce(() => {
      throw new Error('ENOENT');
    });
    expect(() => ensureSpawnHelperExecutable(root, 'linux', 'x64', chmod)).not.toThrow();
    expect(chmod).toHaveBeenCalledTimes(2);
  });
});
