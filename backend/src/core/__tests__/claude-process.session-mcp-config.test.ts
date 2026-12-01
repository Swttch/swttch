import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EventEmitter } from 'events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { PassThrough } from 'stream';
import type { ChildProcess } from 'child_process';
import { ConnectionManager } from '../../ws/connection-manager';
import type { Bridge } from '../../bridge/bridge-interface';
import { ensureClaudeProcess, removeOwnSessionMcpConfigs, sweepStaleSessionMcpConfigs } from '../claude-process';
import { Claude } from '../claude';
import * as settingsStore from '../features/settings';

vi.mock('../cli-auto-update', () => ({ triggerCliAutoUpdate: vi.fn() }));

// The session MCP config is a file written for one CLI. It has to be there while that CLI runs
// and gone afterwards, or the data folder grows by a file for every session ever opened.

let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ccg-session-mcp-'));
  vi.stubEnv('CCG_HOME', home);
  vi.stubEnv('SWTTCH_SESSION_MCP_BIN', '/opt/swttch/session-mcp/src/cli.js');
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

/** Hands out these CLIs one per spawn, each reporting itself started. */
function spawnInTurn(...clis: ReturnType<typeof fakeCli>[]) {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  return vi.spyOn(Claude, 'spawnAuthed').mockImplementation(async () => {
    const cli = clis.shift()!;
    setImmediate(() => cli.emit('spawn'));
    return cli as unknown as ChildProcess;
  });
}

const start = (connections: ConnectionManager, sessionId: string) =>
  ensureClaudeProcess(connections, 'tab', home, sessionId, undefined, {} as Bridge);

it('keeps the config while the CLI runs and removes it when the CLI exits', async () => {
  const cli = fakeCli();
  const spawn = spawnInTurn(cli);

  await start(new ConnectionManager(true), 'sess-lifetime');

  const file = join(home, 'mcp', 'sess-lifetime.json');
  expect(spawn.mock.calls[0][0].slice(-2)).toEqual(['--mcp-config', file]);
  expect(existsSync(file)).toBe(true);

  cli.emit('close', 0);

  expect(existsSync(file)).toBe(false);
});

it('hands the CLI the visualize server and the leave to use its tools, unless the setting is off', async () => {
  const spawn = spawnInTurn(fakeCli(), fakeCli());
  const config = (sessionId: string) => JSON.parse(readFileSync(join(home, 'mcp', `${sessionId}.json`), 'utf8'));

  await start(new ConnectionManager(true), 'sess-visuals');
  const on = spawn.mock.calls[0][0];
  expect(on[on.indexOf('--allowedTools') + 1]).toBe('mcp__visualize__show_widget,mcp__visualize__read_me');
  expect(Object.keys(config('sess-visuals').mcpServers)).toContain('visualize');

  vi.spyOn(settingsStore, 'readMergedSettings').mockResolvedValue({ settings: { inlineVisuals: false }, overrides: [] });
  await start(new ConnectionManager(true), 'sess-no-visuals');
  const off = spawn.mock.calls[1][0];
  expect(off).not.toContain('--allowedTools');
  expect(Object.keys(config('sess-no-visuals').mcpServers)).not.toContain('visualize');
});

// A backend that shuts down leaves before its CLIs report 'close', so it has to remove the
// files itself on the way out. Only its own: another backend shares the folder.
it('removes the configs of its own running CLIs when the backend exits, and no one else\'s', async () => {
  spawnInTurn(fakeCli());
  const own = join(home, 'mcp', 'sess-exit.json');
  const others = join(home, 'mcp', 'sess-of-another-backend.json');

  await start(new ConnectionManager(true), 'sess-exit');
  writeFileSync(others, '{}');
  removeOwnSessionMcpConfigs();

  expect(existsSync(own)).toBe(false);
  expect(existsSync(others)).toBe(true);
});

// Windows ends a backend without running any of its code, so its files stay until swept.
it('sweeps configs older than a week and keeps the rest', () => {
  const dir = join(home, 'mcp');
  mkdirSync(dir, { recursive: true });
  const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
  for (const name of ['old.json', 'recent.json', 'not-a-config.txt']) writeFileSync(join(dir, name), '{}');
  for (const name of ['old.json', 'not-a-config.txt']) utimesSync(join(dir, name), eightDaysAgo, eightDaysAgo);

  sweepStaleSessionMcpConfigs();

  expect(readdirSync(dir).sort()).toEqual(['not-a-config.txt', 'recent.json']);
});

it('sweeps nothing and does not fail when no config was ever written', () => {
  expect(() => sweepStaleSessionMcpConfigs()).not.toThrow();
});

// A restart does not wait for 'close' when the old process has already exited, so the old CLI's
// 'close' can arrive after its replacement was handed the same path.
it('leaves the file alone when an older CLI of the session closes late', async () => {
  const older = fakeCli();
  const newer = fakeCli();
  spawnInTurn(older, newer);
  const connections = new ConnectionManager(true);
  const file = join(home, 'mcp', 'sess-restart.json');

  await start(connections, 'sess-restart');
  connections.setProcess('sess-restart', null);
  await start(connections, 'sess-restart');
  older.emit('close', 0);

  expect(existsSync(file)).toBe(true);

  newer.emit('close', 0);

  expect(existsSync(file)).toBe(false);
});
