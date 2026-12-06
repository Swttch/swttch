import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { AccountListItem, ProjectAccounts } from '@/shared';
import { Route } from '@/router/routes';

const { mockSwitchTo, mockNavigate, mockOpenSettingsAt } = vi.hoisted(() => ({
  mockSwitchTo: vi.fn(),
  mockNavigate: vi.fn(),
  mockOpenSettingsAt: vi.fn(),
}));
const { mockSelect, mockRemove } = vi.hoisted(() => ({
  mockSelect: vi.fn(),
  mockRemove: vi.fn(),
}));
let project: ProjectAccounts = { entries: [], others: [], selected: null, apiKeys: [], globalApiKey: null, legacy: false };
let loggedIn: boolean | null = true;
let accounts: AccountListItem[] = [];
let activeEmail: string | null = null;

vi.mock('@/contexts', () => ({ useAuthContext: () => ({ loggedIn, refetch: vi.fn() }) }));
vi.mock('@/hooks/queries/useProjectAccount', () => ({
  useProjectAccount: () => ({
    accounts: project, workingDirectory: '/work/a', select: mockSelect, remove: mockRemove, saveApiKey: vi.fn(),
  }),
}));
vi.mock('../AccountSwitcher/ProjectAccountDialog', () => ({
  ProjectAccountDialog: ({ name }: { name: string }) => <div>sign-in:{name}</div>,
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
    mockSelect.mockReset();
    mockRemove.mockReset();
    project = { entries: [], others: [], selected: null, apiKeys: [], globalApiKey: null, legacy: false };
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
  describe("a project's own accounts (#766)", () => {
    const listed = (): ProjectAccounts => ({
      entries: [{ name: 'io@x.com', kind: 'subscription', ready: true }],
      others: [{ name: 'bek@x.com', kind: 'subscription', ready: false }],
      selected: 'io@x.com',
      apiKeys: [],
      globalApiKey: null,
      legacy: false,
    });

    it('keeps the menu while logged out, the way to the other accounts', () => {
      loggedIn = false;
      project = listed();
      render(<AccountSwitcher />);
      expect(screen.getByTitle('Accounts')).toBeInTheDocument();
    });

    it('signs in an account added from the global list, without switching the login', () => {
      render(<AccountSwitcher />);
      fireEvent.click(screen.getByTitle('Accounts'));
      fireEvent.click(screen.getAllByLabelText('Add to this project and use')[1]);
      expect(screen.getByText('sign-in:io@x.com')).toBeInTheDocument();
      expect(mockSwitchTo).not.toHaveBeenCalled();
    });

    it("lists the project's accounts and the others open below, never switching the global login", () => {
      project = listed();
      render(<AccountSwitcher />);
      expect(screen.getByText('IO')).toBeInTheDocument();
      fireEvent.click(screen.getByTitle('Accounts'));
      expect(screen.getByText('This project')).toBeInTheDocument();
      expect(screen.getByText('Other accounts')).toBeInTheDocument();
      expect(screen.getByText('bek@x.com')).toBeInTheDocument();
      fireEvent.click(screen.getByLabelText('Add to this project and use'));
      expect(screen.getByText('sign-in:bek@x.com')).toBeInTheDocument();
      expect(mockSwitchTo).not.toHaveBeenCalled();
    });

    it('takes an account out of the project', () => {
      project = listed();
      render(<AccountSwitcher />);
      fireEvent.click(screen.getByTitle('Accounts'));
      fireEvent.click(screen.getByLabelText('Remove from this project'));
      expect(mockRemove).toHaveBeenCalledWith('io@x.com');
    });

    it('lists an API key account like any other and switches to it the same way', async () => {
      mockSwitchTo.mockResolvedValue(undefined);
      accounts = [...accounts, { ...acc('acc-3', 'billing', false), authMethod: 'api_key', apiKey: true }];
      render(<AccountSwitcher />);
      fireEvent.click(screen.getByTitle('Accounts'));
      fireEvent.click(screen.getByText('billing'));
      await waitFor(() => expect(mockSwitchTo).toHaveBeenCalledWith('acc-3'));
    });
  });
});
