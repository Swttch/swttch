import { SettingRow } from '../../common';
import { ToggleSwitch } from '@/components/ToggleSwitch';
import { SettingBadge, SettingBadgeVariant } from '@/components';
import { useClaudeSettings } from '@/contexts/ClaudeSettingsContext';
import { useTranslation } from '@/i18n';
import { useClaudeDisplaySettings, useIsOverriddenByProject } from '@/utils/settingsScope';

/**
 * Whether the next prompt is suggested in the message box after an answer. The CLI's
 * own setting, the one `/config` toggles in the terminal.
 */
export function PromptSuggestionsRow() {
  const { t } = useTranslation('settings');
  const isOverridden = useIsOverriddenByProject();
  const { updateSetting } = useClaudeSettings();
  const { displaySettings, isInherited, resetFor } = useClaudeDisplaySettings();

  // The CLI reads an absent value as on.
  const enabled = (displaySettings.promptSuggestionEnabled as boolean | undefined) ?? true;

  return (
    <SettingRow
      label={t('general.promptSuggestions.label')}
      description={t('general.promptSuggestions.description')}
      isOverridden={isOverridden('promptSuggestionEnabled')}
      isInherited={isInherited('promptSuggestionEnabled')}
      onResetToGlobal={resetFor('promptSuggestionEnabled')}
      badge={
        <SettingBadge
          variant={SettingBadgeVariant.ClaudeNative}
          docHref="https://code.claude.com/docs/en/interactive-mode#prompt-suggestions"
        />
      }
    >
      <ToggleSwitch
        checked={enabled}
        onChange={(checked) => void updateSetting('promptSuggestionEnabled', checked)}
        ariaLabel={t('general.promptSuggestions.label')}
      />
    </SettingRow>
  );
}
