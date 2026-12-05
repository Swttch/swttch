package com.github.yhk1038.claudecodegui.bridge

import com.github.yhk1038.claudecodegui.remotedev.RemoteDevHost
import com.github.yhk1038.claudecodegui.toolwindow.leavesFileWindowToBackend
import com.github.yhk1038.claudecodegui.actions.CommitMessageShortcut
import com.intellij.openapi.Disposable
import com.intellij.openapi.diagnostic.Logger
import kotlinx.coroutines.*
import kotlinx.serialization.json.*
import java.net.URI
import java.net.http.HttpClient
import java.net.http.WebSocket
import java.nio.ByteBuffer
import java.time.Duration
import java.util.concurrent.CompletionStage
import java.util.concurrent.CompletableFuture
import java.util.concurrent.atomic.AtomicBoolean

/**
 * The Sec-WebSocket-Protocol marker paired with the per-launch auth token on the
 * control channel. Mirrors the backend's AUTH_SUBPROTOCOL (ws-server.ts) and the
 * webview's AUTH_SUBPROTOCOL (webview authToken.ts) — one wire value everywhere.
 */
internal const val AUTH_SUBPROTOCOL = "ccg-auth"

/** Upper bound for one /rpc connection attempt; a hung attempt counts as a failure. */
private val CONNECT_TIMEOUT: Duration = Duration.ofSeconds(5)

/** What the OS says about the backend process the plugin spawned; see [BackendRestartJudge]. */
data class BackendProcessState(val alive: Boolean, val handleIsTheBackend: Boolean)

/**
 * WebSocket client that connects to the Node.js backend's /rpc endpoint.
 * Receives JSON-RPC requests from the backend and dispatches them to
 * the provided RpcHandler (which routes to the correct project's panel).
 *
 * This replaces the old stdout/stdin JSON-RPC communication, enabling
 * reconnection when the IDE restarts without needing to re-spawn the backend.
 */
