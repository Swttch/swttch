import { SettingSection } from '../../common';
import { HideToolCallsRow } from './HideToolCallsRow';
import { InlineVisualsRow } from './InlineVisualsRow';
import { TranscriptViewModeRow } from './TranscriptViewModeRow';
import { SpinnerVerbsRow } from './SpinnerVerbsRow';
import { useTranslation } from '@/i18n';

/** How much of a turn the chat shows: the work, or only the answer. */
export function ChatSection() {
  const { t } = useTranslation('settings');

  return (
    <SettingSection title={t('appearance.chat.sectionTitle')}>
      <TranscriptViewModeRow />
      <HideToolCallsRow />
      <InlineVisualsRow />
      <SpinnerVerbsRow />
    </SettingSection>
  );
}
