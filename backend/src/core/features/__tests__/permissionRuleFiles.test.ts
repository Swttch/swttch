import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { deletePermissionRule, readPermissionRuleFiles } from '../permissionRuleFiles';

// #777: the allow rules of the settings files the CLI reads them from, file by file.
let root = '';
let configDir = '';
let inherited: string | undefined;

async function put(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, typeof value === 'string' ? value : JSON.stringify(value), 'utf8');
}

const allow = (...rules: string[]) => ({ permissions: { allow: rules } });

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'ccg-rules-')));
  configDir = join(root, 'config');
  inherited = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = configDir;
});

afterEach(async () => {
  if (inherited === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = inherited;
  await rm(root, { recursive: true, force: true });
});

describe('readPermissionRuleFiles', () => {
  it('reads the user file alone without a project', async () => {
    await put(join(configDir, 'settings.json'), allow('WebSearch'));

    expect(await readPermissionRuleFiles(undefined)).toEqual([
      { source: 'userSettings', file: join(configDir, 'settings.json'), allow: ['WebSearch'] },
    ]);
  });

  // The app's settings merge lets a higher file's list replace a lower one's; the CLI adds them up.
  it('keeps every file’s rules apart, so none hides another', async () => {
    const project = join(root, 'project');
    await put(join(configDir, 'settings.json'), allow('WebSearch'));
    await put(join(project, '.claude', 'settings.json'), allow('Bash(npm test)'));
    await put(join(project, '.claude', 'settings.local.json'), allow('mcp__a__b'));

    const files = await readPermissionRuleFiles(project);

    expect(files.map(({ source, allow: rules }) => [source, rules])).toEqual([
      ['userSettings', ['WebSearch']],
      ['projectSettings', ['Bash(npm test)']],
      ['localSettings', ['mcp__a__b']],
    ]);
  });

  it.skipIf(process.platform === 'win32')('finds the local file at the repository root from a folder inside it, beside the folder’s own', async () => {
    const repo = join(root, 'repo');
    const inner = join(repo, 'packages', 'app');
    await mkdir(join(repo, '.git'), { recursive: true });
    await put(join(repo, '.claude', 'settings.local.json'), allow('Bash(at-root)'));
    await put(join(inner, '.claude', 'settings.local.json'), allow('Bash(left-behind)'));

    const local = (await readPermissionRuleFiles(inner)).filter((entry) => entry.source === 'localSettings');

    expect(local.map((entry) => [entry.file, entry.allow])).toEqual([
      [join(repo, '.claude', 'settings.local.json'), ['Bash(at-root)']],
      [join(inner, '.claude', 'settings.local.json'), ['Bash(left-behind)']],
    ]);
  });

  it.skipIf(process.platform === 'win32')('uses the main checkout’s local file in a linked worktree', async () => {
    const main = join(root, 'main');
    const worktree = join(root, 'wt');
    const gitDir = join(main, '.git', 'worktrees', 'wt');
    await put(join(gitDir, 'commondir'), '../..\n');
    await put(join(worktree, '.git'), `gitdir: ${gitDir}\n`);
    await put(join(main, '.claude', 'settings.local.json'), allow('Bash(from-main)'));

    const local = (await readPermissionRuleFiles(worktree)).filter((entry) => entry.source === 'localSettings');

    expect(local[0]).toEqual({ source: 'localSettings', file: join(main, '.claude', 'settings.local.json'), allow: ['Bash(from-main)'] });
  });

  it('says a file that cannot be read cannot be read, and skips entries that are not rules', async () => {
    const project = join(root, 'project');
    await put(join(configDir, 'settings.json'), '{ not json');
    await put(join(project, '.claude', 'settings.json'), { permissions: { allow: ['Read', 7, null] } });

    const [user, shared] = await readPermissionRuleFiles(project);

    expect(user.unreadable).toBeTruthy();
    expect(user.allow).toEqual([]);
    expect(shared.allow).toEqual(['Read']);
  });
});

describe('deletePermissionRule', () => {
  it('takes the one rule out and leaves the rest of the file as it was', async () => {
    const file = join(configDir, 'settings.json');
    await put(file, { model: 'opus', permissions: { allow: ['WebSearch', 'Read'], deny: ['Bash(rm *)'], defaultMode: 'plan' } });

    expect(await deletePermissionRule(undefined, file, 'WebSearch')).toEqual({ status: 'ok' });

    expect(JSON.parse(await readFile(file, 'utf8'))).toEqual({
      model: 'opus',
      permissions: { allow: ['Read'], deny: ['Bash(rm *)'], defaultMode: 'plan' },
    });
  });

  it('refuses a file that is not one of the listed settings files', async () => {
    const other = join(root, 'other.json');
    await put(other, allow('WebSearch'));

    const result = await deletePermissionRule(undefined, other, 'WebSearch');

    expect(result.status).toBe('error');
    expect(JSON.parse(await readFile(other, 'utf8'))).toEqual(allow('WebSearch'));
  });

  it('refuses to rewrite a file it cannot read', async () => {
    const file = join(configDir, 'settings.json');
    await put(file, '{ not json');

    expect((await deletePermissionRule(undefined, file, 'WebSearch')).status).toBe('error');
    expect(await readFile(file, 'utf8')).toBe('{ not json');
  });
});
