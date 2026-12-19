package com.github.yhk1038.claudecodegui.editor

import java.awt.Component
import java.awt.Window
import javax.swing.SwingUtilities

private val FOCUS_RETRY_DELAYS_MS = intArrayOf(120, 400)

/**
 * Gives a chat tab the keyboard focus after the IDE selected it, and asks again a moment later.
 *
 * [holdsFocus] tells whether the tab has the focus. Once it had it and lost it, the user has
 * moved on to something that is not an editor (a tool window), and asking again would take the
 * focus back from there.
 */
internal fun <T : Any> requestChatTabFocus(
    target: T,
    selectedEditor: () -> T?,
    holdsFocus: () -> Boolean,
    scheduleRetry: (delayMs: Int, attempt: () -> Unit) -> Unit,
    requestFocus: () -> Unit,
) {
    // Both splits can show the same file. Only the exact selected editor may take focus.
    if (selectedEditor() !== target) return
    requestFocus()
    var held = false
    for (delayMs in FOCUS_RETRY_DELAYS_MS) {
        scheduleRetry(delayMs) {
            val holds = holdsFocus()
            val movedOn = held && !holds
            held = held || holds
            if (!movedOn && selectedEditor() === target) requestFocus()
        }
    }
}

/**
 * Whether a page that finished loading inside [panel] may take the keyboard focus, given the
 * component its window [focused] last.
 *
 * Selecting the tab puts the focus on the panel, so a focus found anywhere else means the user has
 * clicked there while the page was loading, and it has to stay there (#817).
 *
 * Right after the IDE starts the focus can still rest on the window itself. Nobody chose that, so
 * the page takes it, unless it is the other half of a restored split that the IDE selected.
 */
internal fun mayLoadedPageTakeFocus(panel: Component, focused: Component?, anotherChatSelected: Boolean): Boolean =
    if (focused == null || focused is Window) {
        !anotherChatSelected
    } else {
        SwingUtilities.isDescendingFrom(focused, panel)
    }
