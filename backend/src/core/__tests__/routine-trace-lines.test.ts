/** Lines that only trace routine requests are DEBUG lines (#723). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';

vi.mock('../features/loadCliConfig', () => ({ loadCliConfig: vi.fn(async () => ({})) }));

import { getCliConfigHandler } from '../handlers/getCliConfig';
import { reportPanelVisibilityHandler } from '../handlers/sessionActivity';
import { getSessionsList } from '../features/getSessionsList';
import type { ConnectionManager } from '../../ws/connection-manager';
import type { Bridge } from '../../bridge/bridge-interface';
import { MessageType } from '../../shared';

const connections = { sendTo: () => {}, setPanelVisibility: () => {} } as unknown as ConnectionManager;
const bridge = {} as Bridge;

describe('routine requests while debug logging is off', () => {
  let dir: string;
  let printed: ReturnType<typeof vi.spyOn>[];

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'ccg-723-'));
    vi.stubEnv('CLAUDE_CONFIG_DIR', dir);
    vi.stubEnv('CCG_LOG_LEVEL', 'log');
    printed = (['log', 'info', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  const lines = () => printed.flatMap((spy) => spy.mock.calls.map((args: unknown[]) => args.join(' ')));

  it('prints nothing for a CLI config request', async () => {
    await getCliConfigHandler('c1', { type: MessageType.GET_CLI_CONFIG, requestId: 'r', payload: {}, timestamp: 0 }, connections, bridge);

    expect(lines()).toEqual([]);
  });

  it('prints nothing for a screen visibility report', () => {
    reportPanelVisibilityHandler(
      'c1',
      { type: MessageType.REPORT_PANEL_VISIBILITY, requestId: 'r', payload: { visible: true }, timestamp: 0 },
      connections,
      bridge,
    );

    expect(lines()).toEqual([]);
  });

  it('keeps only the missing-directory line for a session list request', async () => {
    await getSessionsList(join(dir, 'project'));

    expect(lines().filter((line) => !line.includes('Sessions dir not found'))).toEqual([]);
  });
});
