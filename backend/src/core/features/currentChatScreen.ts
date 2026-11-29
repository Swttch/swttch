/**
 * The chat screen the user was on last (#777).
 *
 * A change of a default applies at once to "the current page", even when that page has a value of its own. The change is
 * usually made on the settings screen, which may be a tab of its own, or by editing a settings file, so the current
 * page is the chat screen the user was on just before it: every chat screen says so when it gains focus, and the
 * settings screen says nothing.
 *
 * The chat is remembered together with the default it had, and the two are compared whenever a settings file may have
 * changed. It is kept in a file too, so the comparison still happens after the backend starts again.
 */
import type { ConnectionManager } from '../../ws/connection-manager';
import { MessageType } from '../../shared';
import { CurrentChat } from '../entities/session/CurrentChat.entity';
import { CurrentChatCollection } from '../entities/session/CurrentChat.collection';
import { defaultSessionView, deleteSessionView } from './sessionViews';

export interface ChatScreen {
  /** Null for a chat remembered from before the backend started: no screen has reported it since. */
  connectionId: string | null;
  /** Null for a chat that has not started its session yet. */
  sessionId: string | null;
  workingDir: string | undefined;
}

interface Remembered extends ChatScreen {
  defaultView: string;
}

/** Undefined until read from the file; null when there is no chat. */
let current: Remembered | null | undefined;

/** One change at a time: a save and the file watcher see the same edit at nearly the same moment. */
let queue: Promise<void> = Promise.resolve();

function inOrder(work: () => Promise<void>): Promise<void> {
  const run = queue.then(work).catch((error) => {
    // The setting is saved either way, and the chat reports itself again.
    console.error('[node-backend]', 'Failed to follow the default view of the current chat:', error);
  });
  queue = run;
  return run;
}

async function load(): Promise<Remembered | null> {
  if (current !== undefined) return current;
  const row = await new CurrentChatCollection().current();
  current = row
    ? { connectionId: null, sessionId: row.sessionId, workingDir: row.workingDir ?? undefined, defaultView: row.defaultView }
    : null;
  return current;
}

async function keep(chat: Remembered): Promise<void> {
  const before = current;
  current = chat;
  const collection = new CurrentChatCollection();
  if (chat.sessionId === null) {
    await collection.clear();
    return;
  }
  // Every focus reports the chat again; the file is written only when what it holds changes.
  if (before && before.sessionId === chat.sessionId && before.workingDir === chat.workingDir && before.defaultView === chat.defaultView) return;
  await collection.put(CurrentChat.draft(chat.sessionId, chat.workingDir ?? null, chat.defaultView));
}

async function release(connections: ConnectionManager, chat: ChatScreen): Promise<void> {
  const payload = { sessionId: chat.sessionId };
  if (chat.sessionId === null) {
    if (chat.connectionId) connections.sendTo(chat.connectionId, MessageType.SESSION_VIEW_DELETED, payload);
    return;
  }
  await deleteSessionView(chat.sessionId);
  // Every screen showing this session is at the same address, so each of them asks for its view again.
  connections.broadcastToAll(MessageType.SESSION_VIEW_DELETED, payload);
}

/** A chat screen is in front. */
export function rememberCurrentChat(screen: ChatScreen, connections: ConnectionManager): Promise<void> {
  return inOrder(async () => {
    const before = await load();
    // Every focus and click reports the screen again. Nothing to read for the one already remembered: an edit of the
    // settings meanwhile arrives through {@link applyDefaultViewChange}.
    if (before && before.connectionId === screen.connectionId && before.sessionId === screen.sessionId && before.workingDir === screen.workingDir) return;
    const defaultView = await defaultSessionView(screen.workingDir);
    // The same chat comes back to a default it did not have: it was changed while nothing was watching.
    const changed = !!before && screen.sessionId !== null && before.sessionId === screen.sessionId && before.defaultView !== defaultView;
    await keep({ ...screen, defaultView });
    if (changed) await release(connections, screen);
  });
}

/**
 * Call whenever the settings may have changed: after a save, and when the file watcher sees an edit. When the default
 * of the current chat has changed, that chat drops its own view, so the new default shows. A change that leaves that
 * default as it was (another project's, or the user's under a project that sets its own) changes nothing.
 */
export function applyDefaultViewChange(connections: ConnectionManager): Promise<void> {
  return inOrder(async () => {
    const chat = await load();
    if (!chat) return;
    const defaultView = await defaultSessionView(chat.workingDir);
    if (defaultView === chat.defaultView) return;
    await keep({ ...chat, defaultView });
    await release(connections, chat);
  });
}

/** Forget the chat, in memory and in the file. */
export function forgetCurrentChat(): Promise<void> {
  return inOrder(async () => {
    current = null;
    await new CurrentChatCollection().clear();
  });
}

/** Drop what is held in memory, as the backend starting again does: the next use reads the file. */
export function unloadCurrentChat(): void {
  current = undefined;
}
