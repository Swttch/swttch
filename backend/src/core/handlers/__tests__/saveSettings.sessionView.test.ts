import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { homedir, tmpdir } from 'os';
import { join } from 'path';
import { saveSettingsHandler } from '../saveSettings';
import { setCurrentChatHandler } from '../setCurrentChat';
import { applyDefaultViewChange, forgetCurrentChat, unloadCurrentChat } from '../../features/currentChatScreen';
import { saveSessionView } from '../../features/sessionViews';
import { SessionViewCollection } from '../../entities/session/SessionView.collection';
import { MessageType } from '../../../shared';
import type { ConnectionManager } from '../../../ws/connection-manager';
import type { Bridge } from '../../../bridge/bridge-interface';

// #777: a change of the default view applies at once to the chat screen the user was on last, by dropping that
// screen's own view. Every other session keeps its view.
describe('saving the default view', () => {
  const originalCcgHome = process.env.CCG_HOME;
  const userSettings = () => join(homedir(), '.claude-code-gui', 'settings.js');
  let root: string;
  let project: string;
  const connections = { sendTo: vi.fn(), broadcastToAll: vi.fn() };
  const asConnections = connections as unknown as ConnectionManager;
  const bridge = {} as Bridge;

  const onChat = async (sessionId: string | null, connectionId = 'chat-conn') =>
    setCurrentChatHandler(
      connectionId,
      { type: MessageType.SET_CURRENT_CHAT, payload: { sessionId, workingDir: project }, timestamp: 0 },
      asConnections,
      bridge,
    );
  const save = (value: string | null, scope: 'global' | 'project' = 'global', key = 'transcriptViewMode') =>
    saveSettingsHandler(
      'settings-conn',
      { type: MessageType.SAVE_SETTINGS, payload: { key, value, scope, workingDir: project }, timestamp: 0, requestId: 'r' },
      asConnections,
      bridge,
    );
  const views = async () => (await new SessionViewCollection().all()).map((row) => [row.sessionId, row.viewMode]);
  const released = () =>
    [...connections.broadcastToAll.mock.calls, ...connections.sendTo.mock.calls].filter((call) =>
      call.includes(MessageType.SESSION_VIEW_DELETED),
    );

  beforeEach(async () => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'ccg-default-view-')));
    project = join(root, 'project');
    mkdirSync(project, { recursive: true });
    process.env.CCG_HOME = join(root, 'ccg');
    rmSync(userSettings(), { force: true });
    vi.clearAllMocks();
    await forgetCurrentChat();
    await saveSessionView('current', 'classic');
    await saveSessionView('other', 'verbose');
  });

  afterEach(() => {
    if (originalCcgHome === undefined) delete process.env.CCG_HOME;
    else process.env.CCG_HOME = originalCcgHome;
    rmSync(root, { recursive: true, force: true });
    rmSync(userSettings(), { force: true });
  });

  it('drops the view of the chat screen the user was on last, and of no other session', async () => {
    await onChat('other');
    await onChat('current');

    await save('thinking');

    expect(await views()).toEqual([['other', 'verbose']]);
    expect(released()).toEqual([[MessageType.SESSION_VIEW_DELETED, { sessionId: 'current' }]]);
  });

  it('tells the screens after the setting is saved, so what they ask for next is the new default', async () => {
    await onChat('current');

    await save('thinking');

    const sent = connections.broadcastToAll.mock.calls.map((call) => call[0]);
    expect(sent).toEqual([MessageType.SETTINGS_CHANGED, MessageType.SESSION_VIEW_DELETED]);
  });

  it('keeps the view when the default of that screen stays as it was', async () => {
    mkdirSync(join(project, '.claude-code-gui'), { recursive: true });
    writeFileSync(join(project, '.claude-code-gui', 'settings.json'), '{"transcriptViewMode":"verbose"}', 'utf-8');
    await onChat('current');

    // The user's default under a project that sets its own: nothing changes for this screen.
    await save('thinking');

    expect(await views()).toContainEqual(['current', 'classic']);
    expect(released()).toEqual([]);
  });

  it('drops the view when removing the project’s value changes the default', async () => {
    mkdirSync(join(project, '.claude-code-gui'), { recursive: true });
    writeFileSync(join(project, '.claude-code-gui', 'settings.json'), '{"transcriptViewMode":"verbose"}', 'utf-8');
    await onChat('current');

    await save(null, 'project');

    expect(await views()).toEqual([['other', 'verbose']]);
  });

  it('tells only the screen holding a chat not started yet to drop its waiting pick', async () => {
    await onChat('current');
    await onChat(null, 'new-chat-conn');

    await save('thinking');

    expect(await views()).toContainEqual(['current', 'classic']);
    expect(released()).toEqual([['new-chat-conn', MessageType.SESSION_VIEW_DELETED, { sessionId: null }]]);
  });

  it('leaves the views alone when another setting is saved', async () => {
    await onChat('current');

    await save('light', 'global', 'theme');

    expect(await views()).toContainEqual(['current', 'classic']);
    expect(released()).toEqual([]);
  });

  it('leaves the views alone when no chat screen has been in front', async () => {
    await save('thinking');

    expect(await views()).toHaveLength(2);
    expect(released()).toEqual([]);
  });

  // The settings screen is open and the backend was started again since the chat was in front.
  it('still knows the chat the user was on after the backend starts again', async () => {
    await onChat('current');
    unloadCurrentChat();

    await save('thinking');

    expect(await views()).toEqual([['other', 'verbose']]);
    expect(released()).toEqual([[MessageType.SESSION_VIEW_DELETED, { sessionId: 'current' }]]);
  });

  it('drops the view when a settings file is edited by hand', async () => {
    await onChat('current');
    mkdirSync(join(project, '.claude-code-gui'), { recursive: true });
    writeFileSync(join(project, '.claude-code-gui', 'settings.json'), '{"transcriptViewMode":"thinking"}', 'utf-8');

    // What the settings file watcher calls.
    await applyDefaultViewChange(asConnections);

    expect(await views()).toEqual([['other', 'verbose']]);
  });

  it('releases once when the save and the file watcher both see the change', async () => {
    await onChat('current');

    await Promise.all([save('thinking'), applyDefaultViewChange(asConnections)]);

    expect(released()).toHaveLength(1);
  });

  it('drops the view when the chat comes back and its default was changed while nothing was watching', async () => {
    await onChat('current');
    unloadCurrentChat();
    mkdirSync(join(project, '.claude-code-gui'), { recursive: true });
    writeFileSync(join(project, '.claude-code-gui', 'settings.json'), '{"transcriptViewMode":"thinking"}', 'utf-8');

    await onChat('current', 'reconnected');

    expect(await views()).toEqual([['other', 'verbose']]);
  });

  it('keeps the view when a file changes that leaves the default as it was', async () => {
    await onChat('current');

    await applyDefaultViewChange(asConnections);

    expect(await views()).toContainEqual(['current', 'classic']);
    expect(released()).toEqual([]);
  });
});
