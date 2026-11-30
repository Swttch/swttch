package com.github.yhk1038.claudecodegui.actions

import com.intellij.ide.DataManager
import com.intellij.openapi.actionSystem.DataContext
import com.intellij.openapi.project.Project
import com.intellij.openapi.vcs.VcsDataKeys
import com.intellij.openapi.wm.ToolWindowId
import com.intellij.openapi.wm.ToolWindowManager
import com.intellij.util.ui.UIUtil
import com.intellij.vcs.commit.CommitMessageUi
import java.awt.Component

/**
 * The Commit window a press of the button or of its shortcut is meant for (#763).
 *
 * The shortcut works while the Commit window is open, wherever the cursor is. With no
 * Commit window open the action is off, so the IDE hands the key to whatever else is
 * bound to it.
 */
internal object CommitWindow {
    /**
     * What the action reads the selection and the message field from: [pressed] itself
     * when the press came from inside a Commit UI (the tool window or the commit
     * dialog), otherwise the open Commit tool window. Null when neither is there.
     */
    fun dataContext(project: Project, pressed: DataContext): DataContext? {
        if (reachesCommit(pressed)) return pressed
        val messageField = openMessageField(project) ?: return null
        return DataManager.getInstance().getDataContext(messageField).takeIf(::reachesCommit)
    }

    fun reachesCommit(context: DataContext): Boolean =
        context.getData(VcsDataKeys.COMMIT_WORKFLOW_HANDLER) != null ||
            context.getData(VcsDataKeys.COMMIT_WORKFLOW_UI) != null

    /** The message field the open Commit tool window shows, found from the window since focus is elsewhere. */
    private fun openMessageField(project: Project): Component? {
        val toolWindow = ToolWindowManager.getInstance(project).getToolWindow(ToolWindowId.COMMIT)
        if (toolWindow == null || !toolWindow.isVisible) return null
        // Showing: the window also holds tabs such as Stash, where there is no message to write.
        return UIUtil.uiTraverser(toolWindow.component)
            .filter { it is CommitMessageUi && it.isShowing }
            .first()
    }
}
