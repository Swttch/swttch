import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountListItem, AccountPool, AccountPoolStrategy } from '@/shared';

const mockNavigate = vi.fn();
const mockRemove = vi.hoisted(() => vi.fn(async () => {}));
/** Lets one test run with no pools, which is when the banner takes over. */
const state = vi.hoisted(() => ({
  poolsOverride: null as unknown[] | null,
  pinnedId: null as string | null,
}));
const fixtures = vi.hoisted(() => {
  function account(id: string, emailAddress: string, active: boolean): AccountListItem {
    return {
      id,
      emailAddress,
      displayName: 'Yonghyun',
      organizationName: null,
      subscriptionType: 'max',
      authMethod: 'claudeai',
      createdAt: 1,
      updatedAt: 1,
      usageCached: null,
      usageCachedAt: 0,
      active,
    };
  }

  function pool(id: string, accountIds: string[]): AccountPool {
    return {
      id,
      name: 'Account Pool 1',
      provider: 'claude',
      enabled: true,
      strategy: 'ordered' as AccountPoolStrategy,
      accountIds,
      createdAt: 1,
      updatedAt: 1,
    };
  }

  return {
    accounts: [
      account('acc-1', 'fred@01republic.io', true),
      account('acc-2', 'yhk1038@gmail.com', false),
      account('acc-3', 'solo@example.com', false),
    ],
    accountPools: [pool('pool-1', ['acc-1', 'acc-2'])],
  };
});

// The project's own account (#766) is not what these tests are about; with no project open the
// section renders nothing.
vi.mock('@/hooks/queries/useProjectAccount', () => ({
  useProjectAccount: () => ({
    accounts: {
      entries: [],
      others: [],
      selected: state.pinnedId ? (fixtures.accounts.find((a) => a.id === state.pinnedId)?.emailAddress ?? null) : null,
      legacy: false,
    },
    workingDirectory: state.pinnedId ? '/project' : null,
    select: vi.fn(),
    remove: vi.fn(),
    saveApiKey: vi.fn(),
  }),
}));
vi.mock('@/router/useRouter', () => ({
  useRouter: () => ({ navigate: mockNavigate }),
}));

vi.mock('@/hooks/queries/useAccounts', () => ({
  useAccounts: () => ({
    accounts: fixtures.accounts,
    accountPools: state.poolsOverride ?? fixtures.accountPools,
    activeEmail: 'fred@01republic.io',
    isLoading: false,
    error: null,
    refetch: vi.fn(),
    save: vi.fn(),
    switchTo: vi.fn(),
    remove: mockRemove,
    savePools: vi.fn(),
    saveOrder: vi.fn(),
  }),
}));

import { AccountSettings } from '../index';

describe('AccountSettings account pools', () => {
  beforeEach(() => {
    state.poolsOverride = null;
    state.pinnedId = null;
    localStorage.clear();
  });

  it('renders account pools with ordered rows and standalone accounts', () => {
    render(<AccountSettings />);

    expect(screen.getByRole('heading', { name: 'Account & Pool' })).toBeInTheDocument();
    expect(screen.getByText('Accounts')).toBeInTheDocument();
    expect(screen.queryByText('Account Pools')).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue('Account Pool 1')).not.toBeInTheDocument();
    expect(screen.queryByText('Ordered')).not.toBeInTheDocument();
    expect(screen.queryByText('Automatic switch order')).not.toBeInTheDocument();
    expect(screen.getAllByText('3 accounts')).toHaveLength(1);
    expect(screen.queryByText('2 accounts')).not.toBeInTheDocument();
    expect(screen.queryByText('1')).not.toBeInTheDocument();
    expect(screen.queryByText('2')).not.toBeInTheDocument();
    expect(screen.getByText('Next')).toBeInTheDocument();
    expect(screen.getByText('solo@example.com')).toBeInTheDocument();
  });

  // The counts sit together so the arrangement can be read at a glance, and the
  // question mark repeats the banner's explanation — but only when the banner
  // itself is gone, because offering to explain what is already on screen reads
  // as noise.
  it('counts the pools beside the accounts, and explains them when the banner is gone', () => {
    render(<AccountSettings />);

    expect(screen.getByText('1 pool')).toBeInTheDocument();
    expect(screen.queryByText(/Keep going when an account hits its limit/)).not.toBeInTheDocument();
    expect(screen.getByTestId('account-pool-help')).toBeInTheDocument();
  });

  // The row keeps only its state label and the switch button; the rest sits in one "more" menu.
  it('keeps the other actions in a "more" menu: removing from the pool and removing the account', () => {
    render(<AccountSettings />);

    expect(screen.queryByRole('button', { name: 'Remove account' })).not.toBeInTheDocument();
    const moreButtons = screen.getAllByRole('button', { name: 'More' });
    expect(moreButtons).toHaveLength(3);

    // acc-2 sits in the pool and is not the active account: both entries.
    fireEvent.click(moreButtons[1]);
    expect(screen.getByRole('menuitem', { name: 'Remove account' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /Remove from pool/ })).toBeInTheDocument();
  });

  it('offers no removal of the account in use, and shows its label before the menu', () => {
    render(<AccountSettings />);

    fireEvent.click(screen.getAllByRole('button', { name: 'More' })[0]);
    expect(screen.queryByRole('menuitem', { name: 'Remove account' })).not.toBeInTheDocument();
    expect(screen.getByText('In use')).toBeInTheDocument();
  });

  // The pin button lives in the menu, so the row has to say which account the project is pinned to.
  it('labels the account this project is pinned to', () => {
    state.pinnedId = 'acc-2';
    render(<AccountSettings />);

    expect(screen.getAllByText('This project')).toHaveLength(1);
  });

  it('asks before removing, and removes only on a yes', async () => {
    render(<AccountSettings />);

    fireEvent.click(screen.getAllByRole('button', { name: 'More' })[1]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove account' }));
    expect(screen.getByText('Remove this account?')).toBeInTheDocument();
    expect(mockRemove).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByText('Remove this account?')).not.toBeInTheDocument());
    expect(mockRemove).not.toHaveBeenCalled();

    fireEvent.click(screen.getAllByRole('button', { name: 'More' })[1]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove account' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove account' }));
    await waitFor(() => expect(mockRemove).toHaveBeenCalledWith('acc-2'));
  });

  it('says zero rather than nothing when no pool has been made', () => {
    state.poolsOverride = [];
    render(<AccountSettings />);

    expect(screen.getByText('0 pools')).toBeInTheDocument();
  });

  it('drops the question mark while the banner is showing the same words', () => {
    state.poolsOverride = [];
    render(<AccountSettings />);

    expect(screen.getByText('Keep going when an account hits its limit')).toBeInTheDocument();
    expect(screen.queryByTestId('account-pool-help')).not.toBeInTheDocument();
  });
});
