import { useEffect, useRef, useState } from 'react';
import { XMarkIcon } from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import { Portal } from '@/components/Portal';
import { getBridge, LOGIN_REQUEST_TIMEOUT_MS } from '@/api/bridge/Bridge';
import { getAdapter } from '@/adapters';
import { useWorkingDir } from '@/contexts/WorkingDirContext';
import { useBridgeContext } from '@/contexts/BridgeContext';
import { useAccountQuery } from '@/hooks/queries/useAccountQuery';
import { LoginUrlModal } from '@/pages/SwitchAccountPage/LoginUrlModal';
import { MessageType, type AccountListItem } from '@/shared';
import { AccountAvatar } from './AccountAvatar';
import { useTranslation } from '@/i18n';

interface Props {
  /** The saved account the project is being pinned to. */
  account: Pick<AccountListItem, 'id' | 'emailAddress' | 'displayName'>;
  onClose: () => void;
}

type Phase = 'form' | 'waiting' | 'manual';

interface CreateResult {
  status: string;
  error?: string;
  /** For ACCOUNT_MISMATCH: the account the browser signed in as instead. */
  signedInAs?: string;
  /** For PTY_UNAVAILABLE: the browser sign-in had already been checked. */
  verified?: boolean;
}

/**
 * Pins a saved account to the open project (#766).
 *
 * The account is already chosen (the row whose pin was pressed), so the one thing left is the
 * proof that the project may use it: the user approves once more in the browser, and the backend
 * receives the long-lived token itself, so no terminal is needed. The dialog names the account in
 * its title, because the token does not tell the app whose it is, so the browser has to be signed
 * in as the right one by the person approving.
 *
 * Where the backend cannot start the terminal that sign-in screen needs (Windows can refuse the
 * add-on), the dialog turns into a field for a token made with `claude setup-token`.
 */
