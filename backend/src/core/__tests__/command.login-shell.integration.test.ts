import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command, ShellKind } from '../command';

/**
 * Real processes: a stand-in for the user's shell, named by $SHELL, called as `<shell> -l -i -c <line>`.
 */
describe.skipIf(process.platform === 'win32')('Command in a login-interactive shell (#826)', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'login-shell-'));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  function useShell(body: string): void {
    const shell = join(dir, 'shell');
    writeFileSync(shell, `#!/bin/sh\n${body}\n`);
    chmodSync(shell, 0o755);
    vi.stubEnv('SHELL', shell);
  }

  function run(options: { timeout?: number; signal?: AbortSignal } = {}) {
    return new Command('echo', ['hi'], { timeout: 5_000, ...options, shell: ShellKind.LoginInteractive }).exec();
  }

  const isAlive = (pid: number): boolean => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };

  const readPids = (): number[] => readFileSync(join(dir, 'pids'), 'utf8').trim().split(/\s+/).map(Number);

  /** A shell that ignores SIGTERM, as an interactive one does, and waits on a child of its own. */
  const stuckShell = (): void =>
    useShell(`trap '' TERM\nsleep 30 &\necho "$$ $!" > '${join(dir, 'pids')}'\nwait`);

  it('gives the shell a session of its own, away from the terminal the backend inherited', async () => {
    useShell('echo "$$ $(ps -o pgid= -p $$)"');
    const [pid, group] = (await run()).stdout.trim().split(/\s+/);
    expect(group).toBe(pid);
  });

  it('runs the command line and returns its output', async () => {
    useShell('eval "$4"');
    expect((await run()).stdout.trim()).toBe('hi');
  });

  it('ends a shell that ignores SIGTERM at the time limit, with its children', async () => {
    stuckShell();
    await expect(run({ timeout: 700 })).rejects.toMatchObject({ killed: true, signal: 'SIGKILL' });
    const pids = readPids();
    expect(pids).toHaveLength(2);
    await vi.waitFor(() => expect(pids.filter(isAlive)).toEqual([]));
  });

  it('ends the shell when aborted', async () => {
    stuckShell();
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 700);
    await expect(run({ signal: controller.signal })).rejects.toThrow('Command aborted');
    const pids = readPids();
    await vi.waitFor(() => expect(pids.filter(isAlive)).toEqual([]));
  });

  it('reports a non-zero exit with the code and the output', async () => {
    useShell('echo out; echo problem >&2; exit 127');
    await expect(run()).rejects.toMatchObject({
      code: 127,
      killed: false,
      stdout: 'out\n',
      stderr: 'problem\n',
      message: expect.stringContaining('problem'),
    });
  });

  it('keeps the answer, and the process, when a startup file left one running', async () => {
    useShell(`sleep 30 &\necho $! > '${join(dir, 'pids')}'\necho answer`);
    expect((await run({ timeout: 700 })).stdout).toBe('answer\n');
    const [left] = readPids();
    expect(isAlive(left)).toBe(true);
    process.kill(left, 'SIGKILL');
  });
});
