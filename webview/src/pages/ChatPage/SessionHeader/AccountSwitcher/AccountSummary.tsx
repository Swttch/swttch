import type { ReactNode } from 'react';
import type { TFunction } from 'i18next';
import type { AccountListItem } from '@/shared';
import { useTranslation } from '@/i18n';
import { AccountAvatar } from './AccountAvatar';

function relativeTime(ms: number, t: TFunction): string {
  const diff = Date.now() - ms;
  const minutes = Math.floor(diff / 60_000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days > 0) return t('sessionHeader.accountSwitcher.relativeTime.daysAgo', { count: days });
  if (hours > 0) return t('sessionHeader.accountSwitcher.relativeTime.hoursAgo', { count: hours });
  if (minutes > 0) return t('sessionHeader.accountSwitcher.relativeTime.minutesAgo', { count: minutes });
  return t('sessionHeader.accountSwitcher.relativeTime.justNow');
}

/**
 * What an account looks like in the menu, in the global list and in a project's list alike:
 * avatar, name over email, and on the right [status] or else when the account was last saved.
 * An account this computer has no record of (an API key's name) shows its name alone.
 */
export function AccountSummary(props: {
  account: Pick<AccountListItem, 'id' | 'displayName' | 'emailAddress' | 'apiKeyPreview'> & { updatedAt?: number };
  badge?: ReactNode;
  status?: ReactNode;
}) {
  const { account, badge, status } = props;
  const { t } = useTranslation('chat');
  // Under the name: a login's email, or an API key account's masked key.
  const second = account.apiKeyPreview ?? (account.displayName ? account.emailAddress : null);
  return (
    <>
      <AccountAvatar account={account} className="w-6 h-6 text-[0.6153rem] shrink-0" />
      <span className="min-w-0 flex-1 overflow-hidden">
        <span className="block text-[0.8461rem] text-text-primary truncate leading-tight">
          {account.displayName ?? account.emailAddress}
        </span>
        {second && (
          <span className="block text-[0.7077rem] text-text-tertiary truncate leading-tight">
            <bdi dir="ltr">{second}</bdi>
          </span>
        )}
      </span>
      {badge}
      <span className="shrink-0 flex items-center">
        {status ??
          (account.updatedAt !== undefined && (
            <span className="text-[0.7077rem] text-text-tertiary whitespace-nowrap">
              {relativeTime(account.updatedAt, t)}
            </span>
          ))}
      </span>
    </>
  );
}
