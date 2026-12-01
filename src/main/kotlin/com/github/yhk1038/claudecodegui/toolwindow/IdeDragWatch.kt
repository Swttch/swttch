package com.github.yhk1038.claudecodegui.toolwindow

import java.awt.datatransfer.Transferable
import java.awt.dnd.DragSource
import java.awt.dnd.DragSourceAdapter
import java.awt.dnd.DragSourceDragEvent
import java.awt.dnd.DragSourceDropEvent
import java.io.File

/**
 * Remembers the files of a drag that started in this IDE (the project tree, an editor tab) while it is going on.
 * The browser on IDEA 2024.2 hands the chat only their names, so their paths are taken from the drag itself.
 * [filesOf] reads the files a drag carries. [dispose] stops watching.
 */
internal class IdeDragWatch(private val filesOf: (Transferable) -> List<File>) {
    @Volatile
    var files: List<File> = emptyList()
        private set

    private val listener = object : DragSourceAdapter() {
        override fun dragEnter(event: DragSourceDragEvent) = remember(event)
        override fun dragOver(event: DragSourceDragEvent) {
            if (files.isEmpty()) remember(event)
        }
        override fun dragDropEnd(event: DragSourceDropEvent) {
            files = emptyList()
        }

        private fun remember(event: DragSourceDragEvent) {
            // A drag whose data cannot be read is simply not remembered.
            files = runCatching { filesOf(event.dragSourceContext.transferable) }.getOrDefault(emptyList())
        }
    }

    init {
        DragSource.getDefaultDragSource().addDragSourceListener(listener)
    }

    fun dispose() {
        DragSource.getDefaultDragSource().removeDragSourceListener(listener)
        files = emptyList()
    }
}
