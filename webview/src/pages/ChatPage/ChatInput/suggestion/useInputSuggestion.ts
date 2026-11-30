import { useCallback, useRef, useState } from 'react';
import {
  isSuggestionAcceptKey,
  suggestionGap,
  type InputSuggestion,
  type InputSuggestionSource,
  type SuggestionKeyEvent,
} from './inputSuggestion';

export interface InputSuggestionOptions {
  /** What the input box holds now. */
  value: string;
  /** Show and take nothing, e.g. while dictation is writing into the box. */
  suspended?: boolean;
  /** Add text at the end of the box, as if it had been typed. */
  write: (text: string) => void;
  /** Whether the caret sits at the end of the text, with nothing selected. */
  caretAtEnd: () => boolean;
}

/**
 * The one way to put a suggestion on the input box. One suggestion at a time: the
 * latest {@link show} wins.
 */
export function useInputSuggestion(options: InputSuggestionOptions) {
  const { value, suspended = false } = options;
  const [suggestion, setSuggestion] = useState<InputSuggestion | null>(null);
  // Read through refs so that show/clear/accept keep one identity: callers put them in effects.
  const latest = useRef(options);
  latest.current = options;

  const visible = !suspended && suggestion?.anchor === value ? suggestion : null;
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  const show = useCallback(({ source, text }: { source: InputSuggestionSource; text: string }) => {
    const anchor = latest.current.value;
    setSuggestion((current) =>
      current?.source === source && current.text === text && current.anchor === anchor
        ? current
        : { source, text, anchor },
    );
  }, []);

  const clear = useCallback((source: InputSuggestionSource) => {
    setSuggestion((current) => (current?.source === source ? null : current));
  }, []);

  /** Turn the suggestion on screen into text. False when there is none. */
  const accept = useCallback(() => {
    const shown = visibleRef.current;
    if (!shown) return false;
    visibleRef.current = null;
    setSuggestion(null);
    latest.current.write(suggestionGap(latest.current.value) + shown.text);
    return true;
  }, []);

  /** True when the press took the suggestion; the caller then does nothing else with it. */
  const handleKeyDown = useCallback(
    (event: SuggestionKeyEvent & { preventDefault: () => void }) => {
      if (!visibleRef.current) return false;
      if (!isSuggestionAcceptKey(event, document.documentElement.dir === 'rtl')) return false;
      if (!latest.current.caretAtEnd()) return false;
      event.preventDefault();
      return accept();
    },
    [accept],
  );

  return {
    show,
    clear,
    accept,
    handleKeyDown,
    /** What to paint after the box's text, gap included, or null. */
    ghost: visible ? suggestionGap(value) + visible.text : null,
  };
}
