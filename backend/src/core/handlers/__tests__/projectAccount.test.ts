import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { existsSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

// Only the accounts the user saved can be pinned.
// (The rest of the module stays real: the project store writes its file through it.)
vi.mock('../../features/account-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../features/account-store')>()),
  readRegistry: async () => ({ current: null, accounts: { 'acc-1': { emailAddress: 'a@x.com' } }, accountPools: [], accountOrder: [] }),
}));

// How the stand-in `claude auth login` ends: as the account that was pressed, as another one,
// failing, or never (until the test stops it).
const login = vi.hoisted(() => ({
  mode: 'ok' as 'ok' | 'other' | 'fail' | 'hang',
  spawnCalls: [] as Array<{ args: string[]; env: Record<string, string | undefined> }>,
  // `claude auth logout` calls: which directory they were aimed at and whether it still existed.
  signOuts: [] as Array<{ dir: string; existedThen: boolean }>,
  killed: 0,
}));
vi.mock('../../claude', async () => {
  const { EventEmitter } = await import('events');
  const { writeFileSync, existsSync } = await import('fs');
  const { join: joinPath } = await import('path');
  return {
    Claude: {
      command: 'claude',
      env: { PATH: '/bin' },
      applyConfigDir: vi.fn().mockResolvedValue(undefined),
      authStripEnv: vi.fn().mockResolvedValue({ CLAUDE_CODE_OAUTH_TOKEN: undefined }),
      killTree: () => { login.killed += 1; },
      spawn: (args: string[], options: { env: Record<string, string | undefined> }) => {
        const child = Object.assign(new EventEmitter(), {
          stdout: new EventEmitter(),
          stderr: new EventEmitter(),
          stdin: { write: vi.fn() },
        });
        if (args[0] === 'auth' && args[1] === 'logout') {
          const dir = String(options.env.CLAUDE_CONFIG_DIR);
          login.signOuts.push({ dir, existedThen: existsSync(dir) });
          setTimeout(() => child.emit('exit', 0), 0);
          return child;
        }
        login.spawnCalls.push({ args, env: options.env });
        setTimeout(() => {
          if (login.mode === 'hang') return;
          child.stdout.emit('data', Buffer.from('Opening browser to sign in\nhttps://claude.com/cai/oauth/authorize?code=true&state=v\n'));
          if (login.mode === 'fail') {
            child.emit('close', 1);
            return;
          }
          const email = login.mode === 'other' ? 'b@x.com' : 'a@x.com';
          writeFileSync(joinPath(String(options.env.CLAUDE_CONFIG_DIR), '.claude.json'), JSON.stringify({ oauthAccount: { emailAddress: email } }));
          child.emit('close', 0);
        }, 0);
        return child;
      },
    },
  };
});

// A stand-in terminal the test drives by hand.
type Listener<T> = (value: T) => void;
const fake = vi.hoisted(() => ({
  term: null as null | {
    emit: (data: string) => void;
    exit: (code: number) => void;
    written: string[];
    killed: boolean;
  },
  available: true,
  spawnThrows: false,
  spawnArgs: null as null | { file: string; args: string[]; env: Record<string, string> },
}));
vi.mock('../../features/node-pty', () => ({
  loadNodePty: () =>
    fake.available
      ? {
          spawn: (file: string, args: string[], options: { env: Record<string, string> }) => {
            // The add-on loads its native file on the first spawn, which is where a refusal surfaces.
            if (fake.spawnThrows) throw new Error('Failed to load native module conpty.node');
            let onData: Listener<string> = () => undefined;
            let onExit: Listener<{ exitCode: number }> = () => undefined;
            const term = {
              written: [] as string[],
              killed: false,
              emit: (data: string) => onData(data),
              exit: (code: number) => onExit({ exitCode: code }),
              onData: (l: Listener<string>) => { onData = l; },
              onExit: (l: Listener<{ exitCode: number }>) => { onExit = l; },
              write: (data: string) => { term.written.push(data); },
              kill: () => { term.killed = true; },
            };
            fake.term = term;
            fake.spawnArgs = { file, args, env: options.env };
            return term;
          },
        }
      : null,
}));

import { MessageType } from '../../../shared';
import { readProjectAccountToken } from '../../features/project-account-store';
import {
  createProjectAccountHandler,
  deleteProjectAccountHandler,
  submitProjectAccountCode,
  cancelProjectAccountIssue,
} from '../projectAccount';

