package com.github.yhk1038.claudecodegui.bridge

/**
 * A [NodeProcessManager.RpcHandler] that ignores every request.
 *
 * Used when a caller only needs the backend *process* to be running (so its RPC
 * socket connects and the backend can push state such as HOST_MODE_CHANGED) but
 * has no panel to service IDE-side requests. Registered against a transient panel
 * id and released once the caller is done.
 *
 * Shared by [com.github.yhk1038.claudecodegui.actions.SendSelectionToClaudeAction]
 * (send-selection prewarm) and
 * [com.github.yhk1038.claudecodegui.startup.ChatHostRestoreActivity] (awaiting the
 * first hostMode push to close the PR #146 first-open race).
 */
object NoopRpcHandler : NodeProcessManager.RpcHandler {
    override suspend fun openFile(path: String, line: Int?, column: Int?): Boolean = false
    override suspend fun openFileWithSystemApp(path: String): Boolean = false
    override suspend fun revealFile(path: String): Boolean = false
    override suspend fun openDiff(
        filePath: String,
        oldContent: String,
        newContent: String,
        toolUseId: String?,
        sessionId: String?,
        controlRequestId: String?,
        sessionAllowHolds: Boolean,
    ) {}
    override suspend fun applyDiff(filePath: String, newContent: String, toolUseId: String?): Boolean = false
    override suspend fun rejectDiff(toolUseId: String?) {}
    override suspend fun closeDiff(toolUseId: String) {}
    override suspend fun openDiffTab(toolUseId: String) {}
    override suspend fun closeDiffTab(toolUseId: String) {}
    override suspend fun refreshFiles(paths: List<String>) {}
    override suspend fun createSession(workingDir: String) {}
    override suspend fun newTab(workingDir: String, path: String?) {}
    override suspend fun openTab(path: String, workingDir: String?) {}
    override suspend fun setTabName(panelId: String, name: String) {}
    override suspend fun setPrimarySelection(text: String) {}
    override suspend fun setClipboard(text: String, html: String?) {}
    override suspend fun getClipboard(): ClipboardContents = ClipboardContents.EMPTY
    override suspend fun getPrimarySelection(): String? = null
    override suspend fun openTerminal(workingDir: String) {}
    override suspend fun reviewBaseChanged(
        toolUseId: String,
        filePath: String,
        reason: String,
        overlapsAccepted: Boolean,
        blockedApproval: Boolean,
    ) {}

    override suspend fun redrawReview(
        toolUseId: String,
        filePath: String,
        oldContent: String,
        newContent: String,
    ) {}

    override suspend fun openDevTools(panelId: String?, viewId: String?) {}
    override suspend fun getDevToolsAvailable(panelId: String?, viewId: String?): Boolean = false
    override suspend fun openUrl(url: String) {}
    override suspend fun pickFiles(mode: String, multiple: Boolean, systemDialogAvailable: Boolean): List<String> =
        emptyList()
    override suspend fun saveFile(suggestedName: String, contents: String): String? = null
    override suspend fun updatePlugin() {}
    override suspend fun requiresRestart(): Boolean = false
    override suspend fun getIdeRoot(workingDir: String?): String? = null
    override suspend fun getDebugLogging(): Boolean = false
    override suspend fun setDebugLogging(enabled: Boolean) {}
    override suspend fun showNotification(title: String, body: String, panelId: String?) =
        NotificationOutcome(shown = false, ideFocused = true)

    override suspend fun focusSession(panelId: String?) = Unit
}
