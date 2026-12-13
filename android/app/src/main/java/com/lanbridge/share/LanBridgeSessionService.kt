package com.lanbridge.share

import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

/**
 * Persistent background service that keeps LANBridge connected continuously
 * (well past 1 hour and even when the user closes/swipes the app away) so incoming
 * messages and files arrive instantaneously and pop up like WhatsApp.
 *
 * Notification panel visibility is controlled by the user's "Show in Notification Panel"
 * setting (default OFF — runs silently in the background without any Disconnect notification).
 */
class LanBridgeSessionService : Service() {

    companion object {
        const val ACTION_START_KEEPALIVE = "com.lanbridge.share.START_KEEPALIVE"
        const val ACTION_STOP_KEEPALIVE = "com.lanbridge.share.STOP_KEEPALIVE"
        const val ACTION_REFRESH_NOTIFICATION = "com.lanbridge.share.REFRESH_NOTIFICATION"
        const val ACTION_BACKGROUND_TRANSFER = "com.lanbridge.share.BACKGROUND_TRANSFER"
        const val EXTRA_ROOM_CODE = "room_code"
        const val EXTRA_TRANSFER_SUMMARY = "transfer_summary"
        const val EXTRA_STARTED_AS_FGS = "started_as_fgs"
        private const val WAKELOCK_SLICE_MS = 55L * 60L * 1000L // Renew every 45 min with 55 min slice
        private const val WAKELOCK_RENEW_INTERVAL_MS = 45L * 60L * 1000L
        private const val RECONNECT_WATCHDOG_INTERVAL_MS = 45_000L
        private const val NOTIFICATION_ID = 4096

        fun startSession(context: Context, roomCode: String) {
            val showInPanel = LanBridgeRuntime.isShowNotificationInPanel(context)
            val intent = Intent(context, LanBridgeSessionService::class.java).apply {
                action = ACTION_START_KEEPALIVE
                putExtra(EXTRA_ROOM_CODE, roomCode)
            }
            launchServiceRespectingPreference(context, intent, showInPanel)
        }

        fun startBackgroundTransfer(context: Context, summary: String) {
            val showInPanel = LanBridgeRuntime.isShowNotificationInPanel(context)
            val intent = Intent(context, LanBridgeSessionService::class.java).apply {
                action = ACTION_BACKGROUND_TRANSFER
                putExtra(EXTRA_TRANSFER_SUMMARY, summary)
            }
            launchServiceRespectingPreference(context, intent, showInPanel)
        }

        fun updateBackgroundTransfer(context: Context, summary: String) {
            val intent = Intent(context, LanBridgeSessionService::class.java).apply {
                action = ACTION_BACKGROUND_TRANSFER
                putExtra(EXTRA_TRANSFER_SUMMARY, summary)
                putExtra(EXTRA_STARTED_AS_FGS, false)
            }
            runCatching {
                context.startService(intent)
            }
        }

        fun refreshNotificationVisibility(context: Context, showInPanel: Boolean, roomCode: String?) {
            val intent = Intent(context, LanBridgeSessionService::class.java).apply {
                action = ACTION_REFRESH_NOTIFICATION
                if (!roomCode.isNullOrBlank()) putExtra(EXTRA_ROOM_CODE, roomCode)
            }
            launchServiceRespectingPreference(context, intent, showInPanel)
        }

        fun stopSession(context: Context) {
            val intent = Intent(context, LanBridgeSessionService::class.java).apply {
                action = ACTION_STOP_KEEPALIVE
                putExtra(EXTRA_STARTED_AS_FGS, false)
            }
            runCatching {
                context.startService(intent)
            }
        }

        private fun launchServiceRespectingPreference(
            context: Context,
            intent: Intent,
            showInPanel: Boolean
        ) {
            if (showInPanel) {
                intent.putExtra(EXTRA_STARTED_AS_FGS, true)
                runCatching {
                    ContextCompat.startForegroundService(context, intent)
                }
                return
            }
            // User prefers hidden notification panel: start directly as background service when allowed,
            // falling back to FGS + immediate demotion only if Android blocks background startService().
            intent.putExtra(EXTRA_STARTED_AS_FGS, false)
            val startedDirectly = runCatching {
                context.startService(intent)
            }.isSuccess
            if (!startedDirectly) {
                intent.putExtra(EXTRA_STARTED_AS_FGS, true)
                runCatching {
                    ContextCompat.startForegroundService(context, intent)
                }
            }
        }
    }

