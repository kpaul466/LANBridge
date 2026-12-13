package com.lanbridge.share

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Log
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/**
 * Process-scoped runtime holder for LANBridge engines.
 *
 * Ensures:
 * 1. Active file transfers continue smoothly in the background via LanBridgeSessionService
 *    if the user closes or swipes away MainActivity while sending/receiving is in progress.
 * 2. Once all background transfers complete (and the UI is still closed), all network
 *    connections (WebBridge relays, Offline LAN HTTP server, TCP server, mDNS discovery,
 *    and foreground service) are cleanly closed.
 * 3. In-app floating popups and heads-up notifications are suppressed whenever a chat
 *    window is currently open in the foreground.
 */
object LanBridgeRuntime {
    private const val TAG = "LanBridgeRuntime"
    private const val POST_TRANSFER_CLOSE_DELAY_MS = 750L

    private val mainHandler = Handler(Looper.getMainLooper())
    private var delayedCloseRunnable: Runnable? = null

    @Volatile
    private var initialized = false

    @Volatile
    private var appContext: Context? = null

    lateinit var discoveryEngine: LanDiscoveryEngine
        private set
    lateinit var transferManager: SocketTransferManager
        private set
    lateinit var updateManager: AppUpdateManager
        private set
    lateinit var webBridgeEngine: WebBridgeEngine
        private set
    lateinit var lanHttpServer: LanHttpServer
        private set

    private val _pairedRoomCode = MutableStateFlow<String?>(null)
    val pairedRoomCode: StateFlow<String?> = _pairedRoomCode.asStateFlow()

    private val _stagedShareUris = MutableStateFlow<List<Uri>>(emptyList())
    val stagedShareUris: StateFlow<List<Uri>> = _stagedShareUris.asStateFlow()

    private val _realtimePopup = MutableStateFlow<RealtimePopupData?>(null)
    val realtimePopup: StateFlow<RealtimePopupData?> = _realtimePopup.asStateFlow()

    @Volatile
    var isAppInForeground: Boolean = false
        private set

    @Volatile
    var isUiAttached: Boolean = false
        private set

    @Volatile
    var activeChatId: String? = null
        private set

    @Volatile
    var pendingCloseAfterTransfers: Boolean = false
        private set

    @Volatile
    private var serversRunning: Boolean = false

    @Synchronized
    fun ensureInitialized(context: Context) {
        if (initialized) return
        val ctx = context.applicationContext
        appContext = ctx

        discoveryEngine = LanDiscoveryEngine(ctx)
        transferManager = SocketTransferManager(ctx, discoveryEngine.friendlyDeviceName)
        updateManager = AppUpdateManager(ctx)

        transferManager.shouldSuppressNotification = { _ ->
            isChatWindowOpenInForeground()
        }
        transferManager.onTransferStateChanged = {
            onTransferStateChanged()
        }

        webBridgeEngine = WebBridgeEngine(
            context = ctx,
            initialDeviceName = discoveryEngine.friendlyDeviceName,
            transferManager = transferManager,
            onUpdatePushReceived = { versionCode, versionName, apkUrl, githubRepo ->
                updateManager.checkAndPushUpdate(
                    githubRepo = githubRepo ?: updateManager.getSavedGitHubRepo(),
                    advertisedVersionCode = versionCode,
                    advertisedVersionName = versionName,
                    advertisedApkUrl = apkUrl,
                    autoDownload = true,
                    forceRecheck = false
                )
            },
            onIncomingAlert = { senderName, kindLabel, body, peerId ->
                emitRealtimePopupIfAllowed(senderName, kindLabel, body, peerId)
            }
        )
        webBridgeEngine.onTransferStateChanged = {
            onTransferStateChanged()
        }

        lanHttpServer = LanHttpServer(
            context = ctx,
            initialDeviceName = discoveryEngine.friendlyDeviceName,
            transferManager = transferManager,
            onIncomingAlert = { senderName, kindLabel, body, peerId ->
                emitRealtimePopupIfAllowed(senderName, kindLabel, body, peerId)
            }
        )

        initialized = true
    }

