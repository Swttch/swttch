package com.github.yhk1038.claudecodegui.editor

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test

class ChatTabFocusTest {
    // The same file can be shown by two distinct editor instances in a split.
    private data class Pane(val file: String)

    private class Split {
        val chat = Pane("chat")
        var selected: Pane? = chat
        val retries = mutableListOf<() -> Unit>()
        var focusRequests = 0

        fun runQueuedSelection() = requestChatTabFocus(
            chat,
            { selected },
            { _, attempt -> retries.add(attempt) },
            { focusRequests++ },
        )
    }

    @Test
    fun `skips a queued focus request after selection moves to a code editor`() {
        val split = Split()
        split.selected = Pane("code")
        split.runQueuedSelection()
        assertEquals(0, split.focusRequests)
        assertEquals(0, split.retries.size)
    }

    @Test
    fun `does not retry in a different split displaying the same chat`() {
        val split = Split()
        split.runQueuedSelection()
        split.retries[0]()
        split.selected = Pane("chat")
        split.retries[1]()
        assertEquals(2, split.focusRequests)
    }

    @Test
    fun `continues focus attempts while the same editor remains active`() {
        val split = Split()
        split.runQueuedSelection()
        split.retries.forEach { it() }
        assertEquals(3, split.focusRequests)
    }

    @Test
    fun `does not retry after the selection is cleared by closing the editor`() {
        val split = Split()
        split.runQueuedSelection()
        split.selected = null
        split.retries.forEach { it() }
        assertEquals(1, split.focusRequests)
    }
}
