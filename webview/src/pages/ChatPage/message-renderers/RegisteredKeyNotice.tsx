import { useTranslation } from '@/i18n';

/** A 401 on an API key account (#766): names the account whose key the server refused. */
export function RegisteredKeyNotice(props: { name: string }) {
  const { name } = props;
  const { t } = useTranslation('chat');
  return (
    <div className="mt-1.5 px-3 py-2 rounded-md bg-state-pending-fg/10 border border-state-pending-border text-state-pending-fg text-xs">
      <p className="font-medium mb-1">{t('authError.registeredKey.title', { name })}</p>
      <p className="text-state-pending-fg/80">{t('authError.registeredKey.advice')}</p>
    </div>
  );
}
