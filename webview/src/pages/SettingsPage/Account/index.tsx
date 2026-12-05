import { PlusIcon } from '@heroicons/react/24/outline';
import { useRouter } from '@/router/useRouter';
import { Route } from '@/router/routes';
import { useTranslation } from '@/i18n';
import { useAccounts } from '@/hooks/queries/useAccounts';
import { AccountList } from './AccountList';
import { AccountPoolNudge } from './AccountPoolNudge';
import { ProjectPinProvider } from '@/pages/ChatPage/SessionHeader/AccountSwitcher/ProjectPin';

export function AccountSettings() {
  const { t } = useTranslation('settings');
  const { navigate } = useRouter();
  const { accounts } = useAccounts();

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h2 className="text-xl font-semibold text-text-primary">{t('account.heading')}</h2>
        <button
          onClick={() => navigate(Route.SWITCH_ACCOUNT)}
          className="flex items-center gap-1.5 text-[0.8461rem] text-white bg-accent-claude hover:bg-accent-claude-hover rounded px-3 py-1.5 transition-colors"
        >
          <PlusIcon className="w-4 h-4" />
          {t('account.addAccount')}
        </button>
      </div>

      <AccountPoolNudge />

      {/* Each account row ends in a pin that makes the open project run as that account (#766). */}
      <ProjectPinProvider savedAccounts={accounts}>
        <AccountList />
      </ProjectPinProvider>
    </div>
  );
}
