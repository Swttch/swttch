import { useState, useRef, useEffect } from 'react';
import { UserCircleIcon } from '@heroicons/react/24/outline';
import { useAccounts } from '@/hooks/queries/useAccounts';
import { useAuthContext } from '@/contexts';
import { AccountSwitcherMenu } from './AccountSwitcherMenu';
import { AccountAvatar } from './AccountAvatar';
import { ProjectPinProvider, useProjectPin } from './ProjectPin';
import { useTranslation } from '@/i18n';

/**
 * Header "persona" button next to Settings: an avatar showing the active
 * account's initials, opening a quick account-switch dropdown. Hidden until the
 * user is logged in (no account to show), unless the project lists accounts of its own. Click-outside closes it, mirroring
 * SessionDropdown.
 */
export function AccountSwitcher() {
  // The pin provider is outside the button and the menu: the dialog that pinning opens must not
  // be torn down when the menu closes (it closes on a click outside it, and the dialog is outside it).
  const { accounts } = useAccounts();
  return (
    <ProjectPinProvider savedAccounts={accounts}>
      <AccountSwitcherButton />
    </ProjectPinProvider>
  );
}

function AccountSwitcherButton() {
  const { t } = useTranslation('chat');
  const { loggedIn } = useAuthContext();
  const { accounts } = useAccounts();
  const pinned = useProjectPin()?.accounts;
  const selected = pinned?.selected ?? pinned?.globalApiKey ?? null;
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [open]);

  // A listed project keeps the menu while logged out: it is the way to another of its accounts, or to
  // signing this one in again (#766).
  if (loggedIn !== true && !pinned?.entries.length) return null;

  // A project with its own account runs as that one, whatever the global login is (#766).
  const shownAccount = selected
    ? (accounts.find((a) => a.emailAddress.toLowerCase() === selected.toLowerCase()) ?? {
        id: selected,
        displayName: null,
        emailAddress: selected,
      })
    : (accounts.find((a) => a.active) ?? null);

  return (
    <div className="relative flex-shrink-0" ref={ref}>
      <button
        onClick={() => setOpen((v) => !v)}
        className="p-1 rounded transition-colors hover:bg-surface-hover"
        title={t('sessionHeader.accountSwitcher.title')}
      >
        {shownAccount ? (
          <AccountAvatar account={shownAccount} className="w-5 h-5 text-[0.6153rem]" />
        ) : (
          <UserCircleIcon className="w-5 h-5 text-text-secondary hover:text-text-primary" />
        )}
      </button>

      {open && <AccountSwitcherMenu onClose={() => setOpen(false)} />}
    </div>
  );
}
