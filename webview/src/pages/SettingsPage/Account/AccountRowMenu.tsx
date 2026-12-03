import { useRef, useState } from 'react';
import Tippy from '@tippyjs/react/headless';
import type { Instance } from 'tippy.js';
import { EllipsisHorizontalIcon, TrashIcon, XMarkIcon } from '@heroicons/react/24/outline';
import type { AccountListItem } from '@/shared';
import { useTranslation } from '@/i18n';
import { MenuPanel, MenuRow } from '@/components/PointMenu';
import { PinIcon } from '@/components/FilePreviewPane/PaneIcons';
import { useProjectPin } from '@/pages/ChatPage/SessionHeader/AccountSwitcher/ProjectPin';

interface AccountRowMenuProps {
  account: AccountListItem;
  busy: boolean;
  onDelete: (account: AccountListItem) => void;
  /** Present when the account sits in a pool; taking it out is then one of the entries. */
  onRemoveFromPool?: () => void;
}

/**
 * Everything an account row can do besides showing its state and switching to it, in one "more"
 * menu: pin to the open project, take out of its pool, remove. The row itself keeps only the state
 * label and the switch button.
 */
export function AccountRowMenu(props: AccountRowMenuProps) {
  const { account, busy, onDelete, onRemoveFromPool } = props;
  const { t } = useTranslation('settings');
  const { t: tChat } = useTranslation('chat');
  const pinState = useProjectPin();
  const instance = useRef<Instance | null>(null);
  const [open, setOpen] = useState(false);

  const pinned = pinState?.pinnedAccountId === account.id;
  const pinLabel = pinned
    ? tChat('sessionHeader.accountSwitcher.projectAccount.unpin')
    : tChat('sessionHeader.accountSwitcher.projectAccount.pin');
  const run = (action: () => void) => () => {
    instance.current?.hide();
    action();
  };
  // The active account can't be removed: that would orphan the live CLI credential slot. Switch to
  // another account first.
  const canDelete = !account.active;

  return (
    <Tippy
      interactive
      trigger="click"
      placement="bottom-end"
      offset={[0, 4]}
      // Out of the settings page's scroll container, so the menu is never clipped by it.
      appendTo={() => document.body}
      onCreate={(created) => {
        instance.current = created;
      }}
      onShow={() => setOpen(true)}
      onHide={() => setOpen(false)}
      render={(attrs) => (
        <div {...attrs}>
          <MenuPanel>
            {pinState && (
              <MenuRow
                icon={(svg) => <PinIcon solid={pinned} className={svg.className} />}
                onSelect={run(() => (pinned ? void pinState.unpin() : pinState.pin(account)))}
              >
                {pinLabel}
              </MenuRow>
            )}
            {onRemoveFromPool && (
              <MenuRow icon={XMarkIcon} onSelect={run(onRemoveFromPool)}>
                {t('account.pool.removeFromPool')}
              </MenuRow>
            )}
            {canDelete && (
              <MenuRow icon={TrashIcon} onSelect={run(() => onDelete(account))}>
                {t('account.removeAccount')}
              </MenuRow>
            )}
          </MenuPanel>
        </div>
      )}
    >
      <button
        type="button"
        aria-label={t('account.more')}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={busy}
        onClick={(e) => e.stopPropagation()}
        className={`shrink-0 p-1.5 rounded-md text-text-tertiary hover:text-text-primary hover:bg-surface-hover disabled:opacity-50 disabled:cursor-not-allowed transition-colors ${
          open ? 'bg-surface-hover text-text-primary' : ''
        }`}
      >
        <EllipsisHorizontalIcon className="w-4 h-4" />
      </button>
    </Tippy>
  );
}
