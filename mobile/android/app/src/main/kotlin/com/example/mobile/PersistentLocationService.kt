package com.example.mobile

import android.Manifest
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.hardware.TriggerEvent
import android.hardware.TriggerEventListener
import android.location.LocationManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.google.android.gms.location.FusedLocationProviderClient
import com.google.android.gms.location.Geofence
import com.google.android.gms.location.GeofencingClient
import com.google.android.gms.location.GeofencingRequest
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.CancellationTokenSource
import kotlin.math.sqrt

/**
 * Sticky foreground Android service (~5 MB RAM) that survives UI dismissal / recents swipe,
 * monitors network connectivity for offline alerts, and notifies both the Agent & Admin Panel
 * if the agent goes offline or closes the app mid-shift.
 */
class PersistentLocationService : Service(), SensorEventListener {
    companion object {
        const val TAG = "PersistentLocationSvc"
        const val CHANNEL_ID = "fuel_expense_tracking_channel"
        const val ALERTS_CHANNEL_ID = "fuel_expense_alerts_channel"
        const val NOTIFICATION_ID = 7701
        const val OFFLINE_NOTIFICATION_ID = 7703
        const val APP_CLOSED_NOTIFICATION_ID = 7704
        const val BLOCKED_NOTIFICATION_ID = 7705
        const val GPS_DISABLED_NOTIFICATION_ID = 7706
        const val ACTION_START = "com.dhanpurna.fuelapp.ACTION_START_TRACKING"
        const val ACTION_STOP = "com.dhanpurna.fuelapp.ACTION_STOP_TRACKING"
        const val ACTION_REFRESH_PROFILE = "com.dhanpurna.fuelapp.ACTION_REFRESH_PROFILE"
        const val ACTION_WAKE_MOTION = "com.dhanpurna.fuelapp.ACTION_WAKE_MOTION"
        const val ACTION_WAYPOINT_ADDED = "com.dhanpurna.fuelapp.WAYPOINT_ADDED"
        const val ACTION_NETWORK_STATUS = "com.dhanpurna.fuelapp.NETWORK_STATUS"
        private const val GEOFENCE_REQ_ID = "fuel_stationary_exit_geofence"
        private const val GEOFENCE_RADIUS_METERS = 45f
        private const val GEOFENCE_PI_REQ_CODE = 7709

        @Volatile
        var isServiceRunning: Boolean = false

        fun showTrackingBlockedNotification(context: Context) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    val granted = ContextCompat.checkSelfPermission(
                        context,
                        Manifest.permission.POST_NOTIFICATIONS
                    ) == PackageManager.PERMISSION_GRANTED
                    if (!granted) return
                }
                val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    val alertsChannel = NotificationChannel(
                        ALERTS_CHANNEL_ID,
                        "Offline & App Closure Alerts",
                        NotificationManager.IMPORTANCE_HIGH
                    ).apply {
                        description = "Alerts if internet goes offline or the app closes mid-shift"
                    }
                    nm.createNotificationChannel(alertsChannel)
                }
                val launchIntent = context.packageManager.getLaunchIntentForPackage(context.packageName)
                val pi = launchIntent?.let {
                    PendingIntent.getActivity(
                        context,
                        7705,
                        it,
                        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                    )
                }
                val body = "Phone restricted background GPS after closing app. Tap to reopen Fuel App immediately so your route records accurately."
                val notif = NotificationCompat.Builder(context, ALERTS_CHANNEL_ID)
                    .setContentTitle("GPS Paused — Tap to Reopen Fuel App")
                    .setContentText(body)
                    .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                    .setSmallIcon(R.mipmap.ic_launcher)
                    .setPriority(NotificationCompat.PRIORITY_HIGH)
                    .setAutoCancel(true)
                    .apply {
                        if (pi != null) setContentIntent(pi)
                    }
                    .build()
                nm.notify(BLOCKED_NOTIFICATION_ID, notif)
            } catch (_: Exception) {}
        }
    }

    private lateinit var fusedClient: FusedLocationProviderClient
    private lateinit var geofencingClient: GeofencingClient
    private var locationCallback: LocationCallback? = null
    private var sensorManager: SensorManager? = null
    private var sigMotionSensor: Sensor? = null
    private var sigMotionArmed: Boolean = false
    private var geofenceArmed: Boolean = false
    private var isStationaryLowPowerGps: Boolean = false
    private var isHighSpeedMode: Boolean = false
    private var appliedForegroundState: Boolean? = null
    private var appliedLowPowerState: Boolean? = null
    private var appliedHighSpeedState: Boolean? = null

    private var connectivityManager: ConnectivityManager? = null
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private var gpsProviderReceiver: BroadcastReceiver? = null
    private var isGpsProviderDisabled = false
    private var isCurrentlyOffline = false
    private var serviceStartedMs: Long = 0L
    private var lastWakeMs: Long = 0L
    private var lastConfirmedWaypointMs: Long = 0L
    private var lastSyncOrHeartbeatMs: Long = 0L
    private var lastRouteSyncMs: Long = 0L

    private val gravity = FloatArray(3)
    private var warmupSamples = 0
    private val watchdogHandler = Handler(Looper.getMainLooper())
    private var watchdogRunning = false

    private val sigMotionListener = object : TriggerEventListener() {
        override fun onTrigger(event: TriggerEvent?) {
            sigMotionArmed = false
            if (!TrackerEngine.isActive(applicationContext)) return
            Log.i(TAG, "Hardware SignificantMotion fired — waking active GPS")
            wakeFromStationarySleep(requestImmediateFix = true)
        }
    }

    private val offlineCheckRunnable = Runnable {
        if (!TrackerEngine.isActive(applicationContext)) return@Runnable
        val online = isNetworkAvailable(applicationContext)
        if (!online && !isCurrentlyOffline) {
            isCurrentlyOffline = true
            showAlertNotification(
                id = OFFLINE_NOTIFICATION_ID,
                title = "You Are Offline — Tracking Active",
                body = "Internet lost. Your route continues recording locally and will sync once online."
            )
            TrackerEngine.queueAlert(applicationContext, "agent_offline")
            sendNetworkBroadcast(false)
        }
    }

    private val watchdogRunnable = object : Runnable {
        override fun run() {
            if (!watchdogRunning || !TrackerEngine.isActive(applicationContext)) return
            val now = System.currentTimeMillis()

            // Enter zero-drain stationary deep sleep when motionless & no confirmed waypoint >= 75s
            val lastMotionRef = maxOf(TrackerEngine.lastConfirmedMotionMs, lastWakeMs, serviceStartedMs)
            val lastWpRef = maxOf(TrackerEngine.lastWaypointAddedMs, lastWakeMs, serviceStartedMs)
            val secSinceMotion = (now - lastMotionRef) / 1000L
            val secSinceWp = (now - lastWpRef) / 1000L

            if (!isStationaryLowPowerGps && secSinceMotion >= 75L && secSinceWp >= 75L) {
                enterStationarySleep()
            }

            // Send single combined sync-or-heartbeat (every 4m when sleeping, 2m when active)
            val syncIntervalMs = if (isStationaryLowPowerGps) 240_000L else 120_000L
            if (now - lastSyncOrHeartbeatMs >= syncIntervalMs && isNetworkAvailable(applicationContext)) {
                lastSyncOrHeartbeatMs = now
                if (TrackerEngine.hasUnsyncedWaypoints(applicationContext)) {
                    lastRouteSyncMs = now
                    TrackerEngine.syncActiveRouteToServerAsync(applicationContext)
                } else {
                    TrackerEngine.sendHeartbeatAsync(applicationContext)
                }
            }
            val nextTickMs = if (isStationaryLowPowerGps) 240_000L else 60_000L
            checkGpsProviderState()
            watchdogHandler.postDelayed(this, nextTickMs)
        }
    }

    private fun isSystemGpsEnabled(): Boolean {
        return try {
            val lm = getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return false
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                lm.isLocationEnabled
            } else {
                lm.isProviderEnabled(LocationManager.GPS_PROVIDER) ||
                    lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)
            }
        } catch (_: Exception) {
            true
        }
    }

    private fun checkGpsProviderState() {
        if (!TrackerEngine.isActive(applicationContext)) return
        val enabled = isSystemGpsEnabled()
        if (!enabled && !isGpsProviderDisabled) {
            isGpsProviderDisabled = true
            showGpsDisabledAlarmNotification()
            TrackerEngine.queueAlertThrottled(
                applicationContext,
                "agent_offline",
                "Surveyor turned OFF phone GPS Location during active shift!"
            )
            TrackerEngine.flushPendingAlertsAsync(applicationContext)
        } else if (enabled && isGpsProviderDisabled) {
            isGpsProviderDisabled = false
            cancelNotification(GPS_DISABLED_NOTIFICATION_ID)
            TrackerEngine.queueAlertThrottled(
                applicationContext,
                "agent_online",
                "Surveyor re-enabled phone GPS Location."
            )
            TrackerEngine.flushPendingAlertsAsync(applicationContext)
            requestSingleFreshFix(confirmSingleMacro = true)
        }
    }

    private fun startGpsProviderMonitor() {
        if (gpsProviderReceiver != null) return
        val rx = object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                checkGpsProviderState()
            }
        }
        gpsProviderReceiver = rx
        val filter = IntentFilter(LocationManager.PROVIDERS_CHANGED_ACTION)
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(rx, filter, Context.RECEIVER_NOT_EXPORTED)
            } else {
                registerReceiver(rx, filter)
            }
        } catch (_: Exception) {}
        checkGpsProviderState()
    }

    private fun showGpsDisabledAlarmNotification() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                val granted = ContextCompat.checkSelfPermission(
                    this,
                    Manifest.permission.POST_NOTIFICATIONS
                ) == PackageManager.PERMISSION_GRANTED
                if (!granted) return
            }
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            val settingsIntent = Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)
            val pi = PendingIntent.getActivity(
                this,
                7706,
                settingsIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val body = "GPS Location was turned OFF mid-shift. Tap immediately to turn Location ON; Admin has been notified."
            val notif = NotificationCompat.Builder(this, ALERTS_CHANNEL_ID)
                .setContentTitle("GPS Required Until Shift Ends")
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setSmallIcon(R.mipmap.ic_launcher)
                .setOngoing(true)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setContentIntent(pi)
                .build()
            nm.notify(GPS_DISABLED_NOTIFICATION_ID, notif)
        } catch (_: Exception) {}
    }

    override fun onCreate() {
        super.onCreate()
        fusedClient = LocationServices.getFusedLocationProviderClient(this)
        geofencingClient = LocationServices.getGeofencingClient(this)
        sensorManager = applicationContext.getSystemService(Context.SENSOR_SERVICE) as? SensorManager
        sigMotionSensor = sensorManager?.getDefaultSensor(Sensor.TYPE_SIGNIFICANT_MOTION)
        createNotificationChannels()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP || !TrackerEngine.isActive(applicationContext)) {
            stopTrackingCleanly()
            return START_NOT_STICKY
        }

        if (isServiceRunning && intent?.action == ACTION_REFRESH_PROFILE) {
            if (!isStationaryLowPowerGps) {
                applyLocationRequest(lowPower = false)
            }
            return START_STICKY
        }

        if (isServiceRunning && intent?.action == ACTION_WAKE_MOTION) {
            wakeFromStationarySleep(requestImmediateFix = true)
            return START_STICKY
        }

        isServiceRunning = true
        val now = System.currentTimeMillis()
        if (serviceStartedMs == 0L) serviceStartedMs = now
        lastWakeMs = now
        lastConfirmedWaypointMs = now
        cancelNotification(BLOCKED_NOTIFICATION_ID)
        startAsForeground()
        startHardwareSensors()
        startLocationUpdates()
        startNetworkMonitor()
        startGpsProviderMonitor()
        startWatchdog()
        TrackingWatchdogJobService.ensurePeriodicWatchdog(applicationContext)
        requestSingleFreshFix(confirmSingleMacro = true)
        if (lastSyncOrHeartbeatMs == 0L && isNetworkAvailable(applicationContext)) {
            lastSyncOrHeartbeatMs = now
            TrackerEngine.sendHeartbeatAsync(applicationContext)
        }
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onTaskRemoved(rootIntent: Intent?) {
        super.onTaskRemoved(rootIntent)
        if (TrackerEngine.isActive(applicationContext)) {
            // 1. Notify Agent immediately in Android notification tray
            showAlertNotification(
                id = APP_CLOSED_NOTIFICATION_ID,
                title = "Fuel App Closed — Keep Background GPS On",
                body = "Your shift is active. Do not force-stop the app; tap anytime to return."
            )
            // 2. Notify Admin Panel (queued automatically if agent is also offline)
            TrackerEngine.queueAlert(applicationContext, "app_closed")
            TrackerEngine.flushPendingAlertsAsync(applicationContext)

            // 3. Schedule Doze-exempt alarm restart + JobScheduler safety recovery
            try {
                val restartIntent = Intent(applicationContext, ServiceRestartReceiver::class.java)
                val pi = PendingIntent.getBroadcast(
                    applicationContext,
                    7702,
                    restartIntent,
                    PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_IMMUTABLE
                )
                val am = getSystemService(Context.ALARM_SERVICE) as AlarmManager
                val triggerAt = SystemClock.elapsedRealtime() + 1200L
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi)
                } else {
                    am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi)
                }
            } catch (e: Exception) {
                Log.w(TAG, "onTaskRemoved restart schedule failed: ${e.message}")
            }
            TrackingWatchdogJobService.scheduleImmediateRecovery(applicationContext)
        }
    }

    override fun onDestroy() {
        isServiceRunning = false
        cleanupListeners()
        super.onDestroy()
    }

    private fun startAsForeground() {
        val pendingIntent = buildLaunchPendingIntent()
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
        } catch (e: Exception) {
            Log.e(TAG, "Foreground service start restriction: ${e.message}")
            showTrackingBlockedNotification(applicationContext)
            TrackerEngine.queueAlertThrottled(
                applicationContext,
                "app_closed",
                "Phone restricted background GPS (${e.javaClass.simpleName}). Agent notified to reopen app."
            )
        }
    }

    private fun buildLaunchPendingIntent(): PendingIntent? {
        val launchIntent = packageManager.getLaunchIntentForPackage(packageName) ?: return null
        return PendingIntent.getActivity(
            this,
            0,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun showAlertNotification(id: Int, title: String, body: String) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                val granted = ContextCompat.checkSelfPermission(
                    this,
                    Manifest.permission.POST_NOTIFICATIONS
                ) == PackageManager.PERMISSION_GRANTED
                if (!granted) return
            }
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            val notif = NotificationCompat.Builder(this, ALERTS_CHANNEL_ID)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setSmallIcon(R.mipmap.ic_launcher)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .apply {
                    buildLaunchPendingIntent()?.let { setContentIntent(it) }
                }
                .build()
            nm.notify(id, notif)
        } catch (e: Exception) {
            Log.w(TAG, "Failed to post alert notification: ${e.message}")
        }
    }

    private fun cancelNotification(id: Int) {
        try {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            nm?.cancel(id)
        } catch (_: Exception) {}
    }

    private fun startNetworkMonitor() {
        if (networkCallback != null) return
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        connectivityManager = cm

        isCurrentlyOffline = !isNetworkAvailable(applicationContext)
        if (isCurrentlyOffline && TrackerEngine.isActive(applicationContext)) {
            TrackerEngine.queueAlert(applicationContext, "agent_offline")
            showAlertNotification(
                id = OFFLINE_NOTIFICATION_ID,
                title = "You Are Offline — Tracking Active",
                body = "Internet connection is off. Your route continues recording locally."
            )
        }

        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                watchdogHandler.removeCallbacks(offlineCheckRunnable)
                if (isCurrentlyOffline && TrackerEngine.isActive(applicationContext)) {
                    isCurrentlyOffline = false
                    cancelNotification(OFFLINE_NOTIFICATION_ID)
                    TrackerEngine.queueAlert(applicationContext, "agent_online")
                    TrackerEngine.flushPendingAlertsAsync(applicationContext)
                    sendNetworkBroadcast(true)
                } else {
                    TrackerEngine.flushPendingAlertsAsync(applicationContext)
                }
            }

            override fun onLost(network: Network) {
                watchdogHandler.removeCallbacks(offlineCheckRunnable)
                // Debounce 3.5s so Wi-Fi -> 4G switching doesn't false-trigger offline
                watchdogHandler.postDelayed(offlineCheckRunnable, 3500L)
            }
        }
        networkCallback = callback
        try {
            cm.registerDefaultNetworkCallback(callback)
        } catch (e: Exception) {
            Log.w(TAG, "registerDefaultNetworkCallback failed: ${e.message}")
        }
    }

    private fun sendNetworkBroadcast(isOnline: Boolean) {
        val intent = Intent(ACTION_NETWORK_STATUS)
            .setPackage(packageName)
            .putExtra("isOnline", isOnline)
        sendBroadcast(intent)
    }

    private fun isNetworkAvailable(context: Context): Boolean {
        return try {
            val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return true
            val net = cm.activeNetwork ?: return false
            val caps = cm.getNetworkCapabilities(net) ?: return false
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
                caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
        } catch (_: Exception) {
            true
        }
    }

    private fun startHardwareSensors() {
        if (TrackerEngine.isMotionListening) return
        val sm = sensorManager ?: (applicationContext.getSystemService(Context.SENSOR_SERVICE) as? SensorManager)?.also { sensorManager = it }
        if (sm == null) return
        warmupSamples = 0
        gravity[0] = 0f; gravity[1] = 0f; gravity[2] = 0f

        // 2 Hz hardware-batched sampling (3s FIFO latency) cuts sensor CPU wakeups by ~90%
        sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)?.let {
            sm.registerListener(this, it, 500_000, 3_000_000)
            TrackerEngine.isMotionListening = true
        }
        sm.getDefaultSensor(Sensor.TYPE_STEP_DETECTOR)?.let {
            sm.registerListener(this, it, SensorManager.SENSOR_DELAY_NORMAL, 2_000_000)
        }
    }

    private fun stopContinuousMotionSensors() {
        try {
            sensorManager?.unregisterListener(this)
        } catch (_: Exception) {}
        TrackerEngine.isMotionListening = false
    }

    private fun buildGeofencePendingIntent(): PendingIntent {
        val intent = Intent(applicationContext, ServiceRestartReceiver::class.java).apply {
            action = ACTION_WAKE_MOTION
        }
        val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
        } else {
            PendingIntent.FLAG_UPDATE_CURRENT
        }
        return PendingIntent.getBroadcast(applicationContext, GEOFENCE_PI_REQ_CODE, intent, flags)
    }

    private fun armExitGeofence() {
        val hasFine = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        if (!hasFine) return
        val coord = TrackerEngine.getLastConfirmedCoord(applicationContext) ?: return
        try {
            val geofence = Geofence.Builder()
                .setRequestId(GEOFENCE_REQ_ID)
                .setCircularRegion(coord.first, coord.second, GEOFENCE_RADIUS_METERS)
                .setExpirationDuration(Geofence.NEVER_EXPIRE)
                .setNotificationResponsiveness(5_000)
                .setTransitionTypes(Geofence.GEOFENCE_TRANSITION_EXIT)
                .build()
            val req = GeofencingRequest.Builder()
                .setInitialTrigger(0)
                .addGeofence(geofence)
                .build()
            geofencingClient.addGeofences(req, buildGeofencePendingIntent())
                .addOnSuccessListener {
                    geofenceArmed = true
                    Log.i(TAG, "Armed 45m exit geofence at ${coord.first}, ${coord.second}")
                }
                .addOnFailureListener {
                    geofenceArmed = false
                }
        } catch (e: Exception) {
            geofenceArmed = false
            Log.w(TAG, "armExitGeofence skipped: ${e.message}")
        }
    }

    private fun disarmExitGeofence() {
        if (!geofenceArmed) return
        geofenceArmed = false
        try {
            geofencingClient.removeGeofences(listOf(GEOFENCE_REQ_ID))
        } catch (_: Exception) {}
    }

    private fun enterStationarySleep() {
        if (isStationaryLowPowerGps) return

        // Prefer hardware-offloaded Significant Motion trigger so continuous accelerometer FIFO sleeps during 1-7h stops
        val sig = sigMotionSensor
        val sm = sensorManager
        if (sig != null && sm != null && !sigMotionArmed) {
            try {
                sigMotionArmed = sm.requestTriggerSensor(sigMotionListener, sig)
            } catch (_: Exception) {
                sigMotionArmed = false
            }
        }
        if (sigMotionArmed) {
            stopContinuousMotionSensors()
        }

        armExitGeofence()
        applyLocationRequest(lowPower = true)
        // Reschedule watchdog to slower 4-min tick during stationary sleep
        watchdogHandler.removeCallbacks(watchdogRunnable)
        if (watchdogRunning) {
            watchdogHandler.postDelayed(watchdogRunnable, 240_000L)
        }
    }

    private fun wakeFromStationarySleep(requestImmediateFix: Boolean) {
        val now = System.currentTimeMillis()
        lastWakeMs = now
        lastConfirmedWaypointMs = now
        TrackerEngine.markMotionWoke(now)

        if (sigMotionArmed) {
            sigMotionArmed = false
            sigMotionSensor?.let { s ->
                try {
                    sensorManager?.cancelTriggerSensor(sigMotionListener, s)
                } catch (_: Exception) {}
            }
        }
        disarmExitGeofence()
        startHardwareSensors()

        if (isStationaryLowPowerGps) {
            applyLocationRequest(lowPower = false)
            watchdogHandler.removeCallbacks(watchdogRunnable)
            if (watchdogRunning) {
                watchdogHandler.postDelayed(watchdogRunnable, 60_000L)
            }
        }
        if (requestImmediateFix) {
            requestSingleFreshFix(confirmSingleMacro = true)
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

        locationCallback = object : LocationCallback() {
            override fun onLocationResult(result: LocationResult) {
                var anyAdded = false
                for (loc in result.locations) {
                    val speed = if (loc.hasSpeed()) loc.speed else 0f
                    if (isStationaryLowPowerGps) {
                        val lastCoord = TrackerEngine.getLastConfirmedCoord(applicationContext)
                        val movedFar = lastCoord != null &&
                            TrackerEngine.distanceMeters(lastCoord.first, lastCoord.second, loc.latitude, loc.longitude) >= 40.0
                        if ((speed >= 1.5f && loc.accuracy <= 60f) || (movedFar && loc.accuracy <= 65f)) {
                            wakeFromStationarySleep(requestImmediateFix = true)
                        }
                    }
                    val added = TrackerEngine.onNewLocation(applicationContext, loc)
                    if (added) {
                        anyAdded = true
                        lastConfirmedWaypointMs = System.currentTimeMillis()
                        if (isStationaryLowPowerGps) {
                            wakeFromStationarySleep(requestImmediateFix = false)
                        } else {
                            // Adaptive highway vs city distance filter
                            if (!isHighSpeedMode && speed >= 9.0f) {
                                isHighSpeedMode = true
                                applyLocationRequest(lowPower = false)
                            } else if (isHighSpeedMode && speed > 0f && speed < 6.0f) {
                                isHighSpeedMode = false
                                applyLocationRequest(lowPower = false)
                            }
                        }
                    }
                }
                if (anyAdded) {
                    sendBroadcast(Intent(ACTION_WAYPOINT_ADDED).setPackage(packageName))
                    val now = System.currentTimeMillis()
                    if (now - lastRouteSyncMs >= 90_000L && isNetworkAvailable(applicationContext)) {
                        lastRouteSyncMs = now
                        lastSyncOrHeartbeatMs = now
                        TrackerEngine.syncActiveRouteToServerAsync(applicationContext)
                    }
                }
            }
        }

        applyLocationRequest(lowPower = false)
        lastConfirmedWaypointMs = System.currentTimeMillis()
    }

    private fun applyLocationRequest(lowPower: Boolean) {
        val cb = locationCallback ?: return
        val hasFine = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val hasCoarse = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        if (!hasFine && !hasCoarse) return

        val fg = TrackerEngine.isUiForeground
        val highSpeed = if (lowPower) false else isHighSpeedMode
        if (appliedLowPowerState == lowPower && appliedForegroundState == fg && appliedHighSpeedState == highSpeed) {
            return
        }

        isStationaryLowPowerGps = lowPower
        appliedLowPowerState = lowPower
        appliedForegroundState = fg
        appliedHighSpeedState = highSpeed

        val request = if (lowPower) {
            // Balanced low-power (~45s / 25m cell+WiFi) wakes HIGH_ACCURACY within ~40m of departure
            // even on phones whose hardware geofence or Significant Motion triggers late.
            LocationRequest.Builder(Priority.PRIORITY_BALANCED_POWER_ACCURACY, 45_000L)
                .setMinUpdateIntervalMillis(30_000L)
                .setMinUpdateDistanceMeters(25f)
                .setMaxUpdateDelayMillis(90_000L)
                .setWaitForAccurateLocation(false)
                .build()
        } else {
            // Crisp turn-accurate tracking (~12s background batch, ~6s foreground) preserves narrow sub-bylanes
            // while zero-drain sleep still handles 1-7h stationary office stops.
            val minDistMeters = if (highSpeed) 15f else 8f
            val intervalMs = if (highSpeed) 8_000L else 5_000L
            val maxDelayMs = if (fg) 6_000L else 12_000L
            LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, intervalMs)
                .setMinUpdateIntervalMillis(4_000L)
                .setMinUpdateDistanceMeters(minDistMeters)
                .setMaxUpdateDelayMillis(maxDelayMs)
                .setWaitForAccurateLocation(false)
                .build()
        }

        try {
            fusedClient.removeLocationUpdates(cb)
            fusedClient.requestLocationUpdates(request, cb, Looper.getMainLooper())
        } catch (se: SecurityException) {
            Log.e(TAG, "applyLocationRequest security error: ${se.message}")
        }
    }

    private fun requestSingleFreshFix(confirmSingleMacro: Boolean = false) {
        val hasFine = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val hasCoarse = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        if (!hasFine && !hasCoarse) return

        try {
            val cts = CancellationTokenSource()
            fusedClient.getCurrentLocation(Priority.PRIORITY_HIGH_ACCURACY, cts.token)
                .addOnSuccessListener { loc ->
                    if (loc != null) {
                        if (TrackerEngine.onNewLocation(applicationContext, loc, confirmSingleMacroFix = confirmSingleMacro)) {
                            lastConfirmedWaypointMs = System.currentTimeMillis()
                            sendBroadcast(Intent(ACTION_WAYPOINT_ADDED).setPackage(packageName))
                            val now = System.currentTimeMillis()
                            if (now - lastRouteSyncMs >= 45_000L && isNetworkAvailable(applicationContext)) {
                                lastRouteSyncMs = now
                                lastSyncOrHeartbeatMs = now
                                TrackerEngine.syncActiveRouteToServerAsync(applicationContext)
                            }
                        }
                    }
                }
        } catch (_: Exception) {}
    }

    private fun startWatchdog() {
        if (watchdogRunning) return
        watchdogRunning = true
        watchdogHandler.postDelayed(watchdogRunnable, 60_000L)
    }

    private fun cleanupListeners() {
        watchdogRunning = false
        watchdogHandler.removeCallbacks(watchdogRunnable)
        watchdogHandler.removeCallbacks(offlineCheckRunnable)
        isStationaryLowPowerGps = false
        isHighSpeedMode = false
        appliedForegroundState = null
        appliedLowPowerState = null
        appliedHighSpeedState = null
        if (sigMotionArmed) {
            sigMotionArmed = false
            sigMotionSensor?.let { s ->
                try {
                    sensorManager?.cancelTriggerSensor(sigMotionListener, s)
                } catch (_: Exception) {}
            }
        }
        disarmExitGeofence()
        gpsProviderReceiver?.let {
            try {
                unregisterReceiver(it)
            } catch (_: Exception) {}
            gpsProviderReceiver = null
        }
        networkCallback?.let {
            try {
                connectivityManager?.unregisterNetworkCallback(it)
            } catch (_: Exception) {}
            networkCallback = null
        }
        locationCallback?.let {
            try {
                fusedClient.removeLocationUpdates(it)
            } catch (_: Exception) {}
            locationCallback = null
        }
        stopContinuousMotionSensors()
    }

    private fun stopTrackingCleanly() {
        isServiceRunning = false
        cleanupListeners()
        TrackingWatchdogJobService.cancelAll(applicationContext)
        cancelNotification(OFFLINE_NOTIFICATION_ID)
        cancelNotification(APP_CLOSED_NOTIFICATION_ID)
        cancelNotification(BLOCKED_NOTIFICATION_ID)
        cancelNotification(GPS_DISABLED_NOTIFICATION_ID)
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
            val recentSteps = TrackerEngine.recordStepEvent(now)
            if (isStationaryLowPowerGps && recentSteps >= 4) {
                wakeFromStationarySleep(requestImmediateFix = false)
            }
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
            if (warmupSamples <= 4) return

            val lx = event.values[0] - gravity[0]
            val ly = event.values[1] - gravity[1]
            val lz = event.values[2] - gravity[2]
            val linearMag = sqrt((lx * lx + ly * ly + lz * lz).toDouble())
            if (TrackerEngine.recordAccelSpike(now, linearMag) && isStationaryLowPowerGps) {
                wakeFromStationarySleep(requestImmediateFix = false)
            }
        }
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}

    private fun createNotificationChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java) ?: return
            val trackingChannel = NotificationChannel(
                CHANNEL_ID,
                "Trip GPS Tracking",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Records your trip route while shift is active"
            }
            nm.createNotificationChannel(trackingChannel)

            val alertsChannel = NotificationChannel(
                ALERTS_CHANNEL_ID,
                "Offline & App Closure Alerts",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Alerts if internet goes offline or the app closes mid-shift"
            }
            nm.createNotificationChannel(alertsChannel)
        }
    }
}
