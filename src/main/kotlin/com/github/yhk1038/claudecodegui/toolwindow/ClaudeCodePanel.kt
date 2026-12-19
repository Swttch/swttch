package com.github.yhk1038.claudecodegui.toolwindow

import com.github.yhk1038.claudecodegui.actions.OpenClaudeCodeAction
import com.github.yhk1038.claudecodegui.bridge.ClipboardContents
import com.github.yhk1038.claudecodegui.bridge.DebugLoggingWatcher
import com.github.yhk1038.claudecodegui.bridge.NodeProcessManager
import com.github.yhk1038.claudecodegui.bridge.NotificationOutcome
import com.github.yhk1038.claudecodegui.bridge.OpenFileTargets
import com.github.yhk1038.claudecodegui.bridge.RpcUserFacingException
import com.github.yhk1038.claudecodegui.bridge.SystemClipboardReader
import java.awt.Toolkit
import com.github.yhk1038.claudecodegui.bridge.SystemClipboardWriter
import com.github.yhk1038.claudecodegui.bridge.SystemSelectionWriter
import com.github.yhk1038.claudecodegui.editor.ClaudeCodeVirtualFile
import com.github.yhk1038.claudecodegui.editor.ClaudeCodeFileEditor
import com.github.yhk1038.claudecodegui.editor.TabActivity
import com.github.yhk1038.claudecodegui.editor.mayLoadedPageTakeFocus
import com.github.yhk1038.claudecodegui.editor.IdeSelectionDispatcher
import com.github.yhk1038.claudecodegui.hosting.ToolWindowHost
import com.github.yhk1038.claudecodegui.notifications.JcefRuntimeNotifier
import com.github.yhk1038.claudecodegui.platform.EditorOpener
import com.github.yhk1038.claudecodegui.platform.HostAppBundleId
import com.github.yhk1038.claudecodegui.services.devToolsSuspendsJcef
import com.github.yhk1038.claudecodegui.services.ClaudeCodeBrowserService
import com.github.yhk1038.claudecodegui.services.AcceptedRange
import com.github.yhk1038.claudecodegui.services.DiffService
import com.github.yhk1038.claudecodegui.services.ReviewBaseReason
import com.github.yhk1038.claudecodegui.services.DiffTabService
import com.github.yhk1038.claudecodegui.services.EditorTabStateService
import com.github.yhk1038.claudecodegui.services.NodeBackendService
import com.github.yhk1038.claudecodegui.toolwindow.realization.CallbackStaging
import com.github.yhk1038.claudecodegui.toolwindow.realization.LoadingPhase
import com.github.yhk1038.claudecodegui.toolwindow.realization.PanelLoadingMessages
import com.github.yhk1038.claudecodegui.toolwindow.realization.RealizationGate
import com.github.yhk1038.claudecodegui.toolwindow.realization.StuckHintKeys
import com.github.yhk1038.claudecodegui.statusbar.BackendStatusClient
import com.github.yhk1038.claudecodegui.toolwindow.stalled.IdeMenuLabels
import com.github.yhk1038.claudecodegui.toolwindow.stalled.JcefSwitchAdvice
import com.github.yhk1038.claudecodegui.toolwindow.stalled.JcefSwitchAdvisor
import com.github.yhk1038.claudecodegui.toolwindow.stalled.StalledDiagnostics
import com.github.yhk1038.claudecodegui.toolwindow.stalled.StalledEnvironment
import com.github.yhk1038.claudecodegui.toolwindow.stalled.StalledHelpActions
import com.github.yhk1038.claudecodegui.toolwindow.stalled.StalledHelpPanel
import com.github.yhk1038.claudecodegui.platform.PlatformActionInvoker
import com.intellij.openapi.ide.CopyPasteManager
import com.intellij.ide.BrowserUtil
import com.intellij.ide.dnd.DnDEvent
import com.intellij.ide.dnd.DnDManager
import com.intellij.ide.dnd.DnDTarget
import com.intellij.ide.dnd.FileCopyPasteUtil
import com.intellij.ide.dnd.TransferableWrapper
import com.intellij.notification.Notification
import com.intellij.notification.NotificationAction
import com.intellij.notification.NotificationGroupManager
import com.intellij.notification.NotificationType
import com.intellij.openapi.Disposable
import com.intellij.openapi.actionSystem.AnActionEvent
import com.intellij.openapi.application.ApplicationManager
import com.intellij.openapi.application.ModalityState
import com.intellij.openapi.fileChooser.FileChooser
import com.intellij.openapi.fileChooser.FileChooserDescriptor
import com.intellij.openapi.options.SearchableConfigurable
import com.intellij.openapi.options.ShowSettingsUtil
import com.intellij.openapi.diagnostic.Logger
import com.intellij.openapi.editor.colors.EditorColorsManager
import com.intellij.openapi.fileEditor.FileEditorManager
import com.intellij.openapi.fileEditor.OpenFileDescriptor
import com.intellij.openapi.project.DumbService
import com.intellij.openapi.project.Project
import com.intellij.openapi.project.ProjectManager
import com.intellij.openapi.util.Disposer
import com.intellij.openapi.util.SystemInfo
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.openapi.vfs.VirtualFile
import com.intellij.openapi.wm.WindowManager
import com.intellij.psi.PsiElement
import com.intellij.util.ui.UIUtil
import javax.swing.UIManager
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import org.cef.browser.CefBrowser
import org.cef.browser.CefFrame
import org.cef.handler.CefDisplayHandlerAdapter
import org.cef.handler.CefLifeSpanHandlerAdapter
import org.cef.handler.CefLoadHandler
import org.cef.handler.CefLoadHandlerAdapter
import org.cef.handler.CefRequestHandlerAdapter
import org.cef.network.CefRequest
import java.awt.BorderLayout
import java.awt.Component
import java.awt.Desktop
import java.awt.FileDialog
import java.awt.Frame
import java.awt.Image
import java.awt.Point
import java.awt.datatransfer.DataFlavor
import java.awt.datatransfer.Transferable
import java.awt.dnd.DnDConstants
import java.awt.dnd.DropTarget
import java.awt.dnd.DropTargetAdapter
import java.awt.dnd.DropTargetDragEvent
import java.awt.dnd.DropTargetDropEvent
import java.io.File
import javax.swing.JComponent
import javax.swing.JPanel

/**
 * JCEF browser panel that hosts the WebView UI.
 *
 * In the v4 single-backend architecture, all business logic (Claude CLI, sessions,
 * settings, file I/O) lives in the Node.js backend. This panel only:
 * - Manages the JCEF browser component (via [ClaudeCodeBrowserService] pooling)
 * - Starts [NodeProcessManager] to spawn the Node.js backend
 * - Loads `http://localhost:{port}` once the backend is ready
 * - Implements [NodeProcessManager.RpcHandler] for IDE-native operations
 *   (open file, diff viewer, new tab, settings) requested by the Node.js backend
 * - Handles cursor CSS -> Java cursor mapping
 * - Handles title changes, console logging, keyboard shortcuts, DevTools
 *
 * Browser instances are pooled by [ClaudeCodeBrowserService] so that tab
 * move/split operations preserve all WebView state (input, scroll, dialogs).
 */
