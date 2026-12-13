package com.lanbridge.share

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.content.ContextCompat
import java.util.Locale

/**
 * Posts Android system notifications & real-time WhatsApp-style high-priority heads-up popups
 * (sliding down from the top of the screen with sound, vibration, and direct chat jump)
 * for incoming messages and received files — even when the app is closed or running in background.
 */
class TransferNotificationHelper(context: Context) {

    companion object {
        const val CHANNEL_TRANSFERS = "lanbridge_transfers"
        const val CHANNEL_POPUP = "lanbridge_whatsapp_popups_v2"
        const val CHANNEL_SESSION = "lanbridge_session"
        const val EXTRA_OPEN_PEER_ID = "open_peer_id"
        const val EXTRA_OPEN_PEER_NAME = "open_peer_name"
    }

    private val appContext = context.applicationContext

    init {
        ensureChannels()
    }

    fun ensureChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = appContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

        val defaultSound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
        val audioAttrs = AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_NOTIFICATION_COMMUNICATION_INSTANT)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()

        val popupChannel = NotificationChannel(
            CHANNEL_POPUP,
            "Real-Time Messages & Incoming Files",
            NotificationManager.IMPORTANCE_HIGH
        ).apply {
            description = "WhatsApp-style heads-up popup alerts when messages or files arrive even while app is closed"
            enableVibration(true)
            vibrationPattern = longArrayOf(0L, 140L, 70L, 140L)
            enableLights(true)
            setShowBadge(true)
            lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            setSound(defaultSound, audioAttrs)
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
            "Background Connection Keep-Alive",
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = "Keeps LANBridge connected continuously in the background for instant messages & file transfers"
            setShowBadge(false)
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

    fun notifyIncomingMessage(
        id: String,
        senderName: String,
        messageText: String,
        peerId: String? = null
    ) {
        if (!hasNotificationPermission()) return
        ensureChannels()

        val openIntent = Intent(appContext, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_NEW_TASK
            if (!peerId.isNullOrBlank()) putExtra(EXTRA_OPEN_PEER_ID, peerId)
            putExtra(EXTRA_OPEN_PEER_NAME, senderName)
        }
        val pendingIntent = PendingIntent.getActivity(
            appContext,
            id.hashCode(),
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val senderPerson = Person.Builder()
            .setName(senderName.ifBlank { "Connected Device" })
            .build()

        val messagingStyle = NotificationCompat.MessagingStyle(senderPerson)
            .addMessage(messageText, System.currentTimeMillis(), senderPerson)

        val notification = NotificationCompat.Builder(appContext, CHANNEL_POPUP)
            .setSmallIcon(android.R.drawable.sym_action_chat)
            .setContentTitle(senderName.ifBlank { "LANBridge Message" })
            .setContentText(messageText)
            .setStyle(messagingStyle)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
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
        ensureChannels()

        val openIntent = Intent(appContext, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_NEW_TASK
            if (!record.targetPeerId.isNullOrBlank()) putExtra(EXTRA_OPEN_PEER_ID, record.targetPeerId)
            putExtra(EXTRA_OPEN_PEER_NAME, record.peerName)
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
        val priority = if (isReceived) NotificationCompat.PRIORITY_MAX else NotificationCompat.PRIORITY_DEFAULT

        val builder = NotificationCompat.Builder(appContext, channelId)
            .setSmallIcon(iconRes)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setCategory(if (isReceived) NotificationCompat.CATEGORY_MESSAGE else NotificationCompat.CATEGORY_STATUS)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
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
