import { useLayoutEffect } from 'react';
import { renameSuggestion } from '../renameSuggestion';
import { InputSuggestionSource } from './inputSuggestion';
import { useInputSuggestion, type InputSuggestionOptions } from './useInputSuggestion';

export interface ComposerSuggestionOptions extends InputSuggestionOptions {
  /** The current session's title, offered after `/rename `. */
  sessionTitle: string | undefined;
  /** The CLI's latest guess at the next message, or null. */
  nextPrompt: string | null;
}

/**
 * The features that suggest text in the composer. Each only decides when to call the
 * suggestion API and when to take its suggestion back.
 */
export function useComposerSuggestions({ sessionTitle, nextPrompt, ...input }: ComposerSuggestionOptions) {
  const suggestions = useInputSuggestion(input);
  const { show, clear } = suggestions;
  const { value } = input;
  const title = renameSuggestion(value, sessionTitle);

  // Layout effects: the suggestion is on screen before the next key press can arrive.
  useLayoutEffect(() => {
    if (title) show({ source: InputSuggestionSource.Rename, text: title });
    else clear(InputSuggestionSource.Rename);
  }, [title, value, show, clear]);

  // A whole message, so it is only offered for an empty box.
  useLayoutEffect(() => {
    if (!nextPrompt) clear(InputSuggestionSource.NextPrompt);
    else if (value === '') show({ source: InputSuggestionSource.NextPrompt, text: nextPrompt });
  }, [nextPrompt, value, show, clear]);

  return suggestions;
}
