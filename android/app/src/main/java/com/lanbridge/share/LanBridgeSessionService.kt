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
 * Persistent foreground keep-alive service that keeps LANBridge connected continuously
 * (well past 1 hour and even when the user closes/swipes the app away) so incoming
 * messages and files arrive instantaneously and pop up like WhatsApp.
 *
 * Includes:
 * - Periodic WakeLock renewal (every 45 min) + Wi-Fi Low-Latency Lock
 * - Periodic relay connection watchdog (every 45 sec)
 * - ConnectivityManager.NetworkCallback to auto-reconnect when Wi-Fi/cellular changes
 * - START_STICKY restoration if Android reclaims and restarts the process
 */
class LanBridgeSessionService : Service() {

    companion object {
        const val ACTION_START_KEEPALIVE = "com.lanbridge.share.START_KEEPALIVE"
        const val ACTION_STOP_KEEPALIVE = "com.lanbridge.share.STOP_KEEPALIVE"
        const val ACTION_DISCONNECT_SESSION = "com.lanbridge.share.DISCONNECT_SESSION"
        const val ACTION_BACKGROUND_TRANSFER = "com.lanbridge.share.BACKGROUND_TRANSFER"
        const val EXTRA_ROOM_CODE = "room_code"
        const val EXTRA_TRANSFER_SUMMARY = "transfer_summary"
        private const val WAKELOCK_SLICE_MS = 55L * 60L * 1000L // Renew every 45 min with 55 min slice
        private const val WAKELOCK_RENEW_INTERVAL_MS = 45L * 60L * 1000L
        private const val RECONNECT_WATCHDOG_INTERVAL_MS = 45_000L
        private const val NOTIFICATION_ID = 4096

        fun startSession(context: Context, roomCode: String) {
            val intent = Intent(context, LanBridgeSessionService::class.java).apply {
                action = ACTION_START_KEEPALIVE
                putExtra(EXTRA_ROOM_CODE, roomCode)
            }
            runCatching {
                ContextCompat.startForegroundService(context, intent)
            }
        }

        fun startBackgroundTransfer(context: Context, summary: String) {
            val intent = Intent(context, LanBridgeSessionService::class.java).apply {
                action = ACTION_BACKGROUND_TRANSFER
                putExtra(EXTRA_TRANSFER_SUMMARY, summary)
            }
            runCatching {
                ContextCompat.startForegroundService(context, intent)
            }
        }

        fun updateBackgroundTransfer(context: Context, summary: String) {
            val intent = Intent(context, LanBridgeSessionService::class.java).apply {
                action = ACTION_BACKGROUND_TRANSFER
                putExtra(EXTRA_TRANSFER_SUMMARY, summary)
            }
            runCatching {
                context.startService(intent)
            }
        }

        fun stopSession(context: Context) {
            val intent = Intent(context, LanBridgeSessionService::class.java).apply {
                action = ACTION_STOP_KEEPALIVE
            }
            runCatching {
                context.startService(intent)
            }
        }
    }

    private val handler = Handler(Looper.getMainLooper())
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private var activeRoomCode: String = "ACTIVE"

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
        when (intent?.action) {
            ACTION_DISCONNECT_SESSION -> {
                stopWatchdogs()
                if (LanBridgeRuntime.isInitialized()) {
                    LanBridgeRuntime.disconnectPairedRoom(applicationContext)
                }
                releaseLocks()
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_STOP_KEEPALIVE -> {
                stopWatchdogs()
                releaseLocks()
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_BACKGROUND_TRANSFER -> {
                val summary = intent.getStringExtra(EXTRA_TRANSFER_SUMMARY)
                    ?: "Completing file transfer in background..."
                TransferNotificationHelper(this).ensureChannels()
                acquireLocks()
                startWatchdogs()
                registerNetworkCallback()
                val notification = buildBackgroundTransferNotification(summary)
                promoteToForeground(notification)
                return START_STICKY
            }
            else -> {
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
                promoteToForeground(notification)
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

        val disconnectIntent = Intent(this, LanBridgeSessionService::class.java).apply {
            action = ACTION_DISCONNECT_SESSION
        }
        val disconnectPending = PendingIntent.getService(
            this,
            NOTIFICATION_ID + 1,
            disconnectIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        NotificationCompat.Builder(this, TransferNotificationHelper.CHANNEL_SESSION)
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setContentTitle("LANBridge Active · Room $roomCode")
            .setContentText("Running in background · Incoming messages & files will pop up")
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(pendingIntent)
            .addAction(0, "Disconnect", disconnectPending)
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
