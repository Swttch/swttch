package com.github.yhk1038.claudecodegui.editor

import com.intellij.openapi.editor.Editor

/**
 * The 1-based line numbers a selection covers **in the file**.
 *
 * Computed from the selection's character offsets and the document. The editor's
 * `selectionStartPosition` / `selectionEndPosition` must not be used for this:
 * they are visual positions, which count rows on screen, so folded regions and
 * soft wraps make them differ from the file's line numbers (#806).
 *
 * A selection that ends at the very start of a line holds no character of that
 * line (selecting whole lines leaves the caret there), so it is not counted.
 */
data class SelectionLineRange(val startLine: Int, val endLine: Int) {

    companion object {

        /**
         * @param startOffset  document offset where the selection starts
         * @param endOffset    document offset where the selection ends (exclusive)
         * @param lineNumberOf 0-based document line holding an offset
         */
        fun of(startOffset: Int, endOffset: Int, lineNumberOf: (Int) -> Int): SelectionLineRange {
            // The end is exclusive, so the last selected character sits before it.
            val lastOffset = if (endOffset > startOffset) endOffset - 1 else endOffset
            return SelectionLineRange(
                startLine = lineNumberOf(startOffset) + 1,
                endLine = lineNumberOf(lastOffset) + 1
            )
        }

        /** The range of [editor]'s current selection. */
        fun of(editor: Editor): SelectionLineRange =
            of(
                editor.selectionModel.selectionStart,
                editor.selectionModel.selectionEnd,
                editor.document::getLineNumber
            )
    }
}
