package com.github.yhk1038.claudecodegui.editor

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import javax.swing.JPanel

class ChatTabFocusTest {
    // The same file can be shown by two distinct editor instances in a split.
    private data class Pane(val file: String)

    private class Split {
        val chat = Pane("chat")
        var selected: Pane? = chat
        val retries = mutableListOf<() -> Unit>()
        var focusRequests = 0
        var tabHoldsFocus = false

        fun runQueuedSelection() = requestChatTabFocus(
            chat,
            { selected },
            { tabHoldsFocus },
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

    @Test
    fun `does not take the focus back after the user moved from the page to a tool window`() {
        val split = Split()
        split.runQueuedSelection()
        split.tabHoldsFocus = true
        split.retries[0]()
        // A tool window is not an editor, so the chat stays the selected one.
        split.tabHoldsFocus = false
        split.retries[1]()
        assertEquals(2, split.focusRequests)
    }

    @Test
    fun `a loaded page takes a focus that rests on its own panel or nowhere`() {
        val browser = JPanel()
        val panel = JPanel().apply { add(browser) }
        assertTrue(mayLoadedPageTakeFocus(panel, panel, false))
        assertTrue(mayLoadedPageTakeFocus(panel, browser, false))
        assertTrue(mayLoadedPageTakeFocus(panel, null, false))
    }

    @Test
    fun `a loaded page leaves a focus the user moved elsewhere while it was loading`() {
        val panel = JPanel()
        val otherPane = JPanel()
        JPanel().apply { add(panel); add(otherPane) }
        assertFalse(mayLoadedPageTakeFocus(panel, otherPane, false))
    }

    @Test
    fun `an unclaimed focus goes to the selected half of a restored split only`() {
        val panel = JPanel()
        assertFalse(mayLoadedPageTakeFocus(panel, null, true))
    }
}
