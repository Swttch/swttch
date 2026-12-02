import { useState, useRef, useEffect } from 'react';
import { UserCircleIcon } from '@heroicons/react/24/outline';
import { useAccounts } from '@/hooks/queries/useAccounts';
import { useAccountQuery } from '@/hooks/queries/useAccountQuery';
import { useAuthContext } from '@/contexts';
import { AccountSwitcherMenu } from './AccountSwitcherMenu';
import { AccountAvatar } from './AccountAvatar';
import { ProjectAccountDialog } from './ProjectAccountDialog';
import { useTranslation } from '@/i18n';

/**
 * Header "persona" button next to Settings: an avatar showing the active
 * account's initials, opening a quick account-switch dropdown. Hidden until the
 * user is logged in (no account to show). Click-outside closes it, mirroring
 * SessionDropdown.
 */
export function AccountSwitcher() {
  const { t } = useTranslation('chat');
  const { loggedIn } = useAuthContext();
  const { accounts } = useAccounts();
  const { data: accountState } = useAccountQuery();
  const [open, setOpen] = useState(false);
  // Held here rather than in the menu: the menu closes on a click outside it, and the dialog is outside it.
  const [connectOpen, setConnectOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [open]);

  if (loggedIn !== true) return null;

  // A project with an account of its own runs as that account, whichever saved account is the
  // global login, so the button shows the project's account and not the global one (#766).
  const projectAccount = accountState?.projectAccount ?? null;
  const activeAccount = accounts.find((a) => a.active) ?? null;

  return (
    <div className="relative flex-shrink-0" ref={ref}>
      <button
        onClick={() => setOpen((v) => !v)}
        className="p-1 rounded transition-colors hover:bg-surface-hover"
        title={t('sessionHeader.accountSwitcher.title')}
      >
        {projectAccount ? (
          <AccountAvatar
            account={{ id: `project:${projectAccount.name}`, displayName: projectAccount.name, emailAddress: '' }}
            className="w-5 h-5 text-[0.6153rem]"
          />
        ) : activeAccount ? (
          <AccountAvatar account={activeAccount} className="w-5 h-5 text-[0.6153rem]" />
        ) : (
          <UserCircleIcon className="w-5 h-5 text-text-secondary hover:text-text-primary" />
        )}
      </button>

      {open && <AccountSwitcherMenu onClose={() => setOpen(false)} onConnectProject={() => setConnectOpen(true)} />}
      {connectOpen && <ProjectAccountDialog onClose={() => setConnectOpen(false)} />}
    </div>
  );
}
