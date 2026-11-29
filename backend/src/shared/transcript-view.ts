/**
 * The chat views a session can be shown in: the three transcript views, and the classic chat. A settings value names
 * the view a session starts in; the backend keeps the one each session is in (`session_views`, #777).
 */
export const TRANSCRIPT_VIEW_CHOICES = ['normal', 'thinking', 'verbose', 'classic'] as const;

export type TranscriptViewChoice = (typeof TRANSCRIPT_VIEW_CHOICES)[number];

export function isTranscriptViewChoice(value: unknown): value is TranscriptViewChoice {
  return (TRANSCRIPT_VIEW_CHOICES as readonly unknown[]).includes(value);
}
