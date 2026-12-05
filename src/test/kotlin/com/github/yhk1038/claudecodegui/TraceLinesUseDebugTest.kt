package com.github.yhk1038.claudecodegui

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test
import java.io.File

/** Lines that only trace what the IDE side is doing are debug lines (#723). */
class TraceLinesUseDebugTest {

    private val traces = mapOf(
        "actions/GenerateCommitMessageAction.kt" to listOf("Generate commit message accepted;"),
        "actions/SendSelectionToClaudeAction.kt" to listOf("POST \$path returned HTTP"),
        "services/DiffService.kt" to listOf(
            "Opened diff viewer for:", "Closed diff viewer for", "Requested VFS refresh for",
        ),
        "services/DiffTabService.kt" to listOf("Opened diff review tab", "Closed diff review tab"),
        "services/NodeBackendService.kt" to listOf("Panel released:"),
        "toolwindow/ClaudeCodePanel.kt" to listOf(
            "loadWebView called for project", "project.basePath:", "Loading URL:",
            "Navigation blocked (external)", "Popup blocked (external)",
            "Popup blocked: \$targetUrl -> new session tab", "Popup blocked: \$targetUrl -> tab at path",
            "JCEF IME NPE workaround installed", "LafManager listener installed", "OSR repaint nudge installed",
            "Opened file: \$path", "No IDE editor for", "Opened diff viewer:", "Redrew review", "Opened URL in browser",
            "Showed attention notification", "focusSession: raising the window", "focusSession: tried",
            "focusSession: APP_REQUEST_FOREGROUND", "focusSession: always-on-top", "focusSession: restored the window",
        ),
    )

    private val call = Regex("""(?:logger\.|System\.(?:out|err)\.)(\w+)\(""")

    @Test
    fun `all go through logger debug`() {
        val root = File("src/main/kotlin/com/github/yhk1038/claudecodegui")
        val wrong = traces.flatMap { (path, messages) ->
            val source = File(root, path).readText()
            messages.filter { message ->
                val at = source.indexOf(message)
                at < 0 || call.findAll(source.substring(0, at)).lastOrNull()?.groupValues?.get(1) != "debug"
            }.map { "$path: $it" }
        }

        assertEquals(emptyList<String>(), wrong)
    }
}
