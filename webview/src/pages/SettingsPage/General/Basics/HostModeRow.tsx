import { SettingRow } from '../../common';
import { Select, type SelectOption } from '@/components/Select';
import { useSettings } from '@/contexts/SettingsContext';
import { SettingKey, HostMode } from '@/types/settings';
import { isJetBrains } from '@/config/environment';
import { useTranslation } from '@/i18n';
import { useIsOverriddenByProject } from '@/utils/settingsScope';

/**
 * Lets the user choose where new chats open — a dedicated editor tab or the
 * Claude Code tool window. Only meaningful inside the JetBrains IDE, so it is
 * hidden in the browser (standalone) runtime.
 *
 * Rendered as a row inside the General app section. It is saved to whichever scope
 * tab is active: the Global tab sets the default for every project, the project tab
 * sets this project alone (some projects fit a sidebar, others a full editor, #713).
 */
export function HostModeRow() {
  const isOverridden = useIsOverriddenByProject();
  const { settings, updateSetting } = useSettings();
  const { t } = useTranslation('settings');

  if (!isJetBrains()) return null;

  const hostMode = settings[SettingKey.HOST_MODE] ?? HostMode.EDITOR_TAB;

  const hostModeOptions: SelectOption[] = [
    { value: HostMode.TOOL_WINDOW, label: t('general.hostMode.sidebar') },
    { value: HostMode.EDITOR_TAB, label: t('general.hostMode.panel') },
  ];

  return (
    <SettingRow
      label={t('general.hostMode.label')}
      description={t('general.hostMode.description')}
      isOverridden={isOverridden(SettingKey.HOST_MODE)}
    >
      <Select
        value={hostMode}
        options={hostModeOptions}
        ariaLabel={t('general.hostMode.label')}
        className="bg-surface-overlay border border-border-default rounded-lg px-3 py-1.5 text-sm text-text-primary"
        onChange={(value) => updateSetting(SettingKey.HOST_MODE, value as HostMode)}
      />
    </SettingRow>
  );
}
