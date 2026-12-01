import { ShortcutChoiceRow } from '../../General/Composer/ShortcutChoiceRow';
import { SettingKey } from '@/types/settings';
import {
  RotateModelShortcut,
  resolveRotateModelShortcut,
  type RotateModelShortcutSettings,
} from '@/shared';
import { isMac } from '@/config/environment';
import { useSettings } from '@/contexts/SettingsContext';
import { useTranslation } from '@/i18n';
import { useDisplaySettings, useIsOverriddenByProject } from '@/utils/settingsScope';

/**
 * Which keystroke switches the chat to the next model, or none at all (issue #796).
 *
 * Global and per project like the other composer keys: the project tab can take its own choice and hand it back to the
 * global one.
 */
export function RotateModelShortcutRow() {
  const { t } = useTranslation('settings');
  const { updateSetting } = useSettings();
  const isOverridden = useIsOverriddenByProject();
  const { displaySettings, isInherited, resetFor } = useDisplaySettings();

  const stored = (displaySettings ?? {}) as RotateModelShortcutSettings;
  const mode = resolveRotateModelShortcut(stored);

  return (
    <ShortcutChoiceRow
      label={t('cli.model.rotateModel.label')}
      description={t('cli.model.rotateModel.description')}
      mode={mode}
      isCustom={mode === RotateModelShortcut.Custom}
      custom={stored.rotateModelShortcutCustom ?? ''}
      isOverridden={isOverridden(SettingKey.ROTATE_MODEL_SHORTCUT)}
      isInherited={isInherited(SettingKey.ROTATE_MODEL_SHORTCUT)}
      onResetToGlobal={resetFor(SettingKey.ROTATE_MODEL_SHORTCUT, SettingKey.ROTATE_MODEL_SHORTCUT_CUSTOM)}
      allowShiftAlone={false}
      options={[
        {
          value: RotateModelShortcut.Default,
          label: isMac() ? '⌘ ⇧ .' : 'Ctrl + Shift + .',
        },
        { value: RotateModelShortcut.Custom, label: t('general.composer.custom') },
        { value: RotateModelShortcut.Off, label: t('cli.model.rotateModel.off') },
      ]}
      onModeChange={(next) => void updateSetting(SettingKey.ROTATE_MODEL_SHORTCUT, next as RotateModelShortcut)}
      onCustomChange={(shortcut) => void updateSetting(SettingKey.ROTATE_MODEL_SHORTCUT_CUSTOM, shortcut)}
    />
  );
}
