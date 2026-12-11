package com.lanbridge.share

import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

/**
 * Foreground keep-alive service that holds a partial wake lock + Wi-Fi lock
 * for at least 60 minutes (1 hour) after QR pairing so Android Doze does not
 * drop the active WebRTC/LAN session.
 */
class LanBridgeSessionService : Service() {

    companion object {
        const val ACTION_START_KEEPALIVE = "com.lanbridge.share.START_KEEPALIVE"
        const val ACTION_STOP_KEEPALIVE = "com.lanbridge.share.STOP_KEEPALIVE"
        const val EXTRA_ROOM_CODE = "room_code"
        const val SESSION_DURATION_MS = 60L * 60L * 1000L // 1 hour minimum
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
    private var stopRunnable: Runnable? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP_KEEPALIVE -> {
                releaseLocks()
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
                return START_NOT_STICKY
            }
            else -> {
                val roomCode = intent?.getStringExtra(EXTRA_ROOM_CODE) ?: "ACTIVE"
                TransferNotificationHelper(this).ensureChannels()
                acquireLocks()
                val notification = buildOngoingNotification(roomCode)

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    startForeground(
                        NOTIFICATION_ID,
                        notification,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                    )
                } else {
                    startForeground(NOTIFICATION_ID, notification)
                }

                // Reset 1-hour minimum hold timer
                stopRunnable?.let { handler.removeCallbacks(it) }
                val stopTask = Runnable {
                    releaseLocks()
                    stopForeground(STOP_FOREGROUND_REMOVE)
                    stopSelf()
                }
                stopRunnable = stopTask
                handler.postDelayed(stopTask, SESSION_DURATION_MS)
                return START_STICKY
            }
        }
    }

    override fun onDestroy() {
        stopRunnable?.let { handler.removeCallbacks(it) }
        releaseLocks()
        super.onDestroy()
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
            .setContentTitle("LANBridge Connected · Room $roomCode")
            .setContentText("Keeping QR pairing active for 1 hour so files transfer reliably.")
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setContentIntent(pendingIntent)
            .build()
    }

    private fun acquireLocks() {
        runCatching {
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            if (wakeLock == null) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "LANBridge::SessionWakeLock")
            }
            if (wakeLock?.isHeld == false) {
                wakeLock?.acquire(SESSION_DURATION_MS + 60_000L)
            }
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
