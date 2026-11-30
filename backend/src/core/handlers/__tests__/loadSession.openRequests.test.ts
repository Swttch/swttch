import { describe, it, expect, vi, beforeEach } from 'vitest';
import { loadSessionHandler } from '../loadSession';
import { MessageType } from '../../../shared';
import type { ConnectionManager } from '../../../ws/connection-manager';
import type { Bridge } from '../../../bridge/bridge-interface';
import type { IPCMessage } from '../../types';

vi.mock('../loadAndSendSession', () => ({ loadAndSendSession: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../../features/sessionTranscriptFollower', () => ({ followSessionTranscript: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../../claude-process', () => ({ markSessionAsSpawned: vi.fn() }));

/**
 * A screen drops its waiting cards when it leaves a chat (#777). Subscribing again sends them, but a screen that left
 * for a place that subscribes to nothing is still subscribed when it comes back, so opening the chat has to send them.
 */
describe('loadSessionHandler — the questions still waiting in the chat being opened', () => {
  let connections: {
    isSubscribed: ReturnType<typeof vi.fn>;
    subscribe: ReturnType<typeof vi.fn>;
    sendOpenRequests: ReturnType<typeof vi.fn>;
    sendPromptSuggestion: ReturnType<typeof vi.fn>;
    sendTo: ReturnType<typeof vi.fn>;
  };

  const load = (type: MessageType = MessageType.LOAD_SESSION) =>
    loadSessionHandler(
      'conn-1',
      { type, requestId: 'req-1', payload: { sessionId: 'sess-1', workingDir: '/repo' }, timestamp: 0 } as IPCMessage,
      connections as unknown as ConnectionManager,
      {} as Bridge,
    );

  beforeEach(() => {
    connections = { isSubscribed: vi.fn(() => false), subscribe: vi.fn(), sendOpenRequests: vi.fn(), sendPromptSuggestion: vi.fn(), sendTo: vi.fn() };
  });

  it('sends them to a screen that was already watching the chat', async () => {
    connections.isSubscribed.mockReturnValue(true);
    await load();
    expect(connections.sendOpenRequests).toHaveBeenCalledWith('conn-1', 'sess-1');
    expect(connections.sendPromptSuggestion).toHaveBeenCalledWith('conn-1', 'sess-1');
  });

  it('leaves it to subscribing for a screen that was not watching, so they are sent once', async () => {
    await load();
    expect(connections.subscribe).toHaveBeenCalledWith('conn-1', 'sess-1');
    expect(connections.sendOpenRequests).not.toHaveBeenCalled();
  });

  it('sends nothing again for another page of the chat already open', async () => {
    connections.isSubscribed.mockReturnValue(true);
    await load(MessageType.LOAD_OLDER_MESSAGES);
    expect(connections.sendOpenRequests).not.toHaveBeenCalled();
  });
});
