package com.github.yhk1038.claudecodegui.toolwindow

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Test
import java.io.File

class IdeDraggedPathTest {
    // CEF on IDEA 2024.2 names a dragged file without saying where it is. A drag that started in the IDE
    // still carries the files.
    private val dragged = listOf(File("/work/demo/README.md"), File("/work/demo/docs"))

    @Test
    fun `a bare name gets the path of the file the IDE is dragging`() {
        // Spelled by this system, as the drag's own files are.
        assertEquals(dragged[0].absolutePath, ideDraggedPath("README.md", dragged))
        assertEquals(dragged[1].absolutePath, ideDraggedPath("docs", dragged))
    }

    @Test
    fun `a name the IDE is not dragging stays as it came`() {
        assertEquals("other.txt", ideDraggedPath("other.txt", dragged))
        assertEquals("README.md", ideDraggedPath("README.md", emptyList()))
    }

    @Test
    fun `a full path stays as it is`() {
        val path = File("/elsewhere/README.md").absolutePath
        assertEquals(path, ideDraggedPath(path, dragged))
    }
}