    private val handler = Handler(Looper.getMainLooper())
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private var activeRoomCode: String = "ACTIVE"
    private var activeTransferSummary: String? = null

    private val wakeLockRenewRunnable = object : Runnable {
        override fun run() {
            acquireLocks()
            handler.postDelayed(this, WAKELOCK_RENEW_INTERVAL_MS)
        }
    }

    private val reconnectWatchdogRunnable = object : Runnable {
        override fun run() {
            if (LanBridgeRuntime.isInitialized()) {
                LanBridgeRuntime.onBackgroundWatchdogTick()
            } else {
                LanBridgeRuntime.ensureBackgroundSessionRestored(applicationContext)
            }
            handler.postDelayed(this, RECONNECT_WATCHDOG_INTERVAL_MS)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val startedAsFgs = intent?.getBooleanExtra(EXTRA_STARTED_AS_FGS, false) ?: false

        when (intent?.action) {
            ACTION_STOP_KEEPALIVE -> {
                activeTransferSummary = null
                stopWatchdogs()
                releaseLocks()
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_REFRESH_NOTIFICATION -> {
                intent.getStringExtra(EXTRA_ROOM_CODE)?.trim()?.takeIf { it.isNotBlank() }?.let {
                    activeRoomCode = it
                }
                TransferNotificationHelper(this).ensureChannels()
                val notification = activeTransferSummary?.let { buildBackgroundTransferNotification(it) }
                    ?: buildOngoingNotification(activeRoomCode)
                applyNotificationPreference(notification, startedAsFgs)
                return START_STICKY
            }
            ACTION_BACKGROUND_TRANSFER -> {
                val summary = intent.getStringExtra(EXTRA_TRANSFER_SUMMARY)
                    ?: "Completing file transfer in background..."
                activeTransferSummary = summary
                TransferNotificationHelper(this).ensureChannels()
                acquireLocks()
                startWatchdogs()
                registerNetworkCallback()
                val notification = buildBackgroundTransferNotification(summary)
                applyNotificationPreference(notification, startedAsFgs)
                return START_STICKY
            }
            else -> {
                activeTransferSummary = null
                val explicitRoom = intent?.getStringExtra(EXTRA_ROOM_CODE)?.trim()
                val restoredRoom = if (!explicitRoom.isNullOrBlank()) {
                    explicitRoom
                } else {
                    LanBridgeRuntime.ensureBackgroundSessionRestored(applicationContext)
                }
                if (restoredRoom.isNullOrBlank() && !LanBridgeRuntime.hasActiveTransfers()) {
                    stopWatchdogs()
                    releaseLocks()
                    stopForeground(STOP_FOREGROUND_REMOVE)
                    stopSelf()
                    return START_NOT_STICKY
                }
                activeRoomCode = restoredRoom ?: activeRoomCode
                if (!LanBridgeRuntime.isInitialized()) {
                    LanBridgeRuntime.ensureBackgroundSessionRestored(applicationContext)
                }
                TransferNotificationHelper(this).ensureChannels()
                acquireLocks()
                startWatchdogs()
                registerNetworkCallback()
                val notification = buildOngoingNotification(activeRoomCode)
                applyNotificationPreference(notification, startedAsFgs)
                return START_STICKY
            }
        }
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        // User swiped the app away from Recents:
        // Keep the persistent session running in background so messages & files pop up like WhatsApp!
        if (LanBridgeRuntime.isInitialized()) {
            LanBridgeRuntime.onAppClosed()
        } else {
            val restored = LanBridgeRuntime.ensureBackgroundSessionRestored(applicationContext)
            if (restored.isNullOrBlank()) {
                stopWatchdogs()
                releaseLocks()
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
            }
        }
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        stopWatchdogs()
        unregisterNetworkCallback()
        releaseLocks()
        super.onDestroy()
    }

    /**
     * Honors the user's "Show in Notification Panel" setting:
     * - When ON: keeps the clean passive status notification in the shade (no Disconnect button).
     * - When OFF: removes the notification from the panel completely while keeping the background
     *   service, WakeLock, Wi-Fi lock, and relay watchdog running. If started via startForegroundService(),
     *   briefly satisfies Android's FGS contract before removing the notification so Android never crashes.
     */
    private fun applyNotificationPreference(notification: android.app.Notification, startedAsFgs: Boolean) {
        val showInPanel = LanBridgeRuntime.isShowNotificationInPanel(applicationContext)
        if (showInPanel) {
            promoteToForeground(notification)
        } else {
            if (startedAsFgs) {
                promoteToForeground(notification)
            }
            runCatching {
                stopForeground(STOP_FOREGROUND_REMOVE)
            }
        }
    }

    private fun promoteToForeground(notification: android.app.Notification) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun startWatchdogs() {
        handler.removeCallbacks(wakeLockRenewRunnable)
        handler.postDelayed(wakeLockRenewRunnable, WAKELOCK_RENEW_INTERVAL_MS)
        handler.removeCallbacks(reconnectWatchdogRunnable)
        handler.postDelayed(reconnectWatchdogRunnable, RECONNECT_WATCHDOG_INTERVAL_MS)
    }

    private fun stopWatchdogs() {
        handler.removeCallbacks(wakeLockRenewRunnable)
        handler.removeCallbacks(reconnectWatchdogRunnable)
    }

    private fun registerNetworkCallback() {
        if (networkCallback != null) return
        runCatching {
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            val request = NetworkRequest.Builder()
                .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                .build()
            val cb = object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    handler.postDelayed({
                        LanBridgeRuntime.onNetworkAvailable()
                    }, 1200L)
                }
            }
            cm.registerNetworkCallback(request, cb)
            networkCallback = cb
        }
    }

