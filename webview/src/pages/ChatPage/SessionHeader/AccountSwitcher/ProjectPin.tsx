import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import toast from 'react-hot-toast';
import { Tooltip } from '@/components/Tooltip';
import { PinIcon } from '@/components/FilePreviewPane/PaneIcons';
import { useProjectAccount } from '@/hooks/queries/useProjectAccount';
import type { AccountListItem, ProjectAccounts } from '@/shared';
import { useTranslation } from '@/i18n';
import { ProjectAccountDialog } from './ProjectAccountDialog';

/**
 * The open project's accounts (#766), for whoever shows account rows (the header's account menu,
 * Settings → Account). The sign-in dialog lives here and not in a row or the menu: the menu closes
 * when a click lands outside it, and a dialog owned by it would be torn down with it.
 */

export interface ProjectPinValue {
  accounts: ProjectAccounts;
  /** The saved account the project runs on, or null. */
  pinnedAccountId: string | null;
  /** Use the account in this project, signing it in first when it never was. */
  use: (name: string) => Promise<void>;
  signIn: (name: string) => void;
  pin: (account: AccountListItem) => void;
  unpin: () => Promise<void>;
  remove: (name: string) => Promise<void>;
  saveApiKey: (name: string, key: string) => Promise<void>;
}

const ProjectPinContext = createContext<ProjectPinValue | null>(null);

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function ProjectPinProvider(props: { children: ReactNode; savedAccounts?: AccountListItem[] }) {
  const { savedAccounts } = props;
  const { t } = useTranslation('chat');
  const { accounts, workingDirectory, select, remove: removeName, saveApiKey } = useProjectAccount();
  const [signingIn, setSigningIn] = useState<string | null>(null);

  const report = useCallback(
    (err: unknown) => toast.error(err instanceof Error ? err.message : t('sessionHeader.accountSwitcher.switchFailed')),
    [t],
  );

  const use = useCallback(
    async (name: string) => {
      const known = [...accounts.entries, ...accounts.others].find((e) => same(e.name, name));
      if (known?.kind === 'api_key' && !known.ready) {
        toast.error(t('sessionHeader.accountSwitcher.projectAccount.apiKey.missing'));
        return;
      }
      if (!known?.ready) {
        setSigningIn(name);
        return;
      }
      try {
        await select(name);
        toast.success(t('sessionHeader.accountSwitcher.projectAccount.connected', { name }));
      } catch (err) {
        report(err);
      }
    },
    [accounts, select, report, t],
  );

  const remove = useCallback(
    async (name: string) => {
      try {
        await removeName(name);
      } catch (err) {
        report(err);
      }
    },
    [removeName, report],
  );

  const value = useMemo<ProjectPinValue | null>(() => {
    // No project open (the project selector): there is nothing to add accounts to.
    if (!workingDirectory) return null;
    const selected = accounts.selected;
    return {
      accounts,
      pinnedAccountId: (selected && savedAccounts?.find((a) => same(a.emailAddress, selected))?.id) || null,
      use,
      signIn: setSigningIn,
      pin: (account) => void use(account.emailAddress),
      unpin: async () => {
        if (selected) await remove(selected);
      },
      remove,
      saveApiKey,
    };
  }, [workingDirectory, accounts, savedAccounts, use, remove, saveApiKey]);

  return (
    <ProjectPinContext.Provider value={value}>
      {props.children}
      {signingIn && <ProjectAccountDialog name={signingIn} onClose={() => setSigningIn(null)} />}
    </ProjectPinContext.Provider>
  );
}

/** Null where the screen offers no project accounts (outside a provider, or with no project open). */
export function useProjectPin(): ProjectPinValue | null {
  return useContext(ProjectPinContext);
}

/** The pin at the end of an account row: outline to add the account and use it, solid to take it out. */
export function PinToggle(props: { pinned: boolean; onClick: () => void }) {
  const { pinned, onClick } = props;
  const { t } = useTranslation('chat');
  const label = t(`sessionHeader.accountSwitcher.projectAccount.${pinned ? 'unpin' : 'pin'}`);
  return (
    <Tooltip content={label} desktop>
      <button
        type="button"
        aria-label={label}
        aria-pressed={pinned}
        onClick={(e) => {
          e.stopPropagation();
          onClick();
        }}
        className={`shrink-0 p-1.5 rounded-md transition-colors hover:bg-surface-hover ${
          pinned ? 'text-accent-claude' : 'text-text-tertiary hover:text-text-primary'
        }`}
      >
        <PinIcon solid={pinned} className="w-3.5 h-3.5" />
      </button>
    </Tooltip>
  );
}

/** The pin of a saved account's row in the global list. */
export function ProjectPinButton(props: { account: AccountListItem; onActivate?: () => void }) {
  const { account, onActivate } = props;
  const project = useContext(ProjectPinContext);
  if (!project) return null;
  return (
    <PinToggle
      pinned={false}
      onClick={() => {
        onActivate?.();
        project.pin(account);
      }}
    />
  );
}