    fun isInitialized(): Boolean = initialized

    fun isChatWindowOpenInForeground(): Boolean {
        return isAppInForeground && !activeChatId.isNullOrBlank()
    }

    fun setAppForeground(inForeground: Boolean) {
        isAppInForeground = inForeground
        if (inForeground) {
            cancelPendingClose()
        }
    }

    fun setActiveChatId(chatId: String?) {
        activeChatId = chatId
        if (!chatId.isNullOrBlank() && isAppInForeground) {
            // Immediately clear any lingering floating popup when entering a chat window
            _realtimePopup.value = null
        }
    }

    fun dismissPopup() {
        _realtimePopup.value = null
    }

    fun addStagedUris(added: List<Uri>) {
        if (added.isEmpty()) return
        _stagedShareUris.update { existing -> (existing + added).distinct() }
    }

    fun removeStagedUri(uri: Uri) {
        _stagedShareUris.update { existing -> existing.filterNot { it == uri } }
    }

    fun clearStagedUris() {
        _stagedShareUris.value = emptyList()
    }

    fun updateDeviceName(newName: String) {
        if (!initialized) return
        discoveryEngine.updateDeviceName(newName)
        val resolved = discoveryEngine.friendlyDeviceName
        transferManager.updateLocalDeviceName(resolved)
        webBridgeEngine.updateDeviceName(resolved)
        lanHttpServer.updateDeviceName(resolved)
    }

    fun onUiAttached(context: Context) {
        ensureInitialized(context)
        isUiAttached = true
        cancelPendingClose()
        ensureLocalServersStarted()
        restoreActiveOneHourSessionIfValid(context)
    }

    fun onUiDestroyed(isFinishing: Boolean) {
        isUiAttached = false
        isAppInForeground = false
        activeChatId = null
        if (isFinishing) {
            onAppClosed()
        }
    }

    /**
     * Called when the user closes MainActivity or swipes the app away from Recents.
     * - If transfers are actively running: keep running in foreground service until complete,
     *   then automatically close all connections and stop the service.
     * - If idle: close connections and stop foreground service cleanly right away.
     */
    fun onAppClosed() {
        if (!initialized) return
        val ctx = appContext ?: return
        isUiAttached = false
        isAppInForeground = false
        activeChatId = null

        if (hasActiveTransfers()) {
            Log.i(TAG, "App closed while transfer in progress — completing in background before closing connection")
            pendingCloseAfterTransfers = true
            val summary = transferManager.activeTransferSummary() ?: "Completing file transfer in background..."
            LanBridgeSessionService.startBackgroundTransfer(ctx, summary)
        } else {
            Log.i(TAG, "App closed while idle — closing connections now")
            closeAllConnectionsAndStopService()
        }
    }

    fun hasActiveTransfers(): Boolean {
        if (!initialized) return false
        return transferManager.hasActiveTransfers() || webBridgeEngine.hasActiveTransfers()
    }

    fun onTransferStateChanged() {
        if (!initialized) return
        val ctx = appContext ?: return

        if (hasActiveTransfers()) {
            cancelScheduledCloseRunnableOnly()
            if (pendingCloseAfterTransfers) {
                val summary = transferManager.activeTransferSummary() ?: "Completing file transfer in background..."
                LanBridgeSessionService.updateBackgroundTransfer(ctx, summary)
            }
            return
        }

        // All transfers have now settled!
        if (pendingCloseAfterTransfers && !isUiAttached) {
            Log.i(TAG, "All background transfers finished — closing connections after final flush")
            cancelScheduledCloseRunnableOnly()
            val task = Runnable {
                if (pendingCloseAfterTransfers && !isUiAttached && !hasActiveTransfers()) {
                    closeAllConnectionsAndStopService()
                }
            }
            delayedCloseRunnable = task
            mainHandler.postDelayed(task, POST_TRANSFER_CLOSE_DELAY_MS)
        }
    }