class ClaudeCodePanel(
    private val project: Project,
    private val tabId: String = "default",
    private val initialPath: String? = null
) : ShrinkablePanel(BorderLayout()), Disposable {

    private val logger = Logger.getInstance(ClaudeCodePanel::class.java)

    /**
     * The path the page is showing now, as the browser last reported it. [initialPath] is only
     * where the panel started; a page loaded again after the user moved to a conversation has
     * to return to that conversation, not to the start (issue #605). It carries the folder the
     * page was working in too, or the conversation is looked up under the project root and
     * reported as missing (issue #622).
     */
    @Volatile
    private var shownPath: String? = null

    // Fills the Linux PRIMARY selection with what the webview reports as selected (#513).
    private val systemSelectionWriter = SystemSelectionWriter()
    private val systemClipboardReader = SystemClipboardReader()
    private val systemSelectionReader = SystemClipboardReader { Toolkit.getDefaultToolkit().systemSelection }
    private val systemClipboardWriter = SystemClipboardWriter()

    // Browser is owned by ClaudeCodeBrowserService, NOT by this panel.
    // This allows the browser to survive dispose-recreate cycles during tab move/split.
    // Returns null when JCEF is not supported (e.g. Android Studio without JCEF JBR).
    private val browserService = ClaudeCodeBrowserService.getInstance(project)
    private var holder: ClaudeCodeBrowserService.BrowserHolder? = null

    // No `browser` / `cursorQuery` / `streamingQuery` accessors here, on purpose.
    //
    // A JCEF type in the SIGNATURE of any member — even a private one — makes this
    // class impossible to instantiate on a runtime without JCEF. Constructing a
    // Component runs Component.isCoalesceEventsOverriden(), which reflects over
    // getDeclaredMethods() and resolves every signature; an absent JCEF class then
    // throws NoClassDefFoundError from inside the JPanel constructor, before the
    // isJcefAvailable() guard in init can run. Android Studio 2026.2 Canary ships
    // without the jcef module, so its class loader has no JBCefJSQuery at all and
    // opening the tool window threw (issue #321).
    //
    // Reflection ignores visibility, so `private` does not help, and writing the
    // type fully-qualified does not either — the bytecode signature is the same.
    // The JCEF objects are reached through `holder` inside method bodies instead,
    // which keeps the class loadable so the guard can run and the fallback panel
    // can be shown. `holder`'s own type is safe: a field type is resolved lazily,
    // only when the field is actually read.

    // Set by installOsrRepaintNudge while an OSR browser is alive; null otherwise
    // (windowed rendering has no ghosts to clear, and there is nothing to nudge
    // before the browser exists). Invoked from the page-driven bridge.
    private var requestRepaintNudge: (() -> Unit)? = null

    /**
     * The IDE balloon currently announcing that this session wants attention.
     *
     * Kept so it can be retired when the announcement has been answered somewhere
     * else — by a click on the desktop banner, which arrives through
     * `focusSession` from the backend rather than through the balloon's own
     * action. The two are one event with two faces (balloon for a user inside the
     * IDE, OS banner for one who walked away), and answering either answers both.
     *
     * Only one is held per panel: a newer notification supersedes the older, which
     * is the same rule the OS banner follows with its group id (SPEC 2.5).
     *
     * Touched only on the EDT, where every notification path here already runs.
     */
    private var attentionBalloon: Notification? = null

    /**
     * Takes this panel's banner down if the user is now looking at the session it announces.
     * Called when the user arrives (IDE focus, tool window shown, tab selected); the banner
     * was only judged when it was raised. Must run on the EDT.
     */
    internal fun dismissBannerIfViewed() {
        val balloon = attentionBalloon
        if (!SessionViewJudge.shouldDismissBanner(
                hasBanner = balloon != null,
                placement = SessionViewJudge.read(project, tabId),
                ideFocused = SessionViewJudge.ideFocused(project),
            )
        ) return
        balloon?.expire()
        attentionBalloon = null
    }

    // One-shot guard so re-attach (tab move/split) does NOT re-schedule realization.
    private val realizationGate = RealizationGate()

    // One-shot guard around realizeBrowser() itself. Three paths can reach it now —
    // DumbService.runWhenSmart, the isDumb poll, and the user pressing the stuck-hint
    // button (issue #464) — and whichever arrives first must be the only one to build
    // a browser. Read and written on the EDT only, which is what makes it safe.
    private val browserRealizationGate = RealizationGate()

    // Callback staging — set by ClaudeCodeFileEditor before the holder exists,
    // flushed onto the holder at realizeBrowser() time. Never overwrites a
    // pooled holder that already has a callback (tab move/split safety).
    private val titleStaging = CallbackStaging<(String) -> Unit>()
    private val pathStaging = CallbackStaging<(String) -> Unit>()
    private val activityStaging = CallbackStaging<(TabActivity) -> Unit>()

    @Volatile
    private var isPanelDisposed: Boolean = false

    // What this panel registered with the backend, handed back on dispose. A split tab has a
    // second panel under the same panelId, with registrations of its own (#753).
    private var registeredRpcHandler: NodeProcessManager.RpcHandler? = null
    private var registeredProgressListener: ((LoadingPhase) -> Unit)? = null

    // Which line the placeholder is currently showing. Tracked so translatePlaceholder()
    // can repaint whatever is up once the catalog finishes loading. Without it, a catalog
    // that arrives after realization started would rewind the label to the indexing line,
    // and the later phases would stay English whenever the catalog arrives after them.
    @Volatile
    private var currentLoadingPhase: LoadingPhase = LoadingPhase.INDEXING_WAIT

    // Title/path change callbacks delegated to BrowserHolder
    // so handlers installed on first panel creation can reach the latest panel's callbacks.
    // All callbacks are no-ops when holder is null (JCEF unavailable).
    var onTitleChanged: ((String) -> Unit)?
        get() = holder?.onTitleChanged ?: titleStaging.current()
        set(value) {
            titleStaging.stage(value)
            holder?.onTitleChanged = value
        }

    var onPathChanged: ((String) -> Unit)?
        get() = holder?.onPathChanged ?: pathStaging.current()
        set(value) {
            pathStaging.stage(value)
            holder?.onPathChanged = value
        }

    var onActivityChanged: ((TabActivity) -> Unit)?
        get() = holder?.onActivityChanged ?: activityStaging.current()
        set(value) {
            activityStaging.stage(value)
            holder?.onActivityChanged = value
        }

    // panelId IS the tabId — one identity across Kotlin (tabId) and the backend
    // (panelId), so backend-side lastFocused routing maps straight back to a Kotlin
    // panel with no separate mapping layer. JCEF only; a browser tab mints its own
    // panelId in resolvePanelId.
    private val panelId = tabId
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    private val backendService = NodeBackendService.getInstance()
    private val diffService: DiffService = DiffService.getInstance(project)

    // Loading label
    private val loadingLabel = javax.swing.JLabel(LoadingPhase.INDEXING_WAIT.message).apply {
        horizontalAlignment = javax.swing.SwingConstants.CENTER
        alignmentX = java.awt.Component.CENTER_ALIGNMENT
        font = font.deriveFont(14f)
    }

    // Shown only once the wait has run long enough to look broken. Hidden until then so
    // a normal start stays a single quiet line. See scheduleStuckHint() and issue #464.
    private val stuckHintLabel = javax.swing.JLabel().apply {
        horizontalAlignment = javax.swing.SwingConstants.CENTER
        alignmentX = java.awt.Component.CENTER_ALIGNMENT
        foreground = UIUtil.getContextHelpForeground()
        isVisible = false
    }

    private val stuckRetryButton = javax.swing.JButton().apply {
        alignmentX = java.awt.Component.CENTER_ALIGNMENT
        isVisible = false
        addActionListener { realizeBrowserOnce() }
    }

    // Holds the placeholder line plus the stuck hint. The label used to be added to
    // BorderLayout.CENTER directly; it lives in a vertical box now so the hint and the
    // button can appear under it without disturbing the centered placeholder.
    private val loadingPanel = JPanel().apply {
        layout = javax.swing.BoxLayout(this, javax.swing.BoxLayout.Y_AXIS)
        isOpaque = false
        add(javax.swing.Box.createVerticalGlue())
        add(loadingLabel)
        add(javax.swing.Box.createVerticalStrut(12))
        add(stuckHintLabel)
        add(javax.swing.Box.createVerticalStrut(8))
        add(stuckRetryButton)
        add(javax.swing.Box.createVerticalGlue())
    }

    // Error panel
    private var errorPanel: JPanel? = null

    /** Listens for the backend's port after the start timeout drew the error screen; see [LatePortWatch]. */
    private var latePortWatch: kotlinx.coroutines.Job? = null

    /** The project root whose backend this panel uses; what [ClaudePanelRegistry] groups panels by. */
    internal val projectBasePath: String get() = project.basePath ?: ""

    /**
     * Whether this panel has a browser. A tab restored with the editor is a panel too, but it
     * builds its browser only when it is first shown, so until then there is no page to load
     * again and nothing for a restart to wait on. [loadWebView] needs the browser and is not
     * to be called on such a panel.
     */
    internal val isRealized: Boolean get() = holder != null

    /**
     * What the IDE hands the keyboard focus to after it selects this tab.
     *
     * After a selection the IDE asks for the focus on the editor's preferred component. That was
     * this panel, a plain container with nothing to type into, so the IDE's own request landed
     * after (and overrode) the one made in [focusBrowserOnSelection], most visibly when the tab
     * was switched from the keyboard. Pointing it at the page makes both requests agree.
     *
     * While the page has the focus this is the component that holds it, so the IDE's request
     * changes nothing. Naming the wrapper around it moved the focus out and back in (#817).
     *
     * Until the browser is built the panel is all there is, as before.
     */
    internal fun preferredFocusTarget(): javax.swing.JComponent =
        focusOwnerInPage() as? javax.swing.JComponent ?: holder?.browser?.component ?: this

    /** Follows the focus this panel holds for a page that is not there yet. */
    private val pendingPageFocus = PendingPageFocus(this)

    /**
     * Whether the page that just finished loading in [browser] may take the keyboard focus.
     *
     * Asks the window for the component it last focused, not for the current focus owner: while
     * another application is in front there is no owner, and the click the user made before
     * switching away still counts. The panel is looked up from the browser, because a tab move
     * puts the same browser into a new panel and the load handler keeps the first one.
     */
    private fun isFocusFreeForLoadedPage(browser: java.awt.Component): Boolean {
        val panel = javax.swing.SwingUtilities.getAncestorOfClass(ClaudeCodePanel::class.java, browser)
            as? ClaudeCodePanel ?: return false
        val focused = javax.swing.SwingUtilities.getWindowAncestor(browser)?.mostRecentFocusOwner
        val selected = FileEditorManager.getInstance(project).selectedEditor
        val anotherChatSelected = selected is ClaudeCodeFileEditor && selected.component !== panel
        val takenBack = panel.pendingPageFocus.wasTakenBack
        panel.pendingPageFocus.stop()
        val free = takenBack || mayLoadedPageTakeFocus(panel, focused, anotherChatSelected)
        logger.info("Page loaded, focus free=$free, takenBack=$takenBack, focused=${focused?.javaClass?.name}")
        return free
    }

    /** Whether the keyboard focus is in this tab, on the page or on the panel waiting for it. */
    internal fun holdsFocus(): Boolean {
        val owner = java.awt.KeyboardFocusManager.getCurrentKeyboardFocusManager().focusOwner ?: return false
        return javax.swing.SwingUtilities.isDescendingFrom(owner, this)
    }

    /**
     * The component in the page's part of the window that has the keyboard focus, if any.
     *
     * Looks inside the browser's component as well: with out-of-process JCEF that component is
     * only a wrapper and the focus sits on its child. Asking the wrapper alone answered no every
     * time, so each repeated request took the focus off the page and put it back, and the caret
     * blinked (#817).
     */
    private fun focusOwnerInPage(): java.awt.Component? {
        val component = holder?.browser?.component ?: return null
        val owner = java.awt.KeyboardFocusManager.getCurrentKeyboardFocusManager().focusOwner ?: return null
        return owner.takeIf { javax.swing.SwingUtilities.isDescendingFrom(it, component) }
    }

    /**
     * Hands the keyboard focus to the page when this tab has just been selected (#621).
     *
     * The IDE selects the tab but leaves the focus where it was (the code editor, a tool
     * window), because the panel is a plain JPanel with nothing to take it. The page then never
     * hears a window `focus`, so the composer's own restore never runs. Once the page has the
     * focus, that restore decides whether the composer gets the caret.
     *
     * Makes one attempt. Re-reads [holder], since a tab move can swap it between attempts,
     * and does nothing once the panel is gone or the tab is no longer on screen.
     */
    internal fun focusBrowserOnSelection() {
        if (tabId == ClaudeSessionsToolWindowFactory.SESSION_PANEL_TAB_ID) return
        if (isPanelDisposed) return
        val current = holder
        if (current == null || !current.browser.component.isShowing) {
            // A tab that was just opened has no page yet. The panel keeps the focus for it, so when
            // the page is ready, a focus found elsewhere is one the user moved (#817). Without this
            // it stays on whatever opened the tab, such as the project tree behind the stripe icon.
            if (isShowing && !holdsFocus()) {
                pendingPageFocus.start()
                requestFocusInWindow()
            }
            return
        }
        if (focusOwnerInPage() == null) current.browser.component.requestFocusInWindow()
        // Swing can already count the browser as focused while the native view is not, and then
        // no focus event comes to move it. Setting it on the browser itself closes that gap.
        current.browser.cefBrowser.setFocus(true)
        // The page's own window-focus restore stands down while a button it left focused on the
        // last visit holds the page's focus. Telling the page the tab was selected covers that.
        try {
            JcefHandlers.executeJavaScript(current.browser, "window.dispatchEvent(new Event('ide-tab-selected'));")
        } catch (e: Exception) {
            logger.warn("Failed to tell the WebView its tab was selected", e)
        }
    }

    // ─── Telling the page whether this tab is on screen ─────────────────
    // The page asks `document.visibilityState`, and on IDE 2024.2 a tab behind another editor
    // tab turns hidden. On 2026.3 it does not: measured on a tab covered by another one, the page
    // still reported visible and kept drawing frames. So the host says it itself. The backend
    // stops the CLI of a session nobody is looking at, and needs this answer to be right.

    /** The listener that watches the browser component being shown or hidden; removed on dispose. */
    private var showingListener: java.awt.event.HierarchyListener? = null

    private fun watchShowing(target: ClaudeCodeBrowserService.BrowserHolder) {
        if (showingListener != null) return
        val listener = java.awt.event.HierarchyListener { event ->
            if (event.changeFlags and java.awt.event.HierarchyEvent.SHOWING_CHANGED.toLong() == 0L) return@HierarchyListener
            tellPageShowing(target)
        }
        target.browser.component.addHierarchyListener(listener)
        showingListener = listener
    }

    private fun tellPageShowing(target: ClaudeCodeBrowserService.BrowserHolder) {
        if (isPanelDisposed) return
        val showing = target.browser.component.isShowing
        try {
            JcefHandlers.executeJavaScript(
                target.browser,
                "window.__ccgHostShowing = $showing;" +
                    "window.dispatchEvent(new CustomEvent('ide-panel-showing', { detail: { showing: $showing } }));",
            )
        } catch (e: Exception) {
            logger.warn("Failed to tell the WebView whether its tab is showing", e)
        }
    }

    // ─── Stalled-screen guide ───────────────────────────────────────────
    // The one page shown over a screen that has not come up, with a restart button, how to
    // quit the IDE completely, and the IDE options to change. See [StalledHelpPanel].
    private var stalledHelp: StalledHelpPanel? = null

    /** The IDE options the guide last found still to be done; kept so a re-render needs no file read. */
    private var stalledAdvice: List<JcefSwitchAdvice> = emptyList()

    // ─── Page cannot reach the backend ──────────────────────────────────
    // The page keeps retrying its own socket for as long as it lives. When a run of those
    // retries fails it tells the IDE, and [recoverConnection] puts the page back on the live
    // backend. See [ConnectionRecovery] for the rule.

    /** True from the moment a load starts until it has finished, whether it worked or not. */
    @Volatile
    private var loadInFlight = false

    /** The one pending load after a load that failed; a second would double the reloads. */
    private var loadRetry: kotlinx.coroutines.Job? = null

    /** True from the moment a restart is asked for until the page has been loaded again from the new backend. */
    @Volatile
    private var restarting = false

    private var restartsTried = 0

    /** How long this load may take before the guide appears. Longer after a restart: a slow computer must not be sent round in circles. */
    private var stallDelayMs = LOAD_STALL_HELP_MS

    /** When the current load began, for the waited-seconds line of the report. */
    private var loadStartedAtMs = 0L

    init {
        val jcef = browserService.jcefAvailability()
        if (!jcef.isUsable) {
            // JCEF unavailable (e.g. Android Studio without JCEF JBR). Fallback panel
            // shown immediately; no background realization will be scheduled.
            // The reason is passed along: an absent-classes IDE and an unsupported
            // runtime need opposite instructions (issue #321).
            add(JcefUnavailablePanel(jcef), BorderLayout.CENTER)
            logger.warn("JCEF is not usable in this runtime ($jcef) — showing fallback panel")
            JcefRuntimeNotifier.notify(project, jcef)
        } else {
            // Browser realization is deferred until addNotify() + DumbService.runWhenSmart.
            // Show the indexing-wait placeholder so the user knows the tab is alive.
            setLoadingPhase(LoadingPhase.INDEXING_WAIT)
            add(loadingPanel, BorderLayout.CENTER)
            ClaudePanelRegistry.register(this)
        }
    }

    override fun addNotify() {
        super.addNotify()
        // JCEF unavailable: nothing to realize, fallback panel already shown.
        if (!browserService.isJcefAvailable()) return
        // One-shot guard. Tab move/split triggers removeNotify→addNotify on a fresh
        // panel instance, where the gate is fresh too. The holder pool inside
        // realizeBrowser() handles reuse via getOrCreate(); the gate only protects
        // against re-entry on THIS panel instance.
        if (!realizationGate.tryAcquire()) return
        scheduleBrowserRealization()
    }

    private fun scheduleBrowserRealization() {
        translatePlaceholder()

        // Path 1 — be told. runWhenSmart runs on the EDT and may execute synchronously if
        // already smart. dispose() may run before this callback fires (user closed the tab
        // mid-indexing); realizeBrowserOnce() guards on isPanelDisposed and project.isDisposed.
        DumbService.getInstance(project).runWhenSmart { realizeBrowserOnce() }

        // Path 2 — ask. runWhenSmart is one-shot, and issue #464 is what happens when its
        // callback never arrives: the panel sits on "Waiting for project indexing..." until
        // the IDE is restarted, with no timeout to rescue it. isDumb is a state read rather
        // than a notification, so this path works whether or not the callback ever fires.
        // Whichever path gets there first wins; browserRealizationGate discards the rest.
        pollUntilIndexingFinishes()

        // Path 3 — let the user out. Only surfaces after the wait has already looked broken.
        scheduleStuckHint()
    }

    /**
     * Repaints the placeholder in the user's Interface Language.
     *
     * The label is built with [LoadingPhase.INDEXING_WAIT] before any catalog is loaded, so
     * it starts out English. Resolving the language means reading `uiLanguage` out of
     * `~/.claude-code-gui/settings.js`, which is disk I/O and therefore must not happen on
     * the EDT — a slow home directory would freeze the very screen this label exists to
     * keep readable. Load off the EDT, then repaint on it.
     */
    private fun translatePlaceholder() {
        scope.launch {
            PanelLoadingMessages.preload()
            ApplicationManager.getApplication().invokeLater {
                if (isPanelDisposed || holder?.isLoaded == true) return@invokeLater
                // Repaints whichever phase is up rather than the indexing line specifically.
                // runWhenSmart can run synchronously on an already-indexed project, so by the
                // time the catalog lands the placeholder may already be further along.
                loadingLabel.text = currentLoadingPhase.message
            }
        }
    }

    /** Moves the placeholder to [phase] and remembers it for [translatePlaceholder]. */
    /** True once [clearLoadingOverlay] has taken the placeholder off the browser. */
    @Volatile
    private var loadingOverlayCleared = false

    /** Set when the main frame reported a load error, read by the next load-end report. */
    @Volatile
    private var mainFrameLoadFailed = false

    /** The layered container holding the browser with the placeholder above it. */
    private var browserLayers: javax.swing.JPanel? = null

    /**
     * Put the browser on screen with the placeholder drawn over it.
     *
     * Both need the panel's centre, and the browser has to be visible to load at
     * a normal speed, so they are stacked rather than swapped: the browser sits
     * in the default layer and the placeholder in the palette layer above it.
     * [javax.swing.JLayeredPane] has no layout manager of its own, so sizes are
     * kept in step by hand through a component listener.
     */
    private fun overlayLoadingOverBrowser(browserComponent: java.awt.Component, startLoad: () -> Unit) {
        // The browser loads at full size from the start, parked just below the
        // visible area; the placeholder holds the part the user can see.
        //
        // Three arrangements were measured before this one. Keeping the browser
        // out of the tree made the same page take 24 seconds instead of 4, every
        // time. Layering the placeholder above it drew nothing at all — the
        // measurement said layer 100 over layer 0, matching sizes, opaque,
        // showing, label present, and the panel still read as empty, because a
        // remote JCEF browser is composited by its own cef_server process and
        // ignores Swing's paint order. Giving the browser no size at all fixed
        // both, but then it laid the page out at 0x0 and re-flowed it on reveal,
        // which the user sees as the chat unfolding from the top-left corner.
        //
        // Parking it at full size costs none of that: the page is laid out once,
        // at the size it will be shown at, and revealing it is a move rather than
        // a resize (issue #292).
        var loadStarted = false
        val stage = object : javax.swing.JPanel(null) {
            override fun doLayout() {
                val w = width
                val h = height
                loadingPanel.setBounds(0, 0, w, h)
                // The stalled-screen guide takes the placeholder's place when it is up.
                stalledHelp?.takeIf { it.parent === this }?.setBounds(0, 0, w, h)
                // Below the bottom edge while loading, exactly in place once done.
                browserComponent.setBounds(0, if (loadingOverlayCleared) 0 else h, w, h)
                // First layout with a real size is the earliest moment the page can
                // be laid out at the size it will be shown at.
                if (!loadStarted && w > 0 && h > 0) {
                    loadStarted = true
                    startLoad()
                }
            }
        }
        // A load starts with the placeholder up and the browser parked. The flag is per load:
        // left set from an earlier one it would put the browser straight over the placeholder
        // of every reload, and keep the stage of that reload from ever being cleared.
        loadingOverlayCleared = false
        // The stage of the load before this one is empty now (the browser and the placeholder
        // move into the new one) but would stay in this panel as a stray child.
        browserLayers?.let { remove(it) }
        browserLayers = stage
        remove(loadingPanel)
        loadingPanel.isOpaque = true
        loadingPanel.background = if (com.intellij.ui.JBColor.isBright()) {
            java.awt.Color(0xFFFFFF)
        } else {
            java.awt.Color(0x1A1A1A)
        }
        stage.add(browserComponent)
        stage.add(loadingPanel)
        add(stage, BorderLayout.CENTER)
        javax.swing.SwingUtilities.invokeLater {
            logger.info(
                "Webview loading off-screen at full size" +
                    " | stage=${stage.width}x${stage.height}" +
                    " browser=${browserComponent.width}x${browserComponent.height}" +
                    "@${browserComponent.x},${browserComponent.y}" +
                    " | placeholder=${loadingPanel.width}x${loadingPanel.height}" +
                    " showing=${loadingPanel.isShowing} label='${loadingLabel.text}'"
            )
        }
    }

    /**
     * Take the placeholder away and leave the browser holding the panel, once.
     *
     * Called from the load handler on a healthy load, and when the user closes the
     * stalled-screen guide. A page that fails to finish never leaves the user under a
     * placeholder forever: [armStalledHelp] puts the guide in its place, and the guide
     * can be closed.
     */
    private fun clearLoadingOverlay(reason: String) {
        javax.swing.SwingUtilities.invokeLater {
            if (isPanelDisposed || loadingOverlayCleared) return@invokeLater
            val layers = browserLayers ?: return@invokeLater
            val b = holder?.browser ?: return@invokeLater
            loadingOverlayCleared = true
            // Move, do not resize: the browser already holds the final size, so
            // this only slides it up over the placeholder and drops the latter.
            layers.remove(loadingPanel)
            stalledHelp?.let { layers.remove(it) }
            // The page came up: the next load gets the ordinary wait again.
            if (reason == "load finished") stallDelayMs = LOAD_STALL_HELP_MS
            layers.doLayout()
            layers.revalidate()
            layers.repaint()
            logger.info(
                "Loading placeholder cleared ($reason)" +
                    " | browser=${b.component.width}x${b.component.height}" +
                    "@${b.component.x},${b.component.y}"
            )
        }
    }

    /**
     * Put the stalled-screen guide up if the load handler has not reported by then.
     *
     * Tied to the stage it was armed for. A panel reloads into a new stage while
     * the previous one's alarm is still pending, and that alarm used to fire
     * against whatever stage was current — measured, a timer armed for one panel
     * took the placeholder off the next one three seconds after it appeared
     * (issue #292).
     *
     * This used to clear the placeholder instead, which left the user on a blank
     * browser with nothing to do. The guide stays up until the page loads or the user
     * closes it, and closing it is what reveals a page that is in fact showing.
     */
    private fun armStalledHelp() {
        val armedFor = browserLayers ?: return
        com.intellij.util.Alarm(com.intellij.util.Alarm.ThreadToUse.SWING_THREAD, this)
            .addRequest({
                // A load error may have put the guide up already; do not draw it twice.
                if (browserLayers === armedFor && stalledHelp?.parent !== armedFor) showStalledHelp(armedFor)
            }, stallDelayMs.toInt())
    }

    /** The load failed outright, so waiting out the usual delay would only leave an error page. */
    private fun showStalledHelpNow() {
        javax.swing.SwingUtilities.invokeLater {
            val stage = browserLayers ?: return@invokeLater
            if (stalledHelp?.parent !== stage) showStalledHelp(stage)
        }
    }

    /**
     * Shows the guide in the placeholder's place. Reads the IDE's settings file, so the
     * state of each option is worked out off the EDT first.
     */
    private fun showStalledHelp(stage: javax.swing.JPanel) {
        if (isPanelDisposed || project.isDisposed || loadingOverlayCleared) return
        val separateProcess = holder?.isOsr == true
        scope.launch {
            val advice = JcefSwitchAdvisor.advise(StalledEnvironment.read(separateProcess))
            javax.swing.SwingUtilities.invokeLater {
                // The load may have finished, or been replaced by another, while the file was read.
                if (isPanelDisposed || loadingOverlayCleared || browserLayers !== stage) return@invokeLater
                stalledAdvice = advice
                val help = stalledHelp ?: StalledHelpPanel(stalledHelpActions()).also { stalledHelp = it }
                help.renderFromTop(advice, restarting)
                stage.remove(loadingPanel)
                if (help.parent !== stage) stage.add(help)
                stage.doLayout()
                stage.revalidate()
                stage.repaint()
                logger.info(
                    "Stalled-screen guide shown after ${waitedSeconds()}s" +
                        " (separateProcessBrowser=$separateProcess, options=${advice.joinToString { "${it.switch}:${it.state}" }})"
                )
            }
        }
    }

    private fun waitedSeconds(): Long =
        if (loadStartedAtMs == 0L) 0 else (System.currentTimeMillis() - loadStartedAtMs) / 1000

    private fun stalledHelpActions() = StalledHelpActions(
        restart = { restartFromGuide() },
        openSettingsFile = { openSettingsFile() },
        copy = { text -> CopyPasteManager.getInstance().setContents(java.awt.datatransfer.StringSelection(text)) },
        copyReport = { copyReport() },
        openIssuePage = { BrowserUtil.browse(ISSUE_PAGE_URL) },
        dismiss = {
            logger.info("Stalled-screen guide closed by the user after ${waitedSeconds()}s")
            clearLoadingOverlay("guide closed by the user")
        },
    )

    /** Asks the IDE to open the same file its Help menu's "Edit Custom Properties" opens. */
    private fun openSettingsFile() {
        val opened = PlatformActionInvoker.invokeActionById(
            IdeMenuLabels.EDIT_CUSTOM_PROPERTIES_ACTION_ID,
            stalledHelp ?: this,
            "ClaudeCodeStalledHelp",
        )
        logger.info("Stalled-screen guide: open the settings file (action found=$opened)")
    }

    private fun copyReport() {
        val base = projectBasePath
        val report = StalledDiagnostics.build(
            StalledDiagnostics.Facts(
                waitedSeconds = waitedSeconds(),
                restartsTried = restartsTried,
                separateProcessBrowserInUse = holder?.isOsr == true,
                advice = stalledAdvice,
                backendLifecycle = backendService.lifecycleOf(base)?.name ?: "none",
                backendPortKnown = backendService.portOf(base) != null,
                remoteClientAttached = com.github.yhk1038.claudecodegui.remotedev.ClientPortForwarder
                    .attachedClients().isNotEmpty(),
            ),
        )
        CopyPasteManager.getInstance().setContents(java.awt.datatransfer.StringSelection(report))
        logger.info("Stalled-screen guide: report copied (${report.length} chars)")
    }

    /**
     * The guide's restart button, and the status-bar card's: restart the backend once for
     * every panel of this project and load each of them again from the new one.
     */
    private fun restartFromGuide() {
        if (restarting) return
        restartsTried += 1
        // A computer slow enough to need this guide must not be sent round in circles by a
        // restart that gives the next load no longer than the last.
        stallDelayMs = LOAD_STALL_HELP_AFTER_RESTART_MS
        logger.info("Stalled-screen guide: restart asked for after ${waitedSeconds()}s (restart #$restartsTried)")
        stalledHelp?.render(stalledAdvice, restarting = true)
        ClaudePanelRegistry.restart(projectBasePath)
    }

    /** Called for every panel of the project when a restart of its backend begins. */
    internal fun markRestarting() {
        restarting = true
        stalledHelp?.let { help ->
            javax.swing.SwingUtilities.invokeLater { help.render(stalledAdvice, restarting = true) }
        }
    }

    /** Called for every panel of the project once the restart has been asked of the backend: wait for its port, then load from it. */
    internal fun awaitRestartedBackend() {
        if (!isRealized) {
            // Never shown, so nothing was loaded from the old backend and it waits on nothing.
            restarting = false
            return
        }
        scope.launch {
            try {
                awaitBackendAfterManualStart()
            } finally {
                restarting = false
            }
        }
    }

    /**
     * Loads the page again from the backend's current port, building the address anew. The
     * browser's own refresh would ask the old address again, which is the one thing that
     * does not help when the port is what changed.
     */
    internal fun reloadFromCurrentPort() {
        // Not shown yet: it loads from the backend's current port when it is first shown.
        if (!isRealized) return
        val port = backendService.portOf(projectBasePath)
        if (port == null) {
            logger.info("Reload asked for but the backend has no port; restarting it instead")
            ClaudePanelRegistry.restart(projectBasePath)
            return
        }
        logger.info("Reloading the panel from backend port $port")
        loadWebView(port)
    }

    /** The page reports that a run of its own reconnect attempts failed. See [ConnectionRecovery]. */
    internal fun onPageConnectionLost() = recoverConnection("The page could not reach the backend")

    /** Puts the page back on the backend the status widget shows, when [ConnectionRecovery] says to. */
    private fun recoverConnection(why: String) {
        if (!isRealized || isPanelDisposed || project.isDisposed) return
        val base = projectBasePath
        val port = backendService.portOf(base)
        val action = ConnectionRecovery.decide(
            backendRunning = backendService.lifecycleOf(base) == NodeProcessManager.Lifecycle.RUNNING,
            port = port,
            restarting = restarting,
            loadInFlight = loadInFlight,
            backendAnswering = backendService.isBackendAnswering(base),
        )
        if (action == ConnectionRecovery.Action.ASK_AGAIN_LATER) {
            askAgainLater(why)
            return
        }
        if (action != ConnectionRecovery.Action.LOAD_AGAIN || port == null) return
        logger.info("$why; loading the panel again from backend port $port")
        scope.launch { loadWebView(port) }
    }

    /** A load that failed outright left no page to report anything: ask for it again at the page's own pace. */
    private fun retryLoadAfterFailure() = askAgainLater("The page did not load")

    /** One pending ask at a time, at the page's own pace; [recoverConnection] decides again when it comes. */
    private fun askAgainLater(why: String) {
        if (loadRetry?.isActive == true) return
        loadRetry = scope.launch {
            delay(PageRetry.INTERVAL_MS)
            recoverConnection(why)
        }
    }

    private fun setLoadingPhase(phase: LoadingPhase) {
        currentLoadingPhase = phase
        loadingLabel.text = phase.message
    }

    /**
     * Polls [DumbService.isDumb] until indexing is over, then realizes the browser.
     *
     * Deliberately does NOT replace [DumbService.runWhenSmart]. Swapping one notification
     * API for another would be a guess, because we still do not know why the callback goes
     * missing. Asking for the current state instead is the one approach that holds either way.
     */
    private fun pollUntilIndexingFinishes() {
        scope.launch {
            while (true) {
                delay(INDEXING_POLL_INTERVAL_MS)
                if (isPanelDisposed || project.isDisposed) return@launch
                if (browserRealizationGate.isAcquired()) return@launch
                // isDumb is read on the EDT, where the answer cannot change underneath the
                // decision that follows it.
                ApplicationManager.getApplication().invokeLater {
                    if (isPanelDisposed || project.isDisposed) return@invokeLater
                    if (browserRealizationGate.isAcquired()) return@invokeLater
                    if (!DumbService.getInstance(project).isDumb) realizeBrowserOnce()
                }
            }
        }
    }

    /**
     * After [INDEXING_WAIT_HINT_DELAY_MS], explains the wait and offers a way past it.
     *
     * Runs on its own timer rather than inside the poll loop on purpose: if the poll is the
     * reason the panel is stuck, a hint scheduled inside it would never appear either.
     *
     * Which wording applies is decided by asking [DumbService.isDumb] at that moment, since
     * the two situations that reach this point are opposites. Indexing still running means
     * nothing has failed and the user is merely waiting. Indexing already finished means
     * both paths above missed it, and the wait itself is the malfunction.
     */
    private fun scheduleStuckHint() {
        scope.launch {
            delay(INDEXING_WAIT_HINT_DELAY_MS)
            if (isPanelDisposed || project.isDisposed) return@launch
            if (browserRealizationGate.isAcquired()) return@launch
            ApplicationManager.getApplication().invokeLater {
                if (isPanelDisposed || project.isDisposed) return@invokeLater
                if (browserRealizationGate.isAcquired()) return@invokeLater
                showStuckHint(stillIndexing = DumbService.getInstance(project).isDumb)
            }
        }
    }

    /**
     * Takes the stuck hint back down. Used when the placeholder is re-shown for a reason
     * that has nothing to do with indexing (a backend reboot or retry), where asking about
     * project indexing would point the user at the wrong thing entirely.
     */
    private fun hideStuckHint() {
        stuckHintLabel.isVisible = false
        stuckRetryButton.isVisible = false
    }

    private fun showStuckHint(stillIndexing: Boolean) {
        val hintKey = if (stillIndexing) StuckHintKeys.STILL_INDEXING else StuckHintKeys.INDEXING_DONE
        val actionKey =
            if (stillIndexing) StuckHintKeys.STILL_INDEXING_ACTION else StuckHintKeys.INDEXING_DONE_ACTION
        stuckHintLabel.text = PanelLoadingMessages.get(hintKey)
        stuckRetryButton.text = PanelLoadingMessages.get(actionKey)
        stuckHintLabel.isVisible = true
        stuckRetryButton.isVisible = true
        loadingPanel.revalidate()
        loadingPanel.repaint()
        logger.info("Browser realization still pending after ${INDEXING_WAIT_HINT_DELAY_MS}ms (stillIndexing=$stillIndexing)")
    }

    /**
     * Realizes the browser at most once, on the EDT, no matter which path called.
     *
     * Runs inline when already on the EDT so the common case (indexing finished before the
     * tab opened, runWhenSmart firing synchronously) still builds the browser within
     * addNotify() instead of showing the placeholder for an extra frame.
     */
    private fun realizeBrowserOnce() {
        val app = ApplicationManager.getApplication()
        if (app.isDispatchThread) realizeBrowserGuarded() else app.invokeLater { realizeBrowserGuarded() }
    }

    private fun realizeBrowserGuarded() {
        if (isPanelDisposed || project.isDisposed) return
        if (!browserRealizationGate.tryAcquire()) return
        realizeBrowser()
    }

    private fun realizeBrowser() {
        // Acquire (or reuse) the pooled browser holder. Null means the browser could
        // not be built: either JCEF went away between init and now, or the runtime's
        // JCEF disagrees with the platform's and construction threw (issue #295).
        // Swapping the placeholder for an explanation matters more than the
        // distinction — leaving the label up is what users saw as a blank window.
        val acquired = browserService.getOrCreate(tabId) ?: run {
            logger.warn("Could not create a JCEF browser for tab: $tabId — showing runtime mismatch panel")
            remove(loadingPanel)
            add(JcefRuntimeMismatchPanel(), BorderLayout.CENTER)
            revalidate()
            repaint()
            return
        }
        holder = acquired

        // Flush staged callbacks. flush() refuses to overwrite an existing holder
        // callback, so pooled-holder wiring from a previous panel survives.
        titleStaging.flush(acquired.onTitleChanged) { acquired.onTitleChanged = it }
        pathStaging.flush(acquired.onPathChanged) { acquired.onPathChanged = it }
        activityStaging.flush(acquired.onActivityChanged) { acquired.onActivityChanged = it }

        val b = acquired.browser
        watchShowing(acquired)

        if (acquired.isLoaded) {
            // Browser already loaded (tab move/split): detach from previous parent if any,
            // remove the placeholder label, and re-attach.
            val parent = b.component.parent
            if (parent != null && parent !== this) {
                parent.remove(b.component)
            }
            remove(loadingPanel)
            add(b.component, BorderLayout.CENTER)
            revalidate()
            repaint()
            logger.info("Reattached existing JCEF browser for tab: $tabId")
        } else {
            // First load — switch the placeholder to the next phase.
            setLoadingPhase(LoadingPhase.BACKEND_START)
            revalidate()
            repaint()
        }

        // Install JCEF handlers only once per browser instance.
        if (!acquired.handlersInstalled) {
            setupBrowserHandlers()
            acquired.handlersInstalled = true
        }

        // macOS Emacs text keys (issue #506). Called on every realization, not
        // once per holder: the guard registers its shortcut action only the first
        // time it sees this component, and every later call re-points the
        // callback at this panel, so a moved tab reports through the panel that
        // owns the component now rather than through a disposed one.
        EmacsTextKeyShortcutGuard.install(b.component) { letter, shift -> sendEmacsTextKey(letter, shift) }
        // Undo/Redo keystrokes (issue #495), installed and re-pointed the same way.
        EditHistoryShortcutGuard.install(b.component) { command -> sendEditHistoryCommand(command) }
        // Ctrl+Alt+I cycles the chat's Transcript view, installed and re-pointed the same way.
        TranscriptViewShortcutGuard.install(b.component) { sendCycleTranscriptView() }

        // Install native (Swing/IDE) drag-and-drop bridge once per holder.
        if (!acquired.nativeDropBridgeInstalled) {
            setupNativeDropBridge()
            acquired.nativeDropBridgeInstalled = true
        }

        // OSR-only: install the stale-paint repaint nudge once per holder. Windowed
        // (non-OSR) browsers don't leave leftover edge pixels, so we skip it there.
        if (acquired.isOsr && !acquired.repaintNudgeInstalled) {
            installOsrRepaintNudge()
            acquired.repaintNudgeInstalled = true
        }

        // Mirror the backend's start sub-phases in the placeholder label so a slow
        // start (heavy .zshrc shell-PATH capture, first-run extraction) reads as
        // progress, not a frozen screen. Registered BEFORE ensureStarted so the first
        // emitted phase is not missed. See issue #97.
        val progressListener: (LoadingPhase) -> Unit = { phase ->
            ApplicationManager.getApplication().invokeLater {
                if (!isPanelDisposed && holder?.isLoaded != true) {
                    setLoadingPhase(phase)
                }
            }
        }
        registeredProgressListener = progressListener
        backendService.addProgressListener(project.basePath ?: "", panelId, progressListener)

        // Register RPC handler for this panel.
        val rpcHandler = createRpcHandler()
        registeredRpcHandler = rpcHandler
        backendService.ensureStarted(project.basePath ?: "", panelId, rpcHandler)

        // Load URL only if not already loaded.
        if (!acquired.isLoaded) {
            scope.launch {
                try {
                    // Bound the wait: without a timeout a backend that never prints its
                    // PORT line (and never exits) leaves the panel stuck on the
                    // placeholder forever. withTimeoutOrNull returns null on timeout —
                    // and, being non-throwing, never trips the CancellationException
                    // re-throw below (TimeoutCancellationException is a subclass). #97.
                    val port = withTimeoutOrNull(BACKEND_START_TIMEOUT_MS) {
                        backendService.awaitPort(project.basePath ?: "")
                    }
                    if (port == null) {
                        logger.warn("Node.js backend did not become ready within ${BACKEND_START_TIMEOUT_MS}ms")
                        val diag = backendService.recentBackendDiagnostics(project.basePath ?: "")
                        javax.swing.SwingUtilities.invokeLater {
                            showBackendError("Backend did not become ready within ${BACKEND_START_TIMEOUT_MS / 1000} seconds.", diag)
                            watchForLatePort()
                        }
                        return@launch
                    }
                    loadWebView(port)
                } catch (e: CancellationException) {
                    // Panel/tab closed before the backend port was ready — a normal
                    // shutdown, not a failure. Re-throw so it isn't logged as an error.
                    throw e
                } catch (e: Exception) {
                    logger.error("Failed to start Node.js backend", e)
                    val diag = backendService.recentBackendDiagnostics(project.basePath ?: "")
                    javax.swing.SwingUtilities.invokeLater {
                        showBackendError(e.message ?: "Unknown error", diag)
                    }
                }
            }
        }
    }

    // ─── Browser handlers (JCEF) ────────────────────────────────────

    // Called only from realizeBrowser() — the holder is guaranteed non-null here.
    private fun setupBrowserHandlers() {
        val h = holder!!
        val b = h.browser
        val cq = h.cursorQuery
        val sq = h.streamingQuery
        // The lambdas below must not capture `b` or mention JBCefJSQuery.Response,
        // or Kotlin lowers them into static methods ON THIS CLASS whose signatures
        // name a JCEF type — which AWT resolves in the JPanel constructor, bringing
        // back issue #321. Capturing the plain AWT component keeps them clean, and
        // the Response values are built by JcefHandlers, outside this class.
        val browserComponent: java.awt.Component = b.component

        // Handle CSS cursor changes from WebView
        JcefHandlers.onQuery(cq) { cursorName: String ->
            val javaCursorType = when (cursorName) {
                "text" -> java.awt.Cursor.TEXT_CURSOR
                "pointer" -> java.awt.Cursor.HAND_CURSOR
                "move" -> java.awt.Cursor.MOVE_CURSOR
                "crosshair" -> java.awt.Cursor.CROSSHAIR_CURSOR
                "wait" -> java.awt.Cursor.WAIT_CURSOR
                "grab", "grabbing" -> java.awt.Cursor.MOVE_CURSOR
                "col-resize", "e-resize", "w-resize", "ew-resize" -> java.awt.Cursor.E_RESIZE_CURSOR
                "row-resize", "n-resize", "s-resize", "ns-resize" -> java.awt.Cursor.N_RESIZE_CURSOR
                "nw-resize", "se-resize", "nwse-resize" -> java.awt.Cursor.NW_RESIZE_CURSOR
                "ne-resize", "sw-resize", "nesw-resize" -> java.awt.Cursor.NE_RESIZE_CURSOR
                "not-allowed", "no-drop" -> java.awt.Cursor.DEFAULT_CURSOR
                else -> java.awt.Cursor.DEFAULT_CURSOR
            }
            javax.swing.SwingUtilities.invokeLater {
                browserComponent.cursor = java.awt.Cursor.getPredefinedCursor(javaCursorType)
            }
        }

        // Handle streaming state changes from WebView.
        //
        // "repaint" rides this same channel rather than getting a JBCefJSQuery of its
        // own: a second query would mean another field on the pooled BrowserHolder and
        // another object to keep alive across tab move/split, for a message that is
        // just "the page changed, push a frame".
        JcefHandlers.onQuery(sq) { state: String ->
            if (state == "repaint") {
                requestRepaintNudge?.invoke()
            } else if (state == "connection-lost") {
                onPageConnectionLost()
            } else {
                holder!!.onActivityChanged?.invoke(TabActivity.fromReport(state))
            }
        }

        // Inject scripts on page load
        b.jbCefClient.addLoadHandler(object : CefLoadHandlerAdapter() {
            override fun onLoadError(
                browser: CefBrowser,
                frame: CefFrame,
                errorCode: CefLoadHandler.ErrorCode,
                errorText: String?,
                failedUrl: String?,
            ) {
                // A navigation replaced by another reports ERR_ABORTED; that is not a failure.
                if (frame.isMain && errorCode != CefLoadHandler.ErrorCode.ERR_ABORTED) {
                    logger.warn("WebView failed to load: $errorCode ${errorText ?: ""}")
                    mainFrameLoadFailed = true
                }
            }

            override fun onLoadEnd(browser: CefBrowser, frame: CefFrame, httpStatusCode: Int) {
                // The browser calls this for its own error page too. That page is not the
                // webview, so it must neither be treated as loaded nor take the guide away.
                if (frame.isMain && mainFrameLoadFailed) {
                    mainFrameLoadFailed = false
                    loadInFlight = false
                    showStalledHelpNow()
                    retryLoadAfterFailure()
                    return
                }
                if (frame.isMain) {
                    // Mark JCEF environment so detectRuntime() in environment.ts can detect
                    // the JetBrains environment and select JetBrainsAdapter over BrowserAdapter.
                    frame.executeJavaScript("window.__JCEF__ = true;", frame.url, 0)
                    // Inject the current IDE LAF theme so SettingsContext can resolve
                    // SYSTEM mode against the IDE rather than the OS prefers-color-scheme.
                    val ideTheme = if (com.intellij.ui.JBColor.isBright()) "light" else "dark"
                    frame.executeJavaScript("window.__IDE_THEME__ = '$ideTheme';", frame.url, 0)
                    // Mirror the IDE's current theme colors as CSS variables so the
                    // WebView can render flush against the IDE surface (issue #267).
                    // The variables are always injected; index.css only consumes them
                    // when the user enables "sync with IDE theme".
                    val colorsJs = ideColorsScript()
                    if (colorsJs.isNotEmpty()) {
                        frame.executeJavaScript(
                            colorsJs + markIdeColorsAvailableJs() + logIdeColorsJs(),
                            frame.url,
                            0,
                        )
                    }
                    // These build the script text rather than injecting it themselves,
                    // so that no member of ClaudeCodePanel takes a CefFrame — see the
                    // note next to `holder` (issue #321). Injection happens here, inside
                    // this anonymous handler, which is a class of its own.
                    frame.executeJavaScript(cursorTrackingScript(), frame.url, 0)
                    frame.executeJavaScript(streamingStateBridgeScript(), frame.url, 0)
                    // After the streaming bridge: the repaint reporter calls through it.
                    frame.executeJavaScript(repaintNudgeBridgeScript(), frame.url, 0)
                    installImeWorkaround()
                    clearLoadingOverlay("load finished")
                    loadInFlight = false
                    logger.info("WebView loaded successfully")
                    // The webview (IDE-selection chip consumer) just reloaded, so
                    // any previously shown context chips are gone. Re-query the IDE's
                    // CURRENT active editor file and push it to the backend so its
                    // lastIdeSelection is synchronized to whatever the user is viewing
                    // now — not the stale file that was focused just before the tool
                    // window closed (while closed, Gate 2 in scheduleDispatch
                    // suppressed focus changes, so the backend can hold an old value).
                    // dispatchActiveEditor clears the dedup cache first, so the current
                    // file is sent even if its key matches the last pre-close dispatch.
                    // The webview subscribes to IDE_SELECTION after onLoadEnd, but the
                    // backend's addConnection replays lastIdeSelection to the freshly
                    // connected webview once the subscription is established, so this
                    // backend-update-on-open is what restores the correct chip.
                    IdeSelectionDispatcher.dispatchActiveEditor(project)
                    // Grab OS focus ONLY for the active, on-screen tab. The grab itself is
                    // needed — it's what lets the WebView focus its input textarea. The
                    // earlier UNCONDITIONAL grab was the bug: when several tabs realize at
                    // once (session restore) and the left tool window also held focus, they
                    // all fought and the CEF native component could not settle, toggling
                    // focusOwner null <-> CefBrowserWr$3 ~10x/s (visible flicker). Gating on
                    // isShowing limits the grab to the single visible tab — input focus works,
                    // background-restored tabs don't pile on. The left session panel never grabs.
                    //
                    // Loading takes long enough for the user to click somewhere else meanwhile,
                    // such as the other half of a split (#817), so it also has to be this tab
                    // that holds the focus when the page is ready.
                    if (tabId != ClaudeSessionsToolWindowFactory.SESSION_PANEL_TAB_ID) {
                        javax.swing.SwingUtilities.invokeLater {
                            if (b.component.isShowing && isFocusFreeForLoadedPage(b.component)) {
                                b.component.requestFocusInWindow()
                            }
                        }
                    }
                }
            }
        }, b.cefBrowser)

        // Install LAF (IDE theme) change listener — once per browser holder.
        // The listener lifetime is tied to the holder (not the panel) so it
        // survives tab move/split. Removed in ClaudeCodeBrowserService.release().
        installLafListener()

        // Title change detection, address change tracking, and console log capture
        b.jbCefClient.addDisplayHandler(object : CefDisplayHandlerAdapter() {
            override fun onAddressChange(browser: CefBrowser?, frame: CefFrame?, url: String?) {
                if (url != null && frame?.isMain == true) {
                    try {
                        val uri = java.net.URI(url)
                        shownPath = pathToReturnTo(uri)
                        holder!!.onPathChanged?.invoke(uri.path)
                    } catch (_: Exception) { /* ignore malformed URLs */ }
                }
            }

            override fun onTitleChange(browser: CefBrowser?, title: String?) {
                if (title != null && title.isNotBlank()) {
                    holder!!.onTitleChanged?.invoke(title)
                }
            }

            override fun onConsoleMessage(
                browser: CefBrowser?,
                level: org.cef.CefSettings.LogSeverity?,
                message: String?,
                source: String?,
                line: Int
            ): Boolean {
                val logPrefix = "[WebView]"
                // WebView console messages reflect WebView runtime state (e.g. not
                // logged in, claude CLI not found, request timeouts) — these are
                // recoverable conditions, not plugin defects. Never route them to
                // logger.error(), which the IDE surfaces as a fatal "Internal Error"
                // dialog. Cap WebView errors at WARNING so they stay in the log
                // without alarming the user. See issue #76.
                when (level) {
                    org.cef.CefSettings.LogSeverity.LOGSEVERITY_ERROR ->
                        logger.warn("$logPrefix $message (source: $source:$line)")
                    org.cef.CefSettings.LogSeverity.LOGSEVERITY_WARNING ->
                        logger.warn("$logPrefix $message")
                    // console.debug arrives as VERBOSE (JCEF has no DEBUG constant).
                    // Keep it off INFO: per-event bridge traces wrote ~10 MB of
                    // idea.log per 25 minutes. Opt in through Debug Log Settings.
                    // See issue #723.
                    org.cef.CefSettings.LogSeverity.LOGSEVERITY_VERBOSE ->
                        logger.debug("$logPrefix $message")
                    else ->
                        logger.info("$logPrefix $message")
                }
                return false
            }
        }, b.cefBrowser)

        // Keyboard handler: prevent IDE from intercepting WebView shortcuts
        b.jbCefClient.addKeyboardHandler(
            WebViewKeyboardHandler(),
            b.cefBrowser
        )

        // Primary native-DnD hook for the JCEF surface. CEF asks every drag whether the
        // embedder wants to handle it before it does anything else (download / navigate /
        // open-in-new-tab). We swallow file drops here, extract the paths off CefDragData,
        // and route them to the composer; returning true cancels CEF's own handling so the
        // tab can't jump to about:blank#blocked.
        // CefDragHandler only has onDragEnter (no onDrop hook), and the page-level
        // dataTransfer can't carry absolute file paths for security reasons. So:
        //   1. On drag-enter, stash what CEF names the files on the backend (NATIVE_DROP),
        //   2. Return false so CEF forwards the drag as HTML5 events,
        //   3. The webview's drop handler issues NATIVE_DROP_FLUSH, which makes
        //      the backend replay the stashed paths back as NATIVE_DROP_ENTRIES.
        // Net effect: attach happens on drop (not on hover) AND uses real OS
        // paths. CEF can give only a file's name (macOS, and Windows on IDEA
        // 2024.2). A drag from the IDE itself still has the paths (IdeDragWatch);
        // otherwise the backend looks them up before it replays the entry.
        val ideDrag = IdeDragWatch { transferable -> extractDroppedFiles(transferable).map { File(it.path) } }
        Disposer.register(this, Disposable { ideDrag.dispose() })
        JcefHandlers.onFileDrag(b) { names ->
            logger.debug("[NativeDrop] CefDragHandler.onDragEnter stashing ${names.size} file(s)")
            val files = names.map { name ->
                val path = ideDraggedPath(cefDraggedPath(name), ideDrag.files)
                val file = File(path)
                DroppedFile(path, file.isAbsolute && file.isDirectory)
            }
            dispatchNativeDrop(files)
        }

        // Safety net: if a file:// navigation still slips through (e.g. via the JS layer),
        // cancel it before CEF's popup blocker jumps the tab to about:blank#blocked.
        b.jbCefClient.addRequestHandler(object : CefRequestHandlerAdapter() {
            override fun onBeforeBrowse(
                browser: CefBrowser?,
                frame: CefFrame?,
                request: CefRequest?,
                userGesture: Boolean,
                isRedirect: Boolean,
            ): Boolean {
                val url = request?.url ?: return false
                // An inline visual may not take its frame, or one it made, to another address: what it
                // wrote into the address would leave the computer. Cancelled here, because this
                // browser crashes when a page's own policy is what blocks a frame.
                if (frame != null && !frame.isMain &&
                    isVisualLeaving(url, generateSequence(frame) { it.parent }.map { it.name })
                ) {
                    // Without the address, which may hold what the visual tried to send.
                    logger.info("[ClaudeCodePanel] Navigation cancelled: a visual tried to load another address")
                    return true
                }
                // A click that would take the chat tab itself to an outside page
                // (e.g. a target="_blank" link whose popup never reached
                // onBeforePopup) goes to the browser instead; the tab only ever
                // shows our localhost UI. Programmatic loads have no user gesture.
                if (userGesture && !isRedirect && frame?.isMain == true && isExternalWebUrl(url)) {
                    logger.debug("[ClaudeCodePanel] Navigation blocked (external): $url -> BrowserUtil.browse")
                    ApplicationManager.getApplication().invokeLater { BrowserUtil.browse(url) }
                    return true
                }
                if (!url.startsWith("file://")) return false
                val droppedPath = runCatching { java.net.URI(url).path }.getOrNull()
                if (droppedPath.isNullOrBlank()) return true
                val file = File(droppedPath)
                logger.debug("Intercepted JCEF file:// navigation as native drop: $droppedPath (isDir=${file.isDirectory})")
                dispatchNativeDrop(listOf(DroppedFile(file.absolutePath, file.isDirectory)), alreadyDropped = true)
                return true
            }
        }, b.cefBrowser)

        // Life span handler: intercept window.open() popups and route them correctly
        b.jbCefClient.addLifeSpanHandler(object : CefLifeSpanHandlerAdapter() {
            override fun onBeforePopup(
                browser: CefBrowser?,
                frame: CefFrame?,
                targetUrl: String?,
                targetFrameName: String?
            ): Boolean {
                if (targetUrl.isNullOrBlank()) return true

                ApplicationManager.getApplication().invokeLater {
                    try {
                        val uri = java.net.URI(targetUrl)
                        val host = uri.host ?: ""
                        val isLocalhost = host == "localhost" || host == "127.0.0.1"

                        if (!isLocalhost) {
                            // External URL — open in OS browser
                            logger.debug("[ClaudeCodePanel] Popup blocked (external): $targetUrl -> BrowserUtil.browse")
                            BrowserUtil.browse(targetUrl)
                            return@invokeLater
                        }

                        val path = uri.path ?: "/"
                        when {
                            path == "/sessions/new" || path.startsWith("/sessions/new?") -> {
                                logger.debug("[ClaudeCodePanel] Popup blocked: $targetUrl -> new session tab")
                                OpenClaudeCodeAction.newTab(project)
                            }
                            else -> {
                                logger.debug("[ClaudeCodePanel] Popup blocked: $targetUrl -> tab at path $path")
                                OpenClaudeCodeAction.openTab(project, path)
                            }
                        }
                    } catch (e: Exception) {
                        logger.warn("[ClaudeCodePanel] Failed to handle popup URL: $targetUrl", e)
                    }
                }
                return true // Always block JCEF from opening the popup natively
            }
        }, b.cefBrowser)
    }

    /**
     * Script for the streaming state bridge, so the WebView can notify Kotlin of
     * streaming changes via JBCefJSQuery instead of encoding state into document.title.
     */
    // Returns the script instead of taking a CefFrame and injecting it, so this
    // member's signature stays free of JCEF types — see the note next to `holder`
    // (issue #321). Called only from the load handler, i.e. only once JCEF is
    // present, which is what makes reading `holder!!` safe here.
    private fun streamingStateBridgeScript(): String =
        """
            (function() {
                window.__notifyStreamingState = function(state) {
                    ${holder!!.streamingQuery.inject("state")}
                };
            })();
        """.trimIndent()

    /**
     * Ask CEF for a fresh frame whenever the page talks to the backend.
     *
     * OSR ghosts appear when CEF's dirty-rect tracking misses part of a repaint,
     * and they persist until something forces a full frame. The backup timer and
     * the mouse hook both do that eventually, but only on their own schedule —
     * clearing a conversation with the pointer held still left the old text on
     * screen for up to a full timer period, which is what a user sees as "the
     * ghost takes a second or two to go away".
     *
     * Rather than guess which DOM changes are "big enough" to strand a ghost —
     * a threshold nobody can pick correctly — this hooks the WebSocket the app
     * already uses. Every message the page sends is by definition a moment when
     * something happened, and the interesting ones (clear, session switch, send)
     * all pass through it. `requestAnimationFrame` defers the nudge until after
     * the browser has painted the result; nudging earlier would just re-deliver
     * the frame we are trying to replace.
     *
     * That deferral is also what bounds the rate: the `pending` flag collapses
     * every message sent within one frame into a single report, so a streaming
     * response that sends dozens of times a second still nudges at most once per
     * painted frame. No extra throttle — a timed gap here would reintroduce the
     * very delay this exists to remove.
     */
    // Returns the script rather than injecting it — see streamingStateBridgeScript.
    private fun repaintNudgeBridgeScript(): String =
        """
            (function() {
                if (window.__repaintNudgeInstalled) return;
                window.__repaintNudgeInstalled = true;

                var pending = false;
                function report() {
                    if (pending) return;
                    pending = true;
                    requestAnimationFrame(function() {
                        requestAnimationFrame(function() {
                            pending = false;
                            if (window.__notifyStreamingState) {
                                window.__notifyStreamingState('repaint');
                            }
                        });
                    });
                }

                var send = WebSocket.prototype.send;
                WebSocket.prototype.send = function() {
                    try { report(); } catch (e) {}
                    return send.apply(this, arguments);
                };

                // Scrolling repaints the whole viewport without sending anything, and a
                // fling that ends with the pointer stationary is a common way to strand
                // ghosts.
                window.addEventListener('scroll', report, { passive: true, capture: true });
            })();
        """.trimIndent()

    /**
     * Script that tracks the page's CSS cursor and reports changes to Kotlin.
     */
    // Returns the script rather than injecting it — see streamingStateBridgeScript.
    private fun cursorTrackingScript(): String =
        """
            (function() {
                var lastCursor = '';
                document.addEventListener('mouseover', function(e) {
                    var cursor = window.getComputedStyle(e.target).cursor;
                    if (cursor !== lastCursor) {
                        lastCursor = cursor;
                        ${holder!!.cursorQuery.inject("cursor")}
                    }
                }, true);
            })();
        """.trimIndent()

    /**
     * JCEF IME NPE workaround.
     * Wraps InputMethodListeners with try-catch to suppress NPE from
     * JBCefInputMethodAdapter when replacementRange is null (macOS + JCEF + CJK IME).
     */
    // Called only from setupBrowserHandlers() which is only called from realizeBrowser() — holder and browser are non-null.
    private fun installImeWorkaround() {
        val h = holder!!
        if (h.imeWorkaroundInstalled) return
        // Pull the plain AWT component out before the lambda below closes over it.
        // Capturing the JBCefBrowser instead would put a JCEF type in the captured
        // lambda's signature, and Kotlin compiles that lambda into a static method
        // ON THIS CLASS — which AWT then resolves while the JPanel constructor runs,
        // reintroducing issue #321. See the note next to `holder`.
        val browserComponent: java.awt.Component = h.browser.component

        fun wrapListeners(component: java.awt.Component) {
            val listeners = component.inputMethodListeners
            if (listeners.isNullOrEmpty()) return

            for (listener in listeners) {
                component.removeInputMethodListener(listener)
                component.addInputMethodListener(object : java.awt.event.InputMethodListener {
                    override fun inputMethodTextChanged(event: java.awt.event.InputMethodEvent?) {
                        try {
                            listener.inputMethodTextChanged(event)
                        } catch (e: NullPointerException) {
                            logger.warn("Suppressed JCEF IME NPE (replacementRange is null)", e)
                        }
                    }

                    override fun caretPositionChanged(event: java.awt.event.InputMethodEvent?) {
                        try {
                            listener.caretPositionChanged(event)
                        } catch (e: NullPointerException) {
                            logger.warn("Suppressed JCEF IME NPE in caretPositionChanged", e)
                        }
                    }
                })
            }
        }

        fun traverseAndWrap(component: java.awt.Component) {
            wrapListeners(component)
            if (component is java.awt.Container) {
                for (child in component.components) {
                    traverseAndWrap(child)
                }
            }
        }

        javax.swing.SwingUtilities.invokeLater {
            traverseAndWrap(browserComponent)
            h.imeWorkaroundInstalled = true
            logger.debug("JCEF IME NPE workaround installed")
        }
    }

    /**
     * Reads the IDE's current theme colors and returns a JS snippet that mirrors
     * them as CSS variables on document.documentElement. Returns "" if the IDE
     * colors cannot be read.
     *
     * ## Why colors and not a theme name
     *
     * JetBrains lets users install marketplace themes and hand-write their own
     * `.theme.json`, so the set of themes is open-ended and cannot be enumerated.
     * Instead of mapping known theme names to palettes, we read whatever colors
     * the currently applied LAF resolves to at runtime — that covers bundled
     * presets, marketplace themes and custom themes identically, with no code
     * change per theme.
     *
     * Reading the theme's *name* would need [com.intellij.ide.ui.laf.UIThemeLookAndFeelInfo],
     * which is `@ApiStatus.Experimental` (verified against 2024.2 bytecode), and
     * every other accessor on LafManager is `@Internal` or `@Deprecated`. The
     * marketplace zero-warnings gate forbids those, so the WebView labels the
     * synced state generically instead of naming the theme.
     *
     * ## API stability
     *
     * Every API used here is stable — no `@ApiStatus.Internal` / `@Experimental`
     * / `@Deprecated` annotation on either the member or its declaring class
     * (verified against the 2024.2 SDK): [UIUtil], [com.intellij.ui.JBColor],
     * [EditorColorsManager], [EditorColorsScheme] and `javax.swing.UIManager`.
     *
     * ## Naming
     *
     * Variables are emitted under the `--ccg-ide-*` prefix and consumed in
     * webview/src/index.css as the first choice of a `var(--ccg-ide-x, <own default>)`
     * fallback chain. When nothing is injected (browser/standalone mode, or a
     * read failure here) the WebView's own palette applies unchanged.
     *
     * The two legacy `--ide-selection-*` variables keep their original names —
     * index.css still reads them — so existing behavior is preserved.
     */
    private fun ideColorsScript(): String {
        return try {
            val vars = LinkedHashMap<String, java.awt.Color>()

            // Selection (legacy names, already consumed by --surface-selected /
            // --text-on-selected in index.css).
            val selBg = UIUtil.getListSelectionBackground(true)
            val selFg = UIUtil.getListSelectionForeground(true)

            // Editor surface — the Claude Code GUI is hosted in an editor tab, so
            // the editor background is what it sits flush against. This is the
            // color issue #267 asks us to match.
            val scheme = EditorColorsManager.getInstance().globalScheme
            vars["editor-bg"] = scheme.defaultBackground
            vars["editor-fg"] = scheme.defaultForeground

            // Panel/tool-window surface — used for raised chrome (headers, bars) — and the
            // input controls. A theme that gives all three the same color (IDEA 2026.3 dark)
            // would flatten every button, card and field into the background, so the layers
            // are kept apart; a theme with distinct layers passes through untouched. See
            // [IdeThemeLayers].
            val layers = IdeThemeLayers.separate(
                base = scheme.defaultBackground,
                raised = UIUtil.getPanelBackground(),
                input = UIUtil.getTextFieldBackground(),
            )
            vars["panel-bg"] = layers.raised
            vars["panel-fg"] = UIUtil.getLabelForeground()
            vars["input-bg"] = layers.input

            // Borders and accents come from the LAF's named keys when present;
            // UIManager.getColor returns null for keys a theme does not define,
            // and putIfPresent simply skips those (the CSS fallback then wins).
            putIfPresent(vars, "border", UIManager.getColor("Component.borderColor"))
            // A focus border the same color as the surface it is drawn on shows nothing; leave it
            // out so the WebView's own focus color applies.
            UIManager.getColor("Component.focusedBorderColor")?.let { focus ->
                if (IdeThemeLayers.focusBorderUsable(focus, layers.base, layers.raised, layers.input)) {
                    vars["border-focus"] = focus
                }
            }
            putIfPresent(vars, "accent", UIManager.getColor("Component.focusColor"))
            putIfPresent(vars, "link", UIManager.getColor("Link.activeForeground"))
            putIfPresent(vars, "separator", UIManager.getColor("Separator.separatorColor"))

            // Hover/pressed are DERIVED here rather than read from the LAF.
            //
            // `List.hoverBackground` is the obvious candidate but is unusable as a
            // flat fill: IntelliJ Dark defines it as #edf3ff (near-white) and
            // composites it, so painting it directly turned hovered rows white on
            // a dark theme. Keeping our own fixed value fails differently — our
            // dark hover (42 42 45) lands within ~3 per channel of the IDE panel
            // surface (43 45 48), making rows in the model overlay indistinguishable
            // while the same token still read fine against the darker editor surface.
            //
            // Shifting the IDE's own panel color by a fixed amount (away from its
            // brightness, so dark themes lighten and light themes darken) keeps the
            // step visible whatever theme is applied. These have to be real colors,
            // not translucent overlays: Tailwind compiles `bg-surface-hover` to
            // `rgb(var(--surface-hover-rgb) / <alpha>)`, so only the `-rgb` channel
            // form reaches the utility classes.
            // Taken from the raised surface AFTER the correction above, so the step from a raised
            // row to its hover fill stays visible too.
            val panelBg = layers.raised
            vars["hover-bg"] = IdeThemeLayers.shiftAwayFromBrightness(panelBg, 0.09f)
            vars["pressed-bg"] = IdeThemeLayers.shiftAwayFromBrightness(panelBg, 0.17f)

            putIfPresent(vars, "tooltip-bg", UIManager.getColor("ToolTip.background"))
            putIfPresent(vars, "tooltip-fg", UIManager.getColor("ToolTip.foreground"))

            val sb = StringBuilder()
            sb.append(setPropertyJs("--ide-selection-bg", hex(selBg)))
            sb.append(setPropertyJs("--ide-selection-fg", hex(selFg)))
            // The editor font, for the code font setting's "Use IDE editor font" (issue #729). Only a name made of
            // the characters a font name is made of is handed over, see [IdeEditorFont].
            // A font that cannot be handed over (a system-internal name, say) removes the variable, so a value from
            // before (the IDE's custom font that was just switched off) does not stay behind.
            sb.append(setOrRemovePropertyJs("--ccg-ide-editor-font", IdeEditorFont.cssValueOrNull(scheme.editorFontName)))
            // The font of the IDE's own interface, for the chat font's "Follow IDE", and the families installed on this
            // computer, for the dropdowns.
            sb.append(setOrRemovePropertyJs("--ccg-ide-ui-font", IdeEditorFont.cssValueOrNull(UIUtil.getLabelFont().family)))
            sb.append(IdeEditorFont.installedFamiliesScript)
            for ((name, color) in vars) {
                // Emit both the hex form and an `R G B` channel triple. Tailwind
                // utilities in this project apply opacity modifiers (`/NN`) to the
                // `-rgb` channel variables, so IDE-driven tokens must offer the
                // same shape as the built-in ones.
                sb.append(setPropertyJs("--ccg-ide-$name", hex(color)))
                sb.append(setPropertyJs("--ccg-ide-$name-rgb", channels(color)))
            }
            sb.toString()
        } catch (e: Exception) {
            logger.warn("Failed to read IDE theme colors", e)
            ""
        }
    }

    /** Adds [color] under [name] only when the LAF actually defines it. */
    private fun putIfPresent(
        target: MutableMap<String, java.awt.Color>,
        name: String,
        color: java.awt.Color?,
    ) {
        if (color != null) target[name] = color
    }

    private fun hex(c: java.awt.Color): String = String.format("#%02x%02x%02x", c.red, c.green, c.blue)

    private fun channels(c: java.awt.Color): String = "${c.red} ${c.green} ${c.blue}"

    /**
     * Builds a `style.setProperty` call. Values are generated locally from color
     * channels ([hex]/[channels]), so they contain no quotes or newlines to escape.
     */
    private fun setOrRemovePropertyJs(name: String, value: String?): String =
        if (value != null) setPropertyJs(name, value) else "document.documentElement.style.removeProperty('$name');"

    private fun setPropertyJs(name: String, value: String): String =
        "document.documentElement.style.setProperty('$name', '$value');"

    /**
     * Marks the document as carrying IDE-injected colors, so the WebView can opt
     * into them with a CSS selector.
     *
     * Kotlin always injects the `--ccg-ide-*` variables; whether they are actually
     * *used* is decided entirely in CSS by the WebView, gated on the user having
     * picked the "System (IDE)" theme (see `html.ide-theme-sync` in index.css).
     * Keeping the decision on the WebView side means Kotlin never has to observe
     * or mirror a WebView-owned setting — there is no state to keep in sync and
     * no extra IPC round-trip when the user changes theme.
     *
     * Reach: this only lands in a JCEF webview, since it travels over
     * `frame.executeJavaScript`. A plain browser attached to an IDE-started
     * backend gets nothing, so "System" stays OS-driven there and the WebView's
     * own palette applies (see Appearance/index.tsx). To support that
     * combination later, push the colors to the backend instead and let it
     * forward them over the WebSocket connection.
     */
    private fun markIdeColorsAvailableJs(): String =
        "document.documentElement.setAttribute('data-ide-colors', 'available');"

    /**
     * Dev-only: echo the injected `--ccg-ide-*` values to the WebView console so
     * they land in idea.log via [CefDisplayHandlerAdapter.onConsoleMessage].
     *
     * JCEF's context menu has no "Inspect", and even with the remote debugging
     * port open the DevTools window does not accept clipboard paste, so there is
     * no practical way to read these values from inside the running IDE. Echoing
     * them to the log is the only way to verify the injection actually carried
     * real colors rather than silently writing nothing.
     *
     * Gated on `claude.dev.mode` so released builds stay quiet.
     */
    private fun logIdeColorsJs(): String {
        if (!System.getProperty("claude.dev.mode", "false").toBoolean()) return ""
        return "(function(){var s=document.documentElement.style;" +
            "var out=Array.prototype.slice.call(s).filter(function(p){" +
            "return p.indexOf('--ccg-ide-')===0 && p.indexOf('-rgb')<0;})" +
            ".map(function(p){return p+'='+s.getPropertyValue(p);}).join(' ');" +
            "console.log('IDE_COLORS marker=' + " +
            "document.documentElement.getAttribute('data-ide-colors') + ' ' + out);})();"
    }

    /**
     * Subscribe to IDE Look-and-Feel changes and propagate them to the WebView
     * by updating window.__IDE_THEME__ and dispatching the 'ide-theme-changed'
     * event. Idempotent per browser holder.
     *
     * Lifetime: the LafManager listener is owned by a child Disposable stored on
     * the [ClaudeCodeBrowserService.BrowserHolder]. The holder (and thus the
     * listener) survives tab move/split. Disposal happens in
     * [ClaudeCodeBrowserService.release].
     */
    // Called only from setupBrowserHandlers() which is only called from realizeBrowser() — holder and browser are non-null.
    private fun installLafListener() {
        val h = holder!!
        if (h.lafListenerInstalled) return

        try {
            // Use the application message bus with a child Disposable so the
            // subscription lifetime matches the browser holder (tab move/split
            // safe). This avoids the deprecated LafManager.addLafManagerListener
            // overloads while still providing automatic unregistration via Disposer.
            val parent = Disposer.newDisposable("ClaudeCodePanel.lafListener.$tabId")
            val connection = ApplicationManager.getApplication().messageBus.connect(parent)
            connection.subscribe(
                com.intellij.ide.ui.LafManagerListener.TOPIC,
                com.intellij.ide.ui.LafManagerListener {
                    // Neither this lambda nor the nested invokeLater one may capture
                    // a JBCefBrowser: Kotlin turns both into static methods on this
                    // class, and a JCEF type in their signature is what issue #321
                    // was. The holder is re-read inside instead — which is also more
                    // correct, since the theme can change after a tab move swapped it.
                    if (holder == null) return@LafManagerListener
                    ApplicationManager.getApplication().invokeLater {
                        val current = holder ?: return@invokeLater
                        val newTheme = if (com.intellij.ui.JBColor.isBright()) "light" else "dark"
                        // Re-read the colors on every LAF change: this is what makes
                        // bundled presets, marketplace themes and hand-written custom
                        // themes all work without enumerating them (issue #267).
                        val colorsJs = ideColorsScript()
                        val js = "window.__IDE_THEME__ = '$newTheme'; " +
                            colorsJs +
                            (if (colorsJs.isNotEmpty()) markIdeColorsAvailableJs() + logIdeColorsJs() else "") +
                            "window.dispatchEvent(new Event('ide-theme-changed'));"
                        try {
                            JcefHandlers.executeJavaScript(current.browser, js)
                        } catch (e: Exception) {
                            logger.warn("Failed to propagate LAF change to WebView", e)
                        }
                    }
                },
            )
            h.lafListenerDisposable = parent
            h.lafListenerInstalled = true
            logger.debug("LafManager listener installed for tab: $tabId")
        } catch (e: Exception) {
            logger.warn("Failed to install LafManager listener", e)
        }
    }

    /**
     * Correct OSR (off-screen / remote-mode) stale-paint artifacts.
     *
     * In OSR mode CEF occasionally drops part of a dirty rect (typically the right
     * and bottom edges), leaving stale pixels from the previous frame as a ghost
     * along the panel border. This is a known CEF behavior (CEF #3272) and shows up
     * as chopped text near the top and a leftover colored line near the input; it
     * clears the moment something forces a full re-composite (e.g. leaving and
     * returning to the panel). Reported as issue #171.
     *
     * The fix is not to disable OSR — windowed mode has its own HiDPI/blank-screen
     * problems (#23/#51/#79) — but to make CEF re-deliver the whole frame so the
     * ghost edge pixels are overwritten.
     *
     * CEF's `CefBrowser.invalidate()` (Invalidate(PET_VIEW)) would be the most direct
     * trigger, but it is absent from the JCEF `CefBrowser` interface in our compile
     * target. A bare `component.repaint()` is no good either — in OSR the component
     * only re-blits the bitmap CEF already handed it, which is exactly the *stale*
     * one. We poke CEF itself: `notifyScreenInfoChanged()` forces a full re-composite,
     * and `wasResized()` makes CEF re-query GetViewRect and repaint the whole view.
     * Crucially we call wasResized with a *different* size first (w-1, h) then restore
     * (w, h): CEF ignores a wasResized call whose dimensions match the current view,
     * so nudging with the same size alone would be a no-op. The one-pixel round trip
     * is invisible to the user (it never reaches Swing layout — only CEF's view rect).
     *
     * Two nudges, both running on the EDT:
     *   (a) a low-frequency backup timer that catches artifacts even while idle, and
     *   (b) a throttled mouse-motion hook that clears them promptly during interaction.
     *
     * Lifetime: timer + listener are owned by a child Disposable stored on the
     * [ClaudeCodeBrowserService.BrowserHolder], so they survive tab move/split and
     * are torn down only when the holder is released — same as [installLafListener].
     */
    // Called only from realizeBrowser() — holder and browser are non-null.
    private fun installOsrRepaintNudge() {
        val parent = Disposer.newDisposable("ClaudeCodePanel.osrRepaintNudge.$tabId")
        holder!!.repaintNudgeDisposable = parent

        // Push a fresh full frame from CEF, but only while the component is on-screen
        // (no point nudging a hidden/background tab). Both calls run on the EDT —
        // every caller below already is.
        // Resolve CefBrowser.invalidate() once — the canonical OSR full-view repaint
        // (native Invalidate(PET_VIEW)): it marks the WHOLE view dirty so CEF re-delivers
        // a full frame, clearing stale-paint ghosts anywhere on screen. Present in JCEF
        // 137+ but absent on older builds, so we reflect on it (direct calls would fail
        // to compile against older SDKs) and fall back to the resize toggle when missing.
        val invalidateMethod: java.lang.reflect.Method? = try {
            Class.forName("org.cef.browser.CefBrowser").getMethod("invalidate")
        } catch (_: Throwable) {
            null
        }
        var loggedNudgePath = false

        fun nudge() {
            val b = holder?.browser ?: return
            if (!b.component.isShowing) return
            val w = b.component.width
            val h = b.component.height
            if (w < 2 || h < 2) return
            val cef = b.cefBrowser
            // Prefer invalidate(): the resize toggle below did NOT clear ghosts in
            // practice because remote (out-of-process) JCEF ignores a same-size
            // wasResized round trip. invalidate() forces the whole view to repaint.
            val usedInvalidate = invalidateMethod?.let { m ->
                try {
                    m.invoke(cef)
                    true
                } catch (_: Throwable) {
                    false
                }
            } ?: false
            if (!usedInvalidate) {
                try { cef.notifyScreenInfoChanged() } catch (_: Throwable) {}
                try {
                    cef.wasResized(w - 1, h)
                    cef.wasResized(w, h)
                } catch (_: Throwable) {}
            }
            if (!loggedNudgePath) {
                loggedNudgePath = true
                logger.info(
                    "OSR repaint nudge path: " +
                        (if (usedInvalidate) "invalidate()" else "resize-toggle fallback") +
                        " (tab: $tabId)",
                )
            }
        }

        // (c) Repaint-on-demand, driven by the page itself (see injectRepaintNudgeBridge).
        // The timer and the mouse hook both wait for something *else* to happen — a tick
        // to elapse, or the user to move the mouse — so ghosts left by clearing a
        // conversation or switching sessions lingered for up to a full timer period.
        //
        // Deliberately NOT throttled. The page only reports after the browser has
        // painted, so these arrive at most once per frame already, and a throttle here
        // would be the same "wait for something else" that made the ghosts visible in
        // the first place — just with a smaller number on it. The mouse hook keeps its
        // throttle because pointer movement is not frame-bound and would otherwise
        // nudge on every pixel.
        requestRepaintNudge = { nudge() }
        Disposer.register(parent, Disposable { requestRepaintNudge = null })

        // (a) Low-frequency backup timer. javax.swing.Timer fires on the EDT.
        val timer = javax.swing.Timer(REPAINT_NUDGE_INTERVAL_MS) { nudge() }
        timer.isRepeats = true
        timer.start()
        Disposer.register(parent, Disposable { timer.stop() })

        // (b) Throttled mouse-motion nudge: clear ghosts promptly during interaction,
        // but no more than once per REPAINT_NUDGE_MIN_GAP_NANOS so we don't re-frame
        // CEF on every pixel of movement.
        // Plain AWT component, so the Disposable lambda below does not close over a
        // JBCefBrowser — that would put a JCEF type in a static method generated on
        // this class, which is issue #321.
        val browserComponent: java.awt.Component = holder!!.browser.component
        var lastNudgeNanos = 0L
        val motionListener = object : java.awt.event.MouseMotionAdapter() {
            override fun mouseMoved(e: java.awt.event.MouseEvent?) {
                val now = System.nanoTime()
                if (now - lastNudgeNanos < REPAINT_NUDGE_MIN_GAP_NANOS) return
                lastNudgeNanos = now
                nudge()
            }
        }
        browserComponent.addMouseMotionListener(motionListener)
        Disposer.register(parent, Disposable { browserComponent.removeMouseMotionListener(motionListener) })

        logger.debug("OSR repaint nudge installed for tab: $tabId")
    }

    private fun devToolsWouldSuspendJcef(): Boolean =
        devToolsSuspendsJcef(SystemInfo.isWindows, isRemoteJcef = holder?.isOsr == true)

    /**
     * Opens the JCEF DevTools window for this panel's webview.
     *
     * Named apart from the [NodeProcessManager.RpcHandler.openDevTools] override that
     * calls it: inside that anonymous object an unqualified `openDevTools()` would
     * resolve to the override itself and recurse.
     *
     * Unlike the old F12 path, the caller here is the settings screen, which can be
     * reached before the browser is realized — hence the null-safe read of [holder]
     * rather than an assertion.
     */
    private fun openJcefDevTools() {
        // The settings row does not offer the button there; this holds for any other caller.
        if (devToolsWouldSuspendJcef()) {
            logger.warn("DevTools not opened: they would suspend every embedded browser in this IDE (#690)")
            return
        }
        val browser = holder?.browser
        if (browser == null) {
            logger.warn("Failed to open DevTools: browser is not realized yet")
            return
        }
        try {
            (browser as? com.intellij.ui.jcef.JBCefBrowserBase)?.openDevtools()
                ?: logger.warn("Failed to open DevTools: browser is not JBCefBrowserBase")
        } catch (e: Exception) {
            logger.error("Failed to open DevTools", e)
        }
    }

    // ─── Native (Swing / IDE) drag-and-drop bridge ──────────────────

    private fun setupNativeDropBridge() {
        // JComponent, not JBCefBrowser — see the note next to `holder` (issue #321).
        val browserComponent: JComponent = holder?.browser?.component ?: return
        val dropTarget = object : DropTargetAdapter() {
            override fun dragEnter(event: DropTargetDragEvent) {
                event.acceptDrag(DnDConstants.ACTION_COPY)
            }

            override fun drop(event: DropTargetDropEvent) {
                logger.debug("[NativeDrop] Swing DropTarget fired")
                try {
                    event.acceptDrop(DnDConstants.ACTION_COPY)
                    val droppedFiles = extractDroppedFiles(event.transferable)
                    if (droppedFiles.isEmpty()) {
                        // The last gate for "I dropped a file and nothing happened". Leave the
                        // reason in the log (the flavors the source offered), and tell the person
                        // when the drop was meant to carry files; a dragged text selection is not
                        // a failed file drop.
                        val mimeTypes = event.transferable.transferDataFlavors.map { it.mimeType }
                        logger.warn("[NativeDrop] Swing drop carried no readable file (flavors=$mimeTypes)")
                        if (NativeDropFlavors.carriesFiles(mimeTypes)) notifyNativeDropFailed()
                        event.dropComplete(false)
                        return
                    }
                    dispatchNativeDrop(droppedFiles, alreadyDropped = true)
                    event.dropComplete(true)
                } catch (e: Exception) {
                    logger.warn("Native Swing drop failed", e)
                    event.dropComplete(false)
                }
            }
        }
        installDropTarget(this, dropTarget)
        installDropTarget(browserComponent, dropTarget)
        installIdeaDnDTarget(this)
        installIdeaDnDTarget(browserComponent)
    }

    private fun installDropTarget(component: Component, dropTarget: DropTargetAdapter) {
        try {
            DropTarget(component, DnDConstants.ACTION_COPY, dropTarget, true)
            if (component is JComponent) {
                component.components.forEach { child -> installDropTarget(child, dropTarget) }
            }
        } catch (_: Exception) {}
    }

    private fun installIdeaDnDTarget(component: JComponent) {
        val target = object : DnDTarget {
            override fun update(event: DnDEvent): Boolean {
                val droppedFiles = extractDroppedFiles(event.attachedObject)
                val canDrop = droppedFiles.isNotEmpty()
                event.setDropPossible(canDrop, if (canDrop) "" else "Drop files or folders")
                return false
            }

            override fun drop(event: DnDEvent) {
                logger.debug("[NativeDrop] IDE DnDTarget fired (attached=${event.attachedObject?.javaClass?.name})")
                val droppedFiles = extractDroppedFiles(event.attachedObject)
                dispatchNativeDrop(droppedFiles, alreadyDropped = true)
            }

            override fun cleanUpOnLeave() {}

            override fun updateDraggedImage(image: Image?, dropPoint: Point?, imageOffset: Point?) {}
        }

        try {
            DnDManager.getInstance().registerTarget(target, component)
            Disposer.register(this, Disposable {
                runCatching { DnDManager.getInstance().unregisterTarget(target, component) }
            })
        } catch (_: Exception) {}
    }

    private data class DroppedFile(val path: String, val isDirectory: Boolean)

    private fun addDroppedPath(
        result: MutableMap<String, DroppedFile>,
        path: String?,
        isDirectory: Boolean?,
    ) {
        if (path.isNullOrBlank()) return
        val file = File(path)
        val normalizedPath = file.absolutePath
        result[normalizedPath] = DroppedFile(
            normalizedPath,
            isDirectory ?: file.isDirectory,
        )
    }

    /**
     * Invoke FileFlavorProvider.asFileList() reflectively. The interface is
     * @ApiStatus.Internal (Plugin Verifier flags a direct call on 2026.2+), but its
     * runtime contract is stable, so we call it by name to keep extracting files from
     * IDE DnD payloads (project tree, "Find Usages", ...) without a static internal ref.
     */
    private fun asFileListReflectively(wrapper: TransferableWrapper): List<*>? =
        runCatching { wrapper.javaClass.getMethod("asFileList").invoke(wrapper) as? List<*> }
            .getOrNull()

    /**
     * Walk a DnD payload and append every file/folder path we can recognize into
     * [result]. Handles both raw clipboard values (File, VirtualFile, PsiElement,
     * String paths) and IDE-internal containers (TransferableWrapper for project-
     * tree drags, nested Transferable / arrays / iterables). Unknown payloads log
     * at debug rather than silently disappear.
     */
    private fun addDroppedValue(result: MutableMap<String, DroppedFile>, value: Any?) {
        when (value) {
            null -> return
            is File -> addDroppedPath(result, value.absolutePath, value.isDirectory)
            is VirtualFile -> addDroppedPath(result, value.path, value.isDirectory)
            is PsiElement -> value.containingFile?.virtualFile
                ?.let { addDroppedPath(result, it.path, it.isDirectory) }
            is Transferable -> extractDroppedFiles(value)
                .forEach { addDroppedPath(result, it.path, it.isDirectory) }
            // IDE DnD payloads (project tree, "Find Usages", etc.) implement TransferableWrapper.
            is TransferableWrapper -> {
                asFileListReflectively(value)?.forEach { addDroppedValue(result, it) }
                value.psiElements?.forEach { addDroppedValue(result, it) }
            }
            is Array<*> -> value.forEach { addDroppedValue(result, it) }
            is Iterable<*> -> value.forEach { addDroppedValue(result, it) }
            is String -> parseDroppedText(value).forEach { addDroppedPath(result, it, null) }
            else -> logger.debug(
                "extractDroppedFiles: ignoring unknown payload of type ${value.javaClass.name}"
            )
        }
    }

    private fun extractDroppedFiles(transferable: Transferable): List<DroppedFile> {
        val result = linkedMapOf<String, DroppedFile>()

        if (transferable.isDataFlavorSupported(DataFlavor.javaFileListFlavor)) {
            runCatching { addDroppedValue(result, transferable.getTransferData(DataFlavor.javaFileListFlavor)) }
                .onFailure { logger.debug("getTransferData(javaFileListFlavor) failed", it) }
        }

        // FileCopyPasteUtil normalizes the various OS-specific clipboard/DnD encodings
        // (Finder's text/uri-list, Explorer's CF_HDROP, etc.) into java.io.File entries.
        runCatching { FileCopyPasteUtil.getFileList(transferable) }
            .onSuccess { addDroppedValue(result, it) }
            .onFailure { logger.debug("FileCopyPasteUtil.getFileList failed", it) }

        for (flavor in transferable.transferDataFlavors) {
            runCatching { addDroppedValue(result, transferable.getTransferData(flavor)) }
                .onFailure { logger.debug("getTransferData($flavor) failed", it) }
        }

        return result.values.toList()
    }

    private fun extractDroppedFiles(attachedObject: Any?): List<DroppedFile> {
        val result = linkedMapOf<String, DroppedFile>()
        addDroppedValue(result, attachedObject)
        return result.values.toList()
    }

    private fun parseDroppedText(text: String): List<String> {
        return text
            .lineSequence()
            .map { it.trim() }
            .filter { it.isNotBlank() && !it.startsWith("#") }
            .mapNotNull { raw ->
                if (raw.startsWith("file://")) {
                    resolveFileUriPath(raw)
                } else if (
                    raw.startsWith("/") ||
                    raw.startsWith("\\\\") ||
                    raw.matches(Regex("^[A-Za-z]:[\\\\/].*"))
                ) {
                    raw
                } else {
                    null
                }
            }
            .toList()
    }

    /**
     * Address a command to this panel's own view. A split tab has a second view under the
     * same panelId, and a key or a drop belongs to the one it happened in (#753).
     */
    private fun JsonObjectBuilder.putViewAddress() {
        put("panelId", JsonPrimitive(panelId))
        holder?.let { put("viewId", JsonPrimitive(it.viewId)) }
    }

    /**
     * Hand dropped paths to the backend.
     *
     * [alreadyDropped] separates the two moments this is called from. CEF tells
     * us about a drag when it ENTERS the panel, and the file is still in the
     * air then, so those paths are buffered until the page reports the release.
     * Every other caller here runs after the release has happened, and on
     * Windows no page-level drop event follows to empty that buffer — the paths
     * would sit there until the next drag overwrote them (#481).
     */
    private fun dispatchNativeDrop(files: List<DroppedFile>, alreadyDropped: Boolean = false) {
        logger.debug("[NativeDrop] dispatchNativeDrop panelId=$panelId, alreadyDropped=$alreadyDropped, ${files.size} files: ${files.map { it.path }}")
        if (files.isEmpty()) return
        val params = buildJsonObject {
            putViewAddress()
            putJsonArray("entries") {
                files.forEach { file ->
                    add(buildJsonObject {
                        put("path", JsonPrimitive(file.path))
                        put("type", JsonPrimitive(if (file.isDirectory) "folder" else "file"))
                    })
                }
            }
        }
        val method = if (alreadyDropped) "NATIVE_DROP_DELIVER" else "NATIVE_DROP"
        backendService.sendNotification(project.basePath ?: "", method, params)
    }

    /**
     * Tell this panel's webview that a drop landed but no file could be read from it, so
     * the chat can say so instead of leaving the drop with no chip and no message.
     */
    private fun notifyNativeDropFailed() {
        val params = buildJsonObject { putViewAddress() }
        backendService.sendNotification(project.basePath ?: "", "NATIVE_DROP_FAILED", params)
    }

    /**
     * Report a macOS Emacs text key to this panel's webview, which moves the
     * caret or edits the text. [letter] is one of the lowercase letters
     * [EmacsTextKey.pressOf] returns and [shift] whether Shift was held. The
     * page cannot read the letter itself: under off-screen rendering every
     * Ctrl+letter reaches it as Ctrl+A (issue #506).
     *
     * Runs from the shortcut action [EmacsTextKeyShortcutGuard] registers, inside
     * the IDE's key dispatch, so a failure is logged and swallowed rather than
     * thrown into it; a lost key press only means the key did nothing.
     */
    private fun sendEmacsTextKey(letter: String, shift: Boolean) {
        try {
            val params = buildJsonObject {
                putViewAddress()
                put("key", JsonPrimitive(letter))
                put("shift", JsonPrimitive(shift))
            }
            backendService.sendNotification(project.basePath ?: "", "EMACS_TEXT_KEY_PRESSED", params)
        } catch (e: Exception) {
            logger.warn("EMACS_TEXT_KEY_PRESSED not sent (panelId=$panelId, key=$letter, shift=$shift)", e)
        }
    }

    /**
     * Ask this panel's webview to cycle the chat's Transcript view. The IDE's
     * keymap binds Ctrl+Alt+I to its own action and the page cannot read the key
     * itself under off-screen rendering, so [TranscriptViewShortcutGuard]
     * claims it and this tells the webview.
     *
     * Runs inside the IDE's key dispatch, so a failure is logged and swallowed
     * rather than thrown into it; a lost press only means the key did nothing.
     */
    private fun sendCycleTranscriptView() {
        try {
            val params = buildJsonObject { putViewAddress() }
            backendService.sendNotification(project.basePath ?: "", "CYCLE_TRANSCRIPT_VIEW", params)
        } catch (e: Exception) {
            logger.warn("CYCLE_TRANSCRIPT_VIEW not sent (panelId=$panelId)", e)
        }
    }

    /**
     * Ask this panel's webview to undo or redo in its focused text field. The
     * IDE's keymap would otherwise run its own Undo/Redo before the page saw
     * the keystroke (issue #495).
     *
     * Runs from the shortcut action [EditHistoryShortcutGuard] registers, inside
     * the IDE's key dispatch, so a failure is logged and swallowed rather than
     * thrown into it; a lost command only means the key did nothing.
     */
    private fun sendEditHistoryCommand(command: EditHistoryCommand) {
        try {
            val params = buildJsonObject {
                putViewAddress()
                put("command", JsonPrimitive(command.wire))
            }
            backendService.sendNotification(project.basePath ?: "", "EDIT_HISTORY_COMMAND_REQUESTED", params)
        } catch (e: Exception) {
            logger.warn("EDIT_HISTORY_COMMAND_REQUESTED not sent (panelId=$panelId, command=${command.wire})", e)
        }
    }

    // ─── WebView loading ────────────────────────────────────────────

    /**
     * The pairing code THIS load hands to the webview, minted fresh for it.
     *
     * A pairing code is single-use, and until this existed exactly one was minted
     * per backend START and reused in every panel URL that backend ever served.
     * The first load consumed it; every later load depended on finding a token
     * the first one had already validated and stored. When that store is empty —
     * a panel whose host reconnected on a different port, a cleared JCEF cache, a
     * first panel opened after the code's lifetime ran out — the load had nothing
     * left to redeem and could not pair again until the backend was restarted. A
     * reload that should have recovered by itself became a dead panel instead
     * (issue #479).
     *
     * Falls back to the spawn-time code when the mint cannot be reached, which is
     * no worse than the old behaviour: that is exactly the code the URL used to
     * carry. Blocks on a short loopback round-trip, so it MUST stay off the EDT —
     * [loadWebView] runs on a background dispatcher. The code is NEVER logged.
     */
    private fun pairCodeForThisLoad(): String? {
        val base = project.basePath ?: ""
        return backendService.issueLocalPairCode(base) ?: backendService.initialPairCode(base)
    }

    /**
     * Load the WebView URL from the Node.js backend.
     * Called once the backend has printed its PORT.
     */
    // Called only from realizeBrowser() — holder and browser are non-null.
    private fun loadWebView(port: Int) {
        loadInFlight = true
        loadStartedAtMs = System.currentTimeMillis()
        logger.debug("[ClaudeCodePanel] loadWebView called for project: ${project.name}")
        logger.debug("[ClaudeCodePanel] project.basePath: ${project.basePath}")

        // theme=<light|dark> lets webview/index.html paint the correct surface
        // color before the CSS bundle / React mount, preventing a white flash on
        // a new JCEF tab. JBColor.isBright() reflects the current IDE LAF.
        // The webview may not be on this machine: under Remote Development it runs
        // in JetBrains Client, where `localhost` is the user's own loopback. Ask for
        // a port reachable from there; locally, and wherever forwarding is
        // unavailable, this is the backend's own port and nothing changes (#292).
        // The clients attached BEFORE the port is resolved, so one that attaches while this
        // runs still counts as a change the watcher below reacts to.
        val attachedAtLoad = com.github.yhk1038.claudecodegui.remotedev.ClientPortForwarder.attachedClients()
        val clientPort = com.github.yhk1038.claudecodegui.remotedev.ClientPortForwarder.resolve(port)
        if (com.github.yhk1038.claudecodegui.remotedev.RemoteDevHost.isRunningAsHost()) {
            reloadWhenClientsChange(port, attachedAtLoad)
        }
        // A forward that did not happen is not final: the user can switch Port
        // Forwarding on in the client, and a client that was slow to bind its end
        // gets there. Ask again by itself rather than leave the panel on a dead
        // address until someone reopens it (issue #473).
        clientPort.fallback?.let { retryForwardingLater(port, it) }
        val url = buildWebViewUrl(
            port = clientPort.port,
            pathSegment = shownPath ?: initialPath ?: "/sessions/new",
            workingDir = project.basePath,
            panelId = panelId,
            viewId = holder?.viewId,
            isBright = com.intellij.ui.JBColor.isBright(),
            // Deliver the single-use pairing code to the webview out-of-band via the load
            // URL. The webview reads it once, strips it from the address bar, and redeems
            // it at POST /pair for the stable auth token (which it then attaches as the
            // `ccg-auth` subprotocol) — the token itself is NEVER placed in the URL.
            // NEVER logged — buildWebViewUrl is not passed to any logger below.
            pairCode = pairCodeForThisLoad(),
            forwardFallback = clientPort.fallback,
        )
        // Redact the pairing code (and any token) from any log — they are secrets.
        val loggedUrl = redactUrlSecrets(url)
        logger.debug("[ClaudeCodePanel] Loading URL: $loggedUrl")
        logger.info("Loading WebView from Node.js backend: $loggedUrl")

        javax.swing.SwingUtilities.invokeLater {
            // The holder is gone if the panel was disposed between the call and this turn of the EDT.
            val h = holder ?: return@invokeLater
            val b = h.browser
            // Paint the Swing component with the IDE surface color so the JCEF
            // native first paint is not white. Heavyweight (non-OSR) mode limits
            // this, but it reduces the white flash on a fresh tab (issue #47).
            b.component.background = if (com.intellij.ui.JBColor.isBright()) {
                java.awt.Color(0xFFFFFF)
            } else {
                java.awt.Color(0x1A1A1A)
            }
            // The placeholder stays up until the page is actually on screen, but
            // the browser goes on screen right now.
            //
            // Removing the placeholder here, next to loadURL, is what made the
            // panel a blank rectangle for seconds: the browser paints its
            // background long before it has a page to show. Measured over Remote
            // Development at 10 frames a second, four openings sat empty for 3.9
            // to 4.2 seconds each with nothing to explain the wait (issue #292).
            //
            // Holding the browser back until the page loaded was tried and is
            // worse: a browser that is not on screen loads at a crawl. The same
            // page took 24 seconds instead of 4, every time, with the fallback
            // timer attaching it at 20s and the load finishing 4s later. So the
            // browser is attached immediately and the placeholder is layered over
            // it instead.
            // "(SSH)" only where the page really crosses a remote link: a local IDE has
            // nothing to say about SSH, whether or not its JCEF is out of process. The
            // clients are the ones seen before the port was resolved; one that attaches
            // after that changes the set and loads the page again with its own label.
            setLoadingPhase(LoadingPhase.pageOnItsWay(attachedAtLoad))
            // loadURL waits for a size. Starting it here would let the very first
            // panel lay the page out at 0x0 — the tool window has not been placed
            // yet at this point, so Swing has not given the stage a size — and the
            // page would re-flow the moment one arrives, which is the unfolding
            // the browser is parked off-screen to avoid (issue #292). Panels after
            // the first already have a size and load immediately.
            overlayLoadingOverBrowser(b.component, JcefHandlers.loadUrlLater(b, url))
            h.isLoaded = true
            armStalledHelp()
            revalidate()
            repaint()
        }
    }

    /** The one watcher of which remote clients are attached; a second would double every reload. */
    private var clientWatch: kotlinx.coroutines.Job? = null

    /**
     * On a Remote Development host, loads the page again whenever the set of attached
     * clients changes, so the URL always names a port forwarded to the client that is
     * there NOW (issue #473).
     *
     * The host starts first and restores its panels, and clients attach, leave and come
     * back after that. A page built for one client is on a dead address for the next, and
     * both cases were measured on PhpStorm 2026.2.3: a panel restored before any client
     * attached, and a panel left behind by a client that reconnected, each stayed on
     * "Backend disconnected" until reopened by hand. Stops when the panel closes or the
     * backend moves off [hostPort], where the load that follows the move takes over.
     */
    private fun reloadWhenClientsChange(hostPort: Int, attachedAtLoad: Set<Int>) {
        if (clientWatch?.isActive == true) return
        clientWatch = scope.launch {
            com.github.yhk1038.claudecodegui.remotedev.ClientPortForwarder.watchAttachedClients(
                pollMs = CLIENT_WATCH_POLL_MS,
                initial = attachedAtLoad,
                isStillWanted = {
                    !isPanelDisposed && !project.isDisposed &&
                        backendService.portOf(project.basePath ?: "") == hostPort
                },
            ) {
                logger.info("The attached remote clients changed; loading the panel again for backend port $hostPort")
                loadWebView(hostPort)
            }
        }
    }

    /** The one chain of re-asks for a forward that did not happen; a second would double the log and the reloads. */
    private var forwardRetry: kotlinx.coroutines.Job? = null

    /**
     * Ask the IDE again, on a growing delay, to forward [hostPort], and reload the
     * page onto the forwarded port the moment it is granted.
     *
     * Only for reasons that time or the user can clear ([ForwardFallback.isWorthRetrying]).
     * Stops when the panel closes, or when the backend has moved off [hostPort]: a
     * restart loads the page again on its own and a retry here would race it.
     */
    private fun retryForwardingLater(
        hostPort: Int,
        reason: com.github.yhk1038.claudecodegui.remotedev.ForwardFallback,
    ) {
        if (!reason.isWorthRetrying || forwardRetry?.isActive == true) return
        forwardRetry = scope.launch {
            val outcome = com.github.yhk1038.claudecodegui.remotedev.ClientPortForwarder.retryUntilForwarded(
                delaysMs = FORWARD_RETRY_DELAYS_MS.asSequence(),
                isStillWanted = {
                    !isPanelDisposed && !project.isDisposed &&
                        backendService.portOf(project.basePath ?: "") == hostPort
                },
                resolve = { com.github.yhk1038.claudecodegui.remotedev.ClientPortForwarder.resolve(hostPort) },
            )
            when (outcome) {
                com.github.yhk1038.claudecodegui.remotedev.RetryOutcome.FORWARDED -> {
                    logger.info("Backend port $hostPort is forwarded now; reloading the panel onto it")
                    loadWebView(hostPort)
                }
                com.github.yhk1038.claudecodegui.remotedev.RetryOutcome.GAVE_UP ->
                    logger.warn("Backend port $hostPort was still not forwarded after ${FORWARD_RETRY_DELAYS_MS.size} retries; giving up until the panel is reopened")
                com.github.yhk1038.claudecodegui.remotedev.RetryOutcome.NO_LONGER_WANTED -> Unit
            }
        }
    }

    /**
     * Show error when the Node.js backend fails to start. When [diagnostics] (the
     * backend's recent stderr) is available it is appended so the user/maintainer sees
     * the concrete cause instead of an opaque message — the watchdog half of #97.
     */
    private fun showBackendError(errorMessage: String, diagnostics: String? = null) {
        remove(loadingPanel)
        // A stage left by an earlier load would still be painted under the error.
        browserLayers?.let { remove(it) }

        renderBackendError(errorMessage, diagnostics, staleBackendDetected = false)

        // Looking for a leftover backend runs an external command (netstat / lsof). That must
        // never happen on the EDT: the call waits on the process-creation lock other IDE work
        // holds and reads a command's output, and 17 field reports froze the IDE for 22-393
        // seconds right here (issue #613). The error is already on screen; the leftover-backend
        // wording and its Reboot button are swapped in when the answer arrives.
        val shownPanel = errorPanel
        val basePath = project.basePath ?: ""
        scope.launch {
            val kind = withContext(Dispatchers.IO) { backendService.staleBackendKind(basePath) }
            if (kind == com.github.yhk1038.claudecodegui.bridge.BackendRebooter.StaleKind.NONE) return@launch
            // Our own backend whose owner is gone needs no one's consent: reboot it. The budget
            // caps this at two automatic reboots per project, so a failure a reboot cannot fix
            // ends at the button below instead of looping (issue #613).
            val rebootNow = kind == com.github.yhk1038.claudecodegui.bridge.BackendRebooter.StaleKind.ABANDONED &&
                backendService.tryTakeAutoReboot(basePath)
            javax.swing.SwingUtilities.invokeLater {
                // Skip when the user already moved on (Retry, Reboot) and the panel is gone.
                if (errorPanel !== shownPanel) return@invokeLater
                if (rebootNow) {
                    logger.info("Leftover backend of an earlier run is abandoned; rebooting it without asking")
                    rebootBackend()
                    return@invokeLater
                }
                shownPanel?.let { remove(it) }
                renderBackendError(errorMessage, diagnostics, staleBackendDetected = true)
            }
        }
    }

    private fun renderBackendError(errorMessage: String, diagnostics: String?, staleBackendDetected: Boolean) {
        errorPanel = JPanel(BorderLayout(0, 12)).apply {
            border = javax.swing.BorderFactory.createEmptyBorder(40, 40, 40, 40)

            val diagnosticsHtml = diagnostics
                ?.let { escapeHtml(it).replace("\n", "<br>") }
                ?.let {
                    "<br><br><b>Recent backend output:</b><br>" +
                    "<div style='text-align:left;'>$it</div>"
                }
                ?: ""

            // Show ONE cause, not two. A detected leftover backend IS the cause, so the generic
            // "is Node.js installed?" advice is dropped in that case — the two point at
            // unrelated problems, and printing both leaves the reader unable to tell which one
            // they have. Without a leftover, the generic advice is all we have to offer.
            val causeHtml = if (staleBackendDetected) {
                "A backend process from an earlier run is still holding the port.<br>" +
                    "Retry cannot get past it — reboot the backend to stop it and start fresh."
            } else {
                "Ensure Node.js is installed and available on PATH.<br>" +
                    "The backend file (backend.mjs) must be built before running."
            }

            val messageLabel = javax.swing.JLabel(
                "<html><div style='text-align:center;'>" +
                "<b>Node.js backend failed to start</b><br><br>" +
                "Error: ${escapeHtml(errorMessage)}<br><br>" +
                causeHtml +
                diagnosticsHtml +
                "</div></html>"
            ).apply {
                horizontalAlignment = javax.swing.SwingConstants.CENTER
                alignmentX = java.awt.Component.CENTER_ALIGNMENT
            }

            val retryButton = javax.swing.JButton("Retry").apply {
                addActionListener { retryBackendStart() }
            }
            val buttonPanel = JPanel(java.awt.FlowLayout(java.awt.FlowLayout.CENTER)).apply {
                isOpaque = false
                alignmentX = java.awt.Component.CENTER_ALIGNMENT
            }
            buttonPanel.add(retryButton)
            // A leftover backend from a previous run holds the port (and, on Windows, the plugin
            // files) — Retry alone cannot get past it, so offer the reclaim-then-restart path
            // next to it (issue #308). Only shown when one is actually detected.
            if (staleBackendDetected) {
                buttonPanel.add(javax.swing.JButton("Reboot plugin backend").apply {
                    toolTipText = "Stop the leftover backend process from a previous run, then start a new one"
                    addActionListener { rebootBackend() }
                })
            }

            // Message and buttons travel together in one vertically-centred block. Putting the
            // buttons in BorderLayout.SOUTH pinned them to the bottom of a tall panel, leaving
            // the text floating in the middle and the action the user has to take far away from
            // the reason they are taking it.
            val content = JPanel().apply {
                isOpaque = false
                layout = javax.swing.BoxLayout(this, javax.swing.BoxLayout.Y_AXIS)
                add(messageLabel)
                add(javax.swing.Box.createVerticalStrut(20))
                add(buttonPanel)
            }
            val centeringWrapper = JPanel(java.awt.GridBagLayout()).apply {
                isOpaque = false
                add(content)
            }
            add(centeringWrapper, BorderLayout.CENTER)
        }
        add(errorPanel!!, BorderLayout.CENTER)
        revalidate()
        repaint()
    }

    /**
     * Clear a leftover backend process and start a fresh one (issue #308).
     *
     * The reclaim/restart itself lives in [com.github.yhk1038.claudecodegui.bridge.BackendRebooter]
     * so it can be reused; this method is only the IDE-side trigger and its user feedback. Runs off
     * the EDT because reclaiming waits for the old process to actually exit.
     */
    private fun rebootBackend() {
        latePortWatch?.cancel()
        showLoadingInPlaceOfError()

        val basePath = project.basePath ?: ""
        scope.launch {
            val outcome = withContext(Dispatchers.IO) { backendService.rebootBackend(basePath) }
            when (outcome) {
                is com.github.yhk1038.claudecodegui.bridge.BackendRebooter.Outcome.Restarted -> {
                    logger.info("Backend rebooted (reclaimed pids=${outcome.reclaimedPids}); awaiting port")
                    awaitBackendAfterManualStart()
                }
                is com.github.yhk1038.claudecodegui.bridge.BackendRebooter.Outcome.CouldNotReclaim -> {
                    val pids = outcome.survivingPids
                    logger.warn("Backend reboot could not reclaim the port; surviving pids=$pids")
                    javax.swing.SwingUtilities.invokeLater {
                        showBackendError(
                            if (pids.isEmpty()) {
                                "No leftover backend port is known for this project, so there is nothing to reclaim."
                            } else {
                                "A leftover backend process (pid ${pids.joinToString()}) could not be stopped. " +
                                    "It may be running as another user or be protected by security software."
                            }
                        )
                    }
                }
                is com.github.yhk1038.claudecodegui.bridge.BackendRebooter.Outcome.RestartFailed -> {
                    logger.warn("Backend reboot cleared the port but the restart failed", outcome.cause)
                    javax.swing.SwingUtilities.invokeLater {
                        showBackendError(outcome.cause.message ?: "Restart failed after reclaiming the port")
                    }
                }
            }
        }
    }

    /** Takes the error screen away and puts the loading placeholder back, as every restart path starts. */
    private fun showLoadingInPlaceOfError() {
        errorPanel?.let { remove(it) }
        errorPanel = null
        hideStuckHint()
        add(loadingPanel, BorderLayout.CENTER)
        revalidate()
        repaint()
    }

    /**
     * Called right after the start timeout drew the error screen. A backend that was only slow can
     * still come up and bind its port afterwards (issue #613: process creation held up for
     * minutes), and the error screen would then stay over a working backend with only Retry to
     * offer, which stops it and waits the slow start again. So the port is still listened for, and
     * when it arrives the screen goes back to loading and the page is opened.
     *
     * Must run on the EDT, like [showBackendError] before it. Retry and Reboot cancel this watch,
     * since each brings its own wait.
     */
    private fun watchForLatePort() {
        latePortWatch?.cancel()
        val basePath = project.basePath ?: ""
        latePortWatch = scope.launch {
            val port = LatePortWatch.await { backendService.awaitPort(basePath) } ?: return@launch
            javax.swing.SwingUtilities.invokeLater {
                // The error screen is what the port is for. If the user already left it, or the
                // panel is gone, someone else is loading the page.
                if (isPanelDisposed || errorPanel == null) return@invokeLater
                logger.info("Backend came up on port $port after the panel gave up waiting; loading it")
                showLoadingInPlaceOfError()
                loadWebView(port)
            }
        }
    }

    /** Wait for a manually-triggered backend start to bind a port, then load the webview. */
    private suspend fun awaitBackendAfterManualStart() {
        try {
            val port = withTimeoutOrNull(BACKEND_START_TIMEOUT_MS) {
                backendService.awaitPort(project.basePath ?: "")
            }
            if (port == null) {
                val diag = backendService.recentBackendDiagnostics(project.basePath ?: "")
                javax.swing.SwingUtilities.invokeLater {
                    showBackendError(
                        "Backend did not become ready within ${BACKEND_START_TIMEOUT_MS / 1000} seconds.",
                        diag,
                    )
                    watchForLatePort()
                }
                return
            }
            loadWebView(port)
        } catch (e: CancellationException) {
            // Panel/tab closed mid-start — a normal shutdown, not a failure.
            throw e
        } catch (e: Exception) {
            val diag = backendService.recentBackendDiagnostics(project.basePath ?: "")
            javax.swing.SwingUtilities.invokeLater {
                showBackendError(e.message ?: "Unknown error", diag)
            }
        }
    }

    /**
     * Retry starting the Node.js backend after a failure.
     */
    private fun retryBackendStart() {
        latePortWatch?.cancel()
        showLoadingInPlaceOfError()

        backendService.restart(project.basePath ?: "")
        scope.launch { awaitBackendAfterManualStart() }
    }

    // ─── RPC Handler (IDE-native operations) ────────────────────────

    /**
     * Create an RPC handler that implements IDE-native operations
     * requested by the Node.js backend via JSON-RPC over stdout.
     */
    private fun createRpcHandler(): NodeProcessManager.RpcHandler {
        return object : NodeProcessManager.RpcHandler {

            override suspend fun openFile(path: String, line: Int?, column: Int?): Boolean {
                // The backend names the file the way it sees it; a WSL backend speaks Linux
                // paths the Windows IDE cannot look up as written (#567).
                val spellings = OpenFileTargets.candidates(path, project.basePath, SystemInfo.isWindows)
                // Off the UI thread: a file the IDE does not know yet is read from the disk.
                val virtualFile = withContext(Dispatchers.IO) {
                    val files = LocalFileSystem.getInstance()
                    OpenFileTargets.find(
                        spellings,
                        known = files::findFileByPath,
                        onDisk = { File(it).exists() },
                        refresh = files::refreshAndFindFileByPath,
                    )
                }
                val asked = CompletableDeferred<Boolean>()
                ApplicationManager.getApplication().invokeLater {
                    try {
                        if (virtualFile != null) {
                            if (line != null && line > 0) {
                                // line/column from tools are 1-based; OpenFileDescriptor is 0-based.
                                // coerce so an out-of-contract column 0 can't become a negative offset.
                                val col = ((column ?: 1) - 1).coerceAtLeast(0)
                                OpenFileDescriptor(project, virtualFile, line - 1, col)
                                    .navigate(true)
                            } else {
                                EditorOpener.requestOpenFile(FileEditorManager.getInstance(project), virtualFile)
                            }
                        }
                        asked.complete(true)
                    } catch (e: Exception) {
                        logger.error("Failed to open file: $path", e)
                        asked.complete(false)
                    }
                }

                // An editor that took the file shows it. Some files have none (a PNG when the
                // image viewer is off, a folder), and the request then does nothing at all.
                if (asked.await() && virtualFile != null && awaitEditorOpened(virtualFile)) {
                    logger.debug("Opened file: $path${if (line != null && line > 0) ":$line" else ""}")
                    return true
                }

                // No editor: do what a double-click in the file manager would do.
                val onDisk = spellings.map { File(it) }.firstOrNull { it.exists() }
                if (onDisk != null && openWithSystemApp(onDisk)) {
                    logger.debug("No IDE editor for $path; opened it with the system app")
                    return true
                }
                logger.warn("Could not open file: $path (tried: ${spellings.joinToString()})")
                return false
            }

            /**
             * True once an editor is showing [file], polling briefly because the open is asynchronous.
             * Asks for the file's editors rather than whether it is "open": a file the IDE once opened
             * (and could not restore, with its editor plugin off) can still count as open with no editor.
             */
            private suspend fun awaitEditorOpened(file: VirtualFile): Boolean {
                repeat(OPEN_FILE_POLL_COUNT) {
                    val isOpen = CompletableDeferred<Boolean>()
                    ApplicationManager.getApplication().invokeLater {
                        isOpen.complete(
                            runCatching { FileEditorManager.getInstance(project).getEditors(file).isNotEmpty() }.getOrDefault(false)
                        )
                    }
                    if (isOpen.await()) return true
                    delay(OPEN_FILE_POLL_INTERVAL_MS)
                }
                return false
            }

            private suspend fun openWithSystemApp(file: File): Boolean = withContext(Dispatchers.IO) {
                try {
                    if (!Desktop.isDesktopSupported() || !Desktop.getDesktop().isSupported(Desktop.Action.OPEN)) {
                        return@withContext false
                    }
                    Desktop.getDesktop().open(file)
                    true
                } catch (e: Exception) {
                    logger.warn("System app could not open ${file.path}", e)
                    false
                }
            }

            /** The file on disk under whichever spelling this IDE can see, or null. */
            private fun fileOnDisk(path: String): File? =
                OpenFileTargets.candidates(path, project.basePath, SystemInfo.isWindows)
                    .map { File(it) }
                    .firstOrNull { it.exists() }

            override suspend fun openFileWithSystemApp(path: String): Boolean {
                val file = fileOnDisk(path) ?: return false
                return openWithSystemApp(file)
            }

            override suspend fun revealFile(path: String): Boolean {
                val file = fileOnDisk(path) ?: return false
                return withContext(Dispatchers.IO) {
                    try {
                        if (!Desktop.isDesktopSupported()) return@withContext false
                        val desktop = Desktop.getDesktop()
                        when {
                            // Windows and macOS select the file in their file manager.
                            desktop.isSupported(Desktop.Action.BROWSE_FILE_DIR) -> desktop.browseFileDirectory(file)
                            // Elsewhere the best that can be done is to open its folder.
                            desktop.isSupported(Desktop.Action.OPEN) -> desktop.open(file.parentFile ?: file)
                            else -> return@withContext false
                        }
                        true
                    } catch (e: Exception) {
                        logger.warn("File manager could not show ${file.path}", e)
                        false
                    }
                }
            }

            override suspend fun openDiff(
                filePath: String,
                oldContent: String,
                newContent: String,
                toolUseId: String?,
                sessionId: String?,
                controlRequestId: String?,
                sessionAllowHolds: Boolean,
            ) {
                // Answering happens in the diff window itself, so the review and
                // the decision sit together. The kept hunk numbers go back and
                // the backend holds the change and rewrites the tool call
                // (#109) -- unless the reviewer edited the proposed side, in
                // which case their text goes with them and wins (#305).
                val onResolve: ((List<AcceptedRange>, String?, Boolean) -> Unit)? =
                    if (sessionId != null && controlRequestId != null && toolUseId != null) {
                        { accepted, editedContent, allowAllEditsThisSession ->
                            val params = buildJsonObject {
                                put("toolUseId", toolUseId)
                                put("controlRequestId", controlRequestId)
                                put("sessionId", sessionId)
                                putJsonArray("acceptedRanges") {
                                    accepted.forEach { range ->
                                        add(buildJsonObject {
                                            put("oldStart", range.oldStart)
                                            put("oldEnd", range.oldEnd)
                                            put("newStart", range.newStart)
                                            put("newEnd", range.newEnd)
                                        })
                                    }
                                }
                                // Only present when the reviewer edited the
                                // proposed side; the backend then writes this
                                // instead of rebuilding from the ranges (#305).
                                editedContent?.let { put("editedContent", it) }
                                // "Allow all edits" was pressed: answer this
                                // request AND install the session rule, so the
                                // edits after it are not asked about (#393).
                                if (allowAllEditsThisSession) {
                                    put("allowAllEditsThisSession", true)
                                }
                            }
                            backendService.sendNotification(project.basePath ?: "", "RESOLVE_DIFF", params)
                        }
                    } else null

                diffService.openDiffViewer(
                    filePath, oldContent, newContent, toolUseId, onResolve,
                    sessionAllowHolds = sessionAllowHolds,
                )
                logger.debug("Opened diff viewer: $filePath (toolUseId=$toolUseId)")
            }

            override suspend fun applyDiff(
                filePath: String,
                newContent: String,
                toolUseId: String?
            ): Boolean {
                val result = diffService.applyDiff(filePath, newContent)
                // The question this diff previewed has been answered, so the
                // preview goes with it.
                toolUseId?.let { diffService.closeDiffViewer(it) }
                logger.info("Applied diff: $filePath, success=${result.isSuccess} (toolUseId=$toolUseId)")
                return result.isSuccess
            }

            override suspend fun rejectDiff(toolUseId: String?) {
                toolUseId?.let { diffService.closeDiffViewer(it) }
                logger.info("Diff rejected (toolUseId=$toolUseId)")
            }

            // Our own diff page, in a tab of its own. Unlike openDiff above, the
            // change does not come through here at all: the page fetches it and
            // answers over the backend's own messages, the same way it does in a
            // browser. This side only owns the window.
            override suspend fun openDiffTab(toolUseId: String) {
                DiffTabService.getInstance(project).open(toolUseId)
            }

            override suspend fun closeDiffTab(toolUseId: String) {
                DiffTabService.getInstance(project).close(toolUseId)
            }

            override suspend fun closeDiff(toolUseId: String) {
                diffService.closeDiffViewer(toolUseId)
            }

            override suspend fun refreshFiles(paths: List<String>) {
                diffService.refreshFiles(paths)
                logger.debug("Requested IDE refresh for ${paths.size} file(s)")
            }

            /**
             * The file behind a review the IDE is drawing has moved (#359).
             *
             * A no-op for a review this IDE never opened — the backend tells
             * both surfaces without knowing which one is showing it.
             */
            override suspend fun reviewBaseChanged(
                toolUseId: String,
                filePath: String,
                reason: String,
                overlapsAccepted: Boolean,
                blockedApproval: Boolean,
            ) {
                diffService.showReviewBaseChanged(
                    toolUseId = toolUseId,
                    reason = when (reason) {
                        "unreadable" -> ReviewBaseReason.UNREADABLE
                        "no-longer-applies" -> ReviewBaseReason.NO_LONGER_APPLIES
                        else -> ReviewBaseReason.CHANGED
                    },
                    overlapsAccepted = overlapsAccepted,
                    blockedApproval = blockedApproval,
                ) {
                    // Kotlin can only notify, so the rebuilt change comes back
                    // the other way as REDRAW_REVIEW rather than as a reply.
                    //
                    // The proposed side goes with it. A refresh restates the
                    // ORIGINAL side, but the reviewer may have typed into the
                    // PROPOSED one, and that text exists nowhere but this diff
                    // -- so unless it travels, the rebuild silently replaces it
                    // (#359). The merge itself is the backend's, the same one
                    // the built-in surface uses.
                    backendService.sendNotification(
                        project.basePath ?: "",
                        "REFRESH_DIFF_PREVIEW",
                        buildJsonObject {
                            put("toolUseId", toolUseId)
                            diffService.proposedOnScreen(toolUseId)?.let { put("editedProposal", it) }
                        },
                    )
                }
                logger.debug("Review base changed for $toolUseId ($reason)")
            }

            override suspend fun redrawReview(
                toolUseId: String,
                filePath: String,
                oldContent: String,
                newContent: String,
            ) {
                diffService.redrawReview(toolUseId, filePath, oldContent, newContent)
                logger.debug("Redrew review $toolUseId against the current file")
            }

            override suspend fun createSession(workingDir: String) {
                logger.info("Session cleared (workingDir=$workingDir)")
            }

            override suspend fun newTab(workingDir: String, path: String?) {
                ApplicationManager.getApplication().invokeLater {
                    val targetProject = findProjectByBasePath(workingDir) ?: project
                    OpenClaudeCodeAction.newTab(targetProject, path)
                    logger.info("Opened new Claude Code tab (workingDir=$workingDir, path=$path)")
                }
            }

            override suspend fun openTab(path: String, workingDir: String?) {
                ApplicationManager.getApplication().invokeLater {
                    val targetProject = findProjectByBasePath(workingDir ?: "") ?: project
                    // The directory travels IN THE PATH (`?workingDir=`, written by the
                    // caller), not just in the choice of project: a session's
                    // transcript is found under its own working directory, so a tab
                    // opened at a bare `/sessions/<id>` would look under whichever
                    // directory the tab starts in, find nothing and fall back to a
                    // new conversation. The tab opened, the session did not.
                    //
                    // An already-open tab at this page is gone to rather than copied:
                    // see OpenClaudeCodeAction.openTab.
                    OpenClaudeCodeAction.openTab(targetProject, path)
                    logger.info("Opened Claude Code tab (path=$path, workingDir=$workingDir)")
                }
            }

            override suspend fun setTabName(panelId: String, name: String) {
                ApplicationManager.getApplication().invokeLater {
                    val state = EditorTabStateService.getInstance(project)
                    state.setCustomTitle(panelId, name)
                    // Blank clears the name, so what the tab shows next is
                    // whatever getEffectiveTitle now resolves to — the stored
                    // conversation title, or the generic label for a tab that
                    // never reported one.
                    val resolved = state.getEffectiveTitle(panelId)
                        ?: ClaudeCodeVirtualFile.DEFAULT_DISPLAY_NAME
                    ClaudeCodeVirtualFile.findExisting(panelId)?.setDisplayName(resolved)
                    ToolWindowHost.relabelTab(project, panelId, resolved)
                    logger.debug("Tab named (panelId=$panelId, name='$name')")
                }
            }

            override suspend fun setPrimarySelection(text: String) {
                // On the EDT like the rest of the IDE's clipboard work. Debug level: this
                // runs for every selection, and an unplaced one is not worth a line above it.
                ApplicationManager.getApplication().invokeLater {
                    if (!systemSelectionWriter.write(text)) {
                        logger.debug("System selection not set (no such buffer here, or it refused)")
                    }
                }
            }

            override suspend fun setClipboard(text: String, html: String?) {
                // Clipboard manager access belongs on the EDT. The webview waits for the answer: a
                // copy that did not take must reach the user as "copy failed", or they paste
                // something older and believe it is what they copied. A deadline keeps a clipboard
                // that never answers from leaving the copy button waiting for good.
                val placed = CompletableDeferred<Boolean>()
                ApplicationManager.getApplication().invokeLater {
                    placed.complete(systemClipboardWriter.write(text, html))
                }
                val done = withTimeoutOrNull(CLIPBOARD_READ_TIMEOUT_MS) { placed.await() }
                if (done != true) {
                    logger.warn("Clipboard write failed (${if (done == null) "timed out" else "refused"})")
                    throw IllegalStateException("The system clipboard did not accept the text")
                }
            }

            override suspend fun getClipboard(): ClipboardContents {
                // On the EDT like the rest of the IDE's clipboard work: on a Wayland desktop
                // a window may read the clipboard only while it has the keyboard focus, and
                // the user pressed paste inside this window a moment ago. A deadline keeps
                // a clipboard that never answers from leaving the paste waiting for good.
                val result = CompletableDeferred<ClipboardContents>()
                ApplicationManager.getApplication().invokeLater {
                    result.complete(systemClipboardReader.read())
                }
                return withTimeoutOrNull(CLIPBOARD_READ_TIMEOUT_MS) { result.await() }
                    ?: ClipboardContents.EMPTY.also { logger.warn("Clipboard read timed out") }
            }

            override suspend fun getPrimarySelection(): String? {
                // On the EDT with a deadline, as for the clipboard above: the user clicked
                // inside this window a moment ago, which is when Wayland lets it be read.
                val result = CompletableDeferred<String?>()
                ApplicationManager.getApplication().invokeLater {
                    result.complete(systemSelectionReader.readTextOnly())
                }
                return withTimeoutOrNull(CLIPBOARD_READ_TIMEOUT_MS) { result.await() }
            }

            override val viewId: String? get() = holder?.viewId

            override suspend fun openDevTools(panelId: String?, viewId: String?) {
                // Opening the DevTools window touches Swing, so hop to the EDT like
                // the other UI actions here.
                ApplicationManager.getApplication().invokeLater {
                    openJcefDevTools()
                }
            }

            override suspend fun getDevToolsAvailable(panelId: String?, viewId: String?): Boolean =
                !devToolsWouldSuspendJcef()

            override suspend fun openTerminal(workingDir: String) {
                ApplicationManager.getApplication().invokeLater {
                    try {
                        val widget = createTerminalTab(project, workingDir)
                        if (widget != null) {
                            sendCommandToTerminal(widget, "claude")
                        }
                        logger.info("Opened terminal with claude in: $workingDir")
                    } catch (e: Exception) {
                        logger.error("Failed to open terminal: $workingDir", e)
                    }
                }
            }

            override suspend fun openUrl(url: String) {
                BrowserUtil.browse(url)
                logger.debug("Opened URL in browser: $url")
            }

            override suspend fun pickFiles(mode: String, multiple: Boolean, systemDialogAvailable: Boolean): List<String>? {
                val result = CompletableDeferred<List<String>?>()
                ApplicationManager.getApplication().invokeLater {
                    try {
                        val remoteDevHost = com.github.yhk1038.claudecodegui.remotedev.RemoteDevHost.isRunningAsHost()
                        if (leavesFileWindowToBackend(systemDialogAvailable, remoteDevHost)) {
                            result.complete(null)
                        } else {
                            val descriptor = createFileChooserDescriptor(mode, multiple)
                            val files = FileChooser.chooseFiles(descriptor, project, null)
                            result.complete(files.map { it.path })
                        }
                    } catch (e: Exception) {
                        logger.warn("Failed to pick files (mode=$mode, multiple=$multiple)", e)
                        // A dialog that could not open is not the same as one the person
                        // cancelled: cancelling returns an empty list above, a failure is
                        // reported so the chat can say so instead of staying silent.
                        result.completeExceptionally(
                            RpcUserFacingException("The file dialog could not be opened: ${e.message ?: e.javaClass.simpleName}", e)
                        )
                    }
                }
                return result.await()
            }

            /**
             * Write [contents] to a path chosen in the platform's own save dialog.
             *
             * AWT rather than the IDE's `FileSaverDescriptor`: the only variant of
             * that constructor which exists on our lower bound (2024.2) is the one
             * newer platforms deprecate, and the replacement it names arrived after
             * 242 — so there is no spelling of it that is clean on both ends.
             * `FileDialog` is the JDK's own, opens the real macOS and Windows sheet,
             * and lands standalone mode's result here too, since BrowserBridge
             * already asks the OS directly.
             *
             * The dialog only names the file; the write is ours, which keeps the
             * result byte-identical to the one standalone mode produces.
             */
            override suspend fun saveFile(suggestedName: String, contents: String): String? {
                val result = CompletableDeferred<String?>()
                // A plain AWT event, not the IDE's `invokeLater`: the IDE's runs under a thread context that stays installed while
                // the modal dialog below pumps events, and the IDE then reports "Thread context was already set" as an error
                // each time a file is saved.
                javax.swing.SwingUtilities.invokeLater {
                    try {
                        val dialog = FileDialog(null as Frame?, "Save File", FileDialog.SAVE)
                        // Native Windows dialogs read the folder in the system's own spelling; a forward-slash path was ignored.
                        project.basePath?.let { dialog.directory = File(it).absolutePath }
                        dialog.file = suggestedName
                        dialog.isVisible = true

                        val directory = dialog.directory
                        val name = dialog.file
                        if (directory == null || name == null) {
                            // A cancelled dialog leaves both null. The user said no.
                            result.complete(null)
                        } else {
                            val file = File(directory, name)
                            file.parentFile?.mkdirs()
                            file.writeText(contents, Charsets.UTF_8)
                            result.complete(file.absolutePath)
                        }
                    } catch (e: Exception) {
                        logger.warn("Failed to save file (suggestedName=$suggestedName)", e)
                        result.complete(null)
                    }
                }
                return result.await()
            }

            override suspend fun updatePlugin() {
                ApplicationManager.getApplication().invokeLater {
                    try {
                        val clazz = Class.forName("com.intellij.ide.plugins.PluginManagerConfigurable")
                        @Suppress("UNCHECKED_CAST")
                        val configurableClass = clazz as Class<out com.intellij.openapi.options.Configurable>
                        ShowSettingsUtil.getInstance().showSettingsDialog(
                            project,
                            configurableClass
                        ) { configurable ->
                            val searchable = configurable as? SearchableConfigurable
                                ?: return@showSettingsDialog
                            val query = PLUGIN_SEARCH_QUERY ?: return@showSettingsDialog
                            // Before the page has UI, enableSearch only queues the query, and in
                            // practice that queued query never reached the search box (#491).
                            // So the query is applied again once the dialog is on screen, where
                            // enableSearch returns the search itself as a Runnable to be run.
                            // The old code discarded that Runnable.
                            searchable.enableSearch(query)
                            ApplicationManager.getApplication().invokeLater({
                                try {
                                    searchable.enableSearch(query)?.run()
                                } catch (e: Exception) {
                                    logger.warn("Failed to fill the Plugins search box", e)
                                }
                            }, ModalityState.any())
                        }
                        logger.info("Opened Plugins settings dialog for plugin update")
                    } catch (e: Exception) {
                        logger.error("Failed to open Plugins settings dialog", e)
                    }
                }
            }

            /**
             * Never claims a restart, because the plugin cannot know beforehand.
             *
             * Whether an update needs one is decided by the IDE at install time and
             * differs by IDE build: on 2024.2 the old class loader could not be
             * released and the IDE asked for a restart, on 263 the new version
             * loaded into the running window. The only public way to ask ahead of
             * time goes through an `impl` type the Marketplace does not allow, and
             * the IDE says it itself once the update is installed. Always saying
             * "restart needed" was wrong on every build that does not need one.
             */
            override suspend fun requiresRestart(): Boolean {
                return false
            }

            override suspend fun getIdeRoot(workingDir: String?): String? {
                // CompositeRpcHandler in NodeBackendService already routes by
                // longest-prefix workingDir match, so a per-panel handler just
                // returns its own project root. The composite picks the right
                // panel before this is ever reached.
                return project.basePath
            }

            // Answered by NodeBackendService's router, which never forwards it to a panel; the
            // interface still needs it here, and it means the same thing.
            override suspend fun getDebugLogging(): Boolean = DebugLoggingWatcher.isEnabled()

            override suspend fun setDebugLogging(enabled: Boolean) = DebugLoggingWatcher.apply(enabled)

            override suspend fun showNotification(title: String, body: String, panelId: String?): NotificationOutcome {
                // panelId already routed us to the right panel (see NodeBackendService
                // Router), so we act on our own tabId here.
                val result = CompletableDeferred<NotificationOutcome>()
                ApplicationManager.getApplication().invokeLater {
                    // Gate here, not in the webview: JCEF's document.hidden is unreliable
                    // for editor-tab / app-focus changes (works in 2024.2, not 2026.1).
                    // Suppress only when the user is actually looking at THIS session. What
                    // "looking" means is SessionViewJudge's to answer, for the banner and the
                    // unread badge alike (#583).
                    val ideFocused = SessionViewJudge.ideFocused(project)
                    val viewing = SessionViewJudge.isViewing(SessionViewJudge.read(project, tabId), ideFocused)
                    // Which app a click on the OS banner should raise. Reported in every
                    // outcome because it describes this IDE, not this one notification.
                    val activateBundleId = HostAppBundleId.get()
                    if (viewing) {
                        logger.debug("Skipping notification (user viewing this session): $title")
                        result.complete(
                            NotificationOutcome(
                                shown = false,
                                ideFocused = ideFocused,
                                activateBundleId = activateBundleId,
                            )
                        )
                        return@invokeLater
                    }

                    // IDE balloon (visible when the IDE is in the foreground) + Event Log
                    // entry with a one-click jump back to the session. When the IDE is in
                    // the background the backend also raises a real OS notification (it
                    // reads ideFocused from this result), since the balloon would be hidden.
                    val notification = NotificationGroupManager.getInstance()
                        .getNotificationGroup("claude-code-gui.attention")
                        .createNotification(title, body, NotificationType.INFORMATION)

                    if (ClaudeCodeVirtualFile.isTabOpen(project, tabId)) {
                        notification.addAction(object : NotificationAction("Open session") {
                            override fun actionPerformed(e: AnActionEvent, n: Notification) {
                                revealThisSession()
                                n.expire()
                                // Answered through the balloon itself; drop the handle so
                                // a later banner click does not expire an already-dead one.
                                if (attentionBalloon === n) attentionBalloon = null
                            }
                        })
                    }

                    notification.notify(project)
                    // Hold on to it so a click on the DESKTOP banner can retire it.
                    //
                    // The two are one event with two faces: the balloon for a user who
                    // is in the IDE, the OS banner for one who is not. Answering either
                    // answers both. Without this the balloon stays after the banner has
                    // been clicked and acted on, still offering "Open session" for a
                    // session already on screen, and a second turn stacks another one —
                    // two were seen at once covering the settings dialog.
                    //
                    // Only the newest is kept: an older balloon for the same panel has
                    // already been superseded by this notification, the same way the OS
                    // banner is replaced rather than stacked (SPEC 2.5).
                    attentionBalloon?.expire()
                    attentionBalloon = notification
                    logger.debug(
                        "Showed attention notification: $title " +
                            "(ideFocused=$ideFocused, activateBundleId=$activateBundleId)"
                    )
                    result.complete(
                        NotificationOutcome(
                            shown = true,
                            ideFocused = ideFocused,
                            activateBundleId = activateBundleId,
                        )
                    )
                }
                return result.await()
            }

            override suspend fun focusSession(panelId: String?) {
                // The user clicked the desktop banner. Same destination as the IDE
                // balloon's "Open session", plus raising the window — unlike the
                // balloon, this click arrives while the user is in another
                // application entirely.
                ApplicationManager.getApplication().invokeLater {
                    raiseIdeWindow()
                    revealThisSession()
                    // The banner and the balloon announce the same thing, so acting on
                    // one answers the other. Leaving it up means the user arrives at the
                    // session they asked for and is still being asked to open it.
                    attentionBalloon?.expire()
                    attentionBalloon = null
                }
            }
        }
    }

    /**
     * Bring this chat session to the front of the IDE.
     *
     * Goes through the same door every other "reveal this chat" entry point
     * uses, so the session is revealed wherever it actually lives. Opening the
     * editor file directly ignored the host setting: a session mounted in the
     * tool window got a SECOND copy of itself in a new editor tab instead of the
     * tool window coming forward.
     *
     * Shared by the IDE balloon's "Open session" action and by a click on the
     * desktop banner, because the two mean the same thing to the user.
     */
    private fun revealThisSession() {
        OpenClaudeCodeAction.focusTab(project, tabId)
    }

    /**
     * Bring this IDE window in front of whatever application the user is in.
     *
     * A background application is not allowed to push aside the one the user
     * chose, so `toFront()` returns as if it had worked and the window stays
     * where it is. Measured on Windows 11 26200.9457: the whole of
     * [RaiseStep.ASK] moved nothing, while the same machine let five different
     * native calls raise the same window on demand. The operating system is not
     * the obstacle there; the AWT path is.
     *
     * So there is no one call to make and no return value worth reading. There
     * is a plan of ways of asking — [WindowRaisePlan] — and every step of it is
     * carried out, because nothing available here can tell whether one worked.
     * `frame.isActive` cannot: it reads true on Windows while the window is
     * still behind the browser.
     *
     * The log names each step as it is tried, and never claims the window
     * arrived. This path crosses three processes and fails silently at every
     * hop, so how far the sequence got is the only thing a later reader has to
     * go on, and the only honest answer to "did it arrive" comes from asking the
     * operating system directly, outside this plugin.
     *
     * Deliberately not `ProjectUtil.focusProjectWindow`, which does the same job:
     * it lives in an `impl` package, and the marketplace's Plugin Verifier
     * rejects internal API.
     */
    private fun raiseIdeWindow() {
        val frame = WindowManager.getInstance().getFrame(project)
        if (frame == null) {
            logger.warn("focusSession: no IDE frame for this project; nothing to raise")
            return
        }
        val steps = WindowRaisePlan.stepsFor(SystemInfo.isMac, SystemInfo.isLinux)
        logger.debug("focusSession: raising the window, plan=$steps")
        WindowRaisePlan.run(
            steps = steps,
            perform = { step -> performRaiseStep(frame, step) },
            settle = { next ->
                val timer = javax.swing.Timer(RAISE_STEP_GAP_MS) { next() }
                timer.isRepeats = false
                timer.start()
            },
            afterSettling = { step ->
                // isActive is recorded as a hint for whoever reads this log, and
                // it is NOT an answer to "is the window in front". Windows
                // answers a foreground request it refuses by highlighting the
                // taskbar button, and AWT reports that state as active too — a
                // measured run logged active=true while GetForegroundWindow
                // answered `chrome`. Judging the raise by this value is what
                // stopped the sequence at ASK in the round of review before
                // this one, so that the two steps that were measured to work
                // never ran at all.
                logger.debug(
                    "focusSession: tried $step " +
                        "(isActive=${frame.isActive}, state=${frame.state}; " +
                        "isActive does not mean the window is in front)"
                )
            },
        )
    }

    /** Carry [step] out on [frame]. Nothing here reports whether it was enough. */
    private fun performRaiseStep(frame: javax.swing.JFrame, step: RaiseStep) {
        when (step) {
            RaiseStep.ASK -> {
                // A minimised window stays minimised however loudly it is asked to rise.
                if (frame.state == java.awt.Frame.ICONIFIED) {
                    frame.state = java.awt.Frame.NORMAL
                }
                try {
                    val desktop = java.awt.Desktop.getDesktop()
                    val supported =
                        desktop.isSupported(java.awt.Desktop.Action.APP_REQUEST_FOREGROUND)
                    // Whether the platform offers the call at all is itself a
                    // finding worth keeping: where it does not, this step is only
                    // toFront(), and toFront() alone raises nothing on Windows.
                    logger.debug("focusSession: APP_REQUEST_FOREGROUND supported=$supported")
                    // true: raise every window of this app, not just the frontmost
                    // one, so the project window below is not left behind another.
                    if (supported) desktop.requestForeground(true)
                } catch (ex: Exception) {
                    // Headless, or a platform without the action. The later steps
                    // still have something to try.
                    logger.debug("requestForeground unavailable", ex)
                }
                frame.toFront()
                frame.requestFocus()
            }

            RaiseStep.TOPMOST_FLICKER -> {
                if (frame.isAlwaysOnTopSupported) {
                    try {
                        frame.isAlwaysOnTop = true
                        frame.toFront()
                    } finally {
                        // Given back whatever happened above. A window left pinned
                        // over every other application would be a worse defect than
                        // the one being fixed here.
                        frame.isAlwaysOnTop = false
                    }
                } else {
                    logger.debug("focusSession: always-on-top is unsupported here; nothing to flicker")
                }
            }

            RaiseStep.MINIMISE_CYCLE -> {
                frame.state = java.awt.Frame.ICONIFIED
                // Restored in a later turn of the event loop, not this one: the
                // window manager is told about a state change when the turn ends,
                // so setting both here would cancel them out and it would never
                // see a minimise to restore from.
                ApplicationManager.getApplication().invokeLater {
                    frame.state = java.awt.Frame.NORMAL
                    frame.toFront()
                    frame.requestFocus()
                    // Logged on its own because this half runs in a different turn
                    // from the half above: without it, a log that ends at the
                    // minimise cannot be told apart from a restore that never ran,
                    // and the difference is a window left minimised.
                    logger.debug("focusSession: restored the window after MINIMISE_CYCLE")
                }
            }
        }
    }

    // ─── Project Helpers ─────────────────────────────────────────────

    private fun createFileChooserDescriptor(mode: String, multiple: Boolean): FileChooserDescriptor {
        val chooseFiles = mode != "folders"
        val chooseFolders = mode == "folders" || mode == "both"
        return FileChooserDescriptor(
            chooseFiles,
            chooseFolders,
            false,
            false,
            false,
            multiple,
        ).apply {
            title = when (mode) {
                "folders" -> "Select Folder"
                "both" -> "Select File or Folder"
                else -> "Select File"
            }
        }
    }

    private fun findProjectByBasePath(basePath: String): Project? {
        if (basePath.isBlank()) return null
        return ProjectManager.getInstance().openProjects
            .firstOrNull { it.basePath == basePath }
    }

    // ─── Terminal Helpers ────────────────────────────────────────────

    private fun createTerminalTab(project: Project, workingDir: String): Any? {
        // Try new API first (253+): TerminalToolWindowTabsManager
        try {
            val tabsManagerClass = Class.forName("org.jetbrains.plugins.terminal.TerminalToolWindowTabsManager")
            val getInstance = tabsManagerClass.getMethod("getInstance", Project::class.java)
            val tabsManager = getInstance.invoke(null, project)
            val createTabBuilder = tabsManagerClass.getMethod("createTabBuilder")
            val builder = createTabBuilder.invoke(tabsManager)

            try {
                val setDir = builder.javaClass.getMethod("workingDirectory", String::class.java)
                setDir.invoke(builder, workingDir)
            } catch (_: Exception) {}

            val build = builder.javaClass.getMethod("build")
            val tab = build.invoke(builder)
            val getTerminalView = tab.javaClass.getMethod("getTerminalView")
            val terminalView = getTerminalView.invoke(tab)
            logger.info("Created terminal tab via TerminalToolWindowTabsManager (253+ API)")
            return terminalView
        } catch (_: Exception) {}

        // Fall back to deprecated API via reflection (242~252)
        try {
            val managerClass = Class.forName("org.jetbrains.plugins.terminal.TerminalToolWindowManager")
            val getInstance = managerClass.getMethod("getInstance", Project::class.java)
            val manager = getInstance.invoke(null, project)
            val createShellWidget = managerClass.getMethod(
                "createShellWidget", String::class.java, String::class.java,
                Boolean::class.javaPrimitiveType, Boolean::class.javaPrimitiveType
            )
            val widget = createShellWidget.invoke(manager, workingDir, "Claude Code", true, false)
            logger.info("Created terminal tab via TerminalToolWindowManager.createShellWidget (legacy reflection)")
            return widget
        } catch (e: Exception) {
            logger.error("Failed to create terminal tab via any API", e)
            return null
        }
    }

    private fun sendCommandToTerminal(widget: Any, command: String) {
        try {
            val method = widget.javaClass.getMethod("sendCommandToExecute", String::class.java)
            method.invoke(widget, command)
            return
        } catch (_: Exception) {}

        try {
            val builderMethod = widget.javaClass.getMethod("createSendTextBuilder", String::class.java)
            val builder = builderMethod.invoke(widget, command)
            val shouldExecute = builder.javaClass.getMethod("shouldExecute")
            shouldExecute.invoke(builder)
            val send = builder.javaClass.getMethod("send")
            send.invoke(builder)
            return
        } catch (_: Exception) {}

        try {
            val shellWidgetClass = Class.forName("org.jetbrains.plugins.terminal.ShellTerminalWidget")
            val toShellMethod = shellWidgetClass.getMethod(
                "toShellJediTermWidgetOrThrow",
                Class.forName("com.intellij.terminal.ui.TerminalWidget")
            )
            val shellWidget = toShellMethod.invoke(null, widget)
            val executeCommand = shellWidget.javaClass.getMethod("executeCommand", String::class.java)
            executeCommand.invoke(shellWidget, command)
        } catch (e: Exception) {
            logger.warn("All terminal command execution methods failed", e)
        }
    }

    // ─── Lifecycle ──────────────────────────────────────────────────

    companion object {
        /**
         * The marketplace name of this plugin, typed into the Plugins settings search box.
         * Read from plugin-info.properties, which the build fills from `pluginName` in
         * gradle.properties, so the name has a single source. Null if the resource is missing.
         */
        private val PLUGIN_SEARCH_QUERY: String? by lazy {
            ClaudeCodePanel::class.java.getResourceAsStream("/plugin-info.properties")?.use { stream ->
                java.util.Properties().apply { load(stream) }.getProperty("name")?.takeIf { it.isNotBlank() }
            }
        }

        /**
         * Upper bound on how long the panel waits for the backend to report its port
         * before surfacing a retryable error. Generous enough to absorb a slow shell-PATH
         * capture (up to a 10s timeout), first-run resource extraction, and a cold WSL
         * `wsl.exe` start, while still bounding the formerly-unbounded wait. See issue #97.
         */
        private const val BACKEND_START_TIMEOUT_MS = 30_000L

        /**
         * How long a clicked file gets to appear in an editor before the panel concludes
         * no editor takes it and falls back to the system app: 30 checks, 50ms apart.
         */
        private const val OPEN_FILE_POLL_COUNT = 30
        private const val OPEN_FILE_POLL_INTERVAL_MS = 50L

        /**
         * How long to wait before each re-ask for a port forward the IDE did not grant
         * (issue #473). Spread out because the first reasons to retry are a client that
         * is slow to bind its end (seconds) and a user switching Port Forwarding on
         * (minutes), and each ask is a round trip through the EDT.
         */
        private val FORWARD_RETRY_DELAYS_MS = longArrayOf(5_000L, 15_000L, 30_000L, 60_000L)

        /**
         * How often a Remote Development host looks at which clients are attached
         * (issue #473). Clients come and go for as long as the host runs, so the look has
         * no end; it stops when the panel closes or the backend moves. Only a host started
         * by the Remote Development launcher ever looks, and a look is a service query with
         * no EDT hop and no forward created.
         */
        private const val CLIENT_WATCH_POLL_MS = 2_000L

        /**
         * How long a paste waits for the system clipboard to be read (#278). A read is
         * instant when it works; this only ends the wait for a clipboard that never
         * answers, which would otherwise leave the paste hanging with nothing shown.
         */
        private const val CLIPBOARD_READ_TIMEOUT_MS = 3_000L

        /**
         * How long a page may take to finish loading before the stalled-screen guide
         * replaces the placeholder. Well past a healthy load (4.2s over Remote Development)
         * and past the 20s a first load took on an Arm Linux bench with a 9.9s freeze inside
         * the IDE's own class loading, so a slow computer is not told it is broken.
         */
        private const val LOAD_STALL_HELP_MS = 30_000L

        /** The same wait after a restart: the user has just done what the guide said, so it waits longer before saying it again. */
        private const val LOAD_STALL_HELP_AFTER_RESTART_MS = 60_000L

        /** Where the stalled-screen guide sends a user whose screen still does not appear. */
        private const val ISSUE_PAGE_URL = "https://github.com/Swttch/swttch/issues/new"

        /**
         * How often the panel asks whether project indexing has finished, instead of waiting
         * to be told by DumbService.runWhenSmart. `isDumb` is a state read, so a short interval
         * costs effectively nothing and keeps the recovery from a missed callback (issue #464)
         * quick enough that the user never sees the stuck screen.
         */
        private const val INDEXING_POLL_INTERVAL_MS = 2_000L

        /**
         * How long the event loop is left to run between two steps of a window
         * raise.
         *
         * Not a wait for an answer — there is no answer to wait for. It is the
         * gap the window manager needs between one manoeuvre and the next: it is
         * told about a state change when a turn of the event loop ends, so steps
         * fired back to back in one turn arrive as a single change and cancel
         * each other out. Long enough for each step to land; short enough that
         * the whole sequence finishes while the user is still looking at the
         * banner they clicked.
         */
        private const val RAISE_STEP_GAP_MS = 250

        /**
         * How long the placeholder may sit on INDEXING_WAIT before the panel explains the
         * wait and offers a way past it. Deliberately a separate constant from
         * [BACKEND_START_TIMEOUT_MS] even though both are 30s — one bounds a backend that
         * never reports its port, the other bounds a wait for the IDE to finish indexing,
         * and tuning either must not silently move the other. See issue #464.
         */
        private const val INDEXING_WAIT_HINT_DELAY_MS = 30_000L

        /** Backup interval (ms) for the OSR stale-paint repaint nudge. Low frequency
         * on purpose — it only has to catch artifacts the mouse-motion nudge missed. */
        private const val REPAINT_NUDGE_INTERVAL_MS = 2500

        /** Minimum gap (ns) between mouse-motion repaint nudges so we don't invalidate
         * the whole view on every pixel of movement (250ms). */
        private const val REPAINT_NUDGE_MIN_GAP_NANOS = 250_000_000L

        /** Escape the minimal set of HTML metacharacters so backend stderr can be safely
         * embedded in the Swing HTML error label without breaking its markup. */
        private fun escapeHtml(s: String): String =
            s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    }

    override fun dispose() {
        isPanelDisposed = true
        pendingPageFocus.stop()
        ClaudePanelRegistry.unregister(this)
        // Detach browser component from this panel WITHOUT disposing the browser.
        // The browser is owned by ClaudeCodeBrowserService and survives tab move/split.
        // It will be reattached when a new ClaudeCodePanel is created for the same session.
        // When holder is null (JCEF unavailable), browser was never added, so nothing to detach.
        showingListener?.let { holder?.browser?.component?.removeHierarchyListener(it) }
        showingListener = null
        holder?.let { remove(it.browser.component) }

        scope.coroutineContext[kotlinx.coroutines.Job]?.cancel()
        val acquiredHolder = holder
        if (acquiredHolder != null) {
            registeredRpcHandler?.let {
                backendService.releasePanel(project.basePath ?: "", panelId, it, registeredProgressListener)
            }
            // Drop this panel's reference to its pooled browser holder. The
            // service disposes that holder only if no new panel re-acquires it
            // within the grace period (a real close, not a tab move). The tab
            // cleanup below runs only when the tab's LAST holder is disposed —
            // so closing one split pane keeps the other alive. (issues #29, #48)
            browserService.releaseRef(tabId, acquiredHolder) {
                ClaudeCodeVirtualFile.removeTab(project, tabId)
                EditorTabStateService.getInstance(project).removeTab(tabId)
            }
        }
        // NOTE: Do NOT call Disposer.dispose(cursorQuery) or Disposer.dispose(browser).
        // They are managed by ClaudeCodeBrowserService and released via releaseRef().
        logger.info("ClaudeCodePanel disposed (browser retained in pool)")
    }
}