const TOKEN = 'sk-ant-oat01-' + 'aB3_-xYz9'.repeat(11).slice(0, 95);
const URL = 'https://claude.com/cai/oauth/authorize?code=true&client_id=abc&state=xyz';

let home: string;
let previousHome: string | undefined;
const sent: Array<{ to: string; type: string; payload: Record<string, unknown> }> = [];
const connections = {
  sendTo: (to: string, type: string, payload: Record<string, unknown>) => { sent.push({ to, type, payload }); },
  broadcastToAll: (type: string, payload: Record<string, unknown>) => { sent.push({ to: '*', type, payload }); },
} as never;
const bridge = {} as never;

const request = (payload: Record<string, unknown>) => ({ type: MessageType.CREATE_PROJECT_ACCOUNT, requestId: 'r1', payload }) as never;
const acks = () => sent.filter((m) => m.type === MessageType.ACK);
const tick = () => new Promise((r) => setTimeout(r, 5));
// The terminal is started once the browser sign-in has been checked, so it is not there at once.
async function waitForTerm(): Promise<void> {
  for (let i = 0; i < 200 && !fake.term; i += 1) await tick();
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'project-account-handler-'));
  previousHome = process.env.CCG_HOME;
  process.env.CCG_HOME = home;
  sent.length = 0;
  fake.term = null;
  fake.available = true;
  fake.spawnThrows = false;
  fake.spawnArgs = null;
  login.mode = 'ok';
  login.spawnCalls.length = 0;
  login.signOuts.length = 0;
  login.killed = 0;
});
afterEach(() => {
  cancelProjectAccountIssue('c1');
  if (previousHome === undefined) delete process.env.CCG_HOME;
  else process.env.CCG_HOME = previousHome;
  rmSync(home, { recursive: true, force: true });
});

