package com.example.mobile

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat
import com.google.android.gms.location.Geofence
import com.google.android.gms.location.GeofencingEvent

class ServiceRestartReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (!TrackerEngine.isActive(context)) return

        val action = intent?.action
        if (action == PersistentLocationService.ACTION_WAKE_MOTION) {
            val geofencingEvent = GeofencingEvent.fromIntent(intent)
            if (geofencingEvent != null) {
                if (geofencingEvent.hasError()) return
                if (geofencingEvent.geofenceTransition != Geofence.GEOFENCE_TRANSITION_EXIT) return
            }
            TrackerEngine.markMotionWoke(System.currentTimeMillis())
        }

        val svcIntent = Intent(context, PersistentLocationService::class.java).apply {
            this.action = if (action == PersistentLocationService.ACTION_WAKE_MOTION) {
                PersistentLocationService.ACTION_WAKE_MOTION
            } else {
                PersistentLocationService.ACTION_START
            }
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
