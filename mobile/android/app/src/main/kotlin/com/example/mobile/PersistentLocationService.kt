package com.example.mobile

import android.Manifest
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.google.android.gms.location.FusedLocationProviderClient
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.CancellationTokenSource
import kotlin.math.sqrt

/**
 * Sticky foreground Android service (~5 MB RAM) that survives UI dismissal / recents swipe
 * so field agents' road polylines are never broken into straight lines if the app closes.
 */
class PersistentLocationService : Service(), SensorEventListener {
    companion object {
        const val TAG = "PersistentLocationSvc"
        const val CHANNEL_ID = "fuel_expense_tracking_channel"
        const val NOTIFICATION_ID = 7701
        const val ACTION_START = "com.dhanpurna.fuelapp.ACTION_START_TRACKING"
        const val ACTION_STOP = "com.dhanpurna.fuelapp.ACTION_STOP_TRACKING"
        const val ACTION_WAYPOINT_ADDED = "com.dhanpurna.fuelapp.WAYPOINT_ADDED"
    }

    private lateinit var fusedClient: FusedLocationProviderClient
    private var locationCallback: LocationCallback? = null
    private var sensorManager: SensorManager? = null
    private var wakeLock: PowerManager.WakeLock? = null

    private val gravity = FloatArray(3)
    private var warmupSamples = 0
    private var lastLocationReceivedMs: Long = 0L
    private val watchdogHandler = Handler(Looper.getMainLooper())
    private var watchdogRunning = false

    private val watchdogRunnable = object : Runnable {
        override fun run() {
            if (!watchdogRunning || !TrackerEngine.isActive(applicationContext)) return
            val elapsed = System.currentTimeMillis() - lastLocationReceivedMs
            // If no stream callback arrived for >= 15s (e.g. screen locked in pocket), request a single fix
            if (elapsed >= 15_000L) {
                requestSingleFreshFix()
            }
            watchdogHandler.postDelayed(this, 15_000L)
        }
    }

    override fun onCreate() {
        super.onCreate()
        fusedClient = LocationServices.getFusedLocationProviderClient(this)
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP || !TrackerEngine.isActive(applicationContext)) {
            stopTrackingCleanly()
            return START_NOT_STICKY
        }

