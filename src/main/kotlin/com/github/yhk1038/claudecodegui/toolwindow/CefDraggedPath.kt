package com.github.yhk1038.claudecodegui.toolwindow

import java.io.File

/**
 * The path to send for a file CEF says is being dragged.
 *
 * In a macOS IDE CEF can name the file without saying where it is. Making such a name
 * absolute places it in the IDE's own working directory, where there is no such file, so a
 * bare name is sent as it came and the backend looks its full path up.
 */
internal fun cefDraggedPath(name: String): String {
    val file = File(name)
    return if (file.isAbsolute) file.absolutePath else name
}

/**
 * The full path for a name CEF gave without one, from the files a drag that started in this IDE is
 * carrying. On Windows IDEA 2024.2 a drag from the project tree reaches the chat only as names.
 */
internal fun ideDraggedPath(name: String, ideDragged: List<File>): String {
    if (File(name).isAbsolute) return name
    return ideDragged.firstOrNull { it.name == name }?.absolutePath ?: name
}
