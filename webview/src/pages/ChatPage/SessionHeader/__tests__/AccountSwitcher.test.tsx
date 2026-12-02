import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { AccountListItem } from '@/shared';
import { Route } from '@/router/routes';

const { mockSwitchTo, mockNavigate, mockOpenSettingsAt } = vi.hoisted(() => ({
  mockSwitchTo: vi.fn(),
  mockNavigate: vi.fn(),
  mockOpenSettingsAt: vi.fn(),
}));
const { mockRequest, mockRefetchAccount } = vi.hoisted(() => ({ mockRequest: vi.fn(), mockRefetchAccount: vi.fn() }));
let projectAccount: { name: string; createdAt: number } | null = null;
let loggedIn: boolean | null = true;
let accounts: AccountListItem[] = [];
let activeEmail: string | null = null;

vi.mock('@/contexts', () => ({ useAuthContext: () => ({ loggedIn, refetch: vi.fn() }) }));
vi.mock('@/hooks/queries/useAccountQuery', () => ({
  useAccountQuery: () => ({ data: { loggedIn: true, account: { loggedIn: true }, projectAccount }, refetch: mockRefetchAccount }),
}));
vi.mock('@/contexts/WorkingDirContext', () => ({ useWorkingDir: () => ({ workingDirectory: '/work/a' }) }));
vi.mock('@/api/bridge/Bridge', () => ({ getBridge: () => ({ request: mockRequest }) }));
vi.mock('../AccountSwitcher/ProjectAccountDialog', () => ({
  ProjectAccountDialog: () => <div>project-account-dialog</div>,
}));
vi.mock('@/router/useRouter', () => ({ useRouter: () => ({ navigate: mockNavigate }) }));
vi.mock('@/utils/openSettingsAt', () => ({ openSettingsAt: mockOpenSettingsAt }));
vi.mock('@/hooks/queries/useAccounts', () => ({
  useAccounts: () => ({
    accounts, activeEmail, isLoading: false, error: null, refetch: vi.fn(),
    save: vi.fn(), switchTo: mockSwitchTo, remove: vi.fn(),
  }),
}));

import { AccountSwitcher } from '../AccountSwitcher';

function acc(id: string, email: string, active: boolean, displayName: string | null = null): AccountListItem {
  return {
    id, emailAddress: email, displayName, organizationName: null,
    subscriptionType: 'team', authMethod: 'claudeai', createdAt: 1, updatedAt: 2,
    usageCached: null, usageCachedAt: 0, active,
  };
}

describe('AccountSwitcher', () => {
  beforeEach(() => {
    mockSwitchTo.mockReset();
    mockNavigate.mockReset();
    mockOpenSettingsAt.mockReset();
    mockRequest.mockReset();
    mockRefetchAccount.mockReset();
    projectAccount = null;
    loggedIn = true;
    activeEmail = 'bek@x.com';
    accounts = [acc('acc-1', 'bek@x.com', true, 'Bek'), acc('acc-2', 'io@x.com', false, 'IO')];
  });

  it('renders nothing when the user is not logged in', () => {
    loggedIn = false;
    const { container } = render(<AccountSwitcher />);
    expect(container.firstChild).toBeNull();
  });

  it('shows the active account initials on the avatar button', () => {
    render(<AccountSwitcher />);
    expect(screen.getByText('BE')).toBeInTheDocument();
  });

  it('opens the dropdown and lists saved accounts on click', () => {
    render(<AccountSwitcher />);
    fireEvent.click(screen.getByTitle('Accounts'));
    // 'IO' appears in both the avatar span and the label span; confirm at least one exists.
    expect(screen.getAllByText('IO').length).toBeGreaterThan(0);
    expect(screen.getByText('Add account')).toBeInTheDocument();
    expect(screen.getByText('Manage accounts')).toBeInTheDocument();
  });

  it('switches immediately when a non-active row is clicked', async () => {
    mockSwitchTo.mockResolvedValue(undefined);
    render(<AccountSwitcher />);
    fireEvent.click(screen.getByTitle('Accounts'));
    // 'IO' appears in both avatar and label; click the parent button of either.
    fireEvent.click(screen.getAllByText('IO')[0].closest('button')!);
    await waitFor(() => expect(mockSwitchTo).toHaveBeenCalledWith('acc-2'));
  });

  it('does not switch when the active row is clicked (disabled)', () => {
    render(<AccountSwitcher />);
    fireEvent.click(screen.getByTitle('Accounts'));
    // "Bek" is the active row → its button is disabled, click is a no-op.
    fireEvent.click(screen.getByText('Bek'));
    expect(mockSwitchTo).not.toHaveBeenCalled();
  });

  it('navigates to the login flow from "Add account"', () => {
    render(<AccountSwitcher />);
    fireEvent.click(screen.getByTitle('Accounts'));
    fireEvent.click(screen.getByText('Add account'));
    expect(mockNavigate).toHaveBeenCalled();
  });

  // #493: a bare navigate() dropped backgroundLocation, so Settings opened as a full
  // page and its close button landed on /sessions/new instead of the running session.
  it('opens Settings → Account through openSettingsAt, not a bare navigate', () => {
    render(<AccountSwitcher />);
    fireEvent.click(screen.getByTitle('Accounts'));
    fireEvent.click(screen.getByText('Manage accounts'));
    expect(mockOpenSettingsAt).toHaveBeenCalledWith(Route.SETTINGS_ACCOUNT);
    expect(mockNavigate).not.toHaveBeenCalled();
  });
  describe('a project with an account of its own (#766)', () => {
    it('offers to connect one, and opens the dialog from outside the menu', () => {
      render(<AccountSwitcher />);
      fireEvent.click(screen.getByTitle('Accounts'));
      fireEvent.click(screen.getByText('Connect an account for this project…'));
      // The menu closed itself, yet the dialog it asked for is still there.
      expect(screen.queryByText('Add account')).toBeNull();
      expect(screen.getByText('project-account-dialog')).toBeInTheDocument();
    });

    it('shows the project account on the button instead of the global login', () => {
      projectAccount = { name: 'Work', createdAt: 1 };
      render(<AccountSwitcher />);
      expect(screen.getByText('WO')).toBeInTheDocument();
      expect(screen.queryByText('BE')).toBeNull();
    });

    it('names the account, marks it as this project only, and does not let the saved list switch anything', () => {
      projectAccount = { name: 'Work', createdAt: 1 };
      render(<AccountSwitcher />);
      fireEvent.click(screen.getByTitle('Accounts'));
      expect(screen.getByText('Work')).toBeInTheDocument();
      expect(screen.getByText('This project only')).toBeInTheDocument();
      fireEvent.click(screen.getAllByText('IO')[0].closest('button')!);
      expect(mockSwitchTo).not.toHaveBeenCalled();
      expect(screen.getByText("Reconnect this project's account…")).toBeInTheDocument();
    });

    it('disconnects the account for this project and refreshes the account state', async () => {
      projectAccount = { name: 'Work', createdAt: 1 };
      mockRequest.mockResolvedValue({ status: 'ok' });
      render(<AccountSwitcher />);
      fireEvent.click(screen.getByTitle('Accounts'));
      fireEvent.click(screen.getByText("Disconnect this project's account"));
      await waitFor(() => expect(mockRequest).toHaveBeenCalledWith('DELETE_PROJECT_ACCOUNT', { workingDir: '/work/a' }));
      await waitFor(() => expect(mockRefetchAccount).toHaveBeenCalled());
    });
  });
});