describe('createProjectAccountHandler (#766)', () => {
  it('forwards the sign-in URL, then stores the token and answers without it', async () => {
    const done = createProjectAccountHandler('c1', request({ workingDir: '/work/a', accountId: 'acc-1' }), connections, bridge);
    await waitForTerm();
    fake.term!.emit('Browser didn\'t open? Use the url below to sign in\r\n' + URL + '\r\n');
    fake.term!.emit(`✓ created\r\n${TOKEN}\x1b[2;1HStore this token securely.`);
    await done;

    // The browser sign-in's address came first; the approval's is the last one forwarded.
    expect(sent.filter((m) => m.type === MessageType.LOGIN_URL_AVAILABLE).at(-1)?.payload.url).toBe(URL);
    expect(readProjectAccountToken('/work/a')).toBe(TOKEN);
    const ack = acks()[0].payload as { status: string; projectAccount: { accountId: string } };
    expect(ack.status).toBe('ok');
    expect(ack.projectAccount.accountId).toBe('acc-1');
    expect(JSON.stringify(sent)).not.toContain(TOKEN);
    expect(sent.some((m) => m.type === MessageType.ACCOUNTS_CHANGED)).toBe(true);
    expect(fake.term!.killed).toBe(true);
  });

  it('runs setup-token against a throwaway config directory and without an inherited token', async () => {
    const done = createProjectAccountHandler('c1', request({ workingDir: '/work/a', accountId: 'acc-1' }), connections, bridge);
    await waitForTerm();
    expect(fake.spawnArgs!.args).toContain('setup-token');
    expect(fake.spawnArgs!.env.CLAUDE_CONFIG_DIR).toContain('swttch-setup-token-');
    expect(fake.spawnArgs!.env.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined();
    fake.term!.exit(1);
    await done;
  });

  it('answers with an error when the terminal ends without a token', async () => {
    const done = createProjectAccountHandler('c1', request({ workingDir: '/work/a', accountId: 'acc-1' }), connections, bridge);
    await waitForTerm();
    fake.term!.exit(1);
    await done;
    expect(acks()[0].payload.status).toBe('error');
    expect(readProjectAccountToken('/work/a')).toBeNull();
  });

  it('hands a pasted code to the waiting terminal', async () => {
    const done = createProjectAccountHandler('c1', request({ workingDir: '/work/a', accountId: 'acc-1' }), connections, bridge);
    await waitForTerm();
    expect(submitProjectAccountCode('c1', '  abc123  ')).toBe(true);
    expect(fake.term!.written[0]).toBe('abc123');
    cancelProjectAccountIssue('c1');
    await done;
    expect(submitProjectAccountCode('c1', 'late')).toBe(false);
  });

  it('answers PTY_UNAVAILABLE when no terminal can be loaded, so the screen can offer the manual way', async () => {
    fake.available = false;
    await createProjectAccountHandler('c1', request({ workingDir: '/work/a', accountId: 'acc-1' }), connections, bridge);
    expect(acks()[0].payload).toMatchObject({ status: 'error', error: 'PTY_UNAVAILABLE' });
  });

  it('answers PTY_UNAVAILABLE when the terminal loads but its native file is refused at the first spawn', async () => {
    fake.spawnThrows = true;
    await createProjectAccountHandler('c1', request({ workingDir: '/work/a', accountId: 'acc-1' }), connections, bridge);
    expect(acks()[0].payload).toMatchObject({ status: 'error', error: 'PTY_UNAVAILABLE' });
  });

  it('refuses an account that is not one of the saved ones', async () => {
    await createProjectAccountHandler('c1', request({ workingDir: '/work/a', accountId: 'acc-gone', token: TOKEN }), connections, bridge);
    expect(acks()[0].payload).toMatchObject({ status: 'error', error: 'UNKNOWN_ACCOUNT' });
    expect(readProjectAccountToken('/work/a')).toBeNull();
  });

  it('refuses a request without a project or without a saved account', async () => {
    await createProjectAccountHandler('c1', request({ accountId: 'acc-1' }), connections, bridge);
    await createProjectAccountHandler('c1', request({ workingDir: '/work/a', accountId: '' }), connections, bridge);
    expect(acks().map((a) => a.payload.status)).toEqual(['error', 'error']);
  });
});

describe('deleteProjectAccountHandler (#766)', () => {
  it('takes the account away and answers that the project has none', async () => {
    const done = createProjectAccountHandler('c1', request({ workingDir: '/work/a', accountId: 'acc-1' }), connections, bridge);
    await waitForTerm();
    fake.term!.emit(`${TOKEN}\r\n`);
    await done;
    sent.length = 0;
    await deleteProjectAccountHandler('c1', request({ workingDir: '/work/a' }), connections, bridge);
    expect(readProjectAccountToken('/work/a')).toBeNull();
    expect(acks()[0].payload).toMatchObject({ status: 'ok', projectAccount: null });
  });
});

describe('the browser has to be signed in as the account that was pressed (#766)', () => {
  it('signs in once more as that account, in a throwaway directory, before it asks for the approval', async () => {
    const done = createProjectAccountHandler('c1', request({ workingDir: '/work/a', accountId: 'acc-1' }), connections, bridge);
    await waitForTerm();
    const call = login.spawnCalls[0];
    expect(call.args).toEqual(['auth', 'login', '--claudeai', '--email', 'a@x.com']);
    expect(String(call.env.CLAUDE_CONFIG_DIR)).toContain('swttch-verify-login-');
    expect(call.env.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined();
    // Its sign-in address reaches the screen like the approval's does, and the steps come in order.
    expect(sent.find((m) => m.type === MessageType.LOGIN_URL_AVAILABLE)).toBeTruthy();
    expect(sent.filter((m) => m.type === MessageType.PROJECT_ACCOUNT_STEP).map((m) => m.payload.step)).toEqual(['verify', 'approve']);
    fake.term!.exit(1);
    await done;
  });

  it('leaves no sign-in behind: the throwaway directory is gone once the check is over', async () => {
    const done = createProjectAccountHandler('c1', request({ workingDir: '/work/a', accountId: 'acc-1' }), connections, bridge);
    await waitForTerm();
    expect(existsSync(String(login.spawnCalls[0].env.CLAUDE_CONFIG_DIR))).toBe(false);
    fake.term!.exit(1);
    await done;
  });

  it.each([
    ['the right account signed in', 'ok'],
    ['another account signed in', 'other'],
    ['the sign-in failed', 'fail'],
  ] as const)('signs the throwaway directory out before deleting it when %s, so the Keychain keeps no entry of it', async (_name, mode) => {
    login.mode = mode;
    const done = createProjectAccountHandler('c1', request({ workingDir: '/work/a', accountId: 'acc-1' }), connections, bridge);
    for (let i = 0; i < 200 && login.signOuts.length === 0; i += 1) await tick();
    const dir = String(login.spawnCalls[0].env.CLAUDE_CONFIG_DIR);
    expect(login.signOuts).toEqual([{ dir, existedThen: true }]);
    if (mode !== 'ok') await done;
    else {
      await waitForTerm();
      fake.term!.exit(1);
      await done;
    }
    expect(existsSync(dir)).toBe(false);
  });

  it('signs out a sign-in that was still waiting when the dialog was closed', async () => {
    login.mode = 'hang';
    const done = createProjectAccountHandler('c1', request({ workingDir: '/work/a', accountId: 'acc-1' }), connections, bridge);
    for (let i = 0; i < 200 && login.spawnCalls.length === 0; i += 1) await tick();
    cancelProjectAccountIssue('c1');
    await done;
    expect(login.signOuts).toHaveLength(1);
    expect(login.signOuts[0].dir).toBe(String(login.spawnCalls[0].env.CLAUDE_CONFIG_DIR));
  });

  it('refuses another account, says who the browser was signed in as, and starts nothing', async () => {
    login.mode = 'other';
    await createProjectAccountHandler('c1', request({ workingDir: '/work/a', accountId: 'acc-1' }), connections, bridge);
    expect(acks()[0].payload).toMatchObject({ status: 'error', error: 'ACCOUNT_MISMATCH', signedInAs: 'b@x.com' });
    expect(fake.spawnArgs).toBeNull();
    expect(readProjectAccountToken('/work/a')).toBeNull();
    expect(sent.filter((m) => m.type === MessageType.PROJECT_ACCOUNT_STEP).map((m) => m.payload.step)).toEqual(['verify']);
  });

  it('ends when the browser sign-in fails or is cancelled', async () => {
    login.mode = 'fail';
    await createProjectAccountHandler('c1', request({ workingDir: '/work/a', accountId: 'acc-1' }), connections, bridge);
    expect(acks()[0].payload.status).toBe('error');
    expect(fake.spawnArgs).toBeNull();
  });

  it('stops the sign-in that is still waiting when the dialog is closed', async () => {
    login.mode = 'hang';
    const done = createProjectAccountHandler('c1', request({ workingDir: '/work/a', accountId: 'acc-1' }), connections, bridge);
    for (let i = 0; i < 200 && login.spawnCalls.length === 0; i += 1) await tick();
    expect(cancelProjectAccountIssue('c1')).toBe(true);
    await done;
    expect(acks()[0].payload).toMatchObject({ status: 'error', error: 'Cancelled.' });
    expect(login.killed).toBeGreaterThan(0);
    expect(fake.spawnArgs).toBeNull();
  });

  it('tells the screen the account was verified when only the terminal is missing', async () => {
    fake.available = false;
    await createProjectAccountHandler('c1', request({ workingDir: '/work/a', accountId: 'acc-1' }), connections, bridge);
    expect(acks()[0].payload).toMatchObject({ status: 'error', error: 'PTY_UNAVAILABLE', verified: true });
  });
});

describe('createProjectAccountHandler with a pasted token (#766)', () => {
  it('stores a token the user made themselves, without starting a terminal', async () => {
    await createProjectAccountHandler(
      'c1',
      request({ workingDir: '/work/a', accountId: 'acc-1', token: `  ${TOKEN}\n` }),
      connections,
      bridge,
    );
    expect(fake.spawnArgs).toBeNull();
    expect(readProjectAccountToken('/work/a')).toBe(TOKEN);
    expect(acks()[0].payload).toMatchObject({ status: 'ok' });
    expect(JSON.stringify(sent)).not.toContain(TOKEN);
  });

  it('works on a computer where no terminal can be loaded', async () => {
    fake.available = false;
    await createProjectAccountHandler('c1', request({ workingDir: '/work/a', accountId: 'acc-1', token: TOKEN }), connections, bridge);
    expect(readProjectAccountToken('/work/a')).toBe(TOKEN);
  });

  it('refuses text that is not a token, and keeps what the project had', async () => {
    await createProjectAccountHandler('c1', request({ workingDir: '/work/a', accountId: 'acc-1', token: TOKEN }), connections, bridge);
    sent.length = 0;
    await createProjectAccountHandler('c1', request({ workingDir: '/work/a', accountId: 'acc-1', token: 'sk-ant-oat01-short' }), connections, bridge);
    expect(acks()[0].payload).toMatchObject({ status: 'error', error: 'INVALID_TOKEN' });
    expect(readProjectAccountToken('/work/a')).toBe(TOKEN);
  });
});
