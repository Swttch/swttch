import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'child_process';
import { existsSync } from 'fs';
import { Command, ShellKind } from '../command';

// Real-process tests for the login-interactive shell (#826). command.test.ts mocks
// child_process, so it cannot show which session the shell lands in or whether a shell
// that ignores SIGTERM is really ended by the timeout. POSIX only: win32 has no
// login-interactive shell.

const isPosix = process.platform !== 'win32';
const hasSetsid = existsSync('/usr/bin/setsid') || existsSync('/bin/setsid');

describe.runIf(isPosix)('Command LoginInteractive (real processes)', () => {
  const origShell = process.env.SHELL;

  beforeEach(() => {
    process.env.SHELL = '/bin/sh';
  });

  afterEach(() => {
    if (origShell === undefined) delete process.env.SHELL;
    else process.env.SHELL = origShell;
  });

  it.runIf(process.platform === 'linux' && hasSetsid)(
    'runs the shell in a session of its own on Linux, so it cannot reach the desktop terminal',
    async () => {
      // `$$` is expanded by the login shell, so this prints the shell's own session id.
      const { stdout } = await new Command('ps', ['-o', 'sid=', '-p', '$$'], {
        shell: ShellKind.LoginInteractive,
      }).exec();
      const shellSession = stdout.trim().split('\n').pop()?.trim();
      const ownSession = execFileSync('ps', ['-o', 'sid=', '-p', String(process.pid)]).toString().trim();
      expect(shellSession).toMatch(/^\d+$/);
      expect(shellSession).not.toBe(ownSession);
    },
  );

  it('ends a shell that ignores SIGTERM when the timeout passes', async () => {
    const started = Date.now();
    await expect(
      new Command("trap '' TERM; sleep 8", [], {
        shell: ShellKind.LoginInteractive,
        timeout: 500,
      }).exec(),
    ).rejects.toMatchObject({ killed: true });
    expect(Date.now() - started).toBeLessThan(4_000);
  });
});
