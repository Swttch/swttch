/**
 * Which chat view each session is in (#777).
 *
 * The `transcriptViewMode` setting, the user's or a project's, says which view a session starts in. Switching the view
 * on a screen (the header menu, the shortcut) changes that session alone and no setting. A session keeps its view: the
 * first showing records the default of that moment, and a switch replaces it. A change of the default drops the view
 * of one session, the chat screen the user was on last, which then shows the new default (see currentChatScreen).
 */
import { SessionView } from '../entities/session/SessionView.entity';
import { SessionViewCollection } from '../entities/session/SessionView.collection';
import { isTranscriptViewChoice, type TranscriptViewChoice } from '../../shared';
import { readMergedSettings } from './settings';

/** The view a session starts in: the project's default, else the user's, else Normal. */
export async function defaultSessionView(workingDir: string | undefined): Promise<TranscriptViewChoice> {
  const { settings } = await readMergedSettings(workingDir);
  return isTranscriptViewChoice(settings.transcriptViewMode) ? settings.transcriptViewMode : 'normal';
}

async function storedView(sessionId: string): Promise<TranscriptViewChoice | null> {
  const row = await new SessionViewCollection().ofSession(sessionId);
  return row && isTranscriptViewChoice(row.viewMode) ? row.viewMode : null;
}

/** The view [sessionId] is in, or would start in. Records nothing: for a caller that is not showing the session. */
export async function readSessionView(sessionId: string, workingDir: string | undefined): Promise<TranscriptViewChoice> {
  return (await storedView(sessionId)) ?? (await defaultSessionView(workingDir));
}

/** The view to show [sessionId] in. A session shown for the first time keeps the default it is shown in. */
export async function openSessionView(sessionId: string, workingDir: string | undefined): Promise<TranscriptViewChoice> {
  const stored = await storedView(sessionId);
  if (stored) return stored;
  const view = await defaultSessionView(workingDir);
  const kept = await new SessionViewCollection().putIfMissing(SessionView.draft(sessionId, view));
  return isTranscriptViewChoice(kept.viewMode) ? kept.viewMode : view;
}

/** Keep the view a screen switched [sessionId] to. */
export async function saveSessionView(sessionId: string, view: TranscriptViewChoice): Promise<void> {
  await new SessionViewCollection().put(SessionView.draft(sessionId, view));
}

/** Drop the view [sessionId] keeps, so that it is shown in the default again. */
export async function deleteSessionView(sessionId: string): Promise<void> {
  await new SessionViewCollection().deleteOfSession(sessionId);
}
