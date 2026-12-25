package com.example.mobile

import android.content.Context
import android.location.Location
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.BufferedWriter
import java.io.File
import java.io.FileReader
import java.io.FileWriter
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.Executors
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Ultra-lightweight persistent state & GPS movement filter shared by PersistentLocationService
 * and MainActivity. Keeps RAM tiny (~a few KB) by persisting confirmed waypoints in an
 * append-only NDJSON file (`active_route.jsonl`) and alerts in `pending_alerts.jsonl`.
 */
object TrackerEngine {
    private const val TAG = "TrackerEngine"
    private const val PREFS_NAME = "fuel_tracker_native_state"
    private const val KEY_IS_ACTIVE = "is_active"
    private const val KEY_USER_ID = "user_id"
    private const val KEY_TRIP_ID = "trip_id"
    private const val KEY_LAST_LAT = "last_lat"
    private const val KEY_LAST_LNG = "last_lng"
    private const val KEY_LAST_ACC = "last_acc"
    private const val KEY_LAST_SPEED = "last_speed"
    private const val KEY_TOTAL_KM = "total_km"
    private const val KEY_LAST_TIME_MS = "last_time_ms"
    private const val KEY_HAS_LAST = "has_last"
    private const val KEY_COUNT = "waypoint_count"
    private const val KEY_LAST_SYNCED_WP_COUNT = "last_synced_wp_count"
    private const val TRACK_FILE_NAME = "active_route.jsonl"
    private const val ALERTS_FILE_NAME = "pending_alerts.jsonl"
    private const val ALERTS_API_URL = "https://fuel-expense-autopilot.vercel.app/api/agent-alerts"
    private const val TRIPS_API_URL = "https://fuel-expense-autopilot.vercel.app/api/trips"

    private val lock = Any()
    private val alertLock = Any()
    private val networkExecutor = Executors.newSingleThreadExecutor()

    // In-memory motion tracking state updated by Accelerometer / StepDetector / SignificantMotion
    @Volatile var isMotionListening: Boolean = false
    @Volatile var isUiForeground: Boolean = false
    @Volatile var lastSensorEventMs: Long = 0L
    @Volatile var lastMotionSpikeMs: Long = 0L
    @Volatile var motionWindowStartMs: Long = 0L
    @Volatile var lastConfirmedMotionMs: Long = 0L
    @Volatile var lastWaypointAddedMs: Long = 0L
    @Volatile var consecutiveSpikeCount: Int = 0
    @Volatile var lastBlockedAlertMs: Long = 0L
    private val recentStepTimestamps = ArrayDeque<Long>()

    private data class CandidateFix(
        val lat: Double,
        val lng: Double,
        val accuracy: Float,
        val speed: Float,
        val timeMs: Long
    )
    private var pendingCandidate: CandidateFix? = null

