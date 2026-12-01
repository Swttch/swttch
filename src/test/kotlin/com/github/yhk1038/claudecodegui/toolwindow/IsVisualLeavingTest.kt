package com.github.yhk1038.claudecodegui.toolwindow

import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class IsVisualLeavingTest {
    // The names of the loading frame and of each frame around it, as the browser gives them.
    private val visualPage = sequenceOf("<!--framePath //<!--frame0-->-->", VISUAL_FRAME_NAME, "")
    private val frameOfAVisual = sequenceOf("", "<!--framePath //<!--frame0-->-->", VISUAL_FRAME_NAME, "")

    @Test
    fun `a visual may not take its own frame to another address`() {
        assertTrue(isVisualLeaving("https://example.com/?data=1", visualPage))
        assertTrue(isVisualLeaving("http://127.0.0.1:8765/", visualPage))
        assertTrue(isVisualLeaving("file:///C:/Users/me/notes.txt", visualPage))
    }

    @Test
    fun `nor a frame it made, however deep`() {
        assertTrue(isVisualLeaving("https://example.com/embed", frameOfAVisual))
    }

    @Test
    fun `what is written in the page itself is not another address`() {
        for (url in listOf("about:srcdoc", "about:blank", "data:text/html,x", "blob:null/1", "DATA:text/plain,x")) {
            assertFalse(isVisualLeaving(url, visualPage), url)
        }
    }

    @Test
    fun `the frame the chat itself loads, and frames that are not a visual's, are left alone`() {
        assertFalse(isVisualLeaving("https://example.com/", sequenceOf(VISUAL_FRAME_NAME, "")))
        assertFalse(isVisualLeaving("https://example.com/", sequenceOf("browser-pane", "")))
        assertFalse(isVisualLeaving("https://example.com/", sequenceOf("")))
    }
}
