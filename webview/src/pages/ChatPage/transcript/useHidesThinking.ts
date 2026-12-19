import { useClaudeSettingsOrNull } from '@/contexts/ClaudeSettingsContext';
import { useTranscriptViewMode } from '../message-renderers/transcriptViewMode';

/**
 * Whether the chat leaves out what Claude thought. Normal does, as in the desktop app.
 *
 * Not asking the CLI for the thinking is not enough: a model behind a gateway sends it anyway, and a session that was
 * in the Thinking view has it in its record (#834). A user who turned "Show thinking summaries" on asked to see it.
 */
export function useHidesThinking(): boolean {
  const viewMode = useTranscriptViewMode();
  const settings = useClaudeSettingsOrNull()?.settings;
  return viewMode === 'normal' && settings?.showThinkingSummaries !== true;
}
