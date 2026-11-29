import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync, readFileSync, existsSync } from 'fs';
import { homedir, tmpdir } from 'os';
import { join } from 'path';
import { openSessionView, readSessionView, saveSessionView } from '../sessionViews';
import { SessionViewCollection } from '../../entities/session/SessionView.collection';

// #777: the view each session is in. Settings say what a session starts in; a switch on a screen changes no setting.
describe('session views', () => {
  const originalCcgHome = process.env.CCG_HOME;
  // vitest.setup.ts points HOME at a throwaway directory, so the user's settings here are this test's own.
  const userSettings = () => join(homedir(), '.claude-code-gui', 'settings.js');
  let root: string;
  let project: string;

  const setUserDefault = (view: string) => {
    mkdirSync(join(homedir(), '.claude-code-gui'), { recursive: true });
    writeFileSync(userSettings(), `export default { "transcriptViewMode": "${view}" };`, 'utf-8');
  };
  const projectFile = () => join(project, '.claude-code-gui', 'settings.json');
  const setProjectDefault = (view: string) => {
    mkdirSync(join(project, '.claude-code-gui'), { recursive: true });
    writeFileSync(projectFile(), JSON.stringify({ transcriptViewMode: view }), 'utf-8');
  };

  beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'ccg-session-views-')));
    project = join(root, 'project');
    mkdirSync(project, { recursive: true });
    process.env.CCG_HOME = join(root, 'ccg');
    rmSync(userSettings(), { force: true });
  });

  afterEach(() => {
    if (originalCcgHome === undefined) delete process.env.CCG_HOME;
    else process.env.CCG_HOME = originalCcgHome;
    rmSync(root, { recursive: true, force: true });
    rmSync(userSettings(), { force: true });
  });

  it('starts a session in the project’s default, else the user’s, else Normal', async () => {
    expect(await openSessionView('s-none', project)).toBe('normal');
    setUserDefault('verbose');
    expect(await openSessionView('s-user', project)).toBe('verbose');
    setProjectDefault('classic');
    expect(await openSessionView('s-project', project)).toBe('classic');
  });

  it('keeps the view a session was first shown in when the default changes afterwards', async () => {
    setUserDefault('verbose');
    await openSessionView('s1', project);

    setUserDefault('classic');
    setProjectDefault('thinking');

    expect(await openSessionView('s1', project)).toBe('verbose');
  });

  it('lets a switch win over a project default, and writes it to no settings file', async () => {
    setProjectDefault('classic');
    await openSessionView('s1', project);
    const projectBefore = readFileSync(projectFile(), 'utf-8');

    await saveSessionView('s1', 'normal');

    expect(await openSessionView('s1', project)).toBe('normal');
    expect(readFileSync(projectFile(), 'utf-8')).toBe(projectBefore);
    expect(existsSync(userSettings()) ? readFileSync(userSettings(), 'utf-8') : '').not.toContain('s1');
  });

  it('records nothing for a caller that is not showing the session', async () => {
    setUserDefault('thinking');

    expect(await readSessionView('s1', project)).toBe('thinking');

    expect(await new SessionViewCollection().all()).toEqual([]);
  });

  it('keeps one row per session, a switch made while the first showing records the default included', async () => {
    await Promise.all([openSessionView('s1', project), saveSessionView('s1', 'classic'), openSessionView('s1', project)]);

    const rows = await new SessionViewCollection().all();
    expect(rows.map((row) => [row.sessionId, row.viewMode])).toEqual([['s1', 'classic']]);
  });
});
