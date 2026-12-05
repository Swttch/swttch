/** Waiting for the connection is traced at debug level only (#723). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Bridge } from '../Bridge';
import type { Connector } from '../Connector';
import { MessageType } from '@/shared';

const disconnected: Connector = {
  isConnected: false,
  connect: async () => {},
  disconnect: () => {},
  send: () => {},
  onMessage: () => () => {},
  onConnectionChange: () => () => {},
  ensureReady: () => new Promise<void>(() => {}),
};

describe('the line a request prints while it waits for the connection', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('goes to console.debug and not to console.log', () => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    void new Bridge(disconnected).request(MessageType.GET_ACCOUNT);

    expect(debug.mock.calls).toContainEqual(['[Bridge] Waiting for connection...']);
    expect(log.mock.calls).toEqual([]);
  });
});
