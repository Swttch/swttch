import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  projectAccountKey,
  readProjectAccountToken,
  readProjectAccountInfo,
  saveProjectAccount,
  removeProjectAccount,
  removeProjectAccountsOfAccount,
} from '../project-account-store';

let home: string;
let previousHome: string | undefined;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'project-accounts-'));
  previousHome = process.env.CCG_HOME;
  process.env.CCG_HOME = home;
});

afterEach(() => {
  if (previousHome === undefined) delete process.env.CCG_HOME;
  else process.env.CCG_HOME = previousHome;
  rmSync(home, { recursive: true, force: true });
});

const projectA = join(tmpdir(), 'project-a');
const projectB = join(tmpdir(), 'project-b');

describe('project account store (#766)', () => {
  it('a project without a dedicated account has no token and no info', () => {
    expect(readProjectAccountToken(projectA)).toBeNull();
    expect(readProjectAccountInfo(projectA)).toBeNull();
    expect(readProjectAccountToken(undefined)).toBeNull();
  });

  it('keeps each project on its own token', () => {
    saveProjectAccount(projectA, 'acc-work', 'sk-ant-oat01-aaa');
    saveProjectAccount(projectB, 'acc-personal', 'sk-ant-oat01-bbb');
    expect(readProjectAccountToken(projectA)).toBe('sk-ant-oat01-aaa');
    expect(readProjectAccountToken(projectB)).toBe('sk-ant-oat01-bbb');
  });

  it('never hands the token to the webview-facing info, only which saved account it is', () => {
    saveProjectAccount(projectA, 'acc-work', 'sk-ant-oat01-aaa');
    const info = readProjectAccountInfo(projectA);
    expect(info?.accountId).toBe('acc-work');
    expect(JSON.stringify(info)).not.toContain('sk-ant-oat01-aaa');
  });

  it('unpins every project of a saved account that is deleted, and leaves the others', () => {
    const projectC = join(tmpdir(), 'project-c');
    saveProjectAccount(projectA, 'acc-work', 'sk-ant-oat01-aaa');
    saveProjectAccount(projectB, 'acc-work', 'sk-ant-oat01-aaa2');
    saveProjectAccount(projectC, 'acc-personal', 'sk-ant-oat01-ccc');
    expect(removeProjectAccountsOfAccount('acc-work')).toBe(2);
    expect(readProjectAccountToken(projectA)).toBeNull();
    expect(readProjectAccountToken(projectB)).toBeNull();
    expect(readProjectAccountToken(projectC)).toBe('sk-ant-oat01-ccc');
    expect(removeProjectAccountsOfAccount('acc-work')).toBe(0);
  });

  it('meets the same entry through two spellings of one folder', () => {
    saveProjectAccount(projectA, 'acc-work', 'sk-ant-oat01-aaa');
    expect(readProjectAccountToken(projectA + '/')).toBe('sk-ant-oat01-aaa');
    expect(projectAccountKey(projectA)).toBe(projectAccountKey(projectA.replace(/\\/g, '/')));
  });

  it('removing one project leaves the others and drops the file when none remain', () => {
    saveProjectAccount(projectA, 'acc-work', 'sk-ant-oat01-aaa');
    saveProjectAccount(projectB, 'acc-personal', 'sk-ant-oat01-bbb');
    expect(removeProjectAccount(projectA)).toBe(true);
    expect(readProjectAccountToken(projectA)).toBeNull();
    expect(readProjectAccountToken(projectB)).toBe('sk-ant-oat01-bbb');
    expect(removeProjectAccount(projectA)).toBe(false);
    expect(removeProjectAccount(projectB)).toBe(true);
    expect(existsSync(join(home, 'project-accounts.json'))).toBe(false);
  });

  it('refuses to overwrite a file it cannot read, so no other project loses its token', () => {
    saveProjectAccount(projectA, 'acc-work', 'sk-ant-oat01-aaa');
    const file = join(home, 'project-accounts.json');
    const original = readFileSync(file, 'utf-8');
    // Corrupt it in place.
    require('fs').writeFileSync(file, '{ not json');
    expect(() => saveProjectAccount(projectB, 'acc-personal', 'sk-ant-oat01-bbb')).toThrow();
    expect(readFileSync(file, 'utf-8')).toBe('{ not json');
    expect(original).toContain('sk-ant-oat01-aaa');
  });
});
