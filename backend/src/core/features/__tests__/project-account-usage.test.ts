import { describe, it, expect, vi } from 'vitest';
import { EventEmitter } from 'events';
import { writeFileSync } from 'fs';
import { join } from 'path';

const dirs = vi.hoisted(() => ({ login: '' }));
vi.mock('../project-account-store', () => ({ loginDir: () => dirs.login }));
vi.mock('../../claude', () => ({
  Claude: {
    authStripEnv: vi.fn(async () => ({})),
    killTree: vi.fn(),
    // What `claude -p /usage` does: leaves its answer in the config folder it was given.
    spawn: vi.fn((_args: string[], options: { env: Record<string, string> }) => {
      const child = new EventEmitter();
      writeFileSync(join(options.env.CLAUDE_CONFIG_DIR, '.claude.json'), JSON.stringify({
        cachedUsageUtilization: { fetchedAtMs: 1000, utilization: { five_hour: { utilization: 9 }, seven_day: { utilization: 15 } } },
      }));
      setImmediate(() => child.emit('close', 0));
      return child;
    }),
  },
}));

import { mkdtempSync } from 'fs';
import { tmpdir } from 'os';
import { ingestAccountUsage, readAccountUsage } from '../project-account-usage';
import { Claude } from '../../claude';

describe('usage of a project account', () => {
  it('moves with what a chat reports, without asking the server again', async () => {
    dirs.login = mkdtempSync(join(tmpdir(), 'swttch-usage-'));
    expect((await readAccountUsage('a@x.com')).usage).toMatchObject({ five_hour: { utilization: 9 } });

    ingestAccountUsage('a@x.com', { five_hour: { utilization: 12 } });

    expect((await readAccountUsage('a@x.com')).usage).toEqual({ five_hour: { utilization: 12 }, seven_day: { utilization: 15 } });
    expect(Claude.spawn).toHaveBeenCalledTimes(1);
  });

  it('does not step back within one window, and starts over after a reset', async () => {
    dirs.login = mkdtempSync(join(tmpdir(), 'swttch-usage-'));
    const first = { utilization: 2, resets_at: '2026-12-06T07:49:59.000Z' };
    ingestAccountUsage('b@x.com', { five_hour: first });
    ingestAccountUsage('b@x.com', { five_hour: { utilization: 1, resets_at: '2026-12-06T07:50:00.000Z' } });
    expect((await readAccountUsage('b@x.com')).usage?.five_hour).toEqual(first);
    const reset = { utilization: 0, resets_at: '2026-12-06T12:50:00.000Z' };
    ingestAccountUsage('b@x.com', { five_hour: reset });
    expect((await readAccountUsage('b@x.com')).usage?.five_hour).toEqual(reset);
  });
});
