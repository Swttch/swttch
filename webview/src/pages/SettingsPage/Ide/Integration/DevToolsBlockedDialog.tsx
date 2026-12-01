import { getAdapter } from '@/adapters';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { useOpenInSystemBrowser, type BrowserTarget } from '@/hooks/useOpenInSystemBrowser';
import { useTranslation } from '@/i18n';

/** The report to JetBrains of the crash that makes the IDE answer "not available" (#690). */
const JETBRAINS_ISSUE_URL = 'https://youtrack.jetbrains.com/issue/IJPL-261739';

/** The steps to inspect the IDE's own screen from Chrome, over JCEF's remote debugging port. */
const INSPECT_STEPS = ['openRegistry', 'setPort', 'openChrome', 'inspect', 'restore'] as const;

/**
 * A sentence with the values to type between backticks, each selectable with one click.
 * A value keeps its own left-to-right order in a right-to-left language: "-1" would read "1-".
 */
function withTypedValues(sentence: string) {
  return sentence.split('`').map((part, index) =>
    index % 2 === 1 ? (
      <code key={index} dir="ltr" className="select-all break-all font-mono text-xs">
        {part}
      </code>
    ) : (
      part
    ),
  );
}

interface Props {
  /** The page the "open in browser" answer opens. */
  target: BrowserTarget;
  onClose: () => void;
}

/**
 * Said instead of opening DevTools, where opening them would suspend every
 * embedded browser until the IDE restarts (#690): what would happen, how to
 * inspect the IDE's screen without it, and the web browser as the quick way.
 */
export function DevToolsBlockedDialog({ target, onClose }: Props) {
  const { t } = useTranslation('settings');
  const openInBrowser = useOpenInSystemBrowser();

  return (
    <ConfirmDialog
      title={t('ide.devTools.blockedDialog.title')}
      message={t('ide.devTools.blockedDialog.message')}
      cancelLabel={t('ide.devTools.blockedDialog.close')}
      confirmLabel={t('ide.devTools.blockedDialog.openInBrowser')}
      onCancel={onClose}
      onConfirm={async () => {
        await openInBrowser(target);
        onClose();
      }}
      footerStart={
        <button
          type="button"
          onClick={() => {
            void getAdapter().openUrl(JETBRAINS_ISSUE_URL);
          }}
          className="text-sm text-text-link hover:underline"
        >
          {t('ide.devTools.blockedDialog.issueLink')}
        </button>
      }
    >
      <details className="text-sm text-[var(--tr-text)]">
        <summary className="cursor-pointer select-none">{t('ide.devTools.blockedDialog.inspectTitle')}</summary>
        <ol className="mt-2 flex list-decimal flex-col gap-1.5 ps-5">
          {INSPECT_STEPS.map((step) => (
            <li key={step}>{withTypedValues(t(`ide.devTools.blockedDialog.steps.${step}`))}</li>
          ))}
        </ol>
      </details>
      <p className="text-sm text-[var(--tr-text)]">{t('ide.devTools.blockedDialog.browserNote')}</p>
    </ConfirmDialog>
  );
}
