package com.github.yhk1038.claudecodegui

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test
import java.io.File

/**
 * Every other line this change moved to debug level, so none can drift back (#723).
 * Each fragment is the text that follows the logging call it belongs to.
 */
class DebugLevelLinesTest {

    private val lines = mapOf(
        "bridge/NodeProcessManager.kt" to listOf(
            "\"[Node.js pre-PORT] \$debugText\")",
        ),
        "bridge/RpcWebSocketClient.kt" to listOf(
            "\"[DEBUG:onText]received data.length=\${data.length}, last=\$last\")",
            "\"[DEBUG:handleMessage] entered, message.length=\${message.length}, blank=\${message.isBlank()}\")",
            "\"[DEBUG:handleMessage] notification method=\$method, params=\$params\")",
            "\"[DEBUG:handleMessage] method=\$method, id=\$id, params=\$loggedParams\")",
            "\"[DEBUG:RpcWS] NEW_TAB received, params=\$params, resolved workingDir='\$workingDir', path='\$path'\")",
            "\"[DEBUG:RpcWS] OPEN_TAB received, params=\$params, path='\$path', workingDir='\$workingDir'\")",
        ),
        "services/ClaudeSessionService.kt" to listOf(
            "\"Loaded CLI session: \$id with \${messages.size} messages\")",
            "\"getAllSessions() called, project: \${project.basePath}\")",
            "\"Loaded \${cliSessions.size} CLI sessions\")",
            "\"CLI sessions dir: \${cliSessionsDir.absolutePath}\")",
            "\"Returning \${sessions.size} CLI sessions\")",
        ),
        "services/DiffService.kt" to listOf(
            "\"Closed diff viewer for toolUseId=\$toolUseId\")",
        ),
        "services/DiffTabService.kt" to listOf(
            "\"Opened diff review tab (toolUseId=\$toolUseId)\")",
            "\"Closed diff review tab (toolUseId=\$toolUseId)\")",
        ),
        "services/NodeBackendService.kt" to listOf(
            "\"Cached hostMode from backend push: \$hostMode (basePath=\$basePath)\")",
        ),
        "toolwindow/ClaudeCodePanel.kt" to listOf(
            "\"Requested IDE refresh for \${paths.size} file(s)\")",
            "\"Review base changed for \$toolUseId (\$reason)\")",
            "\"Tab named (panelId=\$panelId, name='\$name')\")",
            "\"Opened URL in browser: \$url\")",
            "\"Skipping notification (user viewing this session): \$title\")",
        ),
    )

    private val call = Regex("""(?:logger\.|System\.(?:out|err)\.)(\w+)\(""")

    /** True when every occurrence of the fragment follows a debug call. */
    private fun isDebug(source: String, fragment: String): Boolean {
        val found = generateSequence(source.indexOf(fragment)) { source.indexOf(fragment, it + 1) }
            .takeWhile { it >= 0 }.toList()
        return found.isNotEmpty() && found.all {
            call.findAll(source.substring(0, it)).lastOrNull()?.groupValues?.get(1) == "debug"
        }
    }

    @Test
    fun `stay there`() {
        val root = File("src/main/kotlin/com/github/yhk1038/claudecodegui")
        val wrong = lines.flatMap { (path, fragments) ->
            val source = File(root, path).readText()
            fragments.filterNot { isDebug(source, it) }.map { "$path: $it" }
        }

        assertEquals(emptyList<String>(), wrong)
    }
}