    fun setActive(context: Context, active: Boolean) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().putBoolean(KEY_IS_ACTIVE, active).apply()
    }

    fun setUserAndTrip(context: Context, userId: String?, tripId: String?) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val editor = prefs.edit()
        if (!userId.isNullOrEmpty()) editor.putString(KEY_USER_ID, userId)
        if (!tripId.isNullOrEmpty()) editor.putString(KEY_TRIP_ID, tripId)
        editor.apply()
    }

    fun isActive(context: Context): Boolean {
        return context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .getBoolean(KEY_IS_ACTIVE, false)
    }

    fun clearTrack(context: Context) {
        synchronized(lock) {
            pendingCandidate = null
            recentStepTimestamps.clear()
            lastConfirmedMotionMs = 0L
            lastWaypointAddedMs = 0L
            consecutiveSpikeCount = 0
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .edit()
                .clear()
                .apply()
            val f = File(context.filesDir, TRACK_FILE_NAME)
            if (f.exists()) f.delete()
        }
        synchronized(alertLock) {
            val af = File(context.filesDir, ALERTS_FILE_NAME)
            if (af.exists()) af.delete()
        }
    }

    fun seedWaypointIfEmpty(
        context: Context,
        lat: Double,
        lng: Double,
        accuracy: Double,
        speed: Double,
        timestampMs: Long,
        mode: String = "start"
    ) {
        synchronized(lock) {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            if (prefs.getBoolean(KEY_HAS_LAST, false)) return
            appendWaypointLocked(
                context = context,
                lat = lat,
                lng = lng,
                accuracy = accuracy.toFloat(),
                speed = speed.toFloat(),
                timeMs = timestampMs,
                mode = mode
            )
        }
    }

    fun getLastConfirmedCoord(context: Context): Pair<Double, Double>? {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        if (!prefs.getBoolean(KEY_HAS_LAST, false)) return null
        val lat = Double.fromBits(prefs.getLong(KEY_LAST_LAT, 0L))
        val lng = Double.fromBits(prefs.getLong(KEY_LAST_LNG, 0L))
        if (lat == 0.0 || lng == 0.0) return null
        return Pair(lat, lng)
    }

    fun markMotionWoke(nowMs: Long) {
        lastSensorEventMs = nowMs
        lastConfirmedMotionMs = nowMs
    }

    fun recordStepEvent(nowMs: Long): Int {
        synchronized(lock) {
            lastSensorEventMs = nowMs
            recentStepTimestamps.addLast(nowMs)
            while (recentStepTimestamps.isNotEmpty() && (nowMs - recentStepTimestamps.first()) > 20000L) {
                recentStepTimestamps.removeFirst()
            }
            if (recentStepTimestamps.size >= 4) {
                lastConfirmedMotionMs = nowMs
            }
            return recentStepTimestamps.size
        }
    }

    fun hasUnsyncedWaypoints(context: Context): Boolean {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val count = prefs.getInt(KEY_COUNT, 0)
        val lastSynced = prefs.getInt(KEY_LAST_SYNCED_WP_COUNT, 0)
        return count > 0 && count != lastSynced
    }

    fun recordAccelSpike(nowMs: Long, linearMag: Double): Boolean {
        lastSensorEventMs = nowMs
        if (linearMag > 0.35) {
            if (nowMs - lastMotionSpikeMs < 2500L) {
                consecutiveSpikeCount++
            } else {
                consecutiveSpikeCount = 1
                motionWindowStartMs = nowMs
            }
            lastMotionSpikeMs = nowMs
            if (consecutiveSpikeCount >= 3 && (nowMs - motionWindowStartMs) >= 1800L) {
                lastConfirmedMotionMs = nowMs
                return true
            }
        }
        return false
    }

    fun getMotionStateMap(): Map<String, Any> {
        val now = System.currentTimeMillis()
        val sensorFresh = isMotionListening && lastSensorEventMs > 0L && (now - lastSensorEventMs) < 25000L
        val secondsSinceMotion = if (lastConfirmedMotionMs > 0L) {
            ((now - lastConfirmedMotionMs) / 1000L).toInt()
        } else {
            9999
        }
        val stepCount: Int
        synchronized(lock) {
            while (recentStepTimestamps.isNotEmpty() && (now - recentStepTimestamps.first()) > 20000L) {
                recentStepTimestamps.removeFirst()
            }
            stepCount = recentStepTimestamps.size
        }
        return mapOf(
            "sensorActive" to sensorFresh,
            "secondsSinceMotion" to secondsSinceMotion,
            "recentSteps" to stepCount
        )
    }

    fun onNewLocation(context: Context, loc: Location, confirmSingleMacroFix: Boolean = false): Boolean {
        val lat = loc.latitude
        val lng = loc.longitude
        val acc = loc.accuracy
        val speed = if (loc.hasSpeed()) loc.speed else 0f
        val timeMs = if (loc.time > 0L) loc.time else System.currentTimeMillis()

        if (lat == 0.0 || lng == 0.0 || acc > 120f) return false

        val now = System.currentTimeMillis()
        val sensorFresh = isMotionListening && lastSensorEventMs > 0L && (now - lastSensorEventMs) < 25000L
        val secondsSinceMotion = if (lastConfirmedMotionMs > 0L) ((now - lastConfirmedMotionMs) / 1000L) else 9999L
        val recentSteps: Int
        synchronized(lock) {
            while (recentStepTimestamps.isNotEmpty() && (now - recentStepTimestamps.first()) > 20000L) {
                recentStepTimestamps.removeFirst()
            }
            recentSteps = recentStepTimestamps.size
        }

        val isPhysicallyStill = sensorFresh && secondsSinceMotion > 10L && recentSteps < 2
        val hasRecentMotion = sensorFresh && (secondsSinceMotion <= 12L || recentSteps >= 2)

        synchronized(lock) {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val hasLast = prefs.getBoolean(KEY_HAS_LAST, false)

            if (!hasLast) {
                if (acc > 100f) return false
                appendWaypointLocked(context, lat, lng, acc, speed, timeMs, "start")
                return true
            }

            val lastLat = Double.fromBits(prefs.getLong(KEY_LAST_LAT, 0L))
            val lastLng = Double.fromBits(prefs.getLong(KEY_LAST_LNG, 0L))
            val lastTimeMs = prefs.getLong(KEY_LAST_TIME_MS, timeMs)
            val distFromLast = distanceMeters(lastLat, lastLng, lat, lng)
            val deltaSec = kotlin.math.abs(timeMs - lastTimeMs) / 1000.0

            if (isPhysicallyStill) {
                val clearHighSpeedVehicle = (speed >= 2.2f && acc <= 45f && distFromLast >= 40.0)
                val clearMacroDisplacement = (distFromLast >= 140.0 && acc <= 65f)
                if (!clearHighSpeedVehicle && !clearMacroDisplacement) {
                    pendingCandidate = null
                    return false
                }
            }

            val validHardwareSpeed = (speed > 0f && speed <= 42f)
            if (!validHardwareSpeed && deltaSec > 0.5 && distFromLast > 120.0 && (distFromLast / deltaSec) > 42.0) {
                return false
            }

            if (!hasRecentMotion && speed < 0.8f && !(acc <= 20f && distFromLast >= 25.0) && distFromLast < 120.0) {
                pendingCandidate = null
                return false
            }

            val isFastVehicle = speed >= 2.2f
            val isMacroMove = distFromLast >= 80.0
            if (!isFastVehicle) {
                val maxAllowedAcc = if (isMacroMove) 65f else 30f
                if (acc > maxAllowedAcc) {
                    return false
                }
            }

            val stepThreshold = if (isFastVehicle) {
                max(15.0, acc * 0.6)
            } else {
                max(if (hasRecentMotion) 10.0 else 18.0, acc * 0.55)
            }

            if (distFromLast < stepThreshold) {
                // Preserve valid dead-end sub-bylane turnaround peak instead of dropping the bylane excursion
                val cand = pendingCandidate
                if (cand != null) {
                    val candExcursion = distanceMeters(lastLat, lastLng, cand.lat, cand.lng)
                    if (candExcursion >= 18.0 && cand.accuracy <= 28f) {
                        val candMode = if (cand.speed * 3.6f > 18f || candExcursion > 40.0) "transit" else "survey"
                        appendWaypointLocked(context, cand.lat, cand.lng, cand.accuracy, cand.speed, cand.timeMs, candMode)
                        pendingCandidate = null
                        return true
                    }
                }
                pendingCandidate = null
                return false
            }

            if (confirmSingleMacroFix && distFromLast >= 250.0 && acc <= 55f) {
                pendingCandidate = null
                appendWaypointLocked(context, lat, lng, acc, speed, timeMs, "transit")
                return true
            }

            // Crisp outdoor GPS fixes (walking/slow bike inside sub-bylanes or road travel) commit immediately
            if (speed >= 2.2f && acc <= 40f && distFromLast >= 18.0) {
                pendingCandidate = null
                appendWaypointLocked(context, lat, lng, acc, speed, timeMs, "transit")
                return true
            }
            if (acc <= 20f && distFromLast >= 12.0 && (hasRecentMotion || speed >= 0.9f || distFromLast >= 25.0)) {
                pendingCandidate = null
                val directMode = if (speed * 3.6f > 18f || distFromLast > 40.0) "transit" else "survey"
                appendWaypointLocked(context, lat, lng, acc, speed, timeMs, directMode)
                return true
            }

            val cand = pendingCandidate
            if (cand == null) {
                pendingCandidate = CandidateFix(lat, lng, acc, speed, timeMs)
                return false
            }

            val maxCandAgeMs = if (isMacroMove) 300_000L else 90_000L
            if (kotlin.math.abs(timeMs - cand.timeMs) > maxCandAgeMs) {
                pendingCandidate = CandidateFix(lat, lng, acc, speed, timeMs)
                return false
            }

            val distCandToCurr = distanceMeters(cand.lat, cand.lng, lat, lng)
            val consistent = distCandToCurr <= max(30.0, distFromLast * 1.15)
            if (!consistent) {
                pendingCandidate = CandidateFix(lat, lng, acc, speed, timeMs)
                return false
            }

            val candMode = if (cand.speed * 3.6f > 18f || distanceMeters(lastLat, lastLng, cand.lat, cand.lng) > 40.0) {
                "transit"
            } else {
                "survey"
            }
            appendWaypointLocked(context, cand.lat, cand.lng, cand.accuracy, cand.speed, cand.timeMs, candMode)

            pendingCandidate = if (distCandToCurr >= stepThreshold) {
                CandidateFix(lat, lng, acc, speed, timeMs)
            } else {
                null
            }
            return true
        }
    }

    private fun appendWaypointLocked(
        context: Context,
        lat: Double,
        lng: Double,
        accuracy: Float,
        speed: Float,
        timeMs: Long,
        mode: String
    ) {
        try {
            val obj = JSONObject().apply {
                put("lat", lat)
                put("lng", lng)
                put("mode", mode)
                put("timestamp", isoNow(timeMs))
                put("accuracy", accuracy.toDouble())
                put("speed", speed.toDouble())
            }
            val f = File(context.filesDir, TRACK_FILE_NAME)
            BufferedWriter(FileWriter(f, true)).use { bw ->
                bw.write(obj.toString())
                bw.newLine()
            }

            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val count = prefs.getInt(KEY_COUNT, 0) + 1
            var totalKm = Double.fromBits(prefs.getLong(KEY_TOTAL_KM, java.lang.Double.doubleToRawLongBits(0.0)))
            if (prefs.getBoolean(KEY_HAS_LAST, false)) {
                val prevLat = Double.fromBits(prefs.getLong(KEY_LAST_LAT, 0L))
                val prevLng = Double.fromBits(prefs.getLong(KEY_LAST_LNG, 0L))
                if (prevLat != 0.0 && prevLng != 0.0) {
                    totalKm += distanceMeters(prevLat, prevLng, lat, lng) / 1000.0
                }
            }
            prefs.edit()
                .putBoolean(KEY_HAS_LAST, true)
                .putLong(KEY_LAST_LAT, java.lang.Double.doubleToRawLongBits(lat))
                .putLong(KEY_LAST_LNG, java.lang.Double.doubleToRawLongBits(lng))
                .putFloat(KEY_LAST_ACC, accuracy)
                .putFloat(KEY_LAST_SPEED, speed)
                .putLong(KEY_TOTAL_KM, java.lang.Double.doubleToRawLongBits(totalKm))
                .putLong(KEY_LAST_TIME_MS, timeMs)
                .putInt(KEY_COUNT, count)
                .apply()
            lastWaypointAddedMs = System.currentTimeMillis()
        } catch (e: Exception) {
            Log.e(TAG, "Failed to append waypoint: ${e.message}")
        }
    }

    fun readTrackedWaypoints(context: Context): List<Map<String, Any>> {
        val list = ArrayList<Map<String, Any>>()
        synchronized(lock) {
            val f = File(context.filesDir, TRACK_FILE_NAME)
            if (!f.exists()) return list
            try {
                BufferedReader(FileReader(f)).use { br ->
                    var line: String?
                    while (br.readLine().also { line = it } != null) {
                        val trimmed = line?.trim() ?: continue
                        if (trimmed.isEmpty()) continue
                        try {
                            val obj = JSONObject(trimmed)
                            list.add(
                                mapOf(
                                    "lat" to obj.getDouble("lat"),
                                    "lng" to obj.getDouble("lng"),
                                    "mode" to obj.optString("mode", "transit"),
                                    "timestamp" to obj.optString("timestamp", ""),
                                    "accuracy" to obj.optDouble("accuracy", 0.0),
                                    "speed" to obj.optDouble("speed", 0.0)
                                )
                            )
                        } catch (_: Exception) {}
                    }
                }
            } catch (e: Exception) {
                Log.e(TAG, "Error reading track file: ${e.message}")
            }
        }
        return list
    }

    // ---------------------------------------------------------
    // ADMIN PANEL ALERTS & HEARTBEAT (QUEUED IF OFFLINE)
    // ---------------------------------------------------------

    fun queueAlertThrottled(
        context: Context,
        eventType: String,
        customMessage: String,
        minIntervalMs: Long = 1_200_000L
    ) {
        val now = System.currentTimeMillis()
        if (now - lastBlockedAlertMs < minIntervalMs) return
        lastBlockedAlertMs = now
        queueAlert(context, eventType, customMessage)
        flushPendingAlertsAsync(context)
    }

    fun queueAlert(context: Context, eventType: String, customMessage: String? = null) {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val userId = prefs.getString(KEY_USER_ID, "") ?: ""
        if (userId.isEmpty()) return

        val tripId = prefs.getString(KEY_TRIP_ID, "")
        val hasLast = prefs.getBoolean(KEY_HAS_LAST, false)
        val lat = if (hasLast) Double.fromBits(prefs.getLong(KEY_LAST_LAT, 0L)) else null
        val lng = if (hasLast) Double.fromBits(prefs.getLong(KEY_LAST_LNG, 0L)) else null

        val obj = JSONObject().apply {
            put("user_id", userId)
            if (!tripId.isNullOrEmpty()) put("trip_id", tripId)
            put("event_type", eventType)
            if (!customMessage.isNullOrEmpty()) put("message", customMessage)
            if (lat != null && lat != 0.0) put("lat", lat)
            if (lng != null && lng != 0.0) put("lng", lng)
            put("timestamp", isoNow(System.currentTimeMillis()))
        }

        synchronized(alertLock) {
            try {
                val af = File(context.filesDir, ALERTS_FILE_NAME)
                BufferedWriter(FileWriter(af, true)).use { bw ->
                    bw.write(obj.toString())
                    bw.newLine()
                }
            } catch (e: Exception) {
                Log.e(TAG, "Failed to queue alert: ${e.message}")
            }
        }
    }

    fun flushPendingAlertsAsync(context: Context) {
        val appCtx = context.applicationContext
        networkExecutor.execute {
            val linesToSend = ArrayList<String>()
            synchronized(alertLock) {
                val af = File(appCtx.filesDir, ALERTS_FILE_NAME)
                if (!af.exists()) return@execute
                try {
                    BufferedReader(FileReader(af)).use { br ->
                        var line: String?
                        while (br.readLine().also { line = it } != null) {
                            val trimmed = line?.trim() ?: continue
                            if (trimmed.isNotEmpty()) linesToSend.add(trimmed)
                        }
                    }
                    af.delete()
                } catch (_: Exception) {
                    return@execute
                }
            }

            if (linesToSend.isEmpty()) return@execute

            val failed = ArrayList<String>()
            for (jsonPayload in linesToSend) {
                if (!postJson(jsonPayload)) {
                    failed.add(jsonPayload)
                }
            }

            if (failed.isNotEmpty()) {
                synchronized(alertLock) {
                    try {
                        val af = File(appCtx.filesDir, ALERTS_FILE_NAME)
                        BufferedWriter(FileWriter(af, true)).use { bw ->
                            for (item in failed) {
                                bw.write(item)
                                bw.newLine()
                            }
                        }
                    } catch (_: Exception) {}
                }
            }
        }
    }

    fun sendHeartbeatAsync(context: Context) {
        val appCtx = context.applicationContext
        networkExecutor.execute {
            val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val userId = prefs.getString(KEY_USER_ID, "") ?: ""
            if (userId.isEmpty() || !prefs.getBoolean(KEY_IS_ACTIVE, false)) return@execute
            val tripId = prefs.getString(KEY_TRIP_ID, "")

            val hasLast = prefs.getBoolean(KEY_HAS_LAST, false)
            val lat = if (hasLast) Double.fromBits(prefs.getLong(KEY_LAST_LAT, 0L)) else 0.0
            val lng = if (hasLast) Double.fromBits(prefs.getLong(KEY_LAST_LNG, 0L)) else 0.0
            val acc = if (hasLast) prefs.getFloat(KEY_LAST_ACC, 0f) else 0f
            val spd = if (hasLast) prefs.getFloat(KEY_LAST_SPEED, 0f) else 0f
            val totalKm = Double.fromBits(prefs.getLong(KEY_TOTAL_KM, java.lang.Double.doubleToRawLongBits(0.0)))

            val obj = JSONObject().apply {
                put("user_id", userId)
                if (!tripId.isNullOrEmpty()) put("trip_id", tripId)
                put("event_type", "heartbeat")
                if (lat != 0.0 && lng != 0.0) {
                    put("lat", lat)
                    put("lng", lng)
                    put("accuracy", acc.toDouble())
                    put("speed", spd.toDouble())
                }
                put("distance_km", totalKm)
                put("timestamp", isoNow(System.currentTimeMillis()))
            }
            postJsonToUrl(ALERTS_API_URL, obj.toString())
        }
        val af = File(appCtx.filesDir, ALERTS_FILE_NAME)
        if (af.exists()) {
            flushPendingAlertsAsync(appCtx)
        }
    }

    /**
     * Uploads only newly captured delta GPS waypoints directly from background service to /api/trips
     * (automatically falling back to a full sync if server reports missing history) so Admin Live Map
     * renders 100% of the real-time road polyline with minimal 4G/battery usage.
     */
    fun syncActiveRouteToServerAsync(context: Context) {
        val appCtx = context.applicationContext
        networkExecutor.execute {
            val prefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val userId = prefs.getString(KEY_USER_ID, "") ?: ""
            val tripId = prefs.getString(KEY_TRIP_ID, "") ?: ""
            if (userId.isEmpty() || !prefs.getBoolean(KEY_IS_ACTIVE, false)) return@execute
            // Require backend UUID before uploading active map_history/<tripId>.json
            if (tripId.length != 36 || !tripId.contains("-")) return@execute

            val count = prefs.getInt(KEY_COUNT, 0)
            val lastSynced = prefs.getInt(KEY_LAST_SYNCED_WP_COUNT, 0)
            if (count <= 0 || count == lastSynced) return@execute

            val wps = readTrackedWaypoints(appCtx)
            if (wps.isEmpty()) return@execute

            val totalKm = Double.fromBits(prefs.getLong(KEY_TOTAL_KM, java.lang.Double.doubleToRawLongBits(0.0)))
            val useDelta = lastSynced > 0 && lastSynced < wps.size

            fun buildWaypointsJsonArray(slice: List<Map<String, Any>>): JSONArray {
                val arr = JSONArray()
                for (wp in slice) {
                    arr.put(
                        JSONObject().apply {
                            put("lat", wp["lat"])
                            put("lng", wp["lng"])
                            put("mode", wp["mode"] ?: "transit")
                            put("timestamp", wp["timestamp"] ?: "")
                            put("accuracy", wp["accuracy"] ?: 0.0)
                            put("speed", wp["speed"] ?: 0.0)
                        }
                    )
                }
                return arr
            }

            if (useDelta) {
                val deltaSlice = wps.subList(lastSynced, wps.size)
                val deltaBody = JSONObject().apply {
                    put("trip_id", tripId)
                    put("user_id", userId)
                    put("approval_status", "active")
                    put("distance_km", totalKm)
                    put("delta_waypoints", buildWaypointsJsonArray(deltaSlice))
                    put("total_waypoints_count", wps.size)
                }
                val resp = postJsonToUrlWithResponse(TRIPS_API_URL, deltaBody.toString())
                if (resp != null) {
                    val needsFull = try {
                        JSONObject(resp).optBoolean("needs_full_sync", false)
                    } catch (_: Exception) {
                        false
                    }
                    if (!needsFull) {
                        prefs.edit().putInt(KEY_LAST_SYNCED_WP_COUNT, wps.size).apply()
                        return@execute
                    }
                    // Server requested safety full catch-up
                    val fullBody = JSONObject().apply {
                        put("trip_id", tripId)
                        put("user_id", userId)
                        put("approval_status", "active")
                        put("distance_km", totalKm)
                        put("waypoints", buildWaypointsJsonArray(wps))
                    }
                    if (postJsonToUrl(TRIPS_API_URL, fullBody.toString())) {
                        prefs.edit().putInt(KEY_LAST_SYNCED_WP_COUNT, wps.size).apply()
                    }
                }
            } else {
                val fullBody = JSONObject().apply {
                    put("trip_id", tripId)
                    put("user_id", userId)
                    put("approval_status", "active")
                    put("distance_km", totalKm)
                    put("waypoints", buildWaypointsJsonArray(wps))
                }
                if (postJsonToUrl(TRIPS_API_URL, fullBody.toString())) {
                    prefs.edit().putInt(KEY_LAST_SYNCED_WP_COUNT, wps.size).apply()
                }
            }
        }
        val af = File(appCtx.filesDir, ALERTS_FILE_NAME)
        if (af.exists()) {
            flushPendingAlertsAsync(appCtx)
        }
    }

    private fun postJson(jsonBody: String): Boolean = postJsonToUrl(ALERTS_API_URL, jsonBody)

    private fun postJsonToUrl(targetUrl: String, jsonBody: String): Boolean {
        return postJsonToUrlWithResponse(targetUrl, jsonBody) != null
    }

    private fun postJsonToUrlWithResponse(targetUrl: String, jsonBody: String): String? {
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL(targetUrl).openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 7000
                readTimeout = 7000
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
            }
            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { writer ->
                writer.write(jsonBody)
                writer.flush()
            }
            val code = conn.responseCode
            if (code in 200..299) {
                conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
            } else {
                null
            }
        } catch (e: Exception) {
            null
        } finally {
            conn?.disconnect()
        }
    }

    private fun isoNow(timeMs: Long): String {
        val isoFormat = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply {
            timeZone = TimeZone.getTimeZone("UTC")
        }
        return isoFormat.format(Date(timeMs))
    }

    fun distanceMeters(lat1: Double, lng1: Double, lat2: Double, lng2: Double): Double {
        val r = 6371000.0
        val dLat = Math.toRadians(lat2 - lat1)
        val dLng = Math.toRadians(lng2 - lng1)
        val a = sin(dLat / 2) * sin(dLat / 2) +
            cos(Math.toRadians(lat1)) * cos(Math.toRadians(lat2)) *
            sin(dLng / 2) * sin(dLng / 2)
        val c = 2 * atan2(sqrt(a), sqrt(1 - a))
        return r * c
    }
}
