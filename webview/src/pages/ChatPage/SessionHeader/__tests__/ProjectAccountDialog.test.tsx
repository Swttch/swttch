import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const { mockRequest, mockSendRaw, mockRefetch } = vi.hoisted(() => ({
  mockRequest: vi.fn(),
  mockSendRaw: vi.fn(),
  mockRefetch: vi.fn(),
}));
let isConnected = true;

vi.mock('@/api/bridge/Bridge', () => ({
  getBridge: () => ({ request: mockRequest, sendRaw: mockSendRaw, subscribe: () => () => undefined }),
  LOGIN_REQUEST_TIMEOUT_MS: 300_000,
}));
vi.mock('@/adapters', () => ({ getAdapter: () => ({ openUrl: vi.fn() }) }));
vi.mock('@/contexts/WorkingDirContext', () => ({ useWorkingDir: () => ({ workingDirectory: '/work/a' }) }));
vi.mock('@/contexts/BridgeContext', () => ({ useBridgeContext: () => ({ isConnected }) }));
vi.mock('@/hooks/queries/useAccountQuery', () => ({ useAccountQuery: () => ({ refetch: mockRefetch }) }));
vi.mock('@/pages/SwitchAccountPage/LoginUrlModal', () => ({ LoginUrlModal: () => null }));
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }));

import { ProjectAccountDialog } from '../AccountSwitcher/ProjectAccountDialog';

const account = { id: 'acc-1', emailAddress: 'alex@home.example', displayName: 'Alex Morgan' };

describe('ProjectAccountDialog (#766)', () => {
  beforeEach(() => {
    mockRequest.mockReset();
    mockSendRaw.mockReset();
    mockRefetch.mockReset();
    isConnected = true;
  });

  it('names the account in a box under a short title, not in the title', () => {
    render(<ProjectAccountDialog account={account} onClose={vi.fn()} />);
    expect(screen.getByRole('heading')).toHaveTextContent('Use only for this project');
    expect(screen.getByRole('heading')).not.toHaveTextContent('alex@home.example');
    expect(screen.getByText('alex@home.example')).toBeInTheDocument();
    expect(screen.getByText('Alex Morgan')).toBeInTheDocument();
  });

  it('asks for the account chosen in the list and for the open project', async () => {
    mockRequest.mockReturnValue(new Promise(() => undefined));
    render(<ProjectAccountDialog account={account} onClose={vi.fn()} />);
    fireEvent.click(screen.getByText('Continue in the browser'));
    expect(mockRequest).toHaveBeenCalledWith(
      'CREATE_PROJECT_ACCOUNT',
      { workingDir: '/work/a', accountId: 'acc-1' },
      expect.anything(),
    );
    expect(await screen.findByText('Sign in as alex@home.example in the browser…')).toBeInTheDocument();
  });

  it('refuses a browser that signed in as another account, and says which', async () => {
    mockRequest.mockResolvedValue({ status: 'error', error: 'ACCOUNT_MISMATCH', signedInAs: 'other@x.com' });
    render(<ProjectAccountDialog account={account} onClose={vi.fn()} />);
    fireEvent.click(screen.getByText('Continue in the browser'));
    expect(
      await screen.findByText(/The browser signed in as other@x\.com, not alex@home\.example\./),
    ).toBeInTheDocument();
    // Back at the start, nothing pinned: the button is there to try again.
    expect(screen.getByText('Continue in the browser')).toBeInTheDocument();
  });

  it('says the sign-in was checked when only the terminal is missing', async () => {
    mockRequest.mockResolvedValue({ status: 'error', error: 'PTY_UNAVAILABLE', verified: true });
    render(<ProjectAccountDialog account={account} onClose={vi.fn()} />);
    fireEvent.click(screen.getByText('Continue in the browser'));
    expect(await screen.findByText('Signed in as alex@home.example.')).toBeInTheDocument();
  });

  it('turns into a token field when the backend cannot start a terminal', async () => {
    mockRequest.mockResolvedValue({ status: 'error', error: 'PTY_UNAVAILABLE' });
    render(<ProjectAccountDialog account={account} onClose={vi.fn()} />);
    fireEvent.click(screen.getByText('Continue in the browser'));
    expect(await screen.findByPlaceholderText('sk-ant-oat01-…')).toBeInTheDocument();
  });

  it('stops waiting and offers the button again when the connection drops under a pending sign-in', async () => {
    // The backend that was waiting is gone after a reconnect and never answers.
    mockRequest.mockReturnValue(new Promise(() => undefined));
    const { rerender } = render(<ProjectAccountDialog account={account} onClose={vi.fn()} />);
    fireEvent.click(screen.getByText('Continue in the browser'));
    await screen.findByText('Sign in as alex@home.example in the browser…');

    isConnected = false;
    rerender(<ProjectAccountDialog account={account} onClose={vi.fn()} />);

    await waitFor(() => expect(screen.getByText('The connection was lost. Try again.')).toBeInTheDocument());
    expect(screen.queryByText('Sign in as alex@home.example in the browser…')).toBeNull();
    expect(screen.getByText('Continue in the browser')).toBeInTheDocument();
  });

  it('tells the backend to drop a sign-in that is still waiting when the dialog is closed', async () => {
    mockRequest.mockReturnValue(new Promise(() => undefined));
    const onClose = vi.fn();
    render(<ProjectAccountDialog account={account} onClose={onClose} />);
    fireEvent.click(screen.getByText('Continue in the browser'));
    await screen.findByText('Sign in as alex@home.example in the browser…');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(mockSendRaw).toHaveBeenCalledWith(expect.objectContaining({ type: 'CANCEL_PROJECT_ACCOUNT' }));
    expect(onClose).toHaveBeenCalled();
  });
});
