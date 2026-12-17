package com.example.mobile

import android.Manifest
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import androidx.core.content.ContextCompat
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.CancellationTokenSource

/**
 * Android JobScheduler watchdog (~15m periodic + 2.5s post-task-removal recovery).
 * Even if an OEM kills the sticky foreground service on Recents swipe or Android 12-15
 * throws ForegroundServiceStartNotAllowedException, JobService runs inside the OS scheduler:
 *  1) Revives PersistentLocationService whenever allowed.
 *  2) Falls back to capturing a fresh GPS waypoint & sending an Admin heartbeat + urgent Agent prompt.
 */
class TrackingWatchdogJobService : JobService() {
    companion object {
        private const val TAG = "TrackingWatchdogJob"
        const val PERIODIC_JOB_ID = 7710
        const val RECOVERY_JOB_ID = 7711

        fun ensurePeriodicWatchdog(context: Context) {
            try {
                val js = context.getSystemService(Context.JOB_SCHEDULER_SERVICE) as? JobScheduler ?: return
                val existing = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    js.getPendingJob(PERIODIC_JOB_ID)
                } else {
                    js.allPendingJobs.firstOrNull { it.id == PERIODIC_JOB_ID }
                }
                if (existing != null) return

                val component = ComponentName(context, TrackingWatchdogJobService::class.java)
                val builder = JobInfo.Builder(PERIODIC_JOB_ID, component)
                    .setPeriodic(15 * 60 * 1000L)
                    .setPersisted(true)
                js.schedule(builder.build())
            } catch (e: Exception) {
                Log.w(TAG, "ensurePeriodicWatchdog failed: ${e.message}")
            }
        }

        fun scheduleImmediateRecovery(context: Context) {
            try {
                val js = context.getSystemService(Context.JOB_SCHEDULER_SERVICE) as? JobScheduler ?: return
                val component = ComponentName(context, TrackingWatchdogJobService::class.java)
                val builder = JobInfo.Builder(RECOVERY_JOB_ID, component)
                    .setMinimumLatency(2_500L)
                    .setOverrideDeadline(10_000L)
                js.schedule(builder.build())
            } catch (e: Exception) {
                Log.w(TAG, "scheduleImmediateRecovery failed: ${e.message}")
            }
        }

        fun cancelAll(context: Context) {
            try {
                val js = context.getSystemService(Context.JOB_SCHEDULER_SERVICE) as? JobScheduler ?: return
                js.cancel(PERIODIC_JOB_ID)
                js.cancel(RECOVERY_JOB_ID)
            } catch (_: Exception) {}
        }
    }

    override fun onStartJob(params: JobParameters?): Boolean {
        val ctx = applicationContext
        if (!TrackerEngine.isActive(ctx)) {
            cancelAll(ctx)
            return false
        }

        if (PersistentLocationService.isServiceRunning) {
            TrackerEngine.sendHeartbeatAsync(ctx)
            return false
        }

        // Try reviving full ForegroundService first
        try {
            val svcIntent = Intent(ctx, PersistentLocationService::class.java).apply {
                action = PersistentLocationService.ACTION_START
            }
            ContextCompat.startForegroundService(ctx, svcIntent)
            return false
        } catch (e: Exception) {
            Log.w(TAG, "Background FGS revive blocked by OS: ${e.message}")
        }

        // OS blocked background startForegroundService (e.g. missing Allow-All-The-Time or OEM restrict)
        PersistentLocationService.showTrackingBlockedNotification(ctx)
        TrackerEngine.queueAlertThrottled(
            ctx,
            "app_closed",
            "Phone paused background GPS after app close. Tap-to-reopen alert sent to agent."
        )
        TrackerEngine.sendHeartbeatAsync(ctx)

        val hasFine = ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val hasCoarse = ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        if (!hasFine && !hasCoarse) {
            return false
        }

        return try {
            val fused = LocationServices.getFusedLocationProviderClient(ctx)
            val cts = CancellationTokenSource()
            fused.getCurrentLocation(Priority.PRIORITY_BALANCED_POWER_ACCURACY, cts.token)
                .addOnSuccessListener { loc ->
                    if (loc != null) {
                        TrackerEngine.onNewLocation(ctx, loc, confirmSingleMacroFix = true)
                    } else {
                        tryLastKnownFallback(fused, ctx, params)
                        return@addOnSuccessListener
                    }
                    jobFinished(params, false)
                }
                .addOnFailureListener {
                    tryLastKnownFallback(fused, ctx, params)
                }
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun tryLastKnownFallback(
        fused: com.google.android.gms.location.FusedLocationProviderClient,
        ctx: Context,
        params: JobParameters?
    ) {
        try {
            fused.lastLocation.addOnCompleteListener { task ->
                val loc = if (task.isSuccessful) task.result else null
                if (loc != null) {
                    TrackerEngine.onNewLocation(ctx, loc, confirmSingleMacroFix = true)
                }
                jobFinished(params, false)
            }
        } catch (_: SecurityException) {
            jobFinished(params, false)
        } catch (_: Exception) {
            jobFinished(params, false)
        }
    }

    override fun onStopJob(params: JobParameters?): Boolean {
        return TrackerEngine.isActive(applicationContext)
    }
}
