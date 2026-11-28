import { useCallback, useLayoutEffect, useRef } from 'react';
import { useChatInputFocus } from '@/contexts/ChatInputFocusContext';
import { getSelectionRange, setSelectionRange, type TextRange } from '@/utils/domSelection';

/**
 * Keeps the caret (or the selected text) of the composer when the one on screen is swapped for the other (#771).
 *
 * The classic chat and the Transcript views each draw their own composer, so switching between them mounts a new
 * editor, and a new editor puts the caret at the start. The draft keeps what was typed; this keeps where the typing
 * was. Only for a composer that had the focus: one that did not is left alone.
 *
 * @param composer What is drawn now. The caret is put back when it changes.
 * @returns The read for a `ReadBeforeCommit` that changes in the same commit: it notes the caret while the old
 * editor is still on screen.
 */
export function useKeepComposerCaret(composer: unknown): () => void {
  const { textareaRef } = useChatInputFocus();
  const keptRef = useRef<TextRange | null>(null);

  const read = useCallback(() => {
    const editor = textareaRef.current;
    keptRef.current = editor && document.activeElement === editor ? getSelectionRange(editor) : null;
  }, [textareaRef]);

  // After the new editor's own layout effects, which have written the draft's text into it by now.
  useLayoutEffect(() => {
    const kept = keptRef.current;
    keptRef.current = null;
    const editor = textareaRef.current;
    if (!kept || !editor) return;
    editor.focus();
    setSelectionRange(editor, kept.start, kept.end);
  }, [composer, textareaRef]);

  return read;
}
