import Tippy from '@tippyjs/react/headless';
import { useTranslation } from '@/i18n';

interface Props {
  /** A turn is running, so an empty composer offers to stop it. */
  isActive: boolean;
  disabled: boolean;
  /** What the composer holds can be sent now. */
  hasValue: boolean;
  /** Something is in the composer, even an upload still under way. */
  hasContent: boolean;
  /** The keys that send, as the composer's settings name them. */
  sendKey: string;
  onSubmit: () => void;
  onStop?: () => void;
}

/**
 * The next-gen composer's send or stop button. As the desktop app does, it takes no place while there is nothing to
 * send and nothing to stop. When it stops and when it sends are the classic `ActionButtons`' rules.
 */
export function NextGenSendButton(props: Props) {
  const { isActive, disabled, hasValue, hasContent, sendKey, onSubmit, onStop } = props;
  const { t } = useTranslation('chat');

  if (isActive && !hasValue && onStop) {
    const label = t('chatInput.actionButtons.stopGenerating');
    return (
      <button type="button" onClick={onStop} className="ng-icon-button" aria-label={label} title={label}>
        <svg className="w-5 h-5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <rect x="4.5" y="4.5" width="11" height="11" rx="2" />
        </svg>
      </button>
    );
  }

  if (!hasContent) return null;

  const label = t('chatInput.actionButtons.sendMessage');
  return (
    <Tippy
      placement="top-end"
      delay={[120, 0]}
      offset={[0, 6]}
      appendTo={() => document.body}
      render={(attrs) => (
        <div
          {...attrs}
          className="z-50 flex items-center gap-6 rounded-lg border border-border-default bg-surface-overlay px-2 py-1 text-[0.8125rem] font-normal antialiased text-text-primary shadow-lg whitespace-nowrap"
        >
          <span>{label}</span>
          <kbd className="rounded border border-border-default px-1 font-sans text-[0.75rem] text-text-secondary">{sendKey}</kbd>
        </div>
      )}
    >
      <button
        type="button"
        onClick={onSubmit}
        disabled={disabled || !hasValue}
        className="ng-icon-button disabled:cursor-not-allowed disabled:opacity-40"
        aria-label={label}
      >
        <svg className="w-[18px] h-[18px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <polyline points="9 10 4 15 9 20" />
          <path d="M20 4v7a4 4 0 0 1-4 4H4" />
        </svg>
      </button>
    </Tippy>
  );
}
