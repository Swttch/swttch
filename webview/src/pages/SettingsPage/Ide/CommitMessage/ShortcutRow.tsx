import { SettingRow, ShortcutInput } from '../../common';
import { useSettings } from '@/contexts/SettingsContext';
import { useCommitMessageShortcut } from '@/hooks/useCommitMessageShortcut';
import { useTranslation } from '@/i18n';

/**
 * The key that starts "Generate Commit Message" and, pressed again while it runs,
 * stops it.
 *
 * Not one of our settings: it is written to the IDE keymap, which holds one for the
 * whole IDE, so there is no project value and no badge.
 */
export function ShortcutRow() {
  const { t } = useTranslation('settings');
  const { ideAttached } = useSettings();
  const { shortcut, setShortcut, isSaving, errorMessage } = useCommitMessageShortcut(ideAttached);
  const conflicts = shortcut?.conflicts ?? [];
  const label = t('ide.commitMessage.shortcut.label');

  return (
    <SettingRow
      label={label}
      description={t('ide.commitMessage.shortcut.description')}
      below={
        <>
          {conflicts.length > 0 && (
            <div className="mt-2 text-xs text-text-tertiary">
              {t('ide.commitMessage.shortcut.conflicts', { actions: conflicts.join(', ') })}
            </div>
          )}
          {errorMessage && (
            <div className="mt-2 text-xs text-state-error-fg">
              {t('ide.commitMessage.shortcut.failed')} {errorMessage}
            </div>
          )}
        </>
      }
    >
      <div className="flex items-center gap-2">
        {shortcut?.text && (
          <button
            type="button"
            onClick={() => setShortcut(null)}
            disabled={!ideAttached || isSaving}
            className="rounded-lg px-2 py-1.5 text-sm text-text-tertiary hover:text-text-primary"
          >
            {t('ide.commitMessage.shortcut.remove')}
          </button>
        )}
        <ShortcutInput
          value=""
          display={shortcut?.text ?? ''}
          disabled={!ideAttached || isSaving}
          ariaLabel={label}
          onChange={setShortcut}
        />
      </div>
    </SettingRow>
  );
}
