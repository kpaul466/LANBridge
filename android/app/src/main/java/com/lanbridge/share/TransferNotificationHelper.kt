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
 * Posts Android system notifications immediately after completing a received or sent file transfer.
 */
class TransferNotificationHelper(context: Context) {

    companion object {
        const val CHANNEL_TRANSFERS = "lanbridge_transfers"
        const val CHANNEL_SESSION = "lanbridge_session"
    }

    private val appContext = context.applicationContext

    init {
        ensureChannels()
    }

    fun ensureChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = appContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

        val transferChannel = NotificationChannel(
            CHANNEL_TRANSFERS,
            "File Transfers",
            NotificationManager.IMPORTANCE_DEFAULT
        ).apply {
            description = "Notifications when files finish sending or receiving on LANBridge"
        }

        val sessionChannel = NotificationChannel(
            CHANNEL_SESSION,
            "Active Connection Keep-Alive",
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = "Keeps QR-paired devices connected for at least 1 hour in the background"
        }

        manager.createNotificationChannel(transferChannel)
        manager.createNotificationChannel(sessionChannel)
    }

    fun notifyTransferCompleted(record: TransferRecord) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                appContext,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) return
        }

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

        val (title, body, iconRes) = if (record.direction == TransferDirection.RECEIVED) {
            Triple(
                "Received from ${record.peerName}",
                "${record.fileName} ($sizeLabel) · Saved to ${record.savedLocation ?: "Downloads/LANBridge"}",
                android.R.drawable.stat_sys_download_done
            )
        } else {
            Triple(
                "Sent to ${record.peerName}",
                "${record.fileName} ($sizeLabel) · Completed at $speedLabel",
                android.R.drawable.stat_sys_upload_done
            )
        }

        val notification = NotificationCompat.Builder(appContext, CHANNEL_TRANSFERS)
            .setSmallIcon(iconRes)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setContentIntent(pendingIntent)
            .build()

        runCatching {
            NotificationManagerCompat.from(appContext).notify(
                (record.id.hashCode() and 0x7fffffff).coerceAtLeast(1001),
                notification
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
