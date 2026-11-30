/**
 * A suggestion on the chat input: text a feature offers, painted dim after what the
 * box holds, that becomes ordinary typed text when the user takes it.
 *
 * Features do not draw or handle keys themselves. They call {@link useInputSuggestion},
 * so every suggestion looks and behaves the same.
 */

/** The feature that put a suggestion there. Only it can take the suggestion away. */
export enum InputSuggestionSource {
  /** The CLI's guess at what the user will send next (`prompt_suggestion`). */
  NextPrompt = 'next-prompt',
  /** The session's present title, offered after `/rename `. */
  Rename = 'rename',
}

export interface InputSuggestion {
  source: InputSuggestionSource;
  text: string;
  /**
   * What the box held when the suggestion was made. It shows only while the box holds
   * exactly that again: typing hides it, undoing the typing brings it back.
   */
  anchor: string;
}

/** What goes between the box's text and a suggestion: one space, where none is there yet. */
export function suggestionGap(value: string): '' | ' ' {
  return value === '' || /\s$/.test(value) ? '' : ' ';
}

export interface SuggestionKeyEvent {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  nativeEvent: { isComposing?: boolean };
}

/**
 * Whether a key press asks to take the suggestion: Tab, or the arrow pointing the way
 * the text runs. With a modifier, or while an input method composes, the key is the
 * input box's.
 */
export function isSuggestionAcceptKey(event: SuggestionKeyEvent, rightToLeft: boolean): boolean {
  if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return false;
  if (event.nativeEvent.isComposing) return false;
  return event.key === 'Tab' || event.key === (rightToLeft ? 'ArrowLeft' : 'ArrowRight');
}