/**
 * Converts a `file://` URI string to an OS-native file path.
 *
 * `java.net.URI.path` returns the raw path component, which on Windows gives
 * `/C:/Users/...` (leading slash before the drive letter). This function strips
 * that spurious leading slash so the result is a valid Windows path (`C:/Users/...`).
 * On macOS and Linux the path already starts with `/` and is returned as-is.
 *
 * The detection is purely string-based (`^/[A-Za-z]:`) so it works correctly in
 * unit tests regardless of the host OS.
 */
/**
 * Build the WebView URL loaded by the JCEF browser.
 *
 * Pure string assembly extracted from [ClaudeCodePanel.loadWebView] so the query
 * construction (param encoding, ordering, the `theme` flag) is unit-testable.
 *
 * Query params, in order:
 *   - `workingDir` — IDE project base path (omitted when null)
 *   - `panelId`    — forwarded to /ws so the backend can route panel-scoped
 *                    notifications (NATIVE_DROP, etc.) back to this exact webview
 *   - `viewId`     — which view of that panel this is (omitted when null). A split
 *                    editor tab shows one panelId in two browsers; forwarded to /ws
 *                    so a key or a drop reaches the one it happened in (#753)
 *   - `theme`      — `light` | `dark`, derived from the IDE LAF ([isBright]).
 *                    Consumed by the FOUC guard in webview/index.html to paint
 *                    the right surface color before CSS/React load.
 *   - `pair`       — single-use initial pairing code (omitted when null/blank).
 *                    Out-of-band delivery of the code the webview redeems once (POST
 *                    /pair) for the auth token, which it then attaches to its ws
 *                    connections as the `ccg-auth` subprotocol. The auth token itself
 *                    is NEVER placed in a URL. MUST still be redacted (see
 *                    [redactUrlSecrets]) before the URL is ever logged.
 *   - `forwarding` — why the port in this URL is not a forwarded one (omitted when
 *                    it is, and in a local IDE). The webview reads it so its
 *                    connection banner can name the reason instead of saying only
 *                    that the backend is disconnected (issue #473).
 */
