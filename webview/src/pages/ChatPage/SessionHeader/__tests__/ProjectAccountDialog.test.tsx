import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

const { mockRequest, mockSendRaw, mockRefetch, mockOpenUrl, mockToast, handlers } = vi.hoisted(() => ({
  mockRequest: vi.fn(),
  mockSendRaw: vi.fn(),
  mockRefetch: vi.fn(),
  mockOpenUrl: vi.fn(),
  mockToast: vi.fn(),
  handlers: {} as Record<string, (message: { payload: Record<string, unknown> }) => void>,
}));
let isConnected = true;

vi.mock('@/api/bridge/Bridge', () => ({
  getBridge: () => ({
    request: mockRequest,
    sendRaw: mockSendRaw,
    subscribe: (type: string, handler: (message: { payload: Record<string, unknown> }) => void) => {
      handlers[type] = handler;
      return () => {
        delete handlers[type];
      };
    },
  }),
  LOGIN_REQUEST_TIMEOUT_MS: 300_000,
}));
vi.mock('@/adapters', () => ({ getAdapter: () => ({ openUrl: mockOpenUrl }) }));
vi.mock('@/contexts/WorkingDirContext', () => ({ useWorkingDir: () => ({ workingDirectory: '/work/a' }) }));
vi.mock('@/contexts/BridgeContext', () => ({ useBridgeContext: () => ({ isConnected }) }));
vi.mock('@/hooks/queries/useAccountQuery', () => ({ useAccountQuery: () => ({ refetch: mockRefetch }) }));
vi.mock('react-hot-toast', () => ({ default: { success: mockToast, error: vi.fn() } }));

import { ProjectAccountDialog } from '../AccountSwitcher/ProjectAccountDialog';

const account = { id: 'acc-1', emailAddress: 'alex@home.example', displayName: 'Alex Morgan' };
const pending = () => new Promise(() => undefined);
const emit = (type: string, payload: Record<string, unknown>) => act(() => handlers[type]?.({ payload }));

async function startSignIn() {
  render(<ProjectAccountDialog account={account} onClose={vi.fn()} />);
  fireEvent.click(screen.getByText('Sign in'));
  await screen.findByText('Waiting for you to sign in');
}

