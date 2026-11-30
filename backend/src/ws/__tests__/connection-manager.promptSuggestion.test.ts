import { describe, it, expect, vi } from 'vitest';
import { ConnectionManager } from '../connection-manager';
import { ClientEnv, MessageType } from '../../shared';

const SUGGESTION = { type: 'prompt_suggestion', suggestion: 'run the tests', session_id: 's1', uuid: 'u1' };

function createMockWs() {
  return { readyState: 1, send: vi.fn(), on: vi.fn(), close: vi.fn() } as any;
}

/** The suggestions a socket was sent. */
function suggestionsSentTo(ws: { send: ReturnType<typeof vi.fn> }) {
  return ws.send.mock.calls
    .map(([data]) => JSON.parse(data as string))
    .filter((message) => message.type === MessageType.CLI_EVENT && message.payload.type === 'prompt_suggestion')
    .map((message) => message.payload);
}

function sessionThatSuggested() {
  const connections = new ConnectionManager();
  const first = connections.addConnection(createMockWs(), ClientEnv.BROWSER);
  connections.subscribe(first, 's1');
  connections.broadcastToSession('s1', MessageType.CLI_EVENT, { type: 'result' });
  connections.broadcastToSession('s1', MessageType.CLI_EVENT, SUGGESTION);
  return { connections, first };
}

/** A screen that attaches after everything above, as a reloaded page does. */
function attachLater(connections: ConnectionManager) {
  const ws = createMockWs();
  const id = connections.addConnection(ws, ClientEnv.BROWSER);
  connections.subscribe(id, 's1');
  return suggestionsSentTo(ws);
}

describe('the standing prompt suggestion of a session', () => {
  it('is sent, unchanged, to a screen that attaches after it arrived', () => {
    const { connections } = sessionThatSuggested();

    expect(attachLater(connections)).toEqual([SUGGESTION]);
  });

  it.each([
    ['the model speaks again', { type: 'assistant' }],
    ['the next turn is announced', { type: 'system', subtype: 'init' }],
  ])('is dropped once %s', (_when, event) => {
    const { connections } = sessionThatSuggested();

    connections.broadcastToSession('s1', MessageType.CLI_EVENT, event);

    expect(attachLater(connections)).toEqual([]);
  });

  it('survives the notices that trail a result', () => {
    const { connections } = sessionThatSuggested();

    connections.broadcastToSession('s1', MessageType.CLI_EVENT, { type: 'system', subtype: 'post_turn_summary' });

    expect(attachLater(connections)).toEqual([SUGGESTION]);
  });

  it('is dropped once a message is handed to the CLI', () => {
    const { connections } = sessionThatSuggested();

    connections.noteTurnStarted('s1');

    expect(attachLater(connections)).toEqual([]);
  });

  it('is dropped when the CLI process ends', () => {
    const { connections } = sessionThatSuggested();

    connections.broadcastToSession('s1', MessageType.STREAM_END, {});

    expect(attachLater(connections)).toEqual([]);
  });
});
