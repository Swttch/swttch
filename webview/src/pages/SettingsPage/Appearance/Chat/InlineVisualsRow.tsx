import { SettingRow } from '../../common';
import { ToggleSwitch } from '@/components/ToggleSwitch';
import { useSettings } from '@/contexts/SettingsContext';
import { SettingKey } from '@/types/settings';
import { useTranslation } from '@/i18n';
import { useDisplaySettings, useIsOverriddenByProject } from '@/utils/settingsScope';

/**
 * Whether the CLIs the chat starts are given the `visualize` tools, so Claude can draw in its reply as it does in
 * Claude Desktop (whose setting of the same name this is). On by default. It is read when a CLI starts, and turning it
 * off leaves the visuals already in a conversation on screen.
 */
export function InlineVisualsRow() {
  const isOverridden = useIsOverriddenByProject();
  const { t } = useTranslation('settings');
  const { updateSetting } = useSettings();
  const { displaySettings, isInherited, resetFor } = useDisplaySettings();

  return (
    <SettingRow
      label={t('appearance.inlineVisuals.label')}
      description={t('appearance.inlineVisuals.description')}
      isOverridden={isOverridden(SettingKey.INLINE_VISUALS)}
      isInherited={isInherited(SettingKey.INLINE_VISUALS)}
      onResetToGlobal={resetFor(SettingKey.INLINE_VISUALS)}
    >
      <ToggleSwitch
        checked={displaySettings[SettingKey.INLINE_VISUALS] !== false}
        onChange={(checked) => updateSetting(SettingKey.INLINE_VISUALS, checked)}
        ariaLabel={t('appearance.inlineVisuals.label')}
      />
    </SettingRow>
  );
}