class RpcWebSocketClient(
    private val scope: CoroutineScope,
    private val rpcHandler: NodeProcessManager.RpcHandler,
    private val onPersistentFailure: (() -> Unit)? = null,
    /**
     * Asked once the connect failures reach the restart threshold: does the OS still report the
     * backend process this plugin started as running, AND does that process handle stand for the
     * backend itself (false for WSL, where the handle is `wsl.exe`)? A live, trustworthy process
     * is never restarted on timeouts alone; see [BackendRestartJudge]. Null = no such knowledge,
     * so the failure threshold restarts as before.
     */
    private val backendProcessState: (() -> BackendProcessState)? = null,
    private val onConnected: (() -> Unit)? = null,
    /**
     * Plugin error boundary hook: invoked when handling a Node→IDE RPC call throws, so the
     * caught exception can be forwarded to the single Kotlin reporting point. The first arg
     * is the throwable, the second a short `where` tag. Kept as a callback (not a direct
     * NodeBackendService reference) to avoid a service↔client cycle and stay unit-testable.
     */
    private val onError: ((Throwable, String) -> Unit)? = null,
    /**
     * Invoked for a Node→Kotlin JSON-RPC *notification* (a message with no `id`, so no
     * response is expected). The backend uses these for one-way state pushes, e.g.
     * HOST_MODE_CHANGED carrying the current `hostMode` (issue #7). The first arg is the
     * method, the second its params. Kept as a callback (not a direct service reference)
     * so the dispatch stays unit-testable and the client has no upward dependency.
     */
    private val onNotification: ((String, JsonObject) -> Unit)? = null,
    /**
     * Stable control-channel auth token. The backend requires it on the /rpc upgrade
     * (Phase 1), carried in the Sec-WebSocket-Protocol header alongside the `ccg-auth`
     * marker — the same value the node process was spawned with (CCG_AUTH_TOKEN) and
     * the value the JCEF webview obtains by redeeming its pairing code. NEVER logged.
     * Empty only in unit tests that don't open a real socket.
     */
    private val authToken: String = "",
) : Disposable {

    private val logger = Logger.getInstance(RpcWebSocketClient::class.java)
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    @Volatile
    private var webSocket: WebSocket? = null

    /** True while the /rpc socket to the backend is open: the backend is answering this IDE right now. */
    val isConnected: Boolean get() = webSocket != null
    private var reconnectJob: Job? = null

    /**
     * Listener of the most recent connection attempt. Kept so a new attempt and
     * [dispose] can stop that connection's liveness loop; each listener owns its own
     * tracker and loop, so stopping one can never touch another connection's.
     */
    @Volatile
    private var currentListener: RpcWebSocketListener? = null

    @Volatile
    private var disposed = false

    private var consecutiveFailures = 0
    private val MAX_FAILURES_BEFORE_RESTART = 3

    /**
     * Connect to the RPC WebSocket endpoint.
     * Automatically retries on failure with exponential backoff.
     */
    fun connect(port: Int) {
        connectInternal(port)
    }

    /**
     * Send a JSON-RPC notification (no id, no response expected) to the Node.js backend.
     * Used for IDE-originated events such as native drag-and-drop that the backend then
     * routes to the appropriate webview connection.
     */
    fun sendNotification(method: String, params: JsonObject) {
        val ws = webSocket
        if (ws == null) {
            logger.warn("RPC WebSocket not connected; dropping notification: $method")
            return
        }
        val message = buildJsonObject {
            put("jsonrpc", "2.0")
            put("method", method)
            put("params", params)
        }
        val text = json.encodeToString(JsonObject.serializer(), message)
        logger.debug("[NativeDrop] sendNotification method=$method, payload length=${text.length}")
        ws.sendText(text, true)
    }

    private fun connectInternal(port: Int) {
        if (disposed) return

        // A new attempt supersedes whatever the previous connection was doing.
        currentListener?.stopLiveness()

        // Bound the attempt so a connect that hangs (nothing answering on the other end,
        // e.g. the WSL VM is gone) fails and is counted toward the restart threshold
        // instead of waiting forever.
        val client = HttpClient.newBuilder()
            .connectTimeout(CONNECT_TIMEOUT)
            .build()
        val uri = URI.create("ws://127.0.0.1:$port/rpc")
        val listener = RpcWebSocketListener(port)
        currentListener = listener

        logger.info("Connecting to RPC WebSocket: $uri")

        // Carry the per-launch auth token as the `ccg-auth` subprotocol so the
        // backend's upgrade handler accepts the /rpc control channel. The header
        // becomes `Sec-WebSocket-Protocol: ccg-auth, <token>`; the backend echoes
        // back only the `ccg-auth` marker. When the token is empty (tests) we skip
        // the subprotocol entirely.
        val builder = client.newWebSocketBuilder()
            // The HttpClient timeout bounds the TCP connect; this one also bounds the
            // opening handshake, for a peer that accepts the connection but never answers.
            .connectTimeout(CONNECT_TIMEOUT)
        if (authToken.isNotEmpty()) {
            builder.subprotocols(AUTH_SUBPROTOCOL, authToken)
        }
        builder
            .buildAsync(uri, listener)
            .thenAccept { ws ->
                webSocket = ws
                consecutiveFailures = 0
                logger.info("RPC WebSocket connected to port $port")
                listener.startLiveness(ws)
                // Re-advertise project roots on every (re)connection so the backend
                // can route cross-IDE requests to this host. Safe to call after the
                // socket is assigned; reconnects re-register automatically.
                try {
                    onConnected?.invoke()
                } catch (e: Exception) {
                    logger.warn("onConnected callback failed", e)
                }
            }
            .exceptionally { e ->
                logger.warn("RPC WebSocket connection failed: ${e.message}")
                consecutiveFailures++
                if (consecutiveFailures >= MAX_FAILURES_BEFORE_RESTART) {
                    val state = backendProcessState?.invoke()
                    val decision = if (state == null) {
                        BackendRestartJudge.Decision.RESTART
                    } else {
                        BackendRestartJudge.decide(state.alive, state.handleIsTheBackend)
                    }
                    logger.warn("RPC WebSocket reached $consecutiveFailures consecutive failures (backendProcess=$state)")
                    consecutiveFailures = 0
                        if (decision == BackendRestartJudge.Decision.RESTART) {
                        logger.warn("Triggering backend restart")
                        scope.launch { onPersistentFailure?.invoke() }
                    } else {
                        logger.warn("The backend process is still running and only unreachable; not restarting it, keep reconnecting")
                        scheduleReconnect(port)
                    }
                } else {
                    scheduleReconnect(port)
                }
                null
            }
    }

    /**
     * Synchronized because it is reached from the WebSocket listener thread (onClose,
     * onError) and from the liveness coroutine; without the lock two callers could each
     * launch a job and one would escape cancellation, opening two connections.
     */
    @Synchronized
    private fun scheduleReconnect(port: Int, delayMs: Long = 3000) {
        if (disposed) return
        reconnectJob?.cancel()
        reconnectJob = scope.launch {
            delay(delayMs)
            if (!disposed) {
                logger.info("Attempting RPC WebSocket reconnection...")
                connectInternal(port)
            }
        }
    }

    /**
     * One listener per connection attempt. It owns that connection's liveness tracker
     * and loop, and [ended] makes sure exactly one of onClose, onError and the liveness
     * verdict hands the connection over to [scheduleReconnect].
     */
    private inner class RpcWebSocketListener(private val port: Int) : WebSocket.Listener {
        private val messageBuffer = StringBuilder()

        /** Set once this connection is over, by whichever path noticed first. */
        private val ended = AtomicBoolean(false)

        @Volatile
        private var tracker: RpcLivenessTracker? = null

        @Volatile
        private var livenessJob: Job? = null

        /**
         * Start asking the backend, on a timer, whether it is still there. Called once the
         * connection is established. The backend's `ws` server answers a ping with a pong
         * by itself, so no backend code takes part in this.
         */
        fun startLiveness(ws: WebSocket) {
            if (disposed || ended.get()) return
            val connectionTracker = RpcLivenessTracker()
            tracker = connectionTracker
            livenessJob?.cancel()
            livenessJob = scope.launch {
                while (isActive) {
                    delay(connectionTracker.intervalMs)
                    when (connectionTracker.tick()) {
                        RpcLivenessTracker.Verdict.SEND_PING -> {
                            try {
                                ws.sendPing(ByteBuffer.allocate(0))
                            } catch (e: Exception) {
                                // A failed ping is not a verdict; the silence rule decides.
                                logger.debug("RPC WebSocket ping failed: ${e.message}")
                            }
                        }
                        RpcLivenessTracker.Verdict.DEAD -> {
                            declareDead(ws, connectionTracker.silenceLimitMs)
                            return@launch
                        }
                    }
                }
            }
        }

        fun stopLiveness() {
            livenessJob?.cancel()
            livenessJob = null
        }

        /**
         * The backend has been silent for longer than the silence limit while the socket
         * never reported closing: the half-open case of issue #516. Drop the socket and
         * enter the same reconnect path a close would have, so the existing failure count
         * and backend restart take over from here.
         */
        private fun declareDead(ws: WebSocket, silenceLimitMs: Long) {
            if (!ended.compareAndSet(false, true)) return
            logger.warn(
                "RPC WebSocket silent for over ${silenceLimitMs / 1000}s without a close; " +
                    "treating the connection as dead and reconnecting"
            )
            try {
                ws.abort()
            } catch (e: Exception) {
                logger.debug("Error aborting RPC WebSocket: ${e.message}")
            }
            if (this@RpcWebSocketClient.webSocket === ws) {
                this@RpcWebSocketClient.webSocket = null
            }
            // abort() is not guaranteed to call onError/onClose, and even when it does
            // [ended] makes them return early, so the reconnect is scheduled here.
            scheduleReconnect(port)
        }

        override fun onOpen(webSocket: WebSocket) {
            logger.info("RPC WebSocket opened")
            webSocket.request(1)
        }

        override fun onPong(webSocket: WebSocket, message: ByteBuffer): CompletionStage<*>? {
            tracker?.markAlive()
            webSocket.request(1)
            return null
        }

        override fun onPing(webSocket: WebSocket, message: ByteBuffer): CompletionStage<*>? {
            tracker?.markAlive()
            // The default implementation answers with a pong and requests the next frame.
            return super.onPing(webSocket, message)
        }

        override fun onText(webSocket: WebSocket, data: CharSequence, last: Boolean): CompletionStage<*> {
            tracker?.markAlive()
            logger.debug("[DEBUG:onText]received data.length=${data.length}, last=$last")
            messageBuffer.append(data)
            if (last) {
                val message = messageBuffer.toString()
                messageBuffer.clear()
                handleMessage(webSocket, message)
            }
            webSocket.request(1)
            return CompletableFuture.completedFuture(null)
        }

        override fun onClose(webSocket: WebSocket, statusCode: Int, reason: String): CompletionStage<*> {
            logger.info("RPC WebSocket closed: $statusCode $reason")
            stopLiveness()
            // Already handed over by the liveness verdict: that path scheduled the reconnect.
            if (!ended.compareAndSet(false, true)) return CompletableFuture.completedFuture(null)
            this@RpcWebSocketClient.webSocket = null
            scheduleReconnect(port)
            return CompletableFuture.completedFuture(null)
        }

        override fun onError(webSocket: WebSocket, error: Throwable) {
            logger.warn("RPC WebSocket error: ${error.message}")
            stopLiveness()
            if (!ended.compareAndSet(false, true)) return
            this@RpcWebSocketClient.webSocket = null
            scheduleReconnect(port)
        }
    }

    /**
     * Handle incoming JSON-RPC request from Node.js backend.
     * Parse, dispatch to rpcHandler, and send response back.
     */
    private fun handleMessage(ws: WebSocket, message: String) {
        logger.debug("[DEBUG:handleMessage] entered, message.length=${message.length}, blank=${message.isBlank()}")
        if (message.isBlank()) return

        scope.launch {
            try {
                val request = json.parseToJsonElement(message).jsonObject
                val id = request["id"]?.jsonPrimitive?.content
                val method = request["method"]?.jsonPrimitive?.content
                val params = request["params"]?.jsonObject ?: buildJsonObject {}

                if (method == null) {
                    if (id != null) sendError(ws, id, -32600, "Missing method")
                    return@launch
                }

                // A message with no `id` is a JSON-RPC notification: the backend expects
                // no response. These carry one-way Node→Kotlin state pushes such as
                // HOST_MODE_CHANGED (issue #7). Dispatch to the notification callback and
                // never reply — replying to a notification would desync the channel.
                if (id == null) {
                    logger.debug("[DEBUG:handleMessage] notification method=$method, params=$params")
                    onNotification?.invoke(method, params)
                    return@launch
                }

                // Clipboard text is user content and must not reach the log.
                val loggedParams = if (method == "SET_PRIMARY_SELECTION" || method == "SET_CLIPBOARD") {
                    "<redacted>"
                } else params.toString()
                logger.debug("[DEBUG:handleMessage] method=$method, id=$id, params=$loggedParams")

                // Past the notification guard above, this is a request with a non-null id,
                // so every path replies (success result or error) exactly once.
                try {
                    val result = dispatchRpc(method, params)
                    sendResult(ws, id, result)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: RpcUserFacingException) {
                    // Expected and explained to the person by the chat: a warning, not the
                    // plugin error boundary below.
                    logger.warn("RPC method '$method' failed: ${e.message}")
                    sendError(ws, id, -32000, e.message ?: "Internal error")
                } catch (e: Exception) {
                    logger.error("Error executing RPC method '$method'", e)
                    sendError(ws, id, -32000, e.message ?: "Internal error")
                    // Plugin error boundary: an IDE-native RPC handler threw. Forward to the
                    // single Kotlin reporting point (which hands it to Node).
                    onError?.invoke(e, "RpcWebSocketClient.dispatch:$method")
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                logger.warn("Failed to parse RPC message: ${message.take(200)}")
                onError?.invoke(e, "RpcWebSocketClient.parse")
            }
        }
    }

    /**
     * Dispatch JSON-RPC method to the appropriate RpcHandler method.
     * This is the same dispatch logic that was in NodeProcessManager.handleJsonRpcRequest().
     */
    private suspend fun dispatchRpc(method: String, params: JsonObject): JsonObject {
        return when (method) {
            "OPEN_FILE" -> {
                val path = params["path"]?.jsonPrimitive?.content
                    ?: throw IllegalArgumentException("Missing 'path' param")
                val line = params["line"]?.jsonPrimitive?.intOrNull
                val column = params["column"]?.jsonPrimitive?.intOrNull
                val opened = rpcHandler.openFile(path, line, column)
                buildJsonObject { put("ok", opened) }
            }
            "OPEN_FILE_WITH_SYSTEM_APP" -> {
                val path = params["path"]?.jsonPrimitive?.content
                    ?: throw IllegalArgumentException("Missing 'path' param")
                buildJsonObject { put("ok", rpcHandler.openFileWithSystemApp(path)) }
            }
            "REVEAL_FILE" -> {
                val path = params["path"]?.jsonPrimitive?.content
                    ?: throw IllegalArgumentException("Missing 'path' param")
                buildJsonObject { put("ok", rpcHandler.revealFile(path)) }
            }
            "OPEN_DIFF" -> {
                val filePath = params["filePath"]?.jsonPrimitive?.content
                    ?: throw IllegalArgumentException("Missing 'filePath' param")
                val oldContent = params["oldContent"]?.jsonPrimitive?.content ?: ""
                val newContent = params["newContent"]?.jsonPrimitive?.content ?: ""
                val toolUseId = params["toolUseId"]?.jsonPrimitive?.content
                val sessionId = params["sessionId"]?.jsonPrimitive?.content
                val controlRequestId = params["controlRequestId"]?.jsonPrimitive?.content
                val sessionAllowHolds = params["sessionAllowHolds"]?.jsonPrimitive?.booleanOrNull ?: true
                rpcHandler.openDiff(
                    filePath, oldContent, newContent, toolUseId, sessionId, controlRequestId, sessionAllowHolds,
                )
                buildJsonObject {}
            }
            "APPLY_DIFF" -> {
                val filePath = params["filePath"]?.jsonPrimitive?.content
                    ?: throw IllegalArgumentException("Missing 'filePath' param")
                val newContent = params["newContent"]?.jsonPrimitive?.content
                    ?: throw IllegalArgumentException("Missing 'newContent' param")
                val toolUseId = params["toolUseId"]?.jsonPrimitive?.content
                val applied = rpcHandler.applyDiff(filePath, newContent, toolUseId)
                buildJsonObject { put("applied", applied) }
            }
            "REJECT_DIFF" -> {
                val toolUseId = params["toolUseId"]?.jsonPrimitive?.content
                rpcHandler.rejectDiff(toolUseId)
                buildJsonObject {}
            }
            "CLOSE_DIFF" -> {
                val toolUseId = params["toolUseId"]?.jsonPrimitive?.content
                    ?: throw IllegalArgumentException("Missing 'toolUseId' param")
                rpcHandler.closeDiff(toolUseId)
                buildJsonObject {}
            }
            "OPEN_DIFF_TAB" -> {
                val toolUseId = params["toolUseId"]?.jsonPrimitive?.content
                    ?: throw IllegalArgumentException("Missing 'toolUseId' param")
                rpcHandler.openDiffTab(toolUseId)
                buildJsonObject {}
            }
            "CLOSE_DIFF_TAB" -> {
                val toolUseId = params["toolUseId"]?.jsonPrimitive?.content
                    ?: throw IllegalArgumentException("Missing 'toolUseId' param")
                rpcHandler.closeDiffTab(toolUseId)
                buildJsonObject {}
            }
            "REFRESH_FILES" -> {
                rpcHandler.refreshFiles(parseRefreshFilePaths(params))
                buildJsonObject {}
            }
            "REVIEW_BASE_CHANGED" -> {
                val toolUseId = params["toolUseId"]?.jsonPrimitive?.content
                    ?: throw IllegalArgumentException("Missing 'toolUseId' param")
                val filePath = params["filePath"]?.jsonPrimitive?.content ?: ""
                rpcHandler.reviewBaseChanged(
                    toolUseId,
                    filePath,
                    params["reason"]?.jsonPrimitive?.content ?: "changed",
                    // Absent reads as overlapping: the honest default when the
                    // backend did not say is that the change may matter.
                    params["overlapsAccepted"]?.jsonPrimitive?.content != "false",
                    params["blockedApproval"]?.jsonPrimitive?.content == "true",
                )
                buildJsonObject {}
            }
            "REDRAW_REVIEW" -> {
                val toolUseId = params["toolUseId"]?.jsonPrimitive?.content
                    ?: throw IllegalArgumentException("Missing 'toolUseId' param")
                rpcHandler.redrawReview(
                    toolUseId,
                    params["filePath"]?.jsonPrimitive?.content ?: "",
                    params["oldContent"]?.jsonPrimitive?.content ?: "",
                    params["newContent"]?.jsonPrimitive?.content ?: "",
                )
                buildJsonObject {}
            }
            "CREATE_SESSION" -> {
                val workingDir = params["workingDir"]?.jsonPrimitive?.content ?: ""
                rpcHandler.createSession(workingDir)
                buildJsonObject {}
            }
            "NEW_TAB" -> {
                val workingDir = params["workingDir"]?.jsonPrimitive?.content ?: ""
                // The page it lands on; absent → a new conversation.
                val path = params["path"]?.jsonPrimitive?.content
                logger.debug("[DEBUG:RpcWS] NEW_TAB received, params=$params, resolved workingDir='$workingDir', path='$path'")
                rpcHandler.newTab(workingDir, path)
                buildJsonObject {}
            }
            "OPEN_TAB" -> {
                val path = params["path"]?.jsonPrimitive?.content
                    ?: throw IllegalArgumentException("Missing 'path' param")
                val workingDir = params["workingDir"]?.jsonPrimitive?.content
                logger.debug("[DEBUG:RpcWS] OPEN_TAB received, params=$params, path='$path', workingDir='$workingDir'")
                rpcHandler.openTab(path, workingDir)
                buildJsonObject {}
            }
            "SET_TAB_NAME" -> {
                val panelId = params["panelId"]?.jsonPrimitive?.content
                    ?: throw IllegalArgumentException("Missing 'panelId' param")
                // An absent name is the same as an empty one: both mean "clear it".
                val name = params["name"]?.jsonPrimitive?.content ?: ""
                rpcHandler.setTabName(panelId, name)
                buildJsonObject {}
            }
            "SET_PRIMARY_SELECTION" -> {
                // Text that is missing, empty or not a string is a selection with nothing in it, and
                // that must leave the buffer as it is rather than raise an error for every report.
                parsePrimarySelectionText(params)?.let { rpcHandler.setPrimarySelection(it) }
                buildJsonObject {}
            }
            "SET_CLIPBOARD" -> {
                // Empty or malformed reports leave the host clipboard alone.
                parseClipboardText(params)?.let { rpcHandler.setClipboard(it, parseClipboardHtml(params)) }
                buildJsonObject {}
            }
            "GET_PRIMARY_SELECTION" -> {
                val text = rpcHandler.getPrimarySelection()
                buildJsonObject {
                    if (text != null) put("text", text) else put("text", JsonNull)
                }
            }
            "GET_CLIPBOARD" -> {
                val contents = rpcHandler.getClipboard()
                buildJsonObject {
                    // Null fields are written out rather than left absent, so the backend reads
                    // "not on the clipboard" from an answer that names each part.
                    if (contents.text != null) put("text", contents.text) else put("text", JsonNull)
                    val image = contents.image
                    if (image != null) {
                        putJsonObject("image") {
                            put("mimeType", image.mimeType)
                            put("base64", image.base64)
                        }
                    } else {
                        put("image", JsonNull)
                    }
                    // Files copied in a file manager, shaped like a drop's entries.
                    putJsonArray("files") {
                        contents.files.forEach { file ->
                            add(buildJsonObject {
                                put("path", file.path)
                                put("type", if (file.isDirectory) "folder" else "file")
                            })
                        }
                    }
                }
            }
            "OPEN_TERMINAL" -> {
                val workingDir = params["workingDir"]?.jsonPrimitive?.content
                    ?: throw IllegalArgumentException("Missing 'workingDir' param")
                rpcHandler.openTerminal(workingDir)
                buildJsonObject {}
            }
            // The keymap belongs to the whole IDE, so no panel is asked (#763).
            "GET_COMMIT_MESSAGE_SHORTCUT" -> CommitMessageShortcut.read()
            "SET_COMMIT_MESSAGE_SHORTCUT" ->
                CommitMessageShortcut.write(params["shortcut"]?.jsonPrimitive?.contentOrNull)
            "OPEN_DEV_TOOLS" -> {
                rpcHandler.openDevTools(
                    params["panelId"]?.jsonPrimitive?.contentOrNull,
                    params["viewId"]?.jsonPrimitive?.contentOrNull,
                )
                buildJsonObject {}
            }
            "GET_DEV_TOOLS_AVAILABLE" -> {
                val available = rpcHandler.getDevToolsAvailable(
                    params["panelId"]?.jsonPrimitive?.contentOrNull,
                    params["viewId"]?.jsonPrimitive?.contentOrNull,
                )
                buildJsonObject { put("available", available) }
            }
            "OPEN_URL" -> {
                val url = params["url"]?.jsonPrimitive?.content
                    ?: throw IllegalArgumentException("Missing 'url' param")
                rpcHandler.openUrl(url)
                buildJsonObject {}
            }
            "PICK_FILES" -> {
                val mode = params["mode"]?.jsonPrimitive?.content ?: "files"
                val multiple = params["multiple"]?.jsonPrimitive?.booleanOrNull ?: true
                val systemDialogAvailable = params["systemDialogAvailable"]?.jsonPrimitive?.booleanOrNull == true
                val paths = rpcHandler.pickFiles(mode, multiple, systemDialogAvailable)
                buildJsonObject {
                    putJsonArray("paths") {
                        paths?.forEach { path -> add(path) }
                    }
                    if (paths == null) put("useSystemDialog", true)
                }
            }
            "SAVE_FILE" -> {
                val suggestedName = params["suggestedName"]?.jsonPrimitive?.content ?: "export.json"
                val contents = params["contents"]?.jsonPrimitive?.content ?: ""
                val systemDialogAvailable = params["systemDialogAvailable"]?.jsonPrimitive?.booleanOrNull == true
                if (leavesFileWindowToBackend(systemDialogAvailable, RemoteDevHost.isRunningAsHost())) {
                    // The backend opens the system save window and writes the file itself.
                    buildJsonObject { put("useSystemDialog", true) }
                } else {
                    val path = rpcHandler.saveFile(suggestedName, contents)
                    buildJsonObject {
                        if (path != null) put("path", path) else put("path", JsonNull)
                    }
                }
            }
            "UPDATE_PLUGIN" -> {
                rpcHandler.updatePlugin()
                buildJsonObject {}
            }
            "REQUIRES_RESTART" -> {
                val requires = rpcHandler.requiresRestart()
                buildJsonObject { put("requiresRestart", requires) }
            }
            "GET_IDE_ROOT" -> {
                val workingDir = params["workingDir"]?.jsonPrimitive?.content
                val ideRoot = rpcHandler.getIdeRoot(workingDir)
                buildJsonObject {
                    if (ideRoot != null) put("ideRoot", ideRoot) else put("ideRoot", JsonNull)
                }
            }
            "GET_DEBUG_LOGGING" -> {
                val enabled = rpcHandler.getDebugLogging()
                buildJsonObject { put("enabled", enabled) }
            }
            "SET_DEBUG_LOGGING" -> {
                val enabled = params["enabled"]?.jsonPrimitive?.booleanOrNull == true
                rpcHandler.setDebugLogging(enabled)
                buildJsonObject { put("enabled", enabled) }
            }
            "SHOW_NOTIFICATION" -> {
                val title = params["title"]?.jsonPrimitive?.content
                    ?: throw IllegalArgumentException("Missing 'title' param")
                val body = params["body"]?.jsonPrimitive?.content ?: ""
                val panelId = params["panelId"]?.jsonPrimitive?.content
                val outcome = rpcHandler.showNotification(title, body, panelId)
                buildJsonObject {
                    put("shown", outcome.shown)
                    put("ideFocused", outcome.ideFocused)
                    // Sent only when there is something to raise. The backend reads an
                    // absent field as "show the banner without a click target", which is
                    // what every host but macOS wants.
                    outcome.activateBundleId?.let { put("activateBundleId", it) }
                }
            }
            "FOCUS_SESSION" -> {
                // The user clicked a desktop notification. The backend cannot raise the
                // right window itself — it does not know which one raised the banner, and
                // asking macOS to activate us by bundle identifier picks whichever window
                // it lists first. We do know, so we do it.
                val panelId = params["panelId"]?.jsonPrimitive?.contentOrNull
                rpcHandler.focusSession(panelId)
                buildJsonObject { }
            }
            else -> {
                throw IllegalArgumentException("Unknown RPC method: $method")
            }
        }
    }

    private fun sendResult(ws: WebSocket, id: String, result: JsonObject) {
        val response = buildJsonObject {
            put("jsonrpc", "2.0")
            put("id", id)
            put("result", result)
        }
        val text = json.encodeToString(JsonObject.serializer(), response)
        ws.sendText(text, true)
    }

    private fun sendError(ws: WebSocket, id: String, code: Int, message: String) {
        val response = buildJsonObject {
            put("jsonrpc", "2.0")
            put("id", id)
            putJsonObject("error") {
                put("code", code)
                put("message", message)
            }
        }
        val text = json.encodeToString(JsonObject.serializer(), response)
        ws.sendText(text, true)
    }

    override fun dispose() {
        disposed = true
        reconnectJob?.cancel()
        currentListener?.stopLiveness()
        try {
            webSocket?.sendClose(WebSocket.NORMAL_CLOSURE, "IDE shutting down")
        } catch (e: Exception) {
            logger.debug("Error closing RPC WebSocket: ${e.message}")
        }
        webSocket = null
        logger.info("RpcWebSocketClient disposed")
    }
}

/**
 * Extracts the selected `text` from SET_PRIMARY_SELECTION params, or null when it
 * is missing, empty or not a string. Kept top-level and internal so it can be
 * unit-tested without a live WebSocket (see PrimarySelectionParamsTest).
 */
internal fun parsePrimarySelectionText(params: JsonObject): String? =
    (params["text"] as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { it.isNotEmpty() }

/** Extracts non-empty copied text from SET_CLIPBOARD params without logging it. */
internal fun parseClipboardText(params: JsonObject): String? =
    (params["text"] as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { it.isNotEmpty() }

/**
 * Extracts the copied selection as HTML from SET_CLIPBOARD params, or null when it is missing, empty
 * or not a string. It rides along with the text so a program that pastes formatting keeps it (#648).
 */
internal fun parseClipboardHtml(params: JsonObject): String? =
    (params["html"] as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { it.isNotEmpty() }

/**
 * Extracts the "paths" string array from REFRESH_FILES params, skipping any
 * non-string entries. Returns an empty list when the param is missing, empty,
 * or not an array. Kept top-level and internal so it can be unit-tested without
 * a live WebSocket.
 */
internal fun parseRefreshFilePaths(params: JsonObject): List<String> {
    val array = params["paths"] as? JsonArray ?: return emptyList()
    return array.mapNotNull { element ->
        (element as? JsonPrimitive)?.takeIf { it.isString }?.content
    }
}

/**
 * Extracts the `hostMode` string from a HOST_MODE_CHANGED notification's params,
 * or null when it is missing or not a string. Kept top-level and internal so it
 * can be unit-tested without a live WebSocket (see HostModeParamTest). The raw
 * value is handed to [com.github.yhk1038.claudecodegui.hosting.HostModeCache],
 * which maps unknown/missing values to the safe default (issue #7).
 */
internal fun parseHostModeParam(params: JsonObject): String? =
    (params["hostMode"] as? JsonPrimitive)?.takeIf { it.isString }?.content
