package com.github.yhk1038.claudecodegui.actions

import com.intellij.openapi.actionSystem.ActionManager
import com.intellij.openapi.actionSystem.KeyboardShortcut
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.keymap.Keymap
import com.intellij.openapi.keymap.KeymapUtil
import com.intellij.openapi.keymap.ex.KeymapManagerEx
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import java.awt.event.InputEvent
import java.awt.event.KeyEvent
import javax.swing.KeyStroke

private val MODIFIERS = mapOf(
    "Ctrl" to InputEvent.CTRL_DOWN_MASK,
    "Alt" to InputEvent.ALT_DOWN_MASK,
    "Shift" to InputEvent.SHIFT_DOWN_MASK,
    "Meta" to InputEvent.META_DOWN_MASK,
)

/** The key names the settings screen records (a browser's `key`) that are not a letter or a digit. */
private val NAMED_KEYS = mapOf(
    "Enter" to KeyEvent.VK_ENTER,
    "Tab" to KeyEvent.VK_TAB,
    "Backspace" to KeyEvent.VK_BACK_SPACE,
    "Delete" to KeyEvent.VK_DELETE,
    "Insert" to KeyEvent.VK_INSERT,
    "Home" to KeyEvent.VK_HOME,
    "End" to KeyEvent.VK_END,
    "PageUp" to KeyEvent.VK_PAGE_UP,
    "PageDown" to KeyEvent.VK_PAGE_DOWN,
    "ArrowUp" to KeyEvent.VK_UP,
    "ArrowDown" to KeyEvent.VK_DOWN,
    "ArrowLeft" to KeyEvent.VK_LEFT,
    "ArrowRight" to KeyEvent.VK_RIGHT,
    " " to KeyEvent.VK_SPACE,
    ";" to KeyEvent.VK_SEMICOLON,
    "=" to KeyEvent.VK_EQUALS,
    "," to KeyEvent.VK_COMMA,
    "-" to KeyEvent.VK_MINUS,
    "." to KeyEvent.VK_PERIOD,
    "/" to KeyEvent.VK_SLASH,
    "`" to KeyEvent.VK_BACK_QUOTE,
    "[" to KeyEvent.VK_OPEN_BRACKET,
    "\\" to KeyEvent.VK_BACK_SLASH,
    "]" to KeyEvent.VK_CLOSE_BRACKET,
    "'" to KeyEvent.VK_QUOTE,
)

private fun keyCodeOf(key: String): Int? {
    NAMED_KEYS[key]?.let { return it }
    // Java's codes for A-Z and 0-9 are the characters themselves.
    val single = key.singleOrNull()?.uppercaseChar()
    if (single != null) return single.code.takeIf { single in 'A'..'Z' || single in '0'..'9' }
    val functionKey = key.removePrefix("F").takeIf { key.startsWith("F") }?.toIntOrNull() ?: return null
    return when (functionKey) {
        in 1..12 -> KeyEvent.VK_F1 + functionKey - 1
        in 13..24 -> KeyEvent.VK_F13 + functionKey - 13
        else -> null
    }
}

/**
 * The keystroke for a shortcut as the settings screen writes it ("Meta+Alt+G"), or
 * null when Swttch cannot express it.
 */
internal fun commitMessageKeyStroke(shortcut: String): KeyStroke? {
    val parts = shortcut.split('+')
    val modifiers = parts.dropLast(1).map { MODIFIERS[it] ?: return null }
    val keyCode = keyCodeOf(parts.last()) ?: return null
    return KeyStroke.getKeyStroke(keyCode, modifiers.fold(0, Int::or))
}

/**
 * The IDE keymap's shortcut for "Generate Commit Message" (#763).
 *
 * The keymap is where it lives, so the menu beside the button shows it and the IDE's
 * own Keymap settings and Swttch's settings screen always agree.
 */
object CommitMessageShortcut {
    fun read(): JsonObject = onUiThread { describe(KeymapManagerEx.getInstanceEx().activeKeymap) }

    /** Bind [shortcut], or take the binding away with null. */
    fun write(shortcut: String?): JsonObject {
        val keyStroke = shortcut?.let {
            requireNotNull(commitMessageKeyStroke(it)) { "Unsupported key combination: $it" }
        }
        return onUiThread {
            val manager = KeymapManagerEx.getInstanceEx()
            var keymap = manager.activeKeymap
            // The keymaps the IDE ships cannot be edited. Its Keymap settings make a copy
            // and switch to it at the first change, and so does this.
            if (!keymap.canModify()) {
                val taken = manager.allKeymaps.map { it.name }.toSet()
                val base = "${keymap.presentableName} copy"
                val name = generateSequence(1) { it + 1 }
                    .map { if (it == 1) base else "$base $it" }
                    .first { it !in taken }
                val copy = keymap.deriveKeymap(name)
                manager.schemeManager.addScheme(copy)
                manager.setActiveKeymap(copy)
                keymap = copy
            }
            keymap.getShortcuts(GENERATE_ACTION_ID)
                .filterIsInstance<KeyboardShortcut>()
                .forEach { keymap.removeShortcut(GENERATE_ACTION_ID, it) }
            if (keyStroke != null) keymap.addShortcut(GENERATE_ACTION_ID, KeyboardShortcut(keyStroke, null))
            describe(keymap)
        }
    }

    private fun describe(keymap: Keymap): JsonObject {
        val shortcut = keymap.getShortcuts(GENERATE_ACTION_ID).filterIsInstance<KeyboardShortcut>().firstOrNull()
        val actionManager = ActionManager.getInstance()
        val conflicts = shortcut
            ?.let { keymap.getActionIdList(it) }
            .orEmpty()
            .filter { it != GENERATE_ACTION_ID }
            .mapNotNull { actionManager.getAction(it)?.templatePresentation?.text }
            .distinct()
        return buildJsonObject {
            if (shortcut != null) put("text", KeymapUtil.getShortcutText(shortcut)) else put("text", JsonNull)
            putJsonArray("conflicts") { conflicts.forEach { add(it) } }
        }
    }

    private fun <T : Any> onUiThread(block: () -> T): T {
        lateinit var result: T
        ApplicationManager.getApplication().invokeAndWait { result = block() }
        return result
    }
}