internal fun buildWebViewUrl(
    port: Int,
    pathSegment: String,
    workingDir: String?,
    panelId: String,
    isBright: Boolean,
    pairCode: String? = null,
    forwardFallback: com.github.yhk1038.claudecodegui.remotedev.ForwardFallback? = null,
    viewId: String? = null,
): String {
    // A path that already names a working directory keeps it, and a path that
    // already carries a query is continued with `&`.
    //
    // Both matter for a tab opened AT a specific conversation: a session's
    // transcript lives under its own directory, which is not always the one this
    // tab's project sits in. Appending the project's anyway produced
    // `...?workingDir=<session>?workingDir=<project>` — two `?` in one URL, so
    // the whole query parsed as garbage and the backend looked for the session
    // under a directory named after both of them joined together.
    //
    // The route wins because it is the more specific statement: a caller that
    // spelled out a directory in the path meant that one.
    val pathCarriesWorkingDir = pathSegment.contains("workingDir=")
    val workingDirParam = workingDir
        ?.takeUnless { pathCarriesWorkingDir }
        ?.let { "workingDir=${java.net.URLEncoder.encode(it, "UTF-8")}" }
    val panelParam = "panelId=${java.net.URLEncoder.encode(panelId, "UTF-8")}"
    val themeParam = "theme=${if (isBright) "light" else "dark"}"
    val pairParam = pairCode?.takeIf { it.isNotBlank() }?.let {
        "pair=${java.net.URLEncoder.encode(it, "UTF-8")}"
    }
    val forwardingParam = forwardFallback?.let { "forwarding=${it.wire}" }
    val viewParam = viewId?.let { "viewId=${java.net.URLEncoder.encode(it, "UTF-8")}" }
    val query = listOfNotNull(workingDirParam, panelParam, viewParam, themeParam, pairParam, forwardingParam).joinToString("&")
    val separator = if (pathSegment.contains('?')) "&" else "?"
    return "http://localhost:$port$pathSegment$separator$query"
}

