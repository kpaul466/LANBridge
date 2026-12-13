package com.lanbridge.share

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Restores the persistent LANBridge background session after device reboot or app update
 * so incoming messages and files continue popping up like WhatsApp without reopening the app.
 */
class LanBridgeBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        if (action != Intent.ACTION_BOOT_COMPLETED && action != Intent.ACTION_MY_PACKAGE_REPLACED) return

        val prefs = context.applicationContext.getSharedPreferences("lanbridge_prefs", Context.MODE_PRIVATE)
        val savedRoom = prefs.getString("paired_room_code", null)?.trim()
        if (!savedRoom.isNullOrBlank()) {
            LanBridgeSessionService.startSession(context.applicationContext, savedRoom)
        }
    }
}
