package com.github.yhk1038.claudecodegui.editor

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test

class SelectionLineRangeTest {

    /** Ten lines of "ab\n": line n (0-based) starts at offset 3n. */
    private val text = "ab\n".repeat(10)
    private val lineNumberOf: (Int) -> Int = { offset -> text.take(offset).count { it == '\n' } }

    private fun range(start: Int, end: Int) = SelectionLineRange.of(start, end, lineNumberOf)

    @Test
    fun `reports the file's line numbers, 1-based`() {
        // From inside the 5th line to inside the 8th line.
        assertEquals(SelectionLineRange(5, 8), range(13, 22))
    }

    @Test
    fun `reports one line for a selection inside a line`() {
        assertEquals(SelectionLineRange(2, 2), range(3, 5))
    }

    @Test
    fun `leaves out a line the selection only reaches the start of`() {
        // Whole lines 5 to 7: the end offset is the start of line 8.
        assertEquals(SelectionLineRange(5, 7), range(12, 21))
    }

    @Test
    fun `counts a line the selection ends at the end of`() {
        // Ends after "ab" on line 7, before its newline.
        assertEquals(SelectionLineRange(5, 7), range(12, 20))
    }
}
