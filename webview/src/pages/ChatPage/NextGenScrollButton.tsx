import { ArrowDownIcon, ChevronDownIcon } from '@heroicons/react/16/solid';
import { useTranslation } from '@/i18n';
import { WorkingMark } from './transcript/WorkingMark';

interface Props {
  /** The transcript is not following its newest content. */
  visible: boolean;
  /** A reply is being written below. */
  isStreaming: boolean;
  /** A card below waits for the person's answer. */
  inputNeeded: boolean;
  onClick: () => void;
}

// It fades both ways: `visibility` goes with the opacity, so that a hidden button takes no press and no focus.
const SHOWN = 'visible opacity-100';
const HIDDEN = 'invisible opacity-0 pointer-events-none';

/**
 * The way back to the newest content in the Transcript views, as the desktop app draws it: a round button with an
 * arrow over the composer. While a reply is being written it shows the working dots instead, and the arrow comes back
 * under the pointer. While a card below waits for an answer it is a small pill that says so.
 *
 * It stays mounted and fades, so it is placed by the chat's footer at all times. The classic chat keeps its own pill.
 */
export function NextGenScrollButton(props: Props) {
  const { visible, isStreaming, inputNeeded, onClick } = props;
  const { t } = useTranslation('chat');
  const shown = visible ? SHOWN : HIDDEN;
  const hidden = { tabIndex: visible ? undefined : -1, 'aria-hidden': !visible };

  if (inputNeeded) {
    return (
      <button
        type="button"
        onClick={onClick}
        // Pressing it must not take the focus from the composer.
        onMouseDown={(e) => e.preventDefault()}
        data-testid={visible ? 'scroll-to-input-needed' : undefined}
        {...hidden}
        className={`absolute bottom-full left-1/2 -translate-x-1/2 z-20 mb-2 flex h-6 w-max max-w-full items-center gap-1.5 rounded-md px-2 antialiased shadow-md bg-[color-mix(in_srgb,var(--text-primary)_10%,var(--surface-base))] hover:bg-[color-mix(in_srgb,var(--text-primary)_17%,var(--surface-base))] hover:shadow-lg text-xs text-text-primary transition-[opacity,visibility,background-color,box-shadow] duration-200 ease-out motion-reduce:transition-none ${shown}`}
      >
        <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-blue-500" />
        <span className="truncate">{t('chatPage.inputNeeded')}</span>
        <ChevronDownIcon aria-hidden="true" className="h-3 w-3 shrink-0" />
      </button>
    );
  }

  const working = visible && isStreaming;
  return (
    <button
      type="button"
      onClick={onClick}
      onMouseDown={(e) => e.preventDefault()}
      aria-label={t('chatPage.scrollToBottom')}
      {...hidden}
      // 20px over the composer, whose box is the top of the footer this stands on.
      className={`group absolute bottom-full left-1/2 -translate-x-1/2 z-20 mb-5 flex h-9 w-9 items-center justify-center rounded-full border-[0.5px] backdrop-blur shadow-md bg-[color-mix(in_srgb,var(--surface-base)_80%,transparent)] hover:bg-[color-mix(in_srgb,var(--text-primary)_10%,var(--surface-base))] hover:shadow-lg text-text-primary transition-[opacity,visibility,background-color,border-color,box-shadow] duration-200 ease-out motion-reduce:transition-none ${
        isStreaming ? 'border-[#d97757]/30' : 'border-[color-mix(in_srgb,var(--text-primary)_17%,var(--surface-base))]'
      } ${shown}`}
    >
      <ArrowDownIcon
        aria-hidden="true"
        className={`h-4 w-4 transition-opacity duration-200 ease-out motion-reduce:transition-none ${
          working ? 'opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100' : ''
        }`}
      />
      {working && (
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center transition-opacity duration-200 ease-out group-hover:opacity-0 group-focus-visible:opacity-0 motion-reduce:transition-none">
          <WorkingMark activity="default" />
        </span>
      )}
    </button>
  );
}
