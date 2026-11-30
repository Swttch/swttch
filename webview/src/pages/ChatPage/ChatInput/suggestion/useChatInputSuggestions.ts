import { useCallback, useMemo, type RefObject } from 'react';
import { useChatStreamContext } from '@/contexts/ChatStreamContext';
import { useClaudeSettings } from '@/contexts/ClaudeSettingsContext';
import { useSessionContext } from '@/contexts/SessionContext';
import { getSelectionRange } from '@/utils/domSelection';
import { replaceRangeWithText } from '../RichInput/replaceRangeWithText';
import { useComposerSuggestions } from './useComposerSuggestions';

/** A screen operated by touch has no Tab key to take a suggestion with. */
function hasNoTabKey(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
}

interface Options {
  value: string;
  onChange: (value: string) => void;
  textareaRef: RefObject<HTMLDivElement | null>;
  suspended: boolean;
}

/** Everything a chat input needs to take part in suggestions; both composers use it. */
export function useChatInputSuggestions({ value, onChange, textareaRef, suspended }: Options) {
  const { currentSessionId, currentSession } = useSessionContext();
  const { promptSuggestion } = useChatStreamContext();
  const { settings } = useClaudeSettings();

  // The setting takes the suggestion off the screen at once, also one already received.
  const nextPrompt =
    settings.promptSuggestionEnabled !== false && promptSuggestion?.sessionId === currentSessionId
      ? (promptSuggestion?.text ?? null)
      : null;

  // Written through the browser's editing pipeline so one undo takes it back.
  const write = useCallback(
    (text: string) => {
      const box = textareaRef.current;
      if (box && replaceRangeWithText(box, value.length, value.length, text)) return;
      onChange(value + text);
    },
    [value, onChange, textareaRef],
  );

  const caretAtEnd = useCallback(() => {
    const box = textareaRef.current;
    if (!box) return true;
    const { start, end } = getSelectionRange(box);
    return start === value.length && end === value.length;
  }, [value, textareaRef]);

  const suggestions = useComposerSuggestions({
    value,
    suspended,
    write,
    caretAtEnd,
    sessionTitle: currentSession?.title,
    nextPrompt,
  });

  const touch = useMemo(hasNoTabKey, []);
  return { ...suggestions, touch };
}
