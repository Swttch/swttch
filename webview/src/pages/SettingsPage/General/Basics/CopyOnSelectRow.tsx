import { SettingRow } from '../../common';
import { ToggleSwitch } from '@/components/ToggleSwitch';
import { useSettings } from '@/contexts/SettingsContext';
import { SettingKey } from '@/types/settings';
import { useTranslation } from '@/i18n';
import { useDisplaySettings, useIsOverriddenByProject } from '@/utils/settingsScope';

/**
 * Whether text highlighted in the chat is copied without pressing Ctrl+C, as the terminal does (#822).
 * Off by default: a copy replaces what the clipboard held.
 */
export function CopyOnSelectRow() {
  const { t } = useTranslation('settings');
  const isOverridden = useIsOverriddenByProject();
  const { updateSetting } = useSettings();
  const { displaySettings, isInherited, resetFor } = useDisplaySettings();

  return (
    <SettingRow
      label={t('general.copyOnSelect.label')}
      description={t('general.copyOnSelect.description')}
      isOverridden={isOverridden(SettingKey.COPY_ON_SELECT)}
      isInherited={isInherited(SettingKey.COPY_ON_SELECT)}
      onResetToGlobal={resetFor(SettingKey.COPY_ON_SELECT)}
    >
      <ToggleSwitch
        checked={displaySettings[SettingKey.COPY_ON_SELECT] === true}
        onChange={(checked) => updateSetting(SettingKey.COPY_ON_SELECT, checked)}
        ariaLabel={t('general.copyOnSelect.label')}
      />
    </SettingRow>
  );
}
