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
import java.security.SecureRandom

/**
 * Process-scoped runtime holder for LANBridge engines.
 *
 * Guarantees:
 * 1. Persistent single session stays connected continuously (well beyond 1 hour and even
 *    when the user closes or swipes the app away) via LanBridgeSessionService so incoming
 *    messages & files always arrive and pop up like WhatsApp.
 * 2. Phones can create their own LANBridge sessions (just like PC browsers) and share a
 *    scannable QR code & room link.
 * 3. In-app floating popups and heads-up notifications are suppressed whenever a chat
 *    window is currently open in the foreground.
 */
object LanBridgeRuntime {
    private const val TAG = "LanBridgeRuntime"
    private const val PREFS_NAME = "lanbridge_prefs"
    private const val KEY_PAIRED_ROOM = "paired_room_code"
    private const val KEY_PORTAL_BASE_URL = "portal_base_url"
    private const val KEY_SHOW_NOTIFICATION_PANEL = "show_notification_panel"
    private const val DEFAULT_PORTAL_BASE_URL = "https://lanbridge.techspot.workers.dev/"
    private const val ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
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

    private val _pendingOpenPeer = MutableStateFlow<Pair<String?, String?>?>(null)
    val pendingOpenPeer: StateFlow<Pair<String?, String?>?> = _pendingOpenPeer.asStateFlow()

