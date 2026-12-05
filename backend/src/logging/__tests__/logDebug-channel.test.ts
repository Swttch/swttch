/**
 * A debug line leaves through the debug channel (#723). On stderr the IDE records it
 * as `INFO - STDERR` and our own server log records it as ERROR.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { logDebug } from '../log-level';

describe('where logDebug writes', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('writes to console.debug and nowhere else while debug logging is on', () => {
    vi.stubEnv('CCG_LOG_LEVEL', 'debug');
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    logDebug('[node-backend]', 'a trace');

    expect(debug.mock.calls).toEqual([['[node-backend]', 'a trace']]);
    expect(error).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it('writes nothing while debug logging is off', () => {
    vi.stubEnv('CCG_LOG_LEVEL', 'log');
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});

    logDebug('[node-backend]', 'a trace');

    expect(debug).not.toHaveBeenCalled();
  });
});
