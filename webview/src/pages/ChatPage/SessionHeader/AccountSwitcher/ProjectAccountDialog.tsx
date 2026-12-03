import { useEffect, useRef, useState } from 'react';
import { ArrowTopRightOnSquareIcon, XMarkIcon } from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import { Portal } from '@/components/Portal';
import { getBridge, LOGIN_REQUEST_TIMEOUT_MS } from '@/api/bridge/Bridge';
import { getAdapter } from '@/adapters';
import { useWorkingDir } from '@/contexts/WorkingDirContext';
import { useBridgeContext } from '@/contexts/BridgeContext';
import { useAccountQuery } from '@/hooks/queries/useAccountQuery';
import { LoginCodeInput } from '@/pages/SwitchAccountPage/LoginCodeInput';
import { MessageType, type AccountListItem } from '@/shared';
import { useTranslation } from '@/i18n';
import { AccountAvatar } from './AccountAvatar';

interface Props {
  /** The saved account the project is being pinned to. */
  account: Pick<AccountListItem, 'id' | 'emailAddress' | 'displayName'>;
  onClose: () => void;
}

/**
 * `start`   the first modal: the account, and the button that begins the sign-in.
 * `verify`  the sign-in as that account is running (the backend reads back who the browser signed in as).
 * `approve` the second modal: the account was checked; the project's permission is asked for.
 * `manual`  the second modal where the backend cannot start the terminal that makes the permission:
 *           the person pastes a token made with `claude setup-token`.
 */
type Phase = 'start' | 'verify' | 'approve' | 'manual';

interface CreateResult {
  status: string;
  error?: string;
  /** For ACCOUNT_MISMATCH: the account the browser signed in as instead. */
  signedInAs?: string;
}

/**
 * Pins a saved account to the open project (#766), in two modals that take the same place.
 *
 * The first asks the person to sign in as the pressed account. The backend runs the sign-in and reads
 * back who the browser signed in as: another account than the one pressed is refused here, in red, and
 * nothing is pinned. When it is the right account the modal becomes the second, which asks for the
 * project's permission (`claude setup-token`) and keeps the sign-in page one button away. Both have a
 * way around the button for a computer that cannot complete it: a code from the browser for the first
 * (a backend on another computer), a token the person made themselves for the second.
 */
