import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { PassThrough } from 'stream';
import type { ChildProcess } from 'child_process';
import { ConnectionManager } from '../../ws/connection-manager';
import type { Bridge } from '../../bridge/bridge-interface';
import { ensureClaudeProcess } from '../claude-process';
import { Claude } from '../claude';

vi.mock('../cli-auto-update', () => ({ triggerCliAutoUpdate: vi.fn() }));
vi.mock('../features/cli-flag-support', () => ({
  cliTakesEffortFlag: vi.fn(async () => true),
  cliTakesPromptSuggestionsFlag: vi.fn(async () => true),
}));

// A running CLI keeps the `promptSuggestionEnabled` it started under (measured on CLI 2.1.332:
// suggestions kept coming after the project settings file turned them off).

let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ccg-suggest-'));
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
const send = (connections: ConnectionManager) =>
  ensureClaudeProcess(connections, 'tab', home, 'sess-suggest', undefined, bridge);

const setSuggestions = (enabled: boolean) =>
  writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ promptSuggestionEnabled: enabled }));

describe('the prompt suggestion setting and a running CLI', () => {
  it('keeps the CLI while the setting stays as it was at spawn', async () => {
    const spawn = spawnEach();
    const connections = new ConnectionManager(true);

    await send(connections);
    await send(connections);

    expect(spawn).toHaveBeenCalledTimes(1);
  });

  it('traces the reuse of a running CLI at debug level only (#723)', async () => {
    spawnEach();
    const connections = new ConnectionManager(true);
    await send(connections);
    vi.stubEnv('CCG_LOG_LEVEL', 'log');
    vi.mocked(console.error).mockClear();

    await send(connections);

    const lines = vi.mocked(console.error).mock.calls.map((args) => args.join(' '));
    expect(lines.filter((line) => line.includes('Reusing existing process'))).toEqual([]);
  });

  it('restarts the CLI on the next message after the setting is turned off, and again when turned on', async () => {
    const spawn = spawnEach();
    const connections = new ConnectionManager(true);

    await send(connections);
    setSuggestions(false);
    await send(connections);
    expect(spawn).toHaveBeenCalledTimes(2);

    await send(connections);
    expect(spawn).toHaveBeenCalledTimes(2);

    setSuggestions(true);
    await send(connections);
    expect(spawn).toHaveBeenCalledTimes(3);
  });

  it('does not restart a CLI that is part-way through a turn, and does after the turn', async () => {
    const spawn = spawnEach();
    const connections = new ConnectionManager(true);

    await send(connections);
    connections.noteTurnStarted('sess-suggest');
    setSuggestions(false);
    await send(connections);
    expect(spawn).toHaveBeenCalledTimes(1);

    connections.getSession('sess-suggest')!.turnUnanswered = false;
    await send(connections);
    expect(spawn).toHaveBeenCalledTimes(2);
  });

  it('does not restart a CLI that holds scheduled work', async () => {
    const spawn = spawnEach();
    const connections = new ConnectionManager(true);

    await send(connections);
    connections.getSession('sess-suggest')!.holdsScheduledWork = true;
    setSuggestions(false);
    await send(connections);

    expect(spawn).toHaveBeenCalledTimes(1);
  });
});
