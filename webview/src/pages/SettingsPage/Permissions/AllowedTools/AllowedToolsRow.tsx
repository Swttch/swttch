import { useState } from 'react';
import { SettingRow } from '../../common';
import { SettingBadge, SettingBadgeVariant } from '@/components';
import { useConfirmDialog } from '@/components/ConfirmDialog/useConfirmDialog';
import { useClaudeSettings } from '@/contexts/ClaudeSettingsContext';
import { useWorkingDirOrNull } from '@/contexts/WorkingDirContext';
import { usePermissionRules } from '@/hooks/queries/usePermissionRules';
import { useTranslation } from '@/i18n';
import type { PermissionRuleFile } from '@/shared';
import { RuleFileGroup } from './RuleFileGroup';

const DOC_HREF = 'https://code.claude.com/docs/en/settings-reference#permissions-allow';

/**
 * The tools allowed without asking, as the terminal's `/permissions` lists them on its Allow tab: every rule with the
 * settings file it is in, and a way to take it back (#777).
 *
 * The project tab lists every file that applies in this project, the user's included, since all of them decide
 * whether the next call is asked about. The user tab lists the user's file alone.
 */
export function AllowedToolsRow() {
  const { t } = useTranslation('settings');
  const { scope } = useClaudeSettings();
  const workingDirectory = useWorkingDirOrNull()?.workingDirectory;
  const projectDir = scope === 'project' ? (workingDirectory ?? undefined) : undefined;
  const { files, error, deleting, deleteRule } = usePermissionRules(projectDir);
  const { confirmDialog, confirm } = useConfirmDialog();
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const askToDelete = async (entry: PermissionRuleFile, rule: string) => {
    // The terminal confirms a removal too: "Delete allow rule?" / "Claude Code stops applying this rule."
    const confirmed = await confirm({
      title: t('permissions.allowedTools.confirmTitle'),
      message: `${rule}\n${entry.file}\n\n${t('permissions.allowedTools.confirmMessage')}`,
      confirmLabel: t('permissions.allowedTools.confirm'),
      variant: 'danger',
    });
    if (!confirmed) return;
    setDeleteError(null);
    try {
      await deleteRule(entry.file, rule);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : String(err));
    }
  };

  // The project's own files first: a long list in the user's file would otherwise push them out of sight.
  const shown = files?.filter((entry) => entry.allow.length > 0 || entry.unreadable).reverse() ?? [];
  const problem = deleteError ?? error;

  return (
    <>
      <SettingRow
        label={t('permissions.allowedTools.label')}
        description={t('permissions.allowedTools.description')}
        badge={<SettingBadge variant={SettingBadgeVariant.ClaudeNative} docHref={DOC_HREF} />}
        below={
          <div className="mt-3 flex flex-col gap-3" data-testid="allowed-tools">
            {problem && <p className="text-[0.9230rem] text-state-error-fg break-words">{problem}</p>}
            {files && shown.length === 0 && (
              <p className="text-[0.9230rem] text-text-tertiary">{t('permissions.allowedTools.empty')}</p>
            )}
            {shown.map((entry) => (
              <RuleFileGroup
                key={entry.file}
                entry={entry}
                disabled={deleting}
                onDelete={(rule) => void askToDelete(entry, rule)}
              />
            ))}
          </div>
        }
      >
        {files || error ? null : <span className="text-[0.9230rem] text-text-tertiary">{t('permissions.allowedTools.loading')}</span>}
      </SettingRow>
      {confirmDialog}
    </>
  );
}
