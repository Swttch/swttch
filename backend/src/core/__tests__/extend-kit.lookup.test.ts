import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Every command the lookup started, and the answers it is still waiting for. */
const started: string[] = [];
let release: () => void = () => {};
let gate: Promise<void> = Promise.resolve();

vi.mock('../command', () => ({
  ShellKind: { LoginInteractive: 'login-interactive', Direct: 'direct' },
  Command: class {
    constructor(
      private readonly command: string,
      private readonly args: string[] = [],
    ) {}
    which() {
      return Promise.resolve(null);
    }
    async exec() {
      started.push([this.command, ...this.args].join(' '));
      await gate;
      throw new Error('command not found');
    }
  },
}));

import { getGlobalPackageInstallation, resetExtendKitCache, resetGlobalPackageRoots } from '../extend-kit';

const PACKAGE = '@swttch/not-installed-anywhere';
const lookUp = (binary: string) => getGlobalPackageInstallation(PACKAGE, binary);
const voltaLookups = () => started.filter((line) => line.startsWith('volta')).length;

/** The session list, the chat start and the usage panel all ask where a package is, at any moment. */
describe('looking for a global package (#826)', () => {
  beforeEach(() => {
    started.length = 0;
    resetExtendKitCache();
    gate = new Promise((resolve) => {
      release = resolve;
    });
  });

  it('shares a lookup that is still running instead of starting another', async () => {
    const asked = [lookUp('one'), lookUp('one'), lookUp('one')];
    expect(voltaLookups()).toBe(1);
    release();
    expect(await Promise.all(asked)).toEqual([null, null, null]);
    expect(voltaLookups()).toBe(1);
  });

  it('looks for each executable on its own', async () => {
    const asked = [lookUp('one'), lookUp('two')];
    expect(voltaLookups()).toBe(2);
    release();
    await Promise.all(asked);
  });

  it('looks again after a reset, and does not keep what the earlier lookup found', async () => {
    const before = lookUp('one');
    resetGlobalPackageRoots('one');
    release();
    await before;
    // An install finished in between, so the answer from before it must not be remembered.
    await lookUp('one');
    expect(voltaLookups()).toBe(2);
  });
});
