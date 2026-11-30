import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getCommitMessageShortcutHandler, setCommitMessageShortcutHandler } from '../commitMessageShortcut';
import { ConnectionManager } from '../../../ws/connection-manager';
import { ClientEnv, MessageType } from '../../../shared';
import type { Bridge } from '../../../bridge/bridge-interface';
import type { IPCMessage } from '../../types';

const SET = { available: true, text: '⌥⌘G', conflicts: [] };

function createMockWs() {
  return { readyState: 1, send: vi.fn(), on: vi.fn(), close: vi.fn() } as any;
}

function message(type: MessageType, payload: Record<string, unknown>): IPCMessage {
  return { type, payload, requestId: 'req-1' } as any;
}

describe('commit message shortcut handlers (#763)', () => {
  let connections: ConnectionManager;
  let connId: string;

  beforeEach(() => {
    connections = new ConnectionManager();
    connId = connections.addConnection(createMockWs(), ClientEnv.BROWSER);
  });

  it('answers with what the IDE keymap holds', async () => {
    const bridge = { getCommitMessageShortcut: vi.fn().mockResolvedValue(SET) } as unknown as Bridge;
    const sendTo = vi.spyOn(connections, 'sendTo');

    await getCommitMessageShortcutHandler(connId, message(MessageType.GET_COMMIT_MESSAGE_SHORTCUT, { workingDir: '/demo' }), connections, bridge);

    expect(bridge.getCommitMessageShortcut).toHaveBeenCalledWith('/demo');
    expect(sendTo).toHaveBeenCalledWith(connId, MessageType.ACK, { requestId: 'req-1', shortcut: SET });
  });

  it.each([['Meta+Alt+G'], [null]])('hands %s to the IDE and answers with the result', async (wanted) => {
    const bridge = { setCommitMessageShortcut: vi.fn().mockResolvedValue(SET) } as unknown as Bridge;
    const sendTo = vi.spyOn(connections, 'sendTo');

    await setCommitMessageShortcutHandler(connId, message(MessageType.SET_COMMIT_MESSAGE_SHORTCUT, { shortcut: wanted }), connections, bridge);

    expect(bridge.setCommitMessageShortcut).toHaveBeenCalledWith(wanted, undefined);
    expect(sendTo).toHaveBeenCalledWith(connId, MessageType.ACK, { requestId: 'req-1', shortcut: SET });
  });

  it.each([[undefined], [7], [''], ['x'.repeat(65)]])('refuses %s without touching the keymap', async (wanted) => {
    const bridge = { setCommitMessageShortcut: vi.fn() } as unknown as Bridge;
    const sendTo = vi.spyOn(connections, 'sendTo');

    await setCommitMessageShortcutHandler(connId, message(MessageType.SET_COMMIT_MESSAGE_SHORTCUT, { shortcut: wanted }), connections, bridge);

    expect(bridge.setCommitMessageShortcut).not.toHaveBeenCalled();
    expect(sendTo).toHaveBeenCalledWith(connId, MessageType.ACK, expect.objectContaining({ error: expect.any(String) }));
  });

  it('reports the failure instead of leaving the screen waiting', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const bridge = { setCommitMessageShortcut: vi.fn().mockRejectedValue(new Error('Unsupported key: ∂')) } as unknown as Bridge;
    const sendTo = vi.spyOn(connections, 'sendTo');

    await setCommitMessageShortcutHandler(connId, message(MessageType.SET_COMMIT_MESSAGE_SHORTCUT, { shortcut: 'Alt+∂' }), connections, bridge);

    expect(sendTo).toHaveBeenCalledWith(connId, MessageType.ACK, { requestId: 'req-1', error: 'Unsupported key: ∂' });
  });
});
