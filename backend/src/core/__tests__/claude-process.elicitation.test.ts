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
import { elicitationResponseHandler } from '../handlers/elicitationResponse';
import { MessageType } from '../../shared';

vi.mock('../cli-auto-update', () => ({ triggerCliAutoUpdate: vi.fn() }));
vi.mock('../features/cli-flag-support', () => ({
  cliTakesEffortFlag: vi.fn(async () => true),
  cliTakesPromptSuggestionsFlag: vi.fn(async () => true),
}));

// An MCP server asking for input arrives as control_request{subtype:"elicitation"} and the CLI waits for the answer (#810).

let home: string;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'ccg-elicit-'));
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

async function session() {
  const cli = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new EventEmitter(),
    stderr: new EventEmitter(),
    pid: undefined,
    exitCode: null,
    signalCode: null,
  });
  const written: string[] = [];
  cli.stdin.on('data', (chunk) => written.push(String(chunk)));
  vi.spyOn(Claude, 'spawnAuthed').mockImplementation(async () => {
    setImmediate(() => cli.emit('spawn'));
    return cli as unknown as ChildProcess;
  });
  const connections = new ConnectionManager(true);
  await ensureClaudeProcess(connections, 'tab', home, 'sess-elicit', undefined, {} as Bridge);
  vi.spyOn(connections, 'getClient').mockReturnValue({ subscribedSessionId: 'sess-elicit' } as never);
  vi.spyOn(connections, 'sendTo').mockImplementation(() => {});
  const broadcast = vi.spyOn(connections, 'broadcastToSession');
  const emit = (event: unknown) => cli.stdout.emit('data', Buffer.from(`${JSON.stringify(event)}\n`));
  const responses = () =>
    written.join('').split('\n').filter(Boolean).map((line) => JSON.parse(line)).filter((m) => m.type === 'control_response');
  const answer = (payload: unknown) =>
    elicitationResponseHandler('conn', { type: MessageType.ELICITATION_RESPONSE, requestId: 'r', payload } as never, connections);
  return { connections, emit, responses, answer, broadcast };
}

const ask = {
  type: 'control_request',
  request_id: 'req-1',
  request: { subtype: 'elicitation', mcp_server_name: 'ask', message: 'Confirm?', mode: 'url', url: 'https://example.com', elicitation_id: 'e1' },
};

describe('an MCP server asking for input', () => {
  it('stays open for a screen to answer, and the answer reaches the CLI once', async () => {
    const s = await session();
    s.emit(ask);

    expect(s.connections.getOpenRequest('sess-elicit', 'req-1')).toEqual(ask);
    expect(s.responses()).toEqual([]);

    s.answer({ controlRequestId: 'req-1', action: 'accept', content: { ok: true } });
    s.answer({ controlRequestId: 'req-1', action: 'decline' });

    await vi.waitFor(() => expect(s.responses()).toHaveLength(1));
    expect(s.responses()[0].response).toEqual({
      subtype: 'success',
      request_id: 'req-1',
      response: { action: 'accept', content: { ok: true } },
    });
    expect(s.broadcast).toHaveBeenCalledWith('sess-elicit', MessageType.PERMISSION_RESOLVED, { controlRequestId: 'req-1' });
  });

  it('sends no content with a refusal', async () => {
    const s = await session();
    s.emit(ask);
    s.answer({ controlRequestId: 'req-1', action: 'decline', content: { ok: true } });

    await vi.waitFor(() => expect(s.responses()).toHaveLength(1));
    expect(s.responses()[0].response.response).toEqual({ action: 'decline' });
  });

  it('is no longer open once the server reports it complete', async () => {
    const s = await session();
    s.emit(ask);
    s.emit({ type: 'system', subtype: 'elicitation_complete', mcp_server_name: 'ask', elicitation_id: 'e1' });

    expect(s.connections.hasOpenRequests('sess-elicit')).toBe(false);
  });
});

describe('a request this app cannot answer', () => {
  it('is refused at once instead of leaving the CLI waiting', async () => {
    const s = await session();
    s.emit({ type: 'control_request', request_id: 'req-9', request: { subtype: 'request_user_dialog' } });

    await vi.waitFor(() => expect(s.responses()).toHaveLength(1));
    expect(s.responses()[0].response).toEqual({
      subtype: 'error',
      request_id: 'req-9',
      error: 'Unsupported control request subtype: request_user_dialog',
    });
    expect(s.connections.hasOpenRequests('sess-elicit')).toBe(false);
  });
});