    private val _showInNotificationPanel = MutableStateFlow(false)
    val showInNotificationPanel: StateFlow<Boolean> = _showInNotificationPanel.asStateFlow()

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
        _showInNotificationPanel.value = isShowNotificationInPanel(ctx)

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
            _realtimePopup.value = null
        }
    }

    fun dismissPopup() {
        _realtimePopup.value = null
    }

    fun requestOpenChatFromNotification(peerId: String?, peerName: String?) {
        if (peerId.isNullOrBlank() && peerName.isNullOrBlank()) return
        _pendingOpenPeer.value = peerId to peerName
    }

    fun consumePendingOpenPeer() {
        _pendingOpenPeer.value = null
    }

    fun isShowNotificationInPanel(context: Context): Boolean {
        return context.applicationContext
            .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getBoolean(KEY_SHOW_NOTIFICATION_PANEL, false)
    }

    fun setShowNotificationInPanel(context: Context, show: Boolean) {
        val ctx = context.applicationContext
        ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_SHOW_NOTIFICATION_PANEL, show)
            .apply()
        _showInNotificationPanel.value = show
        val activeRoom = _pairedRoomCode.value
        if (!activeRoom.isNullOrBlank() || hasActiveTransfers()) {
            LanBridgeSessionService.refreshNotificationVisibility(ctx, show, activeRoom)
        }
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
        restorePersistentSession(context)
    }

    /**
     * Called by LanBridgeSessionService on START_STICKY / boot restart even when MainActivity is closed.
     */
    @Synchronized
    fun ensureBackgroundSessionRestored(context: Context): String? {
        ensureInitialized(context)
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val savedRoom = prefs.getString(KEY_PAIRED_ROOM, null)?.trim()?.uppercase()
        if (savedRoom.isNullOrBlank()) return null
        ensureLocalServersStarted()
        _pairedRoomCode.value = savedRoom
        webBridgeEngine.connectToRoom(savedRoom)
        return savedRoom
    }

    fun onBackgroundWatchdogTick() {
        if (!initialized) return
        val room = _pairedRoomCode.value
        if (!room.isNullOrBlank()) {
            webBridgeEngine.reconnectActiveRoom()
        }
    }

    fun onNetworkAvailable() {
        if (!initialized) return
        runCatching { lanHttpServer.refreshLanAddress() }
        val room = _pairedRoomCode.value
        if (!room.isNullOrBlank()) {
            webBridgeEngine.reconnectActiveRoom()
        }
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
     * Called when MainActivity closes or is swiped away from Recents.
     * - If a persistent session is active: KEEP RUNNING in LanBridgeSessionService so incoming
     *   messages and files continue arriving past 1 hour and pop up like WhatsApp!
     * - If transfers are running without a room session: finish them in background, then close.
     * - Only shut down completely when there is no persistent session and no active transfers.
     */
    fun onAppClosed() {
        if (!initialized) return
        val ctx = appContext ?: return
        isUiAttached = false
        isAppInForeground = false
        activeChatId = null

        val activeRoom = _pairedRoomCode.value
        if (!activeRoom.isNullOrBlank()) {
            pendingCloseAfterTransfers = false
            if (hasActiveTransfers()) {
                val summary = transferManager.activeTransferSummary() ?: "Transferring files in background..."
                LanBridgeSessionService.startBackgroundTransfer(ctx, summary)
            } else {
                LanBridgeSessionService.startSession(ctx, activeRoom)
            }
            Log.i(TAG, "App closed with active session $activeRoom — staying alive in background for WhatsApp-style popups")
            return
        }

        if (hasActiveTransfers()) {
            Log.i(TAG, "App closed while local transfer in progress — completing in background before closing")
            pendingCloseAfterTransfers = true
            val summary = transferManager.activeTransferSummary() ?: "Completing file transfer in background..."
            LanBridgeSessionService.startBackgroundTransfer(ctx, summary)
        } else {
            Log.i(TAG, "App closed with no active session or transfers — closing connections")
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
            if (!isUiAttached) {
                val summary = transferManager.activeTransferSummary() ?: "Transferring files in background..."
                LanBridgeSessionService.updateBackgroundTransfer(ctx, summary)
            }
            return
        }

        // Transfers have settled: if a persistent session is active, return to quiet background listening!
        val activeRoom = _pairedRoomCode.value
        if (!activeRoom.isNullOrBlank() && !isUiAttached) {
            LanBridgeSessionService.startSession(ctx, activeRoom)
            return
        }

        if (pendingCloseAfterTransfers && !isUiAttached) {
            Log.i(TAG, "All background transfers finished — closing connections after final flush")
            cancelScheduledCloseRunnableOnly()
            val task = Runnable {
                if (pendingCloseAfterTransfers && !isUiAttached && !hasActiveTransfers() && _pairedRoomCode.value.isNullOrBlank()) {
                    closeAllConnectionsAndStopService()
                }
            }
            delayedCloseRunnable = task
            mainHandler.postDelayed(task, POST_TRANSFER_CLOSE_DELAY_MS)
        }
    }

    /**
     * Creates a brand-new persistent session directly on the Android phone (just like a PC browser).
     */
    fun createNewSession(context: Context): String {
        ensureInitialized(context)
        cancelPendingClose()
        ensureLocalServersStarted()
        val room = generateRoomCode(8)
        savePersistentRoom(context, room)
        _pairedRoomCode.value = room
        webBridgeEngine.connectToRoom(room, forceReconnect = true)
        LanBridgeSessionService.startSession(context, room)
        return room
    }

    /**
     * Joins an existing session by room code and persists it until changed or disconnected.
     */
    fun joinRoomByCode(context: Context, rawCode: String): String? {
        val clean = rawCode.trim().uppercase().filter { it.isLetterOrDigit() || it == '_' || it == '-' }.take(16)
        if (clean.length < 4) return null
        ensureInitialized(context)
        cancelPendingClose()
        ensureLocalServersStarted()
        savePersistentRoom(context, clean)
        _pairedRoomCode.value = clean
        webBridgeEngine.connectToRoom(clean, forceReconnect = true)
        LanBridgeSessionService.startSession(context, clean)
        return clean
    }

    fun buildSessionShareUrl(context: Context, roomCode: String): String {
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val base = prefs.getString(KEY_PORTAL_BASE_URL, null)
            ?.takeIf { it.startsWith("https://") }
            ?: DEFAULT_PORTAL_BASE_URL
        val normalizedBase = if (base.endsWith("/")) base else "$base/"
        val repo = if (initialized) updateManager.getSavedGitHubRepo() else BuildConfig.GITHUB_REPO.takeIf { it.contains("/") }
        val ghSuffix = if (!repo.isNullOrBlank()) "&gh=${Uri.encode(repo)}" else ""
        return "${normalizedBase}?room=${roomCode.uppercase()}&pair=1$ghSuffix"
    }

    fun activatePairedSession(context: Context, payload: ScannedPairingPayload) {
        ensureInitialized(context)
        cancelPendingClose()
        ensureLocalServersStarted()
        val room = payload.roomCode.uppercase()
        savePersistentRoom(context, room)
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
        if (!hasActiveTransfers()) {
            LanBridgeSessionService.stopSession(context)
        }
    }

    private fun restorePersistentSession(context: Context) {
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val savedRoom = prefs.getString(KEY_PAIRED_ROOM, null)?.trim()?.uppercase()
        if (!savedRoom.isNullOrBlank()) {
            _pairedRoomCode.value = savedRoom
            webBridgeEngine.connectToRoom(savedRoom)
            LanBridgeSessionService.startSession(context, savedRoom)
        }
    }

    private fun savePersistentRoom(context: Context, room: String) {
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_PAIRED_ROOM, room.uppercase())
            .apply()
    }

    private fun clearSavedSession(context: Context) {
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .remove(KEY_PAIRED_ROOM)
            .remove("paired_room_expires_at")
            .apply()
    }

    private fun generateRoomCode(length: Int): String {
        val rng = SecureRandom()
        return buildString(length) {
            repeat(length) {
                append(ROOM_ALPHABET[rng.nextInt(ROOM_ALPHABET.length)])
            }
        }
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
        // If a chat window is open in the foreground, DO NOT popup!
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