describe('ProjectAccountDialog (#766)', () => {
  beforeEach(() => {
    mockRequest.mockReset();
    mockSendRaw.mockReset();
    mockRefetch.mockReset();
    mockOpenUrl.mockReset();
    mockToast.mockReset();
    for (const k of Object.keys(handlers)) delete handlers[k];
    isConnected = true;
  });

  describe('the first modal', () => {
    it('names the account in a box under a short title, then asks for the sign-in in two paragraphs and one button', () => {
      render(<ProjectAccountDialog account={account} onClose={vi.fn()} />);
      expect(screen.getByRole('heading')).toHaveTextContent('Use only for this project');
      expect(screen.getByRole('heading')).not.toHaveTextContent('alex@home.example');
      expect(screen.getByText('alex@home.example')).toBeInTheDocument();
      expect(screen.getByText('Alex Morgan')).toBeInTheDocument();
      expect(screen.getByText('Authentication is needed to check the account. Sign in as this account.')).toBeInTheDocument();
      const small = screen.getByText('If you sign in as another account, it is refused and nothing changes.');
      expect(small.className).toContain('text-xs');
      expect(small.className).toContain('font-normal');
      expect(screen.getByText('Sign in')).toBeInTheDocument();
    });

    it('asks for the account chosen in the list and for the open project, and shows the wait in place of the button', async () => {
      mockRequest.mockReturnValue(pending());
      await startSignIn();
      expect(mockRequest).toHaveBeenCalledWith(
        'CREATE_PROJECT_ACCOUNT',
        { workingDir: '/work/a', accountId: 'acc-1' },
        expect.anything(),
      );
      expect(screen.queryByText('Sign in')).toBeNull();
    });

    it('shows the button that opens the sign-in page only once its address has arrived, and opens that address', async () => {
      mockRequest.mockReturnValue(pending());
      await startSignIn();
      expect(screen.queryByText('Open sign-in page')).toBeNull();
      emit('LOGIN_URL_AVAILABLE', { url: 'https://claude.com/cai/oauth/authorize?x=1' });
      fireEvent.click(await screen.findByText('Open sign-in page'));
      expect(mockOpenUrl).toHaveBeenCalledWith('https://claude.com/cai/oauth/authorize?x=1');
    });

    it('keeps the code from the browser one link away', async () => {
      mockRequest.mockReturnValue(pending());
      await startSignIn();
      fireEvent.click(screen.getByText('Received a code in your browser? Enter it'));
      expect(screen.getByPlaceholderText(/code/i)).toBeInTheDocument();
    });

    it('refuses a browser that signed in as another account, in red, and offers the button again', async () => {
      mockRequest.mockResolvedValue({ status: 'error', error: 'ACCOUNT_MISMATCH', signedInAs: 'other@x.com' });
      render(<ProjectAccountDialog account={account} onClose={vi.fn()} />);
      fireEvent.click(screen.getByText('Sign in'));
      const message = await screen.findByText(/The browser signed in as other@x\.com, not alex@home\.example\./);
      expect(message.className).toContain('text-state-error-fg');
      expect(screen.getByText('Sign in')).toBeInTheDocument();
    });

    it('stops waiting and offers the button again when the connection drops under a pending sign-in', async () => {
      mockRequest.mockReturnValue(pending());
      const { rerender } = render(<ProjectAccountDialog account={account} onClose={vi.fn()} />);
      fireEvent.click(screen.getByText('Sign in'));
      await screen.findByText('Waiting for you to sign in');
      isConnected = false;
      rerender(<ProjectAccountDialog account={account} onClose={vi.fn()} />);
      await waitFor(() => expect(screen.getByText('The connection was lost. Try again.')).toBeInTheDocument());
      expect(screen.queryByText('Waiting for you to sign in')).toBeNull();
      expect(screen.getByText('Sign in')).toBeInTheDocument();
    });

    describe('the wait is limited', () => {
      afterEach(() => {
        vi.useRealTimers();
      });

      it('counts down the time left while waiting, in minutes and seconds', async () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
        mockRequest.mockReturnValue(pending());
        await startSignIn();
        expect(screen.getByText('Time left 5:00')).toBeInTheDocument();
        act(() => {
          vi.advanceTimersByTime(61_000);
        });
        expect(screen.getByText('Time left 3:59')).toBeInTheDocument();
      });

      it('says the sign-in took too long, drops it at the backend and offers the button again when the wait runs out', async () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
        let giveUp: (reason: Error) => void = () => undefined;
        mockRequest.mockReturnValue(new Promise((_resolve, reject) => (giveUp = reject)));
        await startSignIn();
        act(() => {
          vi.advanceTimersByTime(300_000);
        });
        await act(async () => giveUp(new Error('Request r1 (CREATE_PROJECT_ACCOUNT) timed out')));
        expect(
          await screen.findByText('The sign-in took too long and was stopped. Press Sign in to try again.'),
        ).toBeInTheDocument();
        expect(screen.queryByText(/timed out/)).toBeNull();
        expect(mockSendRaw).toHaveBeenCalledWith(expect.objectContaining({ type: 'CANCEL_PROJECT_ACCOUNT' }));
        expect(screen.queryByText(/Time left/)).toBeNull();
        expect(screen.getByText('Sign in')).toBeInTheDocument();
      });
    });

    it('tells the backend to drop a sign-in that is still waiting when the dialog is closed', async () => {
      mockRequest.mockReturnValue(pending());
      const onClose = vi.fn();
      render(<ProjectAccountDialog account={account} onClose={onClose} />);
      fireEvent.click(screen.getByText('Sign in'));
      await screen.findByText('Waiting for you to sign in');
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(mockSendRaw).toHaveBeenCalledWith(expect.objectContaining({ type: 'CANCEL_PROJECT_ACCOUNT' }));
      expect(onClose).toHaveBeenCalled();
    });
  });

  describe('the second modal', () => {
    async function reachSecondModal() {
      mockRequest.mockReturnValue(pending());
      await startSignIn();
      emit('PROJECT_ACCOUNT_STEP', { step: 'approve' });
      await screen.findByText('Account checked. Permission is needed.');
    }

    it('takes the first modal\'s place when the account was checked, with a title, a question and a button', async () => {
      await reachSecondModal();
      expect(screen.getByText("Approve this project's automatic use of the account?")).toBeInTheDocument();
      expect(screen.getByText('Approve on claude.ai')).toBeInTheDocument();
      expect(screen.queryByText('Waiting for you to sign in')).toBeNull();
      expect(screen.queryByText('Authentication is needed to check the account. Sign in as this account.')).toBeNull();
    });

    it('opens the permission page from the button once its address has arrived (the button is the way around)', async () => {
      await reachSecondModal();
      const button = screen.getByText('Approve on claude.ai').closest('button')!;
      expect(button).toBeDisabled();
      emit('LOGIN_URL_AVAILABLE', { url: 'https://claude.com/cai/oauth/authorize?scope=inference' });
      await waitFor(() => expect(button).not.toBeDisabled());
      fireEvent.click(button);
      expect(mockOpenUrl).toHaveBeenCalledWith('https://claude.com/cai/oauth/authorize?scope=inference');
    });

    it('keeps one field for a code or a token one link away', async () => {
      await reachSecondModal();
      expect(screen.queryByPlaceholderText('sk-ant-oat01-…')).toBeNull();
      fireEvent.click(screen.getByText('Received a code or token? Enter it'));
      expect(screen.getByPlaceholderText('sk-ant-oat01-…')).toBeInTheDocument();
    });

    it('sends what starts with sk-ant- as a token, and keeps the dialog waiting for the answer', async () => {
      await reachSecondModal();
      fireEvent.click(screen.getByText('Received a code or token? Enter it'));
      const token = 'sk-ant-oat01-' + 'a'.repeat(30);
      fireEvent.change(screen.getByPlaceholderText('sk-ant-oat01-…'), { target: { value: ` ${token} ` } });
      fireEvent.click(screen.getByText('Submit code'));
      expect(mockRequest).toHaveBeenLastCalledWith(
        'CREATE_PROJECT_ACCOUNT',
        { workingDir: '/work/a', accountId: 'acc-1', token },
        expect.anything(),
      );
      expect(mockSendRaw).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'SUBMIT_LOGIN_CODE' }));
    });

    it('sends anything else as the code from the browser, without line breaks or the terminal\'s prompt label', async () => {
      await reachSecondModal();
      fireEvent.click(screen.getByText('Received a code or token? Enter it'));
      fireEvent.change(screen.getByPlaceholderText('sk-ant-oat01-…'), {
        target: { value: 'AbC123xyz\n#st4te_-9Pastecodehereifprompted' },
      });
      fireEvent.click(screen.getByText('Submit code'));
      expect(mockSendRaw).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'SUBMIT_LOGIN_CODE', payload: { code: 'AbC123xyz#st4te_-9' } }),
      );
      expect(mockRequest).toHaveBeenCalledTimes(1);
    });

    it('is a token field from the start where the backend cannot start the terminal', async () => {
      mockRequest.mockResolvedValue({ status: 'error', error: 'PTY_UNAVAILABLE', verified: true });
      render(<ProjectAccountDialog account={account} onClose={vi.fn()} />);
      fireEvent.click(screen.getByText('Sign in'));
      expect(await screen.findByPlaceholderText('sk-ant-oat01-…')).toBeInTheDocument();
      expect(screen.getByText('Account checked. Permission is needed.')).toBeInTheDocument();
      expect(screen.getByText(/Run `claude setup-token` in a terminal once/)).toBeInTheDocument();
      expect(screen.queryByText('Approve on claude.ai')).toBeNull();
    });
  });

  describe('when it ends', () => {
    it('closes and says the account is now the project\'s default account', async () => {
      mockRequest.mockResolvedValue({ status: 'ok', projectAccount: { accountId: 'acc-1', createdAt: 1 } });
      mockRefetch.mockResolvedValue(undefined);
      const onClose = vi.fn();
      render(<ProjectAccountDialog account={account} onClose={onClose} />);
      fireEvent.click(screen.getByText('Sign in'));
      await waitFor(() => expect(onClose).toHaveBeenCalled());
      expect(mockRefetch).toHaveBeenCalled();
      expect(mockToast).toHaveBeenCalledWith("alex@home.example is now this project's default account");
    });
  });
});
