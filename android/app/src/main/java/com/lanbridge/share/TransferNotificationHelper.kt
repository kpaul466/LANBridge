package com.lanbridge.share

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import java.util.Locale

/**
 * Posts Android system notifications & real-time high-priority heads-up popups
 * (sliding down from the top of the screen like WhatsApp/Telegram) for incoming
 * messages and completed file transfers.
 */
class TransferNotificationHelper(context: Context) {

    companion object {
        const val CHANNEL_TRANSFERS = "lanbridge_transfers"
        const val CHANNEL_POPUP = "lanbridge_realtime_popup"
        const val CHANNEL_SESSION = "lanbridge_session"
    }

    private val appContext = context.applicationContext

    init {
        ensureChannels()
    }

    fun ensureChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = appContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

        val popupChannel = NotificationChannel(
            CHANNEL_POPUP,
            "Real-Time Messages & Incoming Files",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "Heads-up popup alerts when messages or files arrive from PC or other devices"
            enableVibration(true)
            vibrationPattern = longArrayOf(0L, 140L, 80L, 140L)
        }

        val transferChannel = NotificationChannel(
            CHANNEL_TRANSFERS,
            "File Transfer Status",
            NotificationManager.IMPORTANCE_DEFAULT
        ).apply {
            description = "Notifications when files finish sending on LANBridge"
        }

        val sessionChannel = NotificationChannel(
            CHANNEL_SESSION,
            "Active Connection Keep-Alive",
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = "Keeps QR-paired devices connected for at least 1 hour in the background"
        }

        manager.createNotificationChannel(popupChannel)
        manager.createNotificationChannel(transferChannel)
        manager.createNotificationChannel(sessionChannel)
    }

    private fun hasNotificationPermission(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true
        return ContextCompat.checkSelfPermission(
            appContext,
            Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED
    }

    fun notifyIncomingMessage(id: String, senderName: String, messageText: String) {
        if (!hasNotificationPermission()) return

        val openIntent = Intent(appContext, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pendingIntent = PendingIntent.getActivity(
            appContext,
            id.hashCode(),
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notification = NotificationCompat.Builder(appContext, CHANNEL_POPUP)
            .setSmallIcon(android.R.drawable.sym_action_chat)
            .setContentTitle("Message from $senderName")
            .setContentText(messageText)
            .setStyle(NotificationCompat.BigTextStyle().bigText(messageText))
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setDefaults(NotificationCompat.DEFAULT_ALL)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .build()

        runCatching {
            NotificationManagerCompat.from(appContext).notify(
                (id.hashCode() and 0x7fffffff).coerceAtLeast(2001),
                notification
            )
        }
    }

    fun notifyTransferCompleted(record: TransferRecord) {
        if (!hasNotificationPermission()) return

        val openIntent = Intent(appContext, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val pendingIntent = PendingIntent.getActivity(
            appContext,
            record.id.hashCode(),
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val sizeLabel = formatNotificationSize(record.fileSize)
        val speedLabel = String.format(Locale.US, "%.2f MB/s", record.speedMbps)
        val captionSuffix = record.messageText?.takeIf { it.isNotBlank() }?.let { "\n\"$it\"" } ?: ""

        val isReceived = record.direction == TransferDirection.RECEIVED
        val (title, body, iconRes) = if (isReceived) {
            Triple(
                "Received from ${record.peerName}",
                "${record.fileName} ($sizeLabel) · Saved to ${record.savedLocation ?: "Downloads/LANBridge"}$captionSuffix",
                android.R.drawable.stat_sys_download_done
            )
        } else {
            Triple(
                "Sent to ${record.peerName}",
                "${record.fileName} ($sizeLabel) · Completed at $speedLabel$captionSuffix",
                android.R.drawable.stat_sys_upload_done
            )
        }

        val channelId = if (isReceived) CHANNEL_POPUP else CHANNEL_TRANSFERS
        val priority = if (isReceived) NotificationCompat.PRIORITY_HIGH else NotificationCompat.PRIORITY_DEFAULT

        val builder = NotificationCompat.Builder(appContext, channelId)
            .setSmallIcon(iconRes)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setPriority(priority)
            .setContentIntent(pendingIntent)

        if (isReceived) {
            builder.setDefaults(NotificationCompat.DEFAULT_ALL)
        }

        runCatching {
            NotificationManagerCompat.from(appContext).notify(
                (record.id.hashCode() and 0x7fffffff).coerceAtLeast(1001),
                builder.build()
            )
        }
    }

    private fun formatNotificationSize(bytes: Long): String {
        if (bytes <= 0L) return "0 B"
        val units = arrayOf("B", "KB", "MB", "GB", "TB")
        val group = (Math.log10(bytes.toDouble()) / Math.log10(1024.0)).toInt().coerceIn(0, units.lastIndex)
        val value = bytes / Math.pow(1024.0, group.toDouble())
        return String.format(Locale.US, "%.1f %s", value, units[group])
    }
}
