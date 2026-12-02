import { useState } from 'react';
import { LinkIcon, LinkSlashIcon } from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import { useProjectAccount } from '@/hooks/queries/useProjectAccount';
import { ProjectAccountDialog } from '@/pages/ChatPage/SessionHeader/AccountSwitcher/ProjectAccountDialog';
import { useTranslation } from '@/i18n';

/**
 * The open project's own Claude account (#766), in Settings → Account: the same thing the account
 * menu in the chat header offers, here for the user who goes looking for it among the settings.
 * Shown only where a project is open.
 */
export function ProjectAccountSection() {
  const { t } = useTranslation('chat');
  const { projectAccount, workingDirectory, disconnect } = useProjectAccount();
  const [dialogOpen, setDialogOpen] = useState(false);

  if (!workingDirectory) return null;

  const key = (suffix: string) => `sessionHeader.accountSwitcher.projectAccount.${suffix}`;
  const buttonClass =
    'flex items-center gap-1.5 text-[0.8461rem] text-text-secondary hover:text-text-primary border border-border-default hover:bg-surface-hover rounded px-3 py-1.5 transition-colors';

  const handleDisconnect = async () => {
    try {
      await disconnect();
      toast.success(t(key('disconnected')));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('sessionHeader.accountSwitcher.switchFailed'));
    }
  };

  return (
    <section className="mb-6 rounded-lg border border-border-default p-4">
      <h3 className="text-sm font-semibold text-text-primary mb-2">{t(key('dialog.title'))}</h3>

      {projectAccount && (
        <div className="flex items-center gap-2 mb-3">
          <LinkIcon className="w-4 h-4 shrink-0 text-state-success-fg" />
          <span className="min-w-0 truncate text-[0.8461rem] text-text-primary">{projectAccount.name}</span>
          <span className="shrink-0 text-[0.6923rem] px-1.5 py-0.5 rounded bg-surface-hover text-text-secondary whitespace-nowrap">
            {t(key('badge'))}
          </span>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <button onClick={() => setDialogOpen(true)} className={buttonClass}>
          <LinkIcon className="w-4 h-4" />
          {projectAccount ? t(key('reconnect')) : t(key('connect'))}
        </button>
        {projectAccount && (
          <button onClick={() => void handleDisconnect()} className={buttonClass}>
            <LinkSlashIcon className="w-4 h-4" />
            {t(key('disconnect'))}
          </button>
        )}
      </div>

      {dialogOpen && <ProjectAccountDialog onClose={() => setDialogOpen(false)} />}
    </section>
  );
}
