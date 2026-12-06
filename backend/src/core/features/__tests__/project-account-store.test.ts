import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync, mkdirSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import {
  deleteApiKey,
  markLogin,
  projectListPath,
  readProjectAccounts,
  readSelectedAccount,
  removeFromProject,
  saveApiKey,
  selectProjectAccount,
  setGlobalApiKey,
} from '../project-account-store';

let home: string;
let project: string;
let previousHome: string | undefined;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'project-accounts-'));
  project = mkdtempSync(join(tmpdir(), 'project-'));
  previousHome = process.env.CCG_HOME;
  process.env.CCG_HOME = home;
});

afterEach(() => {
  if (previousHome === undefined) delete process.env.CCG_HOME;
  else process.env.CCG_HOME = previousHome;
  rmSync(home, { recursive: true, force: true });
  rmSync(project, { recursive: true, force: true });
});

describe('project account store (#766)', () => {
  it('a project without a list follows the global login', () => {
    expect(readSelectedAccount(project)).toBeNull();
    expect(readSelectedAccount(undefined)).toBeNull();
  });

  it('writes only names into the project folder', () => {
    saveApiKey('billing', 'sk-ant-api03-secretsecret');
    selectProjectAccount(project, 'work@example.com');
    selectProjectAccount(project, 'billing');
    expect(readFileSync(projectListPath(project), 'utf-8')).toBe('work@example.com\nbilling\n');
  });

  it('remembers the chosen line, and a hand-written list starts at its first line', () => {
    mkdirSync(dirname(projectListPath(project)), { recursive: true });
    writeFileSync(projectListPath(project), '# team\na@example.com\nb@example.com\n');
    expect(readSelectedAccount(project)).toEqual({ name: 'a@example.com', kind: 'subscription', ready: false });
    markLogin('b@example.com');
    selectProjectAccount(project, 'b@example.com');
    expect(readSelectedAccount(project)).toEqual({ name: 'b@example.com', kind: 'subscription', ready: true });
  });

  it('removing the last account puts the project back on the global login', () => {
    selectProjectAccount(project, 'a@example.com');
    removeFromProject(project, 'a@example.com');
    expect(existsSync(projectListPath(project))).toBe(false);
    expect(readSelectedAccount(project)).toBeNull();
  });

  it('asks a v0.39.3 token pin to sign in again, without using the token', () => {
    writeFileSync(
      join(home, 'project-accounts.json'),
      JSON.stringify({ [project]: { accountId: 'x', token: 'sk-ant-oat01-old' } }),
    );
    expect(readSelectedAccount(project)).toMatchObject({ ready: false, legacy: true });
    expect(readProjectAccounts(project, []).legacy).toBe(true);
  });

  it('never hands a key to the screen', () => {
    saveApiKey('billing', 'sk-ant-api03-secretsecret');
    const shown = readProjectAccounts(project, ['a@example.com']);
    expect(shown.others.map((e) => [e.name, e.kind])).toEqual([
      ['a@example.com', 'subscription'],
      ['billing', 'api_key'],
    ]);
    expect(JSON.stringify(shown)).not.toContain('secret');
  });

  it('runs projects without a list on the global API key, and listed ones on their own account', () => {
    saveApiKey('billing', 'sk-ant-api03-secretsecret');
    setGlobalApiKey('billing');
    const expected = { name: 'billing', kind: 'api_key', ready: true };
    expect(readSelectedAccount(project)).toEqual(expected);
    expect(readSelectedAccount(undefined)).toEqual(expected);
    expect(readProjectAccounts(project, [])).toMatchObject({ selected: null, globalApiKey: 'billing' });
    selectProjectAccount(project, 'a@example.com');
    expect(readSelectedAccount(project)?.name).toBe('a@example.com');
    removeFromProject(project, 'a@example.com');
    setGlobalApiKey(null);
    expect(readSelectedAccount(project)).toBeNull();
  });

  it('deleting a key drops the global choice, and a list still naming it reports it missing', () => {
    saveApiKey('billing', 'sk-ant-api03-secretsecret');
    const other = mkdtempSync(join(tmpdir(), 'project-other-'));
    selectProjectAccount(other, 'billing');
    selectProjectAccount(project, 'billing');
    setGlobalApiKey('billing');
    deleteApiKey('billing');
    expect(readSelectedAccount(project)).toEqual({ name: 'billing', kind: 'api_key', ready: false });
    expect(readSelectedAccount(other)).toEqual({ name: 'billing', kind: 'api_key', ready: false });
    rmSync(other, { recursive: true, force: true });
  });

  it('refuses a global API key nobody registered', () => {
    expect(() => setGlobalApiKey('nope')).toThrow('UNKNOWN_ACCOUNT');
  });
});
