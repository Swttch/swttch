/** The line saying an answer went to the CLI is a DEBUG line (#723). */
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../claude-process', () => ({
  sendControlResponseToProcess: () => true,
  sendToolResultToProcess: () => true,
}));

import { toolResponseHandler } from '../toolResponse';

describe('a delivered permission answer while debug logging is off', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('prints nothing for a delivered tool_result either', async () => {
    vi.stubEnv('CCG_LOG_LEVEL', 'log');
    const printed = (['log', 'info', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {}),
    );
    const connections = { getClient: () => ({ subscribedSessionId: 's1' }), sendTo: vi.fn() } as any;
    const bridge = { closeDiff: async () => {}, closeDiffTab: async () => {} } as any;

    await toolResponseHandler(
      'c1',
      { requestId: 'r1', payload: { toolUseId: 't1', approved: true } } as any,
      connections,
      bridge,
    );

    expect(printed.flatMap((spy) => spy.mock.calls)).toEqual([]);
  });

  it('prints nothing', async () => {
    vi.stubEnv('CCG_LOG_LEVEL', 'log');
    const printed = (['log', 'info', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {}),
    );
    const connections = { getClient: () => ({ subscribedSessionId: 's1' }), sendTo: vi.fn() } as any;
    const bridge = { closeDiff: async () => {}, closeDiffTab: async () => {} } as any;

    await toolResponseHandler(
      'c1',
      { requestId: 'r1', payload: { toolUseId: 't1', approved: true, controlRequestId: 'ctrl-1' } } as any,
      connections,
      bridge,
    );

    expect(connections.sendTo).toHaveBeenCalled();
    expect(printed.flatMap((spy) => spy.mock.calls)).toEqual([]);
  });
});
