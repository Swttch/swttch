import { useEffect, useRef, useState } from 'react';
import { XMarkIcon } from '@heroicons/react/24/outline';
import toast from 'react-hot-toast';
import { Portal } from '@/components/Portal';
import { getBridge, LOGIN_REQUEST_TIMEOUT_MS } from '@/api/bridge/Bridge';
import { getAdapter } from '@/adapters';
import { useWorkingDir } from '@/contexts/WorkingDirContext';
import { useAccountQuery } from '@/hooks/queries/useAccountQuery';
import { LoginUrlModal } from '@/pages/SwitchAccountPage/LoginUrlModal';
import { MessageType } from '@/shared';
import { useTranslation } from '@/i18n';

interface Props {
  onClose: () => void;
}

type Phase = 'form' | 'waiting' | 'manual';

interface CreateResult {
  status: string;
  error?: string;
}

/** The last folder of the project path, offered as the account's name. */
function folderName(path: string | null): string {
  if (!path) return '';
  return path.split(/[\\/]/).filter(Boolean).pop() ?? '';
}

/**
 * Gives the open project a Claude account of its own (#766).
 *
 * The user names the account and signs in once in the browser; the backend receives the
 * long-lived token itself, so no terminal is needed. Where the backend cannot start the
 * terminal that sign-in screen needs (Windows can refuse the add-on), the dialog turns into a
 * field for a token the user made with `claude setup-token`.
 */
export function ProjectAccountDialog(props: Props) {
  const { onClose } = props;
  const { t } = useTranslation('chat');
  const { workingDirectory } = useWorkingDir();
  const { refetch } = useAccountQuery();
  const [phase, setPhase] = useState<Phase>('form');
  const [name, setName] = useState(() => folderName(workingDirectory));
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loginUrl, setLoginUrl] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const closed = useRef(false);
  const waiting = useRef(false);

  const key = (suffix: string) => `sessionHeader.accountSwitcher.projectAccount.dialog.${suffix}`;

  const finish = () => {
    closed.current = true;
    onClose();
  };

  const cancel = () => {
    // The sign-in the backend is waiting on would otherwise stay open, and approving it later
    // would give the project an account the user had already walked away from.
    if (waiting.current) {
      getBridge().sendRaw({ type: MessageType.CANCEL_PROJECT_ACCOUNT, payload: {}, timestamp: Date.now() });
    }
    finish();
  };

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
    toast.success(t('sessionHeader.accountSwitcher.projectAccount.connected', { name: name.trim() }));
    finish();
  };

  const start = async () => {
    if (!workingDirectory || name.trim() === '' || phase === 'waiting') return;
    setError(null);
    setLoginUrl(null);
    setPhase('waiting');
    waiting.current = true;
    const unsubscribe = getBridge().subscribe(MessageType.LOGIN_URL_AVAILABLE, (message) => {
      const url = message.payload?.url as string | undefined;
      if (url) setLoginUrl(url);
    });
    try {
      const result = await getBridge().request<CreateResult>(
        MessageType.CREATE_PROJECT_ACCOUNT,
        { workingDir: workingDirectory, name: name.trim() },
        { timeout: LOGIN_REQUEST_TIMEOUT_MS },
      );
      if (closed.current) return;
      if (result?.status === 'ok') {
        await succeeded();
      } else if (result?.error === 'PTY_UNAVAILABLE') {
        setPhase('manual');
      } else {
        setError(result?.error ?? t(key('failed')));
        setPhase('form');
      }
    } catch (err) {
      if (closed.current) return;
      setError(err instanceof Error ? err.message : t(key('failed')));
      setPhase('form');
    } finally {
      waiting.current = false;
      unsubscribe();
      setLoginUrl(null);
    }
  };

  const saveToken = async () => {
    if (!workingDirectory || name.trim() === '' || token.trim() === '' || saving) return;
    setSaving(true);
    setError(null);
    try {
      const result = await getBridge().request<CreateResult>(
        MessageType.CREATE_PROJECT_ACCOUNT,
        { workingDir: workingDirectory, name: name.trim(), token },
        { timeout: LOGIN_REQUEST_TIMEOUT_MS },
      );
      if (result?.status === 'ok') {
        await succeeded();
      } else {
        setError(result?.error === 'INVALID_TOKEN' ? t(key('invalidToken')) : (result?.error ?? t(key('failed'))));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t(key('failed')));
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
          <div className="flex items-center justify-between px-4 pt-4">
            <h2 className="text-md font-semibold text-text-primary">{t(key('title'))}</h2>
            <button
              onClick={cancel}
              className="w-6 h-6 flex items-center justify-center rounded text-text-tertiary hover:text-text-secondary hover:bg-surface-hover transition-colors"
            >
              <XMarkIcon className="w-4 h-4" />
            </button>
          </div>

          <div className="px-4 py-4 space-y-3">
            <p className="text-sm text-text-secondary leading-relaxed">
              {phase === 'manual' ? t(key('manualIntro')) : t(key('intro'))}
            </p>

            <label className="block text-xs text-text-tertiary">
              {t(key('nameLabel'))}
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={phase === 'waiting' || saving}
                placeholder={t(key('namePlaceholder'))}
                className={`${inputClass} mt-1`}
              />
            </label>

            {phase === 'manual' && (
              <label className="block text-xs text-text-tertiary">
                {t(key('tokenLabel'))}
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
              <button onClick={() => void start()} disabled={name.trim() === '' || !workingDirectory} className={primaryClass}>
                {t(key('start'))}
              </button>
            )}

            {phase === 'waiting' && (
              <div className="flex items-center gap-2 text-sm text-text-secondary">
                <span className="w-4 h-4 border-2 border-border-strong border-t-text-primary rounded-full animate-spin block shrink-0" />
                {t(key('waiting'))}
              </div>
            )}

            {phase === 'manual' && (
              <button
                onClick={() => void saveToken()}
                disabled={name.trim() === '' || token.trim() === '' || saving}
                className={primaryClass}
              >
                {t(key('saveToken'))}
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
