/** The "sent to the backend" lines of the adapters are debug lines (#723). */
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/api/bridge/Bridge', () => ({
  getBridge: () => ({ isConnected: true, request: vi.fn(async () => ({})), sendRaw: vi.fn() }),
}));

import { JetBrainsAdapter } from '../JetBrainsAdapter';
import { BrowserAdapter } from '../BrowserAdapter';

describe('what an adapter prints after sending a request', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ['JetBrains', () => new JetBrainsAdapter().newTab('/sessions/x')],
    ['browser', () => new BrowserAdapter().restartBackend()],
  ])('goes to console.debug on %s', async (_name, send) => {
    const debug = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    await send();

    expect(debug).toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });
});
