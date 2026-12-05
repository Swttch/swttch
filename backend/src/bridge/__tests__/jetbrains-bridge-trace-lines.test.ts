import { describe, it, expect, vi, afterEach } from 'vitest';
import { JetBrainsBridge } from '../jetbrains-bridge';

/** An RPC socket that records what is sent and can be closed. */
function createMockWs() {
  let close: (() => void) | undefined;
  return {
    readyState: 1,
    send: vi.fn(),
    on: vi.fn((event: string, cb: () => void) => {
      if (event === 'close') close = cb;
    }),
    emitClose: () => close?.(),
  };
}

describe('JetBrainsBridge.request trace lines (#723)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  /** Sends one request and returns the [DEBUG:bridge.request] lines it printed. */
  function traceLines(level: string): string[] {
    vi.stubEnv('CCG_LOG_LEVEL', level);
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const bridge = new JetBrainsBridge();
    const ws = createMockWs();
    bridge.addRpcClient(ws as never);
    bridge.openUrl('https://example.com').catch(() => {});
    ws.emitClose();
    expect(ws.send).toHaveBeenCalledTimes(1);
    return spy.mock.calls
      .map((args) => args.join(' '))
      .filter((line) => line.includes('[DEBUG:bridge.request]'));
  }

  it('prints nothing while debug logging is off', () => {
    expect(traceLines('log')).toEqual([]);
  });

  it('prints both lines while debug logging is on', () => {
    expect(traceLines('debug')).toHaveLength(2);
  });
});
