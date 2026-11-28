import { useSettings } from '@/contexts/SettingsContext';
import { SettingKey } from '@/types/settings';
import { FollowUpBehavior, resolveFollowUpBehavior, type ComposerShortcutSettings } from '@/shared';
import { useTranslation } from '@/i18n';

/**
 * The "follow-up behavior" setting as the composer's menus offer it. They write the setting itself (not a per-session
 * copy), so a menu and the Settings row can never disagree.
 *
 * Writes the project scope when the project already overrides the key. Otherwise a global write would change nothing the
 * user can see.
 */
export function useFollowUpChoice() {
  const { t } = useTranslation('chat');
  const { settings, overrides, updateSettingWithScope } = useSettings();

  return {
    label: t('chatInput.followUpMenu.label'),
    current: resolveFollowUpBehavior(settings as ComposerShortcutSettings),
    items: [
      { value: FollowUpBehavior.Queue, label: t('chatInput.followUpMenu.queue') },
      { value: FollowUpBehavior.Steer, label: t('chatInput.followUpMenu.steer') },
    ],
    choose: (value: FollowUpBehavior) => {
      const scope = overrides.includes(SettingKey.COMPOSER_FOLLOW_UP_BEHAVIOR) ? 'project' : 'global';
      void updateSettingWithScope(SettingKey.COMPOSER_FOLLOW_UP_BEHAVIOR, value, scope);
    },
  };
}
