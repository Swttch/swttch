import { useEffect, useRef, useState } from 'react';
import { ArrowTopRightOnSquareIcon, XMarkIcon } from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import { Portal } from '@/components/Portal';
import { getBridge, LOGIN_REQUEST_TIMEOUT_MS } from '@/api/bridge/Bridge';
import { getAdapter } from '@/adapters';
import { useWorkingDir } from '@/contexts/WorkingDirContext';
import { useBridgeContext } from '@/contexts/BridgeContext';
import { LoginCodeInput } from '@/pages/SwitchAccountPage/LoginCodeInput';
import { MessageType } from '@/shared';
import { useTranslation } from '@/i18n';

interface Props {
  /** The account (email) to sign in. */
  name: string;
  onClose: () => void;
}

interface LoginResult {
  status: string;
  error?: string;
  signedInAs?: string;
}

/**
 * Signs one account in once (#766). Its login is kept in a folder of its own that every project
 * listing the account shares, and the global login stays as it was.
 */
export function ProjectAccountDialog({ name, onClose }: Props) {
  const { t } = useTranslation('chat');
  const { t: tLogin } = useTranslation('switchAccount');
  const { workingDirectory } = useWorkingDir();
  const { isConnected } = useBridgeContext();
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loginUrl, setLoginUrl] = useState<string | null>(null);
  const [showCode, setShowCode] = useState(false);
  const inFlight = useRef(false);
  const closed = useRef(false);
  const key = (suffix: string) => `sessionHeader.accountSwitcher.projectAccount.${suffix}`;

  const send = (type: MessageType, payload: Record<string, unknown>) =>
    getBridge().sendRaw({ type, payload, timestamp: Date.now() });

  const cancel = () => {
    // A sign-in left open would still change the project after the user walked away.
    if (inFlight.current) send(MessageType.CANCEL_PROJECT_ACCOUNT, {});
    closed.current = true;
    onClose();
  };

  // A request in flight when the connection drops is never answered.
  useEffect(() => {
    if (!waiting || isConnected) return;
    inFlight.current = false;
    setWaiting(false);
    setError(t(key('dialog.connectionLost')));
  }, [waiting, isConnected]);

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

  const start = async () => {
    if (!workingDirectory || waiting) return;
    setError(null);
    setLoginUrl(null);
    setShowCode(false);
    setWaiting(true);
    inFlight.current = true;
    const unsubscribe = getBridge().subscribe(MessageType.LOGIN_URL_AVAILABLE, (message) => {
      const url = message.payload?.url as string | undefined;
      if (url) setLoginUrl(url);
    });
    try {
      const result = await getBridge().request<LoginResult>(
        MessageType.LOGIN_PROJECT_ACCOUNT,
        { workingDir: workingDirectory, name },
        { timeout: LOGIN_REQUEST_TIMEOUT_MS },
      );
      if (closed.current) return;
      if (result?.status === 'ok') {
        toast.success(t(key('connected'), { name }));
        closed.current = true;
        onClose();
        return;
      }
      setError(
        result?.error === 'ACCOUNT_MISMATCH'
          ? t(key('dialog.mismatch'), { signedIn: result.signedInAs ?? '?', account: name })
          : (result?.error ?? t(key('dialog.failed'))),
      );
    } catch (err) {
      if (closed.current) return;
      send(MessageType.CANCEL_PROJECT_ACCOUNT, {});
      setError(err instanceof Error ? err.message : t(key('dialog.failed')));
    } finally {
      inFlight.current = false;
      unsubscribe();
      setWaiting(false);
    }
  };

  const submitCode = (code: string) => {
    const cleaned = code.replace(/\s+/g, '').replace(/Pastecodehereifprompted.*$/i, '');
    send(MessageType.SUBMIT_LOGIN_CODE, { code: cleaned });
  };

  const primaryClass =
    'w-full py-2.5 rounded-lg bg-accent-claude hover:bg-accent-claude-hover disabled:opacity-50 disabled:cursor-default text-white font-semibold text-sm transition-colors flex items-center justify-center gap-1.5';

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
            <h2 className="min-w-0 text-md font-semibold text-text-primary break-all">{name}</h2>
            <button
              onClick={cancel}
              className="w-6 h-6 shrink-0 flex items-center justify-center rounded text-text-tertiary hover:text-text-secondary hover:bg-surface-hover transition-colors"
            >
              <XMarkIcon className="w-4 h-4" />
            </button>
          </div>

          <div className="px-4 py-4 space-y-3">
            <p className="text-sm font-normal text-text-primary leading-relaxed">{t(key('dialog.intro'))}</p>
            {error && <p className="text-xs text-state-error-fg">{error}</p>}

            {!waiting ? (
              <button onClick={() => void start()} className={primaryClass}>
                {t(key('dialog.start'))}
              </button>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-sm text-text-secondary">
                  <span className="w-4 h-4 border-2 border-border-strong border-t-text-primary rounded-full animate-spin block shrink-0" />
                  {t(key('dialog.waiting'))}
                </div>
                {loginUrl !== null && (
                  <button onClick={() => void getAdapter().openUrl(loginUrl)} className={primaryClass}>
                    {tLogin('urlModal.openButton')}
                    <ArrowTopRightOnSquareIcon className="w-3.5 h-3.5" />
                  </button>
                )}
                {showCode ? (
                  <LoginCodeInput onSubmit={submitCode} />
                ) : (
                  <button
                    onClick={() => setShowCode(true)}
                    className="w-full text-xs text-text-link hover:underline text-center py-1 bg-transparent border-none cursor-pointer"
                  >
                    {tLogin('urlModal.revealCode')}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </Portal>
  );
}