export function ProjectAccountDialog(props: Props) {
  const { account, onClose } = props;
  const { t } = useTranslation('chat');
  const { workingDirectory } = useWorkingDir();
  const { refetch } = useAccountQuery();
  const { isConnected } = useBridgeContext();
  const [phase, setPhase] = useState<Phase>('form');
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loginUrl, setLoginUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Which of the two browser steps the backend is on: the sign-in as the chosen account, then the approval.
  const [step, setStep] = useState<'verify' | 'approve'>('verify');
  const [verified, setVerified] = useState(false);
  const closed = useRef(false);
  const waiting = useRef(false);
  // Set when the connection dropped under a sign-in that was waiting: its answer will never come.
  const abandoned = useRef(false);

  const key = (suffix: string) => `sessionHeader.accountSwitcher.projectAccount.${suffix}`;
  const label = account.emailAddress || account.displayName || '';

  const finish = () => {
    closed.current = true;
    onClose();
  };

  const cancel = () => {
    // The sign-in the backend is waiting on would otherwise stay open, and approving it later
    // would pin the project to an account the user had already walked away from.
    if (waiting.current) {
      getBridge().sendRaw({ type: MessageType.CANCEL_PROJECT_ACCOUNT, payload: {}, timestamp: Date.now() });
    }
    finish();
  };

  // A request in flight when the connection drops is not answered after it comes back (the backend
  // that was waiting for the approval is gone), so the dialog would wait out the whole timeout.
  // Ending the wait here lets the user press the button again.
  useEffect(() => {
    if (phase !== 'waiting' || isConnected) return;
    abandoned.current = true;
    waiting.current = false;
    setLoginUrl(null);
    setError(t(key('dialog.connectionLost')));
    setPhase('form');
  }, [phase, isConnected]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        cancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const succeeded = async () => {
    await refetch();
    toast.success(t(key('connected'), { name: label }));
    finish();
  };

  const messageFor = (result: CreateResult | undefined): string => {
    const code = result?.error;
    if (code === 'UNKNOWN_ACCOUNT') return t(key('dialog.unknownAccount'));
    if (code === 'INVALID_TOKEN') return t(key('dialog.invalidToken'));
    if (code === 'ACCOUNT_MISMATCH') return t(key('dialog.mismatch'), { signedIn: result?.signedInAs ?? '', account: label });
    if (code === 'VERIFY_FAILED') return t(key('dialog.verifyFailed'));
    return code ?? t(key('dialog.failed'));
  };

  const start = async () => {
    if (!workingDirectory || phase === 'waiting') return;
    setError(null);
    setLoginUrl(null);
    setPhase('waiting');
    setStep('verify');
    setVerified(false);
    waiting.current = true;
    abandoned.current = false;
    const unsubscribe = getBridge().subscribe(MessageType.LOGIN_URL_AVAILABLE, (message) => {
      const url = message.payload?.url as string | undefined;
      if (url) setLoginUrl(url);
    });
    // The second step has its own sign-in address, so the first one is dropped when it starts.
    const unsubscribeStep = getBridge().subscribe(MessageType.PROJECT_ACCOUNT_STEP, (message) => {
      const next = message.payload?.step;
      if (next === 'verify' || next === 'approve') {
        setStep(next);
        setLoginUrl(null);
      }
    });
    try {
      const result = await getBridge().request<CreateResult>(
        MessageType.CREATE_PROJECT_ACCOUNT,
        { workingDir: workingDirectory, accountId: account.id },
        { timeout: LOGIN_REQUEST_TIMEOUT_MS },
      );
      if (closed.current || abandoned.current) return;
      if (result?.status === 'ok') {
        await succeeded();
      } else if (result?.error === 'PTY_UNAVAILABLE') {
        setVerified(result.verified === true);
        setPhase('manual');
      } else {
        setError(messageFor(result));
        setPhase('form');
      }
    } catch (err) {
      if (closed.current || abandoned.current) return;
      setError(err instanceof Error ? err.message : t(key('dialog.failed')));
      setPhase('form');
    } finally {
      waiting.current = false;
      unsubscribe();
      unsubscribeStep();
      setLoginUrl(null);
    }
  };

  const saveToken = async () => {
    if (!workingDirectory || token.trim() === '' || saving) return;
    setSaving(true);
    setError(null);
    try {
      const result = await getBridge().request<CreateResult>(
        MessageType.CREATE_PROJECT_ACCOUNT,
        { workingDir: workingDirectory, accountId: account.id, token },
        { timeout: LOGIN_REQUEST_TIMEOUT_MS },
      );
      if (result?.status === 'ok') {
        await succeeded();
      } else {
        setError(messageFor(result));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t(key('dialog.failed')));
    } finally {
      setSaving(false);
    }
  };

  const openLoginUrl = async () => {
    if (loginUrl === null) return;
    try {
      await getAdapter().openUrl(loginUrl);
    } catch (err) {
      console.error('[ProjectAccount] Failed to open login URL:', err);
    }
  };

  const submitCode = (code: string) => {
    getBridge().sendRaw({ type: MessageType.SUBMIT_LOGIN_CODE, payload: { code }, timestamp: Date.now() });
  };

  const inputClass =
    'w-full px-3 py-2 rounded-lg bg-surface-base border border-border-default text-sm text-text-primary placeholder:text-text-tertiary focus:outline-none focus:border-border-strong';
  const primaryClass =
    'w-full py-2.5 rounded-lg bg-accent-claude hover:bg-accent-claude-hover disabled:opacity-50 disabled:cursor-default text-white font-semibold text-sm transition-colors';

  return (
    <Portal>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-overlay-scrim"
        onClick={(e) => {
          if (e.target === e.currentTarget) cancel();
        }}
      >
        <div className="w-full max-w-sm bg-surface-raised border border-border-default rounded-xl shadow-2xl overflow-hidden">
          <div className="flex items-start justify-between gap-2 px-4 pt-4">
            <h2 className="text-md font-semibold text-text-primary">{t(key('pin'))}</h2>
            <button
              onClick={cancel}
              className="w-6 h-6 shrink-0 flex items-center justify-center rounded text-text-tertiary hover:text-text-secondary hover:bg-surface-hover transition-colors"
            >
              <XMarkIcon className="w-4 h-4" />
            </button>
          </div>

          <div className="px-4 py-4 space-y-3">
            {/* The account being pinned, under the title and not in it: an address is long and breaks a title in two. */}
            <div className="flex items-center gap-2.5 rounded-lg border border-border-default bg-surface-base px-3 py-2">
              <AccountAvatar account={account} className="w-7 h-7 text-[0.6923rem] shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="block text-sm text-text-primary truncate leading-tight">
                  {account.displayName ?? account.emailAddress}
                </span>
                {account.displayName && (
                  <span className="block text-xs text-text-tertiary truncate leading-tight">{account.emailAddress}</span>
                )}
              </span>
            </div>

            <p className="text-sm text-text-secondary leading-relaxed">
              {phase === 'manual' ? t(key('dialog.manualIntro')) : t(key('dialog.intro'))}
            </p>

            {phase === 'manual' && verified && (
              <p className="text-xs text-state-success-fg">{t(key('dialog.verified'), { account: label })}</p>
            )}

            {phase === 'manual' && (
              <label className="block text-xs text-text-tertiary">
                {t(key('dialog.tokenLabel'))}
                <input
                  type="password"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="sk-ant-oat01-…"
                  autoComplete="off"
                  className={`${inputClass} mt-1`}
                />
              </label>
            )}

            {error && <p className="text-xs text-state-error-fg">{error}</p>}

            {phase === 'form' && (
              <button onClick={() => void start()} disabled={!workingDirectory} className={primaryClass}>
                {t(key('dialog.start'))}
              </button>
            )}

            {phase === 'waiting' && (
              <div className="flex items-center gap-2 text-sm text-text-secondary">
                <span className="w-4 h-4 border-2 border-border-strong border-t-text-primary rounded-full animate-spin block shrink-0" />
                {t(key(step === 'verify' ? 'dialog.waitingVerify' : 'dialog.waitingApprove'), { account: label })}
              </div>
            )}

            {phase === 'manual' && (
              <button
                onClick={() => void saveToken()}
                disabled={token.trim() === '' || saving}
                className={primaryClass}
              >
                {t(key('dialog.saveToken'))}
              </button>
            )}
          </div>
        </div>
      </div>

      {phase === 'waiting' && loginUrl !== null && (
        <LoginUrlModal onOpenUrl={() => void openLoginUrl()} onSubmitCode={submitCode} onClose={cancel} />
      )}
    </Portal>
  );
}
