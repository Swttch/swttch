import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'events';
import { mkdirSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { PassThrough } from 'stream';
import type { ChildProcess } from 'child_process';
import { ConnectionManager } from '../../ws/connection-manager';
import type { Bridge } from '../../bridge/bridge-interface';
import { ensureClaudeProcess, sendSetModelToProcess } from '../claude-process';
import { Claude } from '../claude';
import { resetControlResponseWaiters, settleControlResponse } from '../control-response-waiter';

vi.mock('../cli-auto-update', () => ({ triggerCliAutoUpdate: vi.fn() }));
vi.mock('../features/cli-flag-support', () => ({
  cliTakesEffortFlag: vi.fn(async () => true),
  cliTakesPromptSuggestionsFlag: vi.fn(async () => true),
}));

// Before switching to a model it does not know, the CLI sends that model a small request, and when the
// request fails it answers `model not changed` and keeps the old model (measured on CLI 2.1.353, #840).

const SESSION = 'sess-model';
let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ccg-model-'));
  mkdirSync(join(home, '.claude'), { recursive: true });
  vi.stubEnv('CCG_HOME', home);
  vi.stubEnv('CLAUDE_CONFIG_DIR', join(home, 'config'));
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  resetControlResponseWaiters();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(home, { recursive: true, force: true });
});

function fakeCli() {
  return Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new EventEmitter(),
    stderr: new EventEmitter(),
    pid: undefined,
    exitCode: null,
    signalCode: null,
  });
}

function spawnEach() {
  vi.spyOn(Claude, 'killTree').mockImplementation((proc) => {
    setImmediate(() => proc.emit('close', 0));
  });
  return vi.spyOn(Claude, 'spawnAuthed').mockImplementation(async () => {
    const cli = fakeCli();
    setImmediate(() => cli.emit('spawn'));
    return cli as unknown as ChildProcess;
  });
}

const bridge = {} as Bridge;
const send = (connections: ConnectionManager, model: string) =>
  ensureClaudeProcess(connections, 'tab', home, SESSION, undefined, bridge, model);

/** The request_id of the last `set_model` written to the live CLI's stdin. */
function lastSetModelRequestId(connections: ConnectionManager): string {
  const stdin = connections.getProcess(SESSION)!.stdin as PassThrough;
  const lines = String(stdin.read() ?? '').trim().split('\n');
  const request = lines.map((line) => JSON.parse(line)).filter((msg) => msg.request?.subtype === 'set_model').pop();
  return request.request_id;
}

function answer(requestId: string, ok: boolean) {
  settleControlResponse({
    type: 'control_response',
    response: ok
      ? { subtype: 'success', request_id: requestId, response: {} }
      : { subtype: 'error', request_id: requestId, error: 'API error: 429 · model not changed' },
  });
}

const spawnedModel = (spawn: ReturnType<typeof spawnEach>, call: number) => {
  const args = spawn.mock.calls[call][0] as string[];
  return args[args.indexOf('--model') + 1];
};

describe('a model switch the running CLI refuses (#840)', () => {
  it('restarts the CLI with --model set to the pick on the next message', async () => {
    const spawn = spawnEach();
    const connections = new ConnectionManager(true);
    await send(connections, 'old-model');

    expect(sendSetModelToProcess(connections, SESSION, 'new-model')).toBe(true);
    answer(lastSetModelRequestId(connections), false);
    await send(connections, 'new-model');

    expect(spawn).toHaveBeenCalledTimes(2);
    expect(spawnedModel(spawn, 1)).toBe('new-model');
  });

  it('keeps the CLI when it accepted the pick', async () => {
    const spawn = spawnEach();
    const connections = new ConnectionManager(true);
    await send(connections, 'old-model');

    sendSetModelToProcess(connections, SESSION, 'new-model');
    answer(lastSetModelRequestId(connections), true);
    await send(connections, 'new-model');

    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it('waits for an answer still on its way before deciding', async () => {
    const spawn = spawnEach();
    const connections = new ConnectionManager(true);
    await send(connections, 'old-model');

    sendSetModelToProcess(connections, SESSION, 'new-model');
    const requestId = lastSetModelRequestId(connections);
    const sending = send(connections, 'new-model');
    setTimeout(() => answer(requestId, false), 20);
    await sending;

    expect(spawn).toHaveBeenCalledTimes(2);
    expect(spawnedModel(spawn, 1)).toBe('new-model');
  });

  it('forgets a refusal once a later pick is accepted', async () => {
    const spawn = spawnEach();
    const connections = new ConnectionManager(true);
    await send(connections, 'old-model');

    sendSetModelToProcess(connections, SESSION, 'new-model');
    answer(lastSetModelRequestId(connections), false);
    sendSetModelToProcess(connections, SESSION, 'other-model');
    answer(lastSetModelRequestId(connections), true);
    await send(connections, 'other-model');

    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it('waits for the turn to end before restarting, then restarts once', async () => {
    const spawn = spawnEach();
    const connections = new ConnectionManager(true);
    await send(connections, 'old-model');

    sendSetModelToProcess(connections, SESSION, 'new-model');
    answer(lastSetModelRequestId(connections), false);
    connections.noteTurnStarted(SESSION);
    await send(connections, 'new-model');
    expect(spawn).toHaveBeenCalledTimes(1);

    connections.getSession(SESSION)!.turnUnanswered = false;
    await send(connections, 'new-model');
    await send(connections, 'new-model');
    expect(spawn).toHaveBeenCalledTimes(2);
  });
});
