import { useMemo } from 'react';
import { code } from '@/utils/codePlugin';
import { math } from '@/utils/mathPlugin';
import { mermaid, MERMAID_CONTROLS, type useMermaidOptions } from '@/utils/mermaidPlugin';

/** The buttons every markdown drawing of the chat offers: one object, not one per drawing. */
export const STREAMDOWN_CONTROLS = { code: true, table: true, mermaid: MERMAID_CONTROLS };

/**
 * The plugins of one markdown drawing: the same object from one drawing to the next, a new one only when the text
 * has to be drawn again without having changed.
 *
 * Streamdown skips a drawing when the text and a few settings are the ones it had, `plugins` among them. A page added
 * to the chat draws the wrappers of the replies again, and with a new object each time all of their text was parsed
 * and highlighted again: a freeze of 100 to 200 ms for every page, which a scroll ran into as a blank stretch (#747).
 *
 * It does not look at the diagram options or at the word fade, so a change of either has to come as a new object here:
 * a chart keeps the colors of the theme it was drawn in until it is drawn again.
 */
export function useStreamdownPlugins(mermaidOptions: ReturnType<typeof useMermaidOptions>, wordsFade = false) {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => ({ math, code, mermaid }), [mermaidOptions, wordsFade]);
}
