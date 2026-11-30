package com.github.yhk1038.claudecodegui.actions

import com.intellij.icons.AllIcons
import com.intellij.openapi.actionSystem.ActionGroup
import com.intellij.openapi.actionSystem.ActionManager
import com.intellij.openapi.actionSystem.ActionUpdateThread
import com.intellij.openapi.actionSystem.AnAction
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.actionSystem.SplitButtonAction

internal const val GENERATE_ACTION_ID = "ClaudeCode.GenerateCommitMessage"
private const val SETTINGS_ACTION_ID = "ClaudeCode.CommitMessageSettings"

/** The IDE settings page, scrolled to its commit message section (the web side reads `section`). */
internal const val COMMIT_MESSAGE_SETTINGS_PATH = "/settings/ide?section=commit-message"

/** The rows of the menu, the generating one first: the button runs the first row. */
internal val COMMIT_MESSAGE_MENU_ACTION_IDS = listOf(GENERATE_ACTION_ID, SETTINGS_ACTION_ID)

/**
 * The menu behind the arrow. It looks its rows up when the IDE asks rather than when it
 * is built, so they are the registered actions, the ones a keyboard shortcut is bound to.
 */
private class CommitMessageMenu : ActionGroup() {
    override fun getChildren(e: AnActionEvent?): Array<AnAction> {
        val actionManager = ActionManager.getInstance()
        return COMMIT_MESSAGE_MENU_ACTION_IDS.mapNotNull(actionManager::getAction).toTypedArray()
    }

    override fun getActionUpdateThread(): ActionUpdateThread = ActionUpdateThread.EDT
}

/**
 * The Commit window's Claude button (#763): a click generates the message, the arrow
 * beside it also offers the settings.
 *
 * An arrow because an IDE toolbar button never hands a right click to its action.
 */
class CommitMessageSplitAction : SplitButtonAction(CommitMessageMenu()) {
    // By default the row picked last takes over the button. Opening the settings once
    // must not leave the button opening them from then on.
    public override fun useDynamicSplitButton(): Boolean = false

    // The IDE otherwise takes the first row that is switched on, so a button built while
    // generating is off would open the settings from then on.
    override fun getMainAction(e: AnActionEvent): AnAction? =
        ActionManager.getInstance().getAction(GENERATE_ACTION_ID) ?: super.getMainAction(e)
}

/** Opens the settings that steer the generated commit message. */
class OpenCommitMessageSettingsAction : AnAction() {
    override fun actionPerformed(e: AnActionEvent) {
        val project = e.project ?: return
        OpenClaudeCodeAction.openTab(project, COMMIT_MESSAGE_SETTINGS_PATH)
    }

    override fun update(e: AnActionEvent) {
        e.presentation.isEnabledAndVisible = e.project != null
        e.presentation.icon = AllIcons.General.Settings
    }

    override fun getActionUpdateThread(): ActionUpdateThread = ActionUpdateThread.BGT
}
