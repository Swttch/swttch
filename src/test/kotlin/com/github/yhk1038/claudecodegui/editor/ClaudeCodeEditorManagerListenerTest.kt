package com.github.yhk1038.claudecodegui.editor

import com.intellij.openapi.project.Project
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test
import java.lang.reflect.Proxy

/**
 * Pins what the focus hand-over after a tab close does once its project is gone.
 *
 * Quitting the IDE closes every chat tab, and the task each close queues runs
 * after the project was disposed. The editor manager throws if asked then.
 */
class ClaudeCodeEditorManagerListenerTest {

    private fun project(disposed: Boolean): Project =
        Proxy.newProxyInstance(
            Project::class.java.classLoader,
            arrayOf(Project::class.java),
        ) { _, method, _ ->
            when (method.name) {
                "isDisposed" -> disposed
                else -> throw AssertionError("unexpected Project.${method.name}()")
            }
        } as Project

    @Test
    fun `asks the editor manager nothing once the project is disposed`() {
        var asked = 0

        focusSelectedEditor(project(disposed = true)) { asked++; null }

        assertEquals(0, asked)
    }

    @Test
    fun `asks for the selected editor while the project is open`() {
        var asked = 0

        focusSelectedEditor(project(disposed = false)) { asked++; null }

        assertEquals(1, asked)
    }
}