/**
 * The address to return to when the page is loaded again: its path, plus the two query
 * parameters that say which folder it works in (`workingDir`, `rootUp`). Everything else in
 * the query (`panelId`, `viewId`, `theme`, `pair`, `forwarding`) belongs to one load and is rebuilt by
 * [buildWebViewUrl], so it is left out. Values stay percent-encoded as the page had them.
 */
internal fun pathToReturnTo(uri: java.net.URI): String {
    val kept = (uri.rawQuery ?: "").split('&').filter { part ->
        part.startsWith("workingDir=") || part.startsWith("rootUp=")
    }
    return if (kept.isEmpty()) uri.path else "${uri.path}?${kept.joinToString("&")}"
}

/**
 * Replace the value of a `token=` or `pair=` query param with `<redacted>` so a
 * WebView URL can be logged without leaking the auth token or the single-use pairing
 * code. Matches `?token=`/`&token=` and `?pair=`/`&pair=` up to the next `&` (or end
 * of string). Pure string transform, unit-testable.
 */
internal fun redactUrlSecrets(url: String): String =
    url.replace(Regex("([?&](?:token|pair)=)[^&]*"), "$1<redacted>")

internal fun resolveFileUriPath(raw: String): String? {
    return runCatching {
        val path = java.net.URI(raw).path ?: return null
        // Windows: URI.path returns "/C:/..." — strip the leading slash.
        if (path.matches(Regex("^/[A-Za-z]:.*"))) path.substring(1) else path
    }.getOrNull()
}