export function ProjectAccountDialog(props: Props) {
  const { account, onClose } = props;
  const { t } = useTranslation('chat');
  const { t: tLogin } = useTranslation('switchAccount');
  const { workingDirectory } = useWorkingDir();
  const { refetch } = useAccountQuery();
  const { isConnected } = useBridgeContext();
  const [phase, setPhase] = useState<Phase>('start');
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loginUrl, setLoginUrl] = useState<string | null>(null);
  const [showCode, setShowCode] = useState(false);
  const [showToken, setShowToken] = useState(false);
  const [entry, setEntry] = useState('');
  const [showEntry, setShowEntry] = useState(false);
  const [saving, setSaving] = useState(false);
  const closed = useRef(false);
  const waiting = useRef(false);
  // Set when the connection dropped under a sign-in that was waiting: its answer will never come.
  const abandoned = useRef(false);

  // When the wait began, so the dialog can show how long is left and tell a request that ran out of
  // time from one that failed (the one request spans both steps).
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const key = (suffix: string) => `sessionHeader.accountSwitcher.projectAccount.${suffix}`;
  const label = account.emailAddress || account.displayName || '';
  const inProgress = phase === 'verify' || phase === 'approve';

  useEffect(() => {
    if (!inProgress || startedAt === null) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [inProgress, startedAt]);

  const remainingSeconds =
    inProgress && startedAt !== null
      ? Math.max(0, Math.ceil((startedAt + LOGIN_REQUEST_TIMEOUT_MS - now) / 1000))
      : null;
  const remainingText =
    remainingSeconds === null
      ? null
      : `${Math.floor(remainingSeconds / 60)}:${String(remainingSeconds % 60).padStart(2, '0')}`;

  const finish = () => {
    closed.current = true;
    onClose();
  };

  const cancel = () => {
    // The sign-in the backend is waiting on would otherwise stay open, and finishing it later
    // would pin the project to an account the user had already walked away from.
    if (waiting.current) {
      getBridge().sendRaw({ type: MessageType.CANCEL_PROJECT_ACCOUNT, payload: {}, timestamp: Date.now() });
    }
    finish();
  };

  // A request in flight when the connection drops is not answered after it comes back (the backend
  // that was waiting is gone), so the dialog would wait out the whole timeout. Ending the wait here
  // lets the user press the button again.
  useEffect(() => {
    if (!inProgress || isConnected) return;
    abandoned.current = true;
    waiting.current = false;
    setLoginUrl(null);
    setShowCode(false);
    setError(t(key('dialog.connectionLost')));
    setPhase('start');
  }, [inProgress, isConnected]);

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
    if (code === 'ACCOUNT_MISMATCH') {
      return t(key('dialog.mismatch'), { signedIn: result?.signedInAs ?? '', account: label });
    }
    if (code === 'VERIFY_FAILED') return t(key('dialog.verifyFailed'));
    return code ?? t(key('dialog.failed'));
  };

  const start = async () => {
    if (!workingDirectory || phase !== 'start') return;
    setError(null);
    setLoginUrl(null);
    setShowCode(false);
    setPhase('verify');
    waiting.current = true;
    abandoned.current = false;
    const began = Date.now();
    setStartedAt(began);
    const unsubscribe = getBridge().subscribe(MessageType.LOGIN_URL_AVAILABLE, (message) => {
      const url = message.payload?.url as string | undefined;
      if (url) setLoginUrl(url);
    });
    // The second sign-in page has its own address, so the first one is dropped when the second step begins.
    const unsubscribeStep = getBridge().subscribe(MessageType.PROJECT_ACCOUNT_STEP, (message) => {
      if (message.payload?.step === 'approve') {
        setPhase('approve');
        setLoginUrl(null);
        setShowCode(false);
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
        setShowToken(true);
        setPhase('manual');
      } else {
        setError(messageFor(result));
        setPhase('start');
      }
    } catch (err) {
      if (closed.current || abandoned.current) return;
      if (Date.now() >= began + LOGIN_REQUEST_TIMEOUT_MS - 1000) {
        // The wait ran out. The backend would keep the sign-in open for minutes more, and finishing
        // it then would pin the project while this dialog says it did not work.
        getBridge().sendRaw({ type: MessageType.CANCEL_PROJECT_ACCOUNT, payload: {}, timestamp: Date.now() });
        setError(t(key('dialog.timedOut')));
      } else {
        setError(err instanceof Error ? err.message : t(key('dialog.failed')));
      }
      setPhase('start');
    } finally {
      waiting.current = false;
      unsubscribe();
      unsubscribeStep();
      setLoginUrl(null);
    }
  };

  const saveToken = async (value: string) => {
    if (!workingDirectory || value.trim() === '' || saving) return;
    setSaving(true);
    setError(null);
    try {
      const result = await getBridge().request<CreateResult>(
        MessageType.CREATE_PROJECT_ACCOUNT,
        { workingDir: workingDirectory, accountId: account.id, token: value },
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
    // A code copied from the sign-in page can carry line breaks and, when the selection reached the
    // terminal's own prompt, its "Paste code here if prompted" label.
    const cleaned = code.replace(/\s+/g, '').replace(/Pastecodehereifprompted.*$/i, '');
    getBridge().sendRaw({ type: MessageType.SUBMIT_LOGIN_CODE, payload: { code: cleaned }, timestamp: Date.now() });
  };

  // One field for both: what the browser showed after the approval, or a token the person made
  // themselves. A token always starts with `sk-ant-`; the browser's code never does.
  const submitEntry = () => {
    const value = entry.trim();
    if (value === '') return;
    if (value.startsWith('sk-ant-')) {
      void saveToken(value);
    } else {
      submitCode(value);
    }
  };

  const inputClass =
    'w-full px-3 py-2 rounded-lg bg-surface-base border border-border-default text-sm text-text-primary placeholder:text-text-tertiary focus:outline-none focus:border-border-strong';
  const primaryClass =
    'w-full py-2.5 rounded-lg bg-accent-claude hover:bg-accent-claude-hover disabled:opacity-50 disabled:cursor-default text-white font-semibold text-sm transition-colors flex items-center justify-center gap-1.5';
  const linkClass =
    'w-full text-xs text-text-link hover:underline text-center py-1 bg-transparent border-none cursor-pointer';

  const secondModal = phase === 'approve' || phase === 'manual';

  const codeEntry = showCode ? (
    <LoginCodeInput onSubmit={submitCode} />
  ) : (
    <button onClick={() => setShowCode(true)} className={linkClass}>
      {tLogin('urlModal.revealCode')}
    </button>
  );

  const tokenEntry = showToken ? (
    <div className="space-y-3">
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
      <button onClick={() => void saveToken(token)} disabled={token.trim() === '' || saving} className={primaryClass}>
        {t(key('dialog.saveToken'))}
      </button>
    </div>
  ) : null;

  const entryField = showEntry ? (
    <div className="space-y-3">
      <label className="block text-xs text-text-tertiary">
        {t(key('dialog.entryLabel'))}
        <input
          type="text"
          value={entry}
          onChange={(e) => setEntry(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submitEntry();
          }}
          placeholder="sk-ant-oat01-…"
          autoComplete="off"
          autoFocus
          className={`${inputClass} mt-1`}
        />
      </label>
      <button onClick={submitEntry} disabled={entry.trim() === '' || saving} className={primaryClass}>
        {tLogin('codeInput.submit')}
      </button>
    </div>
  ) : (
    <button onClick={() => setShowEntry(true)} className={linkClass}>
      {t(key('dialog.entryLink'))}
    </button>
  );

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
            <h2 className="text-md font-semibold text-text-primary">
              {secondModal ? t(key('dialog.approveTitle')) : t(key('pin'))}
            </h2>
            <button
              onClick={cancel}
              className="w-6 h-6 shrink-0 flex items-center justify-center rounded text-text-tertiary hover:text-text-secondary hover:bg-surface-hover transition-colors"
            >
              <XMarkIcon className="w-4 h-4" />
            </button>
          </div>

          <div className="px-4 py-4 space-y-3">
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

            {!secondModal && (
              <div className="space-y-1">
                <p className="text-sm font-normal text-text-primary leading-relaxed whitespace-pre-line">{t(key('dialog.verifyIntro1'))}</p>
                <p className="text-xs font-normal text-text-tertiary leading-relaxed whitespace-pre-line">{t(key('dialog.verifyIntro2'))}</p>
              </div>
            )}

            {phase === 'approve' && (
              <p className="text-sm font-normal text-text-primary leading-relaxed">{t(key('dialog.approveBody'))}</p>
            )}
            {phase === 'manual' && (
              <p className="text-sm font-normal text-text-primary leading-relaxed">{t(key('dialog.manualIntro'))}</p>
            )}

            {error && <p className="text-xs text-state-error-fg">{error}</p>}

            {remainingText !== null && (
              <p className="text-xs text-text-tertiary tabular-nums">{t(key('dialog.remaining'), { time: remainingText })}</p>
            )}

            {phase === 'start' && (
              <button onClick={() => void start()} disabled={!workingDirectory} className={primaryClass}>
                {t(key('dialog.start'))}
              </button>
            )}

            {phase === 'verify' && (
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-sm text-text-secondary">
                  <span className="w-4 h-4 border-2 border-border-strong border-t-text-primary rounded-full animate-spin block shrink-0" />
                  {t(key('dialog.waitingVerify'))}
                </div>
                {loginUrl !== null && (
                  <button onClick={() => void openLoginUrl()} className={primaryClass}>
                    {tLogin('urlModal.openButton')}
                    <ArrowTopRightOnSquareIcon className="w-3.5 h-3.5" />
                  </button>
                )}
                {codeEntry}
              </div>
            )}

            {phase === 'approve' && (
              <div className="space-y-3">
                <button onClick={() => void openLoginUrl()} disabled={loginUrl === null} className={primaryClass}>
                  {t(key('dialog.approveButton'))}
                  <ArrowTopRightOnSquareIcon className="w-3.5 h-3.5" />
                </button>
                {entryField}
              </div>
            )}

            {phase === 'manual' && tokenEntry}
          </div>
        </div>
      </div>
    </Portal>
  );
}
