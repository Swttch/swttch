package com.github.yhk1038.claudecodegui.editor

private val FOCUS_RETRY_DELAYS_MS = intArrayOf(120, 400)

internal fun <T : Any> requestChatTabFocus(
    target: T,
    selectedEditor: () -> T?,
    scheduleRetry: (delayMs: Int, attempt: () -> Unit) -> Unit,
    requestFocus: () -> Unit,
) {
    // Both splits can show the same file. Only the exact selected editor may take focus.
    if (selectedEditor() !== target) return
    requestFocus()
    for (delayMs in FOCUS_RETRY_DELAYS_MS) {
        scheduleRetry(delayMs) {
            if (selectedEditor() === target) requestFocus()
        }
    }
}
