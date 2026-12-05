/** Both the settings watcher's note of a change and the settings themselves are DEBUG lines (#723). */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

const watched = vi.hoisted(() => ({ change: undefined as undefined | ((event: string, file: string) => void) }));

vi.mock('fs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('fs')>()),
  watch: vi.fn((_dir: string, listener: (event: string, file: string) => void) => {
    watched.change = listener;
    return { close: () => {} };
  }),
}));

import { watchClaudeSettingsFile, stopWatchingClaudeSettingsFile } from '../claude-settings';

describe('the log of a Claude settings change', () => {
  let dir: string;

  afterEach(async () => {
    stopWatchingClaudeSettingsFile();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  /** Reports one change and returns what each console method was given, as text. */
  async function changeOnce(level: string): Promise<{ log: string; debug: string }> {
    dir = await mkdtemp(join(tmpdir(), 'ccg-723-'));
    await writeFile(join(dir, 'settings.json'), JSON.stringify({ env: { SOME_KEY: 'value-in-settings' } }));
    vi.stubEnv('CLAUDE_CONFIG_DIR', dir);
    vi.stubEnv('CCG_LOG_LEVEL', level);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const text = (calls: unknown[][]) => calls.map((args) => args.map((a) => JSON.stringify(a)).join(' ')).join('\n');

    await new Promise<void>((resolve) => {
      watchClaudeSettingsFile(() => resolve());
      watched.change?.('change', 'settings.json');
    });
    return { log: text(log.mock.calls), debug: text(debug.mock.calls) };
  }

  it('leaves the settings out while debug logging is off', async () => {
    const lines = await changeOnce('log');

    expect(lines.log).not.toContain('Claude settings file changed');
    expect(lines.log + lines.debug).not.toContain('value-in-settings');
  });

  it('records the settings while debug logging is on', async () => {
    const lines = await changeOnce('debug');

    expect(lines.debug).toContain('Claude settings file changed, broadcasting');
    expect(lines.debug).toContain('value-in-settings');
  });
});
