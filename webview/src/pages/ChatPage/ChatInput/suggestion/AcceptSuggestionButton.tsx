import { useTranslation } from '@/i18n';

interface Props {
  onAccept: () => void;
  /** The look of the composer it stands in, so it matches the buttons beside it. */
  className: string;
}

/** Takes the suggestion on a screen with no Tab key. Its picture is the one printed on that key. */
export function AcceptSuggestionButton({ onAccept, className }: Props) {
  const { t } = useTranslation('chat');

  return (
    <button
      type="button"
      aria-label={t('chatInput.inputSuggestion.accept')}
      // Taking the suggestion must not take the focus, which would close the keyboard.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onAccept}
      className={className}
    >
      <svg
        className="w-4 h-4 shrink-0 rtl:-scale-x-100"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M3 12h14" />
        <path d="m11 6 6 6-6 6" />
        <path d="M21 5v14" />
      </svg>
    </button>
  );
}
