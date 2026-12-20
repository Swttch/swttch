import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { _resetRuntimeCache, isRemoteBrowser } from '../environment';

describe('isRemoteBrowser', () => {
  beforeEach(() => _resetRuntimeCache());
  afterEach(() => {
    vi.unstubAllGlobals();
    _resetRuntimeCache();
  });

  const at = (hostname: string, jcef = false) =>
    vi.stubGlobal('window', { location: { hostname }, ...(jcef ? { __JCEF__: true } : {}) });

  it.each(['my-tunnel.trycloudflare.com', '192.168.1.20'])('is true on %s', (hostname) => {
    at(hostname);
    expect(isRemoteBrowser()).toBe(true);
  });

  it.each(['localhost', '127.0.0.1'])('is false on %s, the computer the backend runs on', (hostname) => {
    at(hostname);
    expect(isRemoteBrowser()).toBe(false);
  });

  it('is false inside the IDE, whatever the address', () => {
    at('192.168.1.20', true);
    expect(isRemoteBrowser()).toBe(false);
  });
});
