import { useEffect, useRef, useState } from 'react';
import { SettingRow } from '../../common';
import { useSettings } from '@/contexts/SettingsContext';
import { COMMIT_MESSAGE_INSTRUCTIONS_MAX_LENGTH } from '@/shared';
import { SettingKey } from '@/types/settings';
import { useTranslation } from '@/i18n';
import { useDisplaySettings, useIsOverriddenByProject } from '@/utils/settingsScope';

/**
 * The user's own rules for a generated commit message.
 *
 * Saved when the field loses focus, per SettingsPage/CLAUDE.md, and also when the
 * row goes away: closing the settings with Escape takes the field down without a
 * blur, and a paragraph of rules is too much to lose that way.
 */
export function InstructionsRow() {
  const { t } = useTranslation('settings');
  const { updateSetting, ideAttached } = useSettings();
  const isOverridden = useIsOverriddenByProject();
  const { displaySettings, isInherited, resetFor } = useDisplaySettings();
  const key = SettingKey.COMMIT_MESSAGE_INSTRUCTIONS;
  const overridden = isOverridden(key);

  const stored = displaySettings[key] ?? '';
  const [draft, setDraft] = useState(stored);

  // Re-sync with the stored value when the scope tab changes underneath the field.
  useEffect(() => {
    setDraft(stored);
  }, [stored]);

  const commit = () => {
    const next = draft.trim();
    if (next === stored) return; // nothing changed
    // Emptying a value the project only inherits removes nothing, so the field
    // goes back to showing what is still in effect.
    if (next === '' && isInherited(key)) {
      setDraft(stored);
      return;
    }
    void updateSetting(key, next === '' ? null : next);
  };

  const commitRef = useRef(commit);
  commitRef.current = commit;
  useEffect(() => () => commitRef.current(), []);

  return (
    <SettingRow
      label={t('ide.commitMessage.instructions.label')}
      description={t('ide.commitMessage.instructions.description')}
      isOverridden={overridden}
      isInherited={isInherited(key)}
      onResetToGlobal={resetFor(key)}
      below={
        <div className="mt-3">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            disabled={!ideAttached || overridden}
            maxLength={COMMIT_MESSAGE_INSTRUCTIONS_MAX_LENGTH}
            rows={5}
            dir="auto"
            placeholder={t('ide.commitMessage.instructions.placeholder')}
            aria-label={t('ide.commitMessage.instructions.label')}
            // Dimmed here only for the project override: without an IDE the whole section is
            // dimmed already, and a second layer makes the field unreadable.
            className={`block w-full resize-y rounded-lg border border-border-default bg-surface-overlay px-3 py-2 text-sm text-text-primary placeholder-text-tertiary disabled:cursor-not-allowed ${overridden ? 'opacity-40' : ''}`}
          />
          {/* Without a count, text pasted past the limit is cut off with no sign of it. */}
          <div className="mt-1 text-end text-xs text-text-tertiary" dir="ltr">
            {draft.length} / {COMMIT_MESSAGE_INSTRUCTIONS_MAX_LENGTH}
          </div>
        </div>
      }
    >
      {null}
    </SettingRow>
  );
}
