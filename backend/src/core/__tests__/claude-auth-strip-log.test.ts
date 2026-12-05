import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('../features/claude-settings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../features/claude-settings')>()),
  getStrippableAuthEnvKeys: vi.fn(async () => ['CLAUDE_CODE_OAUTH_TOKEN']),
}));

import { Claude } from '../claude';

describe('Claude.authStripEnv log line (#723)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  /** Strips once and returns the "Stripping inherited auth env" lines it printed. */
  async function stripLines(level: string): Promise<string[]> {
    vi.stubEnv('CCG_LOG_LEVEL', level);
    const spy = vi.spyOn(console, 'debug').mockImplementation(() => {});
    await expect(Claude.authStripEnv()).resolves.toEqual({ CLAUDE_CODE_OAUTH_TOKEN: undefined });
    return spy.mock.calls
      .map((args) => args.join(' '))
      .filter((line) => line.includes('Stripping inherited auth env'));
  }

  it('prints nothing while debug logging is off', async () => {
    expect(await stripLines('log')).toEqual([]);
  });

  it('names the stripped keys while debug logging is on', async () => {
    const lines = await stripLines('debug');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('CLAUDE_CODE_OAUTH_TOKEN');
  });
});