    fun activatePairedSession(context: Context, payload: ScannedPairingPayload) {
        ensureInitialized(context)
        cancelPendingClose()
        ensureLocalServersStarted()
        val room = payload.roomCode.uppercase()
        val expiresAt = System.currentTimeMillis() + LanBridgeSessionService.SESSION_DURATION_MS
        context.applicationContext.getSharedPreferences("lanbridge_prefs", Context.MODE_PRIVATE)
            .edit()
            .putString("paired_room_code", room)
            .putLong("paired_room_expires_at", expiresAt)
            .apply()
        _pairedRoomCode.value = room
        webBridgeEngine.connectToRoom(room, forceReconnect = true)
        LanBridgeSessionService.startSession(context, room)
        updateManager.checkAndPushUpdate(
            githubRepo = payload.githubRepo ?: updateManager.getSavedGitHubRepo(),
            advertisedVersionCode = payload.latestVersionCode,
            advertisedVersionName = payload.latestVersionName,
            advertisedApkUrl = payload.apkUrl,
            autoDownload = true,
            forceRecheck = true
        )
    }

    fun disconnectPairedRoom(context: Context) {
        clearSavedSession(context)
        _pairedRoomCode.value = null
        if (initialized) {
            webBridgeEngine.disconnect()
        }
    }

    private fun restoreActiveOneHourSessionIfValid(context: Context) {
        val prefs = context.applicationContext.getSharedPreferences("lanbridge_prefs", Context.MODE_PRIVATE)
        val savedRoom = prefs.getString("paired_room_code", null)
        val expiresAt = prefs.getLong("paired_room_expires_at", 0L)
        if (!savedRoom.isNullOrBlank() && System.currentTimeMillis() < expiresAt) {
            _pairedRoomCode.value = savedRoom
            webBridgeEngine.connectToRoom(savedRoom)
            LanBridgeSessionService.startSession(context, savedRoom)
        }
    }

    private fun clearSavedSession(context: Context) {
        context.applicationContext.getSharedPreferences("lanbridge_prefs", Context.MODE_PRIVATE)
            .edit()
            .remove("paired_room_code")
            .remove("paired_room_expires_at")
            .apply()
    }

    @Synchronized
    private fun ensureLocalServersStarted() {
        if (!initialized || serversRunning) return
        serversRunning = true
        lanHttpServer.start()
        transferManager.startServer { boundPort ->
            discoveryEngine.start(boundPort)
        }
    }

    @Synchronized
    private fun closeAllConnectionsAndStopService() {
        pendingCloseAfterTransfers = false
        cancelScheduledCloseRunnableOnly()
        serversRunning = false
        if (!initialized) return
        val ctx = appContext
        runCatching { webBridgeEngine.disconnect() }
        runCatching { lanHttpServer.stop() }
        runCatching { transferManager.stopServer() }
        runCatching { discoveryEngine.stop() }
        if (ctx != null) {
            LanBridgeSessionService.stopSession(ctx)
        }
    }

    private fun cancelPendingClose() {
        pendingCloseAfterTransfers = false
        cancelScheduledCloseRunnableOnly()
    }

    private fun cancelScheduledCloseRunnableOnly() {
        delayedCloseRunnable?.let { mainHandler.removeCallbacks(it) }
        delayedCloseRunnable = null
    }

    private fun emitRealtimePopupIfAllowed(
        senderName: String,
        kindLabel: String,
        body: String,
        peerId: String?
    ) {
        // Requirement #2: If a chat window is open in the foreground, DO NOT popup!
        if (isChatWindowOpenInForeground()) return
        if (!isAppInForeground) return
        _realtimePopup.value = RealtimePopupData(
            senderName = senderName,
            kindLabel = kindLabel,
            body = body,
            peerId = peerId
        )
    }
}
