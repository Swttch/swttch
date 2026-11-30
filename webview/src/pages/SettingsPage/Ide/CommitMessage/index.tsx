import { useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { SettingSection } from '../../common';
import { InstructionsRow } from './InstructionsRow';
import { UseClaudeMdRow } from './UseClaudeMdRow';
import { ShortcutRow } from './ShortcutRow';
import { useSettings } from '@/contexts/SettingsContext';
import { useTranslation } from '@/i18n';

/**
 * `?section=commit-message` asks the IDE page to open at this section. The menu beside
 * the Commit window's button sends it (Kotlin `COMMIT_MESSAGE_SETTINGS_PATH`).
 */
const SECTION_PARAM = 'section';
const SECTION_NAME = 'commit-message';

/**
 * How the "Generate Commit Message" button of the IDE's Commit window writes (#763).
 *
 * Gated on an attached IDE, not on where this screen is drawn: a browser talking to
 * an IDE's backend is still setting up that IDE's button. Only with no IDE at all is
 * there no Commit window for these to act on.
 */
export function CommitMessageSection() {
  const { t } = useTranslation('settings');
  const { ideAttached, isLoading } = useSettings();
  const [searchParams] = useSearchParams();
  const asked = searchParams.get(SECTION_PARAM) === SECTION_NAME;
  const anchor = useRef<HTMLDivElement>(null);

  // Once the settings are in: before that the rows above may still change height.
  useEffect(() => {
    if (asked && !isLoading) anchor.current?.scrollIntoView({ block: 'nearest' });
  }, [asked, isLoading]);

  return (
    <div ref={anchor}>
      <SettingSection
        title={t('ide.commitMessage.sectionTitle')}
        description={ideAttached ? undefined : t('ide.commitMessage.unavailable')}
        disabled={!ideAttached}
      >
        <UseClaudeMdRow />
        <InstructionsRow />
        <ShortcutRow />
      </SettingSection>
    </div>
  );
}
