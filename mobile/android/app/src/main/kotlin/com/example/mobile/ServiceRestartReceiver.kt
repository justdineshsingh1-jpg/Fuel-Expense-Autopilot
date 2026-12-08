package com.example.mobile

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat

class ServiceRestartReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (TrackerEngine.isActive(context)) {
            val svcIntent = Intent(context, PersistentLocationService::class.java).apply {
                action = PersistentLocationService.ACTION_START
            }
            try {
                ContextCompat.startForegroundService(context, svcIntent)
            } catch (e: Exception) {
                PersistentLocationService.showTrackingBlockedNotification(context)
                TrackerEngine.queueAlertThrottled(
                    context,
                    "app_closed",
                    "Phone blocked background GPS restart after app close (${e.javaClass.simpleName}). Agent notified to reopen app."
                )
                TrackingWatchdogJobService.scheduleImmediateRecovery(context)
            }
        }
    }
}