    private fun unregisterNetworkCallback() {
        val cb = networkCallback ?: return
        networkCallback = null
        runCatching {
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            cm.unregisterNetworkCallback(cb)
        }
    }

    private fun buildBackgroundTransferNotification(summary: String) = run {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pendingIntent = PendingIntent.getActivity(
            this,
            NOTIFICATION_ID,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        NotificationCompat.Builder(this, TransferNotificationHelper.CHANNEL_SESSION)
            .setSmallIcon(android.R.drawable.stat_sys_upload)
            .setContentTitle("LANBridge · Transferring in Background")
            .setContentText(summary)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setContentIntent(pendingIntent)
            .build()
    }

    private fun buildOngoingNotification(roomCode: String) = run {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pendingIntent = PendingIntent.getActivity(
            this,
            NOTIFICATION_ID,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        NotificationCompat.Builder(this, TransferNotificationHelper.CHANNEL_SESSION)
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setContentTitle("LANBridge · Session $roomCode")
            .setContentText("Running in background")
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setContentIntent(pendingIntent)
            .build()
    }

    private fun acquireLocks() {
        runCatching {
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            if (wakeLock == null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "LANBridge::SessionWakeLock")
            }
            if (wakeLock?.isHeld == true) {
                wakeLock?.release()
            }
            wakeLock?.acquire(WAKELOCK_SLICE_MS)
        }
        runCatching {
            val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
            if (wifiLock == null) {
                @Suppress("DEPRECATION")
                val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                } else {
                    WifiManager.WIFI_MODE_FULL_HIGH_PERF
                }
                wifiLock = wm.createWifiLock(mode, "LANBridge::SessionWifiLock")
            }
            if (wifiLock?.isHeld == false) {
                wifiLock?.acquire()
            }
        }
    }

    private fun releaseLocks() {
        runCatching { if (wakeLock?.isHeld == true) wakeLock?.release() }
        runCatching { if (wifiLock?.isHeld == true) wifiLock?.release() }
    }
}
