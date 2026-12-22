package com.example.mobile

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.IntentSender
import android.content.pm.PackageInfo
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import androidx.core.content.ContextCompat
import com.google.android.gms.common.api.ResolvableApiException
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.LocationSettingsRequest
import com.google.android.gms.location.Priority
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    private val CHANNEL = "com.dhanpurna.fuelapp/system"
    private val EVENT_CHANNEL = "com.dhanpurna.fuelapp/location_events"
    private val REQUEST_CHECK_SETTINGS = 1001
    private var pendingGpsResult: MethodChannel.Result? = null

    private var waypointSink: EventChannel.EventSink? = null
    private var waypointReceiver: BroadcastReceiver? = null

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)

        EventChannel(flutterEngine.dartExecutor.binaryMessenger, EVENT_CHANNEL).setStreamHandler(
            object : EventChannel.StreamHandler {
                override fun onListen(arguments: Any?, events: EventChannel.EventSink?) {
                    waypointSink = events
                    registerWaypointBroadcast()
                }

                override fun onCancel(arguments: Any?) {
                    unregisterWaypointBroadcast()
                    waypointSink = null
                }
            }
        )

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, CHANNEL).setMethodCallHandler { call, result ->
            when (call.method) {
                "ensureGpsEnabled" -> {
                    promptEnableGps(result)
                }
                "isNetworkAvailable" -> {
                    result.success(checkNetworkAvailable())
                }
                "startBackgroundService" -> {
                    val userId = call.argument<String>("userId")
                    val tripId = call.argument<String>("tripId")
                    TrackerEngine.setUserAndTrip(applicationContext, userId, tripId)
                    TrackerEngine.setActive(applicationContext, true)
                    val svcIntent = Intent(applicationContext, PersistentLocationService::class.java).apply {
                        action = PersistentLocationService.ACTION_START
                    }
                    try {
                        ContextCompat.startForegroundService(applicationContext, svcIntent)
                        result.success(true)
                    } catch (e: Exception) {
                        result.success(false)
                    }
                }
                "stopBackgroundService" -> {
                    TrackerEngine.setActive(applicationContext, false)
                    val svcIntent = Intent(applicationContext, PersistentLocationService::class.java).apply {
                        action = PersistentLocationService.ACTION_STOP
                    }
                    try {
                        startService(svcIntent)
                    } catch (_: Exception) {}
                    result.success(true)
                }
                "seedStartWaypoint" -> {
                    val lat = (call.argument<Number>("lat"))?.toDouble() ?: 0.0
                    val lng = (call.argument<Number>("lng"))?.toDouble() ?: 0.0
                    val acc = (call.argument<Number>("accuracy"))?.toDouble() ?: 0.0
                    val speed = (call.argument<Number>("speed"))?.toDouble() ?: 0.0
                    val timeMs = (call.argument<Number>("timestampMs"))?.toLong() ?: System.currentTimeMillis()
                    if (lat != 0.0 && lng != 0.0) {
                        TrackerEngine.seedWaypointIfEmpty(applicationContext, lat, lng, acc, speed, timeMs, "start")
                    }
                    result.success(true)
                }
                "getTrackedWaypoints" -> {
                    result.success(TrackerEngine.readTrackedWaypoints(applicationContext))
                }
                "clearTrackedWaypoints" -> {
                    TrackerEngine.clearTrack(applicationContext)
                    result.success(true)
                }
                "startMotionSensor" -> {
                    result.success(true)
                }
                "stopMotionSensor" -> {
                    result.success(true)
                }
                "getMotionState" -> {
                    result.success(TrackerEngine.getMotionStateMap())
                }
                "getAppVersion" -> {
                    try {
                        val pInfo: PackageInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                            packageManager.getPackageInfo(packageName, android.content.pm.PackageManager.PackageInfoFlags.of(0))
                        } else {
                            @Suppress("DEPRECATION")
                            packageManager.getPackageInfo(packageName, 0)
                        }
                        val vCode: Long = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                            pInfo.longVersionCode
                        } else {
                            @Suppress("DEPRECATION")
                            pInfo.versionCode.toLong()
                        }
                        result.success(
                            mapOf(
                                "versionName" to (pInfo.versionName ?: "1.0.0"),
                                "buildNumber" to vCode.toInt()
                            )
                        )
                    } catch (e: Exception) {
                        result.error("VERSION_ERROR", e.message, null)
                    }
                }
                "openUrl" -> {
                    val url = call.argument<String>("url")
                    if (url != null) {
                        try {
                            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
                            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                            startActivity(intent)
                            result.success(true)
                        } catch (e: Exception) {
                            result.success(false)
                        }
                    } else {
                        result.success(false)
                    }
                }
                else -> result.notImplemented()
            }
        }
    }

    private fun checkNetworkAvailable(): Boolean {
        return try {
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return true
            val net = cm.activeNetwork ?: return false
            val caps = cm.getNetworkCapabilities(net) ?: return false
            caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
                caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
        } catch (_: Exception) {
            true
        }
    }

    private fun registerWaypointBroadcast() {
        if (waypointReceiver != null) return
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) {
                if (intent?.action == PersistentLocationService.ACTION_NETWORK_STATUS) {
                    val online = intent.getBooleanExtra("isOnline", true)
                    waypointSink?.success(mapOf("type" to "network", "isOnline" to online))
                } else {
                    waypointSink?.success(mapOf("type" to "waypoint", "ts" to System.currentTimeMillis()))
                }
            }
        }
        waypointReceiver = receiver
        val filter = IntentFilter().apply {
            addAction(PersistentLocationService.ACTION_WAYPOINT_ADDED)
            addAction(PersistentLocationService.ACTION_NETWORK_STATUS)
        }
        ContextCompat.registerReceiver(this, receiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
    }

    private fun unregisterWaypointBroadcast() {
        waypointReceiver?.let {
            try {
                unregisterReceiver(it)
            } catch (_: Exception) {}
            waypointReceiver = null
        }
    }

    override fun onResume() {
        super.onResume()
        TrackerEngine.isUiForeground = true
        if (TrackerEngine.isActive(applicationContext)) {
            val svcIntent = Intent(applicationContext, PersistentLocationService::class.java).apply {
                action = if (PersistentLocationService.isServiceRunning) {
                    PersistentLocationService.ACTION_REFRESH_PROFILE
                } else {
                    PersistentLocationService.ACTION_START
                }
            }
            try {
                ContextCompat.startForegroundService(applicationContext, svcIntent)
            } catch (_: Exception) {}
        }
    }

    override fun onPause() {
        TrackerEngine.isUiForeground = false
        if (TrackerEngine.isActive(applicationContext) && PersistentLocationService.isServiceRunning) {
            val svcIntent = Intent(applicationContext, PersistentLocationService::class.java).apply {
                action = PersistentLocationService.ACTION_REFRESH_PROFILE
            }
            try {
                startService(svcIntent)
            } catch (_: Exception) {}
        }
        super.onPause()
    }

    override fun onDestroy() {
        unregisterWaypointBroadcast()
        super.onDestroy()
    }

    private fun promptEnableGps(result: MethodChannel.Result) {
        if (pendingGpsResult != null) {
            pendingGpsResult?.success(false)
            pendingGpsResult = null
        }

        val locationRequest = LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 5000L)
            .setMinUpdateIntervalMillis(2000L)
            .build()

        val builder = LocationSettingsRequest.Builder()
            .addLocationRequest(locationRequest)
            .setAlwaysShow(true)

        val client = LocationServices.getSettingsClient(this)
        val task = client.checkLocationSettings(builder.build())

        task.addOnSuccessListener {
            result.success(true)
        }

        task.addOnFailureListener { exception ->
            if (exception is ResolvableApiException) {
                try {
                    pendingGpsResult = result
                    exception.startResolutionForResult(this, REQUEST_CHECK_SETTINGS)
                } catch (sendEx: IntentSender.SendIntentException) {
                    pendingGpsResult = null
                    result.success(false)
                }
            } else {
                result.success(false)
            }
        }
    }

    @Suppress("DEPRECATION")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQUEST_CHECK_SETTINGS) {
            val res = pendingGpsResult
            pendingGpsResult = null
            res?.success(resultCode == Activity.RESULT_OK)
        }
    }
}
