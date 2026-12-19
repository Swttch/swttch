package com.github.yhk1038.claudecodegui.toolwindow

import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import java.awt.Component
import java.awt.event.FocusEvent
import javax.swing.JPanel

class PendingPageFocusTest {
    private var time = 1_000L
    private val page = JPanel()
    private val panel = JPanel().apply { add(page) }
    private val otherChat = JPanel()
    private val pending = PendingPageFocus(panel) { time }.apply { start() }

    @AfterEach
    fun tearDown() = pending.stop()

    private fun gain() = panel.focusListeners.forEach {
        it.focusGained(FocusEvent(panel, FocusEvent.FOCUS_GAINED, false, otherChat))
    }

    private fun loseTo(taker: Component, afterMs: Long) {
        time += afterMs
        panel.focusListeners.forEach { it.focusLost(FocusEvent(panel, FocusEvent.FOCUS_LOST, false, taker)) }
    }

    @Test
    fun `another chat that takes the focus back at once did not get it from the user`() {
        gain()
        loseTo(otherChat, 30)
        assertTrue(pending.wasTakenBack)
    }

    @Test
    fun `a click in the other chat keeps the focus there, whichever event comes first`() {
        gain()
        loseTo(otherChat, 30)
        pending.pressed(otherChat)
        assertFalse(pending.wasTakenBack)

        gain()
        pending.pressed(otherChat)
        loseTo(otherChat, 30)
        assertFalse(pending.wasTakenBack)
    }

    @Test
    fun `a focus that leaves later was moved by the user`() {
        gain()
        loseTo(otherChat, 300)
        assertFalse(pending.wasTakenBack)
    }

    @Test
    fun `the focus moving on into its own page is not taken back`() {
        gain()
        loseTo(page, 30)
        assertFalse(pending.wasTakenBack)
    }

    @Test
    fun `a click on the waiting panel does not give the focus away`() {
        gain()
        loseTo(otherChat, 30)
        pending.pressed(panel)
        assertTrue(pending.wasTakenBack)
    }

    @Test
    fun `nothing is remembered after the page is ready`() {
        gain()
        loseTo(otherChat, 30)
        pending.stop()
        assertFalse(pending.wasTakenBack)
    }
}
