import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventEmitter } from 'events';
import { writeFileSync } from 'fs';
import { join } from 'path';

vi.mock('../../claude', () => ({
  Claude: { authStripEnv: vi.fn(async () => ({})), spawn: vi.fn(), killTree: vi.fn() },
}));
vi.mock('../../features/account-store', () => ({ readRegistry: vi.fn(async () => ({ accounts: {} })) }));
vi.mock('../../features/account-manager', () => ({ addApiKeyAccount: vi.fn() }));
vi.mock('../../features/project-account-store', () => ({
  hasLogin: vi.fn(() => false), listApiKeyNames: vi.fn(() => []), loginDir: vi.fn(),
  markLogin: vi.fn(), readApiKey: vi.fn(() => null), readProjectAccounts: vi.fn(() => ({})),
  readProjectList: vi.fn(() => []), removeFromProject: vi.fn(), selectProjectAccount: vi.fn(), unmarkLogin: vi.fn(),
}));

import { tmpdir } from 'os';
import { loginProjectAccountHandler, removeProjectAccountHandler, selectProjectAccountHandler } from '../projectAccount';
import { accountPoolSelectionRevision } from '../../features/account-pool-recovery-store';
import { Claude } from '../../claude';
import { loginDir, markLogin, selectProjectAccount, unmarkLogin } from '../../features/project-account-store';
import type { ConnectionManager } from '../../../ws/connection-manager';
import type { Bridge } from '../../../bridge/bridge-interface';
import { MessageType } from '../../../shared';

const connections = { sendTo: vi.fn(), broadcastToAll: vi.fn() } as unknown as ConnectionManager;

/** A sign-in that ends as the browser approval of [email] would, writing what the CLI writes. */
function approveAs(email: string): void {
  vi.mocked(Claude.spawn).mockImplementation((_args, options) => {
    const child = Object.assign(new EventEmitter(), { stdin: null, stdout: new EventEmitter(), stderr: new EventEmitter() });
    const configDir = options!.env!.CLAUDE_CONFIG_DIR as string;
    writeFileSync(join(configDir, '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: email } }));
    setImmediate(() => child.emit('close', 0));
    return child as never;
  });
}

const signIn = () => loginProjectAccountHandler('tab', {
  type: MessageType.LOGIN_PROJECT_ACCOUNT, requestId: 'r', timestamp: 0, payload: { workingDir: '/proj', name: 'a@x.com' },
}, connections, {} as Bridge);

describe('signing a project account in', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(loginDir).mockReturnValue(join(tmpdir(), 'swttch-test-login-store'));
  });

  it('stores the login in the account folder, apart from the shared settings, and uses it', async () => {
    approveAs('A@x.com');
    await signIn();
    const env = vi.mocked(Claude.spawn).mock.calls[0][1]!.env!;
    expect(env.CLAUDE_SECURESTORAGE_CONFIG_DIR).toContain('swttch-test-login-store');
    expect(env.CLAUDE_CONFIG_DIR).toContain('swttch-account-login-');
    expect(markLogin).toHaveBeenCalledWith('a@x.com');
    expect(selectProjectAccount).toHaveBeenCalledWith('/proj', 'a@x.com');
  });

  it('refuses an approval from another account', async () => {
    approveAs('other@x.com');
    await signIn();
    expect(unmarkLogin).toHaveBeenCalledWith('a@x.com');
    expect(markLogin).not.toHaveBeenCalled();
    expect(selectProjectAccount).not.toHaveBeenCalled();
    expect(connections.sendTo).toHaveBeenCalledWith('tab', MessageType.ACK,
      expect.objectContaining({ error: 'ACCOUNT_MISMATCH', signedInAs: 'other@x.com' }));
  });
});

describe('choosing a project account by hand', () => {
  it.each([
    ['picking one', selectProjectAccountHandler],
    ['removing one', removeProjectAccountHandler],
  ])('takes priority over a pending automatic switch: %s', async (_label, handler) => {
    const before = accountPoolSelectionRevision();
    await handler('tab', {
      type: MessageType.SELECT_PROJECT_ACCOUNT, requestId: 'r', timestamp: 0, payload: { workingDir: '/proj', name: 'a@x.com' },
    }, connections, {} as Bridge);
    expect(accountPoolSelectionRevision()).toBeGreaterThan(before);
  });
});
