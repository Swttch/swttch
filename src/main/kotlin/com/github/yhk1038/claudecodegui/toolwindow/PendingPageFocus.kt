package com.github.yhk1038.claudecodegui.toolwindow

import java.awt.AWTEvent
import java.awt.Component
import java.awt.Toolkit
import java.awt.event.AWTEventListener
import java.awt.event.FocusEvent
import java.awt.event.FocusListener
import java.awt.event.MouseEvent
import javax.swing.SwingUtilities

/** A focus that leaves the panel sooner than this was not moved by hand. */
private const val TAKEN_BACK_WITHIN_MS = 100L

/**
 * Watches the focus a chat panel holds while its page is loading (#817).
 *
 * On Windows with IDEA 2024.2 the browser of the chat next to it takes the focus back within about
 * 30ms: its native window still has it and asks for it again. That looks the same as a user who
 * clicked there, except that no mouse button was pressed. [wasTakenBack] tells the two apart, so
 * the page can still take the focus when it is ready.
 *
 * Use on the EDT only.
 */
internal class PendingPageFocus(
    private val panel: Component,
    private val now: () -> Long = { System.nanoTime() / 1_000_000 },
) {
    private var watching = false
    private var gainedAt: Long? = null
    private var takenBack = false
    private var pressedElsewhere = false

    /** Whether another component took the focus from the panel without the user clicking there. */
    val wasTakenBack: Boolean get() = takenBack && !pressedElsewhere

    private val focusListener = object : FocusListener {
        override fun focusGained(event: FocusEvent) {
            gainedAt = now()
            takenBack = false
            pressedElsewhere = false
        }

        override fun focusLost(event: FocusEvent) {
            val gained = gainedAt ?: return
            val taker = event.oppositeComponent ?: return
            if (event.isTemporary || SwingUtilities.isDescendingFrom(taker, panel)) return
            takenBack = now() - gained < TAKEN_BACK_WITHIN_MS
        }
    }

    private val pressListener = AWTEventListener { event ->
        if (event.id == MouseEvent.MOUSE_PRESSED) pressed(event.source as? Component)
    }

    fun start() {
        if (watching) return
        watching = true
        panel.addFocusListener(focusListener)
        Toolkit.getDefaultToolkit().addAWTEventListener(pressListener, AWTEvent.MOUSE_EVENT_MASK)
    }

    fun stop() {
        if (!watching) return
        watching = false
        panel.removeFocusListener(focusListener)
        Toolkit.getDefaultToolkit().removeAWTEventListener(pressListener)
        gainedAt = null
        takenBack = false
        pressedElsewhere = false
    }

    internal fun pressed(target: Component?) {
        if (target == null || !SwingUtilities.isDescendingFrom(target, panel)) pressedElsewhere = true
    }
}
