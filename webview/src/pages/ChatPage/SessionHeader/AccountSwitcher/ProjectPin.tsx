import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import toast from 'react-hot-toast';
import { Tooltip } from '@/components/Tooltip';
import { PinIcon } from '@/components/FilePreviewPane/PaneIcons';
import { useProjectAccount } from '@/hooks/queries/useProjectAccount';
import type { AccountListItem } from '@/shared';
import { useTranslation } from '@/i18n';
import { ProjectAccountDialog } from './ProjectAccountDialog';

/**
 * Pinning a saved account to the open project (#766): the project then runs as that account, while
 * the account list and every other project keep following the global login.
 *
 * The provider is mounted by whoever shows account rows (the header's account menu, Settings →
 * Account) and holds what a row's pin button needs: which account the project is pinned to, and
 * the way to pin or unpin one. It also renders the dialog that pinning opens. That dialog has to
 * live here and not in the row or the menu: the menu closes when a click lands outside it, the
 * dialog is outside it, and a dialog owned by the menu would be torn down with it.
 */

export interface ProjectPinValue {
  /** The saved account the open project is pinned to, or null (it follows the global login). */
  pinnedAccountId: string | null;
  pin: (account: AccountListItem) => void;
  unpin: () => Promise<void>;
}

const ProjectPinContext = createContext<ProjectPinValue | null>(null);

export function ProjectPinProvider(props: { children: ReactNode }) {
  const { t } = useTranslation('chat');
  const { projectAccount, workingDirectory, disconnect } = useProjectAccount();
  const [target, setTarget] = useState<AccountListItem | null>(null);

  const unpin = useCallback(async () => {
    try {
      await disconnect();
      toast.success(t('sessionHeader.accountSwitcher.projectAccount.disconnected'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('sessionHeader.accountSwitcher.switchFailed'));
    }
  }, [disconnect, t]);

  const value = useMemo<ProjectPinValue | null>(
    () =>
      // No project open (the project selector): there is nothing to pin to, and no pin shows.
      workingDirectory
        ? { pinnedAccountId: projectAccount?.accountId ?? null, pin: setTarget, unpin }
        : null,
    [workingDirectory, projectAccount, unpin],
  );

  return (
    <ProjectPinContext.Provider value={value}>
      {props.children}
      {target && <ProjectAccountDialog account={target} onClose={() => setTarget(null)} />}
    </ProjectPinContext.Provider>
  );
}

/**
 * What a row's pin entry needs, or null where the screen offers no pinning (outside a provider, or
 * with no project open). For a menu that lists the pin among other entries instead of drawing the
 * button.
 */
export function useProjectPin(): ProjectPinValue | null {
  return useContext(ProjectPinContext);
}

/** The pinned account of the open project, for a screen that has to show it (the header button). */
export function usePinnedAccountId(): string | null {
  return useContext(ProjectPinContext)?.pinnedAccountId ?? null;
}

/**
 * The pin at the end of an account row. It is always drawn: an outline pin where the project is not
 * pinned to this account (press to pin), a solid one where it is (press to unpin). It sits beside
 * the row's own button, not inside it, so pressing it never switches the login.
 */
export function ProjectPinButton(props: {
  account: AccountListItem;
  className?: string;
  /** Called when the pin is pressed, for a menu that should close itself. */
  onActivate?: () => void;
}) {
  const { account, className, onActivate } = props;
  const { t } = useTranslation('chat');
  const pinState = useContext(ProjectPinContext);
  if (!pinState) return null;

  const pinned = pinState.pinnedAccountId === account.id;
  const label = pinned
    ? t('sessionHeader.accountSwitcher.projectAccount.unpin')
    : t('sessionHeader.accountSwitcher.projectAccount.pin');

  return (
    <Tooltip content={label} desktop>
      <button
        type="button"
        aria-label={label}
        aria-pressed={pinned}
        onClick={(e) => {
          e.stopPropagation();
          onActivate?.();
          if (pinned) void pinState.unpin();
          else pinState.pin(account);
        }}
        className={`shrink-0 p-1.5 rounded-md transition-colors hover:bg-surface-hover ${
          pinned ? 'text-accent-claude' : 'text-text-tertiary hover:text-text-primary'
        } ${className ?? ''}`}
      >
        <PinIcon solid={pinned} className="w-3.5 h-3.5" />
      </button>
    </Tooltip>
  );
}
