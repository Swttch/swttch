import { SettingRow } from '../../common';
import { ToggleSwitch } from '@/components/ToggleSwitch';
import { useSettings } from '@/contexts/SettingsContext';
import { SettingKey } from '@/types/settings';
import { useTranslation } from '@/i18n';
import { useDisplaySettings, useIsOverriddenByProject } from '@/utils/settingsScope';

/**
 * Whether the CLI that writes the commit message reads the CLAUDE.md files.
 * Off unless asked for: it costs far more input tokens than the message needs.
 */
export function UseClaudeMdRow() {
  const { t } = useTranslation('settings');
  const { updateSetting, ideAttached } = useSettings();
  const isOverridden = useIsOverriddenByProject();
  const { displaySettings, isInherited, resetFor } = useDisplaySettings();
  const key = SettingKey.COMMIT_MESSAGE_USE_CLAUDE_MD;

  return (
    <SettingRow
      label={t('ide.commitMessage.useClaudeMd.label')}
      description={t('ide.commitMessage.useClaudeMd.description')}
      isOverridden={isOverridden(key)}
      isInherited={isInherited(key)}
      onResetToGlobal={resetFor(key)}
    >
      <ToggleSwitch
        checked={displaySettings[key] === true}
        onChange={(checked) => updateSetting(key, checked)}
        disabled={!ideAttached}
        ariaLabel={t('ide.commitMessage.useClaudeMd.label')}
      />
    </SettingRow>
  );
}
