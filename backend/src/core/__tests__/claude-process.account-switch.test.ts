import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'events';
import { mkdirSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { PassThrough } from 'stream';
import type { ChildProcess } from 'child_process';
import { ConnectionManager } from '../../ws/connection-manager';
import type { Bridge } from '../../bridge/bridge-interface';
import { ensureClaudeProcess } from '../claude-process';
import { Claude } from '../claude';
import { markLogin, saveApiKey, selectProjectAccount } from '../features/project-account-store';

vi.mock('../cli-auto-update', () => ({ triggerCliAutoUpdate: vi.fn() }));
vi.mock('../features/cli-flag-support', () => ({
  cliTakesEffortFlag: vi.fn(async () => true),
  cliTakesPromptSuggestionsFlag: vi.fn(async () => true),
}));

// A running CLI keeps the account it was started with, so another account takes a new CLI (#766).

let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ccg-account-switch-'));
  mkdirSync(join(home, '.claude'), { recursive: true });
  vi.stubEnv('CCG_HOME', home);
  vi.stubEnv('CLAUDE_CONFIG_DIR', join(home, 'config'));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(home, { recursive: true, force: true });
});

function harness() {
  const spawn = vi.spyOn(Claude, 'spawnAuthed').mockImplementation(async () => {
    const cli = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(), stdout: new EventEmitter(), stderr: new EventEmitter(),
      pid: undefined, exitCode: null, signalCode: null,
    });
    setImmediate(() => cli.emit('spawn'));
    return cli as unknown as ChildProcess;
  });
  vi.spyOn(Claude, 'killTree').mockImplementation((proc) => {
    setImmediate(() => proc.emit('close', 0));
  });
  const connections = new ConnectionManager(true);
  const send = () => ensureClaudeProcess(connections, 'tab', home, 'sess-account', undefined, {} as Bridge);
  return { spawn, send };
}

describe('the next message after the account changed', () => {
  it('starts a new CLI for another account, and keeps it while the account stays', async () => {
    markLogin('a@x.com');
    markLogin('b@x.com');
    selectProjectAccount(home, 'a@x.com');
    const { spawn, send } = harness();
    await send();
    await send();
    expect(spawn).toHaveBeenCalledTimes(1);

    selectProjectAccount(home, 'b@x.com');
    await send();
    expect(spawn).toHaveBeenCalledTimes(2);
  });

  it('starts a new CLI when the project moves to an API key', async () => {
    const { spawn, send } = harness();
    await send();
    saveApiKey('billing', 'sk-ant-api03-abcdefghij');
    selectProjectAccount(home, 'billing');
    await send();
    expect(spawn).toHaveBeenCalledTimes(2);
  });
});
