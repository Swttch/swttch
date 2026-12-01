import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getDevToolsAvailableHandler } from '../getDevToolsAvailable';
import { ConnectionManager } from '../../../ws/connection-manager';
import { ClientEnv, MessageType } from '../../../shared';
import type { Bridge } from '../../../bridge/bridge-interface';
import type { IPCMessage } from '../../types';

function createMockWs() {
  return { readyState: 1, send: vi.fn(), on: vi.fn(), close: vi.fn() } as any;
}

const message = { type: MessageType.GET_DEV_TOOLS_AVAILABLE, payload: {}, requestId: 'req-1' } as any as IPCMessage;

describe('getDevToolsAvailableHandler', () => {
  let connections: ConnectionManager;

  beforeEach(() => {
    connections = new ConnectionManager();
  });

  async function answerOf(getDevToolsAvailable: () => Promise<boolean>) {
    const bridge = { getDevToolsAvailable } as unknown as Bridge;
    const connId = connections.addConnection(createMockWs(), ClientEnv.JETBRAINS);
    const sendTo = vi.spyOn(connections, 'sendTo');
    await getDevToolsAvailableHandler(connId, message, connections, bridge);
    return { connId, sendTo };
  }

  it.each([true, false])('passes the host answer on (%s)', async (available) => {
    const { connId, sendTo } = await answerOf(async () => available);

    expect(sendTo).toHaveBeenCalledWith(connId, MessageType.ACK, { requestId: 'req-1', status: 'ok', available });
  });

  it('asks about the view that asked', async () => {
    const getDevToolsAvailable = vi.fn(async () => true);
    const bridge = { getDevToolsAvailable } as unknown as Bridge;
    const connId = connections.addConnection(createMockWs(), ClientEnv.JETBRAINS, 'tab-2', null, 'view-b');

    await getDevToolsAvailableHandler(connId, message, connections, bridge);

    expect(getDevToolsAvailable).toHaveBeenCalledWith({ workingDir: undefined, panelId: 'tab-2', viewId: 'view-b' });
  });

  it('still answers, as available, when the host cannot be asked', async () => {
    const { connId, sendTo } = await answerOf(async () => {
      throw new Error('No RPC client connected');
    });

    expect(sendTo).toHaveBeenCalledWith(connId, MessageType.ACK, { requestId: 'req-1', status: 'ok', available: true });
  });
});
