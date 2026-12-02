package com.example.mobile

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.IntentSender
import android.content.pm.PackageInfo
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.net.Uri
import android.os.Build
import com.google.android.gms.common.api.ResolvableApiException
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.LocationSettingsRequest
import com.google.android.gms.location.Priority
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import kotlin.math.sqrt

class MainActivity : FlutterActivity(), SensorEventListener {
    private val CHANNEL = "com.dhanpurna.fuelapp/system"
    private val REQUEST_CHECK_SETTINGS = 1001
    private var pendingGpsResult: MethodChannel.Result? = null

    // Hardware Motion Detector State (Table vs Walking/Riding detection)
    private var sensorManager: SensorManager? = null
    private var accelSensor: Sensor? = null
    private var stepSensor: Sensor? = null
    private var isMotionListening = false

    private val gravity = FloatArray(3)
    private var warmupSamples = 0
    private var lastSensorEventMs: Long = 0L
    private var lastMotionSpikeMs: Long = 0L
    private var motionWindowStartMs: Long = 0L
    private var lastConfirmedMotionMs: Long = 0L
    private var consecutiveSpikeCount = 0
    private val recentStepTimestamps = ArrayDeque<Long>()

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, CHANNEL).setMethodCallHandler { call, result ->
            when (call.method) {
                "ensureGpsEnabled" -> {
                    promptEnableGps(result)
                }
                "startMotionSensor" -> {
                    startMotionMonitoring()
                    result.success(true)
                }
                "stopMotionSensor" -> {
                    stopMotionMonitoring()
                    result.success(true)
                }
                "getMotionState" -> {
                    result.success(buildMotionStateMap())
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

    private fun startMotionMonitoring() {
        if (isMotionListening) return
        val sm = applicationContext.getSystemService(Context.SENSOR_SERVICE) as? SensorManager ?: return
        sensorManager = sm
        accelSensor = sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
        stepSensor = sm.getDefaultSensor(Sensor.TYPE_STEP_DETECTOR)

        warmupSamples = 0
        consecutiveSpikeCount = 0
        motionWindowStartMs = 0L
        lastMotionSpikeMs = 0L
        lastConfirmedMotionMs = 0L
        gravity[0] = 0f
        gravity[1] = 0f
        gravity[2] = 0f

        accelSensor?.let {
            sm.registerListener(this, it, SensorManager.SENSOR_DELAY_NORMAL)
            isMotionListening = true
        }
        stepSensor?.let {
            sm.registerListener(this, it, SensorManager.SENSOR_DELAY_NORMAL)
        }
    }

    private fun stopMotionMonitoring() {
        if (!isMotionListening) return
        try {
            sensorManager?.unregisterListener(this)
        } catch (_: Exception) {}
        isMotionListening = false
        recentStepTimestamps.clear()
    }

    private fun buildMotionStateMap(): Map<String, Any> {
        val now = System.currentTimeMillis()
        val sensorFresh = isMotionListening && lastSensorEventMs > 0L && (now - lastSensorEventMs) < 15000L
        val secondsSinceMotion = if (lastConfirmedMotionMs > 0L) {
            ((now - lastConfirmedMotionMs) / 1000L).toInt()
        } else {
            9999
        }

        while (recentStepTimestamps.isNotEmpty() && (now - recentStepTimestamps.first()) > 20000L) {
            recentStepTimestamps.removeFirst()
        }

        return mapOf(
            "sensorActive" to sensorFresh,
            "secondsSinceMotion" to secondsSinceMotion,
            "recentSteps" to recentStepTimestamps.size
        )
    }

    override fun onSensorChanged(event: SensorEvent?) {
        if (event == null) return
        val now = System.currentTimeMillis()

        if (event.sensor.type == Sensor.TYPE_STEP_DETECTOR) {
            lastSensorEventMs = now
            recentStepTimestamps.addLast(now)
            while (recentStepTimestamps.isNotEmpty() && (now - recentStepTimestamps.first()) > 20000L) {
                recentStepTimestamps.removeFirst()
            }
            // Require >= 5 real footsteps within 20s to confirm walking (ignores picking up phone at desk)
            if (recentStepTimestamps.size >= 5) {
                lastConfirmedMotionMs = now
            }
            return
        }

        if (event.sensor.type == Sensor.TYPE_ACCELEROMETER) {
            lastSensorEventMs = now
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

            // On a motionless table, linearMag is < 0.15 m/s^2.
            // Briefly lifting a phone at a desk lasts 1-2s; sustained walking or riding spans >= 3.5s
            // with repeated acceleration spikes (> 0.50 m/s^2).
            if (linearMag > 0.50) {
                if (now - lastMotionSpikeMs < 2500L) {
                    consecutiveSpikeCount++
                } else {
                    consecutiveSpikeCount = 1
                    motionWindowStartMs = now
                }
                lastMotionSpikeMs = now
                if (consecutiveSpikeCount >= 6 && (now - motionWindowStartMs) >= 3500L) {
                    lastConfirmedMotionMs = now
                }
            }
        }
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}

    override fun onDestroy() {
        stopMotionMonitoring()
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
