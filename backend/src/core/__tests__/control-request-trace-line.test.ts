/** Writing a control_request to the CLI is a routine trace, like every other stdin write (#723). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { sendControlRequestToProcess } from '../claude-process';
import type { ConnectionManager } from '../../ws/connection-manager';

describe('a control_request written to the CLI while debug logging is off', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('is written and prints nothing', () => {
    vi.stubEnv('CCG_LOG_LEVEL', 'log');
    const printed = (['log', 'info', 'error', 'debug'] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {}),
    );
    const write = vi.fn();
    const connections = {
      getSession: () => ({ process: { stdin: { writable: true, write } } }),
    } as unknown as ConnectionManager;

    expect(sendControlRequestToProcess(connections, 's1', 'r1', { subtype: 'mcp_status' })).toBe(true);

    expect(write).toHaveBeenCalledOnce();
    expect(printed.flatMap((spy) => spy.mock.calls)).toEqual([]);
  });
});
