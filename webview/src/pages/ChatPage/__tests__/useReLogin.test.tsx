import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { useReLogin } from '../useReLogin';

const navigateToLogin = vi.fn();
let accounts: { selected: string | null; entries: { name: string; kind: string }[] } = { selected: null, entries: [] };

vi.mock('@/contexts', () => ({ useAuthContext: () => ({ refetch: vi.fn() }) }));
vi.mock('@/hooks', () => ({ useNavigateToLogin: () => navigateToLogin }));
vi.mock('@/hooks/queries/useProjectAccount', () => ({ useProjectAccount: () => ({ accounts }) }));
vi.mock('../SessionHeader/AccountSwitcher/ProjectAccountDialog', () => ({
  ProjectAccountDialog: ({ name }: { name: string }) => <div>sign-in:{name}</div>,
}));

function Probe() {
  const { reLogin, dialog } = useReLogin();
  return (
    <>
      <button onClick={reLogin}>again</button>
      {dialog}
    </>
  );
}

const press = () => {
  render(<Probe />);
  fireEvent.click(screen.getByText('again'));
};

describe('useReLogin', () => {
  beforeEach(() => navigateToLogin.mockClear());

  it("signs in the project's own subscription account", () => {
    accounts = { selected: 'a@x.com', entries: [{ name: 'a@x.com', kind: 'subscription' }] };
    press();
    expect(screen.getByText('sign-in:a@x.com')).toBeInTheDocument();
    expect(navigateToLogin).not.toHaveBeenCalled();
  });

  it.each([
    ['a project with no account of its own', { selected: null, entries: [] }],
    ['a project on an API key', { selected: 'Billing', entries: [{ name: 'billing', kind: 'api_key' }] }],
  ])('goes to the login page for %s', (_label, state) => {
    accounts = state;
    press();
    expect(navigateToLogin).toHaveBeenCalledOnce();
    expect(screen.queryByText(/^sign-in:/)).toBeNull();
  });
});
