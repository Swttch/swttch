import { useEffect, useState, type ReactNode } from 'react';
import { XMarkIcon } from '@heroicons/react/24/outline';
import { Portal } from '@/components/Portal';
import { useTranslation } from '@/i18n';

const key = (suffix: string) => `sessionHeader.accountSwitcher.projectAccount.${suffix}`;

/** Registering an API key under a name of the user's choosing, in a dialog. */
export function ApiKeyForm(props: {
  onSave: (name: string, key: string) => Promise<void>;
  title: string;
  description: string;
  /** The button that opens the dialog. */
  trigger: (open: () => void) => ReactNode;
}) {
  const { onSave, title, description, trigger } = props;
  const { t } = useTranslation('chat');
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);

  // Closing drops what was typed: a key must not wait in the page for the next opening.
  const close = () => {
    setOpen(false);
    setName('');
    setValue('');
    setError(null);
  };

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const save = async () => {
    setError(null);
    try {
      await onSave(name.trim(), value.trim());
      close();
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      const known: Record<string, string> = {
        NAME_TAKEN: 'apiKey.nameTaken',
        INVALID_KEY: 'apiKey.invalidKey',
        INVALID_NAME: 'apiKey.invalidName',
      };
      setError(known[code] ? t(key(known[code])) : code);
    }
  };

  const inputClass =
    'w-full px-3 py-2 rounded-lg bg-surface-base border border-border-default text-[0.8461rem] text-text-primary';

  return (
    <>
      {trigger(() => setOpen(true))}
      {open && (
        <Portal>
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-overlay-scrim"
            onClick={(e) => {
              if (e.target === e.currentTarget) close();
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label={title}
              className="w-full max-w-sm bg-surface-raised border border-border-default rounded-xl shadow-2xl overflow-hidden"
            >
              <div className="flex items-start justify-between gap-2 px-4 pt-4">
                <h2 className="min-w-0 text-md font-semibold text-text-primary">{title}</h2>
                <button
                  type="button"
                  onClick={close}
                  aria-label={t('common:confirmDialog.close')}
                  className="w-6 h-6 shrink-0 flex items-center justify-center rounded text-text-tertiary hover:text-text-secondary hover:bg-surface-hover transition-colors"
                >
                  <XMarkIcon className="w-4 h-4" />
                </button>
              </div>
              <form
                className="px-4 py-4 space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  void save();
                }}
              >
                <p className="text-sm text-text-secondary leading-relaxed">{description}</p>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t(key('apiKey.name'))}
                  aria-label={t(key('apiKey.name'))}
                  className={inputClass}
                  autoFocus
                />
                <input
                  type="password"
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  placeholder="sk-ant-api…"
                  aria-label={t(key('apiKey.key'))}
                  autoComplete="off"
                  className={inputClass}
                />
                {error && <p className="text-xs text-state-error-fg">{error}</p>}
                <button
                  type="submit"
                  disabled={!name.trim() || !value.trim()}
                  className="w-full py-2.5 rounded-lg bg-accent-claude hover:bg-accent-claude-hover text-white font-semibold text-sm disabled:opacity-50"
                >
                  {t(key('apiKey.save'))}
                </button>
              </form>
            </div>
          </div>
        </Portal>
      )}
    </>
  );
}