/**
 * Whether the backend should open the window for choosing files or folders instead of the IDE. The backend opens the
 * operating system's own (Explorer, Finder, the Linux desktop's), the same in every IDE version, where the IDE would
 * draw its own or, newer ones on Windows, lose the extensions of several picked files. The IDE keeps its window on a
 * Remote Development host, whose screen the person is not looking at, and where the backend says it cannot open one.
 */
internal fun leavesFileWindowToBackend(systemDialogAvailable: Boolean, remoteDevHost: Boolean): Boolean =
    systemDialogAvailable && !remoteDevHost

/** The name the chat gives the frame a visual is drawn in (the webview's VISUAL_FRAME_NAME). */
internal const val VISUAL_FRAME_NAME = "ccg-visual-frame"

/**
 * Whether loading [url] would take an inline visual, or a frame it made, to another address. [frameNames] are the
 * names of the loading frame and then of each frame around it. The chat's own frame around the visual carries
 * [VISUAL_FRAME_NAME]; its loads are the chat's, and nothing inside it may go anywhere but what is written in place.
 */
internal fun isVisualLeaving(url: String, frameNames: Sequence<String?>): Boolean {
    if (listOf("about:", "data:", "blob:").any { url.startsWith(it, ignoreCase = true) }) return false
    return frameNames.drop(1).any { it == VISUAL_FRAME_NAME }
}

/**
 * Whether [url] is a web page outside our own UI: http(s) on a host other than
 * localhost / 127.0.0.1. The chat tab only ever shows the webview we serve on
 * localhost, so a navigation to anything this returns true for belongs in the
 * browser, not in the tab.
 */
internal fun isExternalWebUrl(url: String): Boolean {
    val uri = runCatching { java.net.URI(url) }.getOrNull() ?: return false
    val scheme = uri.scheme?.lowercase() ?: return false
    if (scheme != "http" && scheme != "https") return false
    val host = uri.host ?: return false
    return host != "localhost" && host != "127.0.0.1"
}