        startAsForeground()
        startHardwareSensors()
        startLocationUpdates()
        startWatchdog()
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onTaskRemoved(rootIntent: Intent?) {
        super.onTaskRemoved(rootIntent)
        // If shift is still active when user swipes app from Recents, ensure service keeps running / restarts
        if (TrackerEngine.isActive(applicationContext)) {
            try {
                val restartIntent = Intent(applicationContext, ServiceRestartReceiver::class.java)
                val pi = PendingIntent.getBroadcast(
                    applicationContext,
                    7702,
                    restartIntent,
                    PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE
                )
                val am = getSystemService(Context.ALARM_SERVICE) as AlarmManager
                am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + 1200L, pi)
            } catch (e: Exception) {
                Log.w(TAG, "onTaskRemoved restart schedule failed: ${e.message}")
            }
        }
    }

    override fun onDestroy() {
        cleanupListeners()
        super.onDestroy()
    }

    private fun startAsForeground() {
        val launchIntent = packageManager.getLaunchIntentForPackage(packageName)
        val pendingIntent = if (launchIntent != null) {
            PendingIntent.getActivity(
                this,
                0,
                launchIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
        } else null

        val notification: Notification = NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Fuel Expense Autopilot Active")
            .setContentText("Recording active trip route in background.")
            .setSmallIcon(R.mipmap.ic_launcher)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .apply {
                if (pendingIntent != null) setContentIntent(pendingIntent)
            }
            .build()

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
                )
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
        } catch (e: SecurityException) {
            Log.e(TAG, "Missing location permission for foreground service: ${e.message}")
        }

        // Acquire lightweight partial wake lock with safety timeout (renewed naturally by service)
        try {
            if (wakeLock == null) {
                val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "FuelApp::TrackingWakeLock").apply {
                    setReferenceCounted(false)
                    acquire(16 * 60 * 60 * 1000L) // Max 16h shift
                }
            }
        } catch (_: Exception) {}
    }

    private fun startHardwareSensors() {
        if (TrackerEngine.isMotionListening) return
        val sm = applicationContext.getSystemService(Context.SENSOR_SERVICE) as? SensorManager ?: return
        sensorManager = sm
        warmupSamples = 0
        gravity[0] = 0f; gravity[1] = 0f; gravity[2] = 0f

        sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)?.let {
            sm.registerListener(this, it, SensorManager.SENSOR_DELAY_NORMAL)
            TrackerEngine.isMotionListening = true
        }
        sm.getDefaultSensor(Sensor.TYPE_STEP_DETECTOR)?.let {
            sm.registerListener(this, it, SensorManager.SENSOR_DELAY_NORMAL)
        }
    }

    private fun startLocationUpdates() {
        if (locationCallback != null) return

        val hasFine = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val hasCoarse = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        if (!hasFine && !hasCoarse) {
            Log.w(TAG, "Cannot start location updates without location permission")
            return
        }

        val request = LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 6000L)
            .setMinUpdateIntervalMillis(4000L)
            .setMinUpdateDistanceMeters(8f)
            .setWaitForAccurateLocation(false)
            .build()

        locationCallback = object : LocationCallback() {
            override fun onLocationResult(result: LocationResult) {
                for (loc in result.locations) {
                    lastLocationReceivedMs = System.currentTimeMillis()
                    val added = TrackerEngine.onNewLocation(applicationContext, loc)
                    if (added) {
                        val b = Intent(ACTION_WAYPOINT_ADDED).setPackage(packageName)
                        sendBroadcast(b)
                    }
                }
            }
        }

        try {
            fusedClient.requestLocationUpdates(request, locationCallback!!, Looper.getMainLooper())
            lastLocationReceivedMs = System.currentTimeMillis()
        } catch (se: SecurityException) {
            Log.e(TAG, "requestLocationUpdates security error: ${se.message}")
        }
    }

    private fun requestSingleFreshFix() {
        val hasFine = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val hasCoarse = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        if (!hasFine && !hasCoarse) return

        try {
            val cts = CancellationTokenSource()
            fusedClient.getCurrentLocation(Priority.PRIORITY_HIGH_ACCURACY, cts.token)
                .addOnSuccessListener { loc ->
                    if (loc != null) {
                        lastLocationReceivedMs = System.currentTimeMillis()
                        if (TrackerEngine.onNewLocation(applicationContext, loc)) {
                            sendBroadcast(Intent(ACTION_WAYPOINT_ADDED).setPackage(packageName))
                        }
                    }
                }
        } catch (_: Exception) {}
    }

    private fun startWatchdog() {
        if (watchdogRunning) return
        watchdogRunning = true
        watchdogHandler.postDelayed(watchdogRunnable, 15_000L)
    }

    private fun cleanupListeners() {
        watchdogRunning = false
        watchdogHandler.removeCallbacks(watchdogRunnable)
        locationCallback?.let {
            try {
                fusedClient.removeLocationUpdates(it)
            } catch (_: Exception) {}
            locationCallback = null
        }
        try {
            sensorManager?.unregisterListener(this)
        } catch (_: Exception) {}
        TrackerEngine.isMotionListening = false
        try {
            if (wakeLock?.isHeld == true) {
                wakeLock?.release()
            }
            wakeLock = null
        } catch (_: Exception) {}
    }

    private fun stopTrackingCleanly() {
        cleanupListeners()
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE)
            } else {
                @Suppress("DEPRECATION")
                stopForeground(true)
            }
        } catch (_: Exception) {}
        stopSelf()
    }

    override fun onSensorChanged(event: SensorEvent?) {
        if (event == null) return
        val now = System.currentTimeMillis()
        if (event.sensor.type == Sensor.TYPE_STEP_DETECTOR) {
            TrackerEngine.recordStepEvent(now)
            return
        }
        if (event.sensor.type == Sensor.TYPE_ACCELEROMETER) {
            val alpha = 0.8f
            if (warmupSamples == 0) {
                gravity[0] = event.values[0]
                gravity[1] = event.values[1]
                gravity[2] = event.values[2]
            } else {
                gravity[0] = alpha * gravity[0] + (1f - alpha) * event.values[0]
                gravity[1] = alpha * gravity[1] + (1f - alpha) * event.values[1]
                gravity[2] = alpha * gravity[2] + (1f - alpha) * event.values[2]
            }
            warmupSamples++
            if (warmupSamples <= 6) return

            val lx = event.values[0] - gravity[0]
            val ly = event.values[1] - gravity[1]
            val lz = event.values[2] - gravity[2]
            val linearMag = sqrt((lx * lx + ly * ly + lz * lz).toDouble())
            TrackerEngine.recordAccelSpike(now, linearMag)
        }
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Trip GPS Tracking",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Records your trip route while shift is active"
            }
            val nm = getSystemService(NotificationManager::class.java)
            nm?.createNotificationChannel(channel)
        }
    }
}
