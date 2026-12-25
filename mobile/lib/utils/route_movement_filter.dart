import 'dart:math' as math;
import '../services/motion_service.dart';

class GpsSample {
  final double lat;
  final double lng;
  final double accuracy;
  final double speedMps;
  final DateTime timestamp;
  final String? address;

  const GpsSample({
    required this.lat,
    required this.lng,
    required this.accuracy,
    required this.speedMps,
    required this.timestamp,
    this.address,
  });
}

enum MovementDecision {
  initialAnchor,
  refinedAnchor,
  candidatePending,
  committed,
  rejectedStationary,
  rejectedPoorAccuracy,
  rejectedGlitch,
}

class RouteMovementFilter {
  GpsSample? _pendingCandidate;

  GpsSample? get pendingCandidate => _pendingCandidate;

  void reset() {
    _pendingCandidate = null;
  }

  static double distanceMeters(double lat1, double lng1, double lat2, double lng2) {
    const double earthRadius = 6371000.0;
    final double dLat = (lat2 - lat1) * math.pi / 180.0;
    final double dLng = (lng2 - lng1) * math.pi / 180.0;
    final double a = math.sin(dLat / 2) * math.sin(dLat / 2) +
        math.cos(lat1 * math.pi / 180.0) *
            math.cos(lat2 * math.pi / 180.0) *
            math.sin(dLng / 2) *
            math.sin(dLng / 2);
    final double c = 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a));
    return earthRadius * c;
  }

  /// Processes an incoming GPS fix against the current waypoints list and hardware motion state.
  /// Returns the [MovementDecision] and a list of newly committed waypoints (if any) + added distance in KM.
  ({MovementDecision decision, List<Map<String, dynamic>> addedWaypoints, double addedKm}) evaluate({
    required GpsSample sample,
    required List<Map<String, dynamic>> waypoints,
    required MotionSnapshot motion,
  }) {
    if (sample.lat == 0.0 || sample.lng == 0.0 || sample.accuracy > 120.0) {
      return (decision: MovementDecision.rejectedPoorAccuracy, addedWaypoints: const [], addedKm: 0.0);
    }

    // 1. Initial Anchor Point:
    if (waypoints.isEmpty) {
      if (sample.accuracy > 100.0) {
        return (decision: MovementDecision.rejectedPoorAccuracy, addedWaypoints: const [], addedKm: 0.0);
      }
      return (
        decision: MovementDecision.initialAnchor,
        addedWaypoints: [_toMap(sample, 'start')],
        addedKm: 0.0,
      );
    }

    final last = waypoints.last;
    final lastLat = (last['lat'] as num).toDouble();
    final lastLng = (last['lng'] as num).toDouble();
    final lastAcc = (last['accuracy'] as num?)?.toDouble() ?? 999.0;
    final lastTime = DateTime.tryParse(last['timestamp']?.toString() ?? '') ?? sample.timestamp;
    final distFromLast = distanceMeters(lastLat, lastLng, sample.lat, sample.lng);
    final deltaSec = sample.timestamp.difference(lastTime).inSeconds.abs();

    // 2. Refine initial start pin while stationary if a sharper GPS lock arrives
    if (waypoints.length == 1 && distFromLast < 20.0 && sample.accuracy < lastAcc && sample.accuracy <= 25.0) {
      waypoints[0]['lat'] = sample.lat;
      waypoints[0]['lng'] = sample.lng;
      waypoints[0]['accuracy'] = sample.accuracy;
      return (decision: MovementDecision.refinedAnchor, addedWaypoints: const [], addedKm: 0.0);
    }

    // 3. Hardware Motion Gate (Prevents table / closed-building false movement):
    // If accelerometer confirms device has been motionless for >10s with <2 steps,
    // lock at 0 movement unless genuine outdoor road travel (>= 2.2 m/s vehicle or >= 140m macro displacement).
    // Macro displacements still pass through 2-fix confirmation hysteresis so single cell glitches never commit.
    if (motion.isPhysicallyStill) {
      final bool clearHighSpeedVehicle = (sample.speedMps >= 2.2 && sample.accuracy <= 45.0 && distFromLast >= 40.0);
      final bool clearMacroDisplacement = (distFromLast >= 140.0 && sample.accuracy <= 65.0);
      if (!clearHighSpeedVehicle && !clearMacroDisplacement) {
        _pendingCandidate = null;
        return (decision: MovementDecision.rejectedStationary, addedWaypoints: const [], addedKm: 0.0);
      }
    }

    // 4. Teleportation Spike Check:
    final bool validHardwareSpeed = (sample.speedMps > 0 && sample.speedMps <= 42.0);
    if (!validHardwareSpeed && deltaSec > 0 && distFromLast > 120.0 && (distFromLast / deltaSec) > 42.0) {
      return (decision: MovementDecision.rejectedGlitch, addedWaypoints: const [], addedKm: 0.0);
    }

    // 5. Speed, Accuracy & Wi-Fi Drift Gate (Protects against 1-7 hour table & closed-building drift):
    // Allow slow-scooter sub-bylane creeps with crisp GPS (<= 20m accuracy, >= 0.8 m/s or >= 25m) while still blocking indoor Wi-Fi drift.
    if (!motion.hasRecentMotion &&
        sample.speedMps < 0.8 &&
        !(sample.accuracy <= 20.0 && distFromLast >= 25.0) &&
        distFromLast < 120.0) {
      _pendingCandidate = null;
      return (decision: MovementDecision.rejectedStationary, addedWaypoints: const [], addedKm: 0.0);
    }

    final bool isFastVehicle = sample.speedMps >= 2.2;
    final bool isMacroMove = distFromLast >= 80.0;
    if (!isFastVehicle) {
      final double maxAllowedAcc = isMacroMove ? 65.0 : 30.0;
      if (sample.accuracy > maxAllowedAcc) {
        return (decision: MovementDecision.rejectedPoorAccuracy, addedWaypoints: const [], addedKm: 0.0);
      }
    }

    // Minimum step scales with accuracy while crisp outdoor fixes capture 10m+ sub-bylane turns
    final double stepThreshold = isFastVehicle
        ? math.max(15.0, sample.accuracy * 0.6)
        : math.max(motion.hasRecentMotion ? 10.0 : 18.0, sample.accuracy * 0.55);

    // If within stationary noise circle of last confirmed point:
    if (distFromLast < stepThreshold) {
      // Preserve valid dead-end sub-bylane turnaround peak instead of dropping the bylane excursion
      final cand = _pendingCandidate;
      if (cand != null) {
        final candExcursion = distanceMeters(lastLat, lastLng, cand.lat, cand.lng);
        if (candExcursion >= 18.0 && cand.accuracy <= 28.0) {
          final String candMode = (cand.speedMps * 3.6 > 18 || candExcursion > 40.0) ? 'transit' : 'survey';
          _pendingCandidate = null;
          return (
            decision: MovementDecision.committed,
            addedWaypoints: [_toMap(cand, candMode)],
            addedKm: candExcursion / 1000.0,
          );
        }
      }
      _pendingCandidate = null;
      return (decision: MovementDecision.rejectedStationary, addedWaypoints: const [], addedKm: 0.0);
    }

    // 6. Highway / Crisp Sub-Bylane Direct Commit:
    if (sample.speedMps >= 2.2 && sample.accuracy <= 40.0 && distFromLast >= 18.0) {
      _pendingCandidate = null;
      return (
        decision: MovementDecision.committed,
        addedWaypoints: [_toMap(sample, 'transit')],
        addedKm: distFromLast / 1000.0,
      );
    }
    if (sample.accuracy <= 20.0 &&
        distFromLast >= 12.0 &&
        (motion.hasRecentMotion || sample.speedMps >= 0.9 || distFromLast >= 25.0)) {
      _pendingCandidate = null;
      final String directMode = (sample.speedMps * 3.6 > 18 || distFromLast > 40.0) ? 'transit' : 'survey';
      return (
        decision: MovementDecision.committed,
        addedWaypoints: [_toMap(sample, directMode)],
        addedKm: distFromLast / 1000.0,
      );
    }

    // 7. 2-Fix Confirmation Hysteresis (Eliminates single-point GPS zigzags & indoor triangles):
    if (_pendingCandidate == null) {
      _pendingCandidate = sample;
      return (decision: MovementDecision.candidatePending, addedWaypoints: const [], addedKm: 0.0);
    }

    final candidate = _pendingCandidate!;
    final int maxCandAgeSec = isMacroMove ? 300 : 90;
    if (sample.timestamp.difference(candidate.timestamp).inSeconds.abs() > maxCandAgeSec) {
      // Previous candidate is stale; treat current as a fresh candidate
      _pendingCandidate = sample;
      return (decision: MovementDecision.candidatePending, addedWaypoints: const [], addedKm: 0.0);
    }

    final distCandidateToCurrent = distanceMeters(candidate.lat, candidate.lng, sample.lat, sample.lng);
    final distLastToCandidate = distanceMeters(lastLat, lastLng, candidate.lat, candidate.lng);

    // Check geometric consistency: current fix must stay away from `last` AND not jump wildly across `last`
    final bool isConsistentForwardOrStay = distCandidateToCurrent <= math.max(30.0, distFromLast * 1.15);
    if (!isConsistentForwardOrStay) {
      // Wild zigzag oscillation around `last` -> reset candidate cleanly
      _pendingCandidate = sample;
      return (decision: MovementDecision.rejectedGlitch, addedWaypoints: const [], addedKm: 0.0);
    }

    // Confirmed real movement from `last` -> `candidate`!
    final String candMode = (candidate.speedMps * 3.6 > 18 || distLastToCandidate > 40.0) ? 'transit' : 'survey';
    final List<Map<String, dynamic>> committed = [_toMap(candidate, candMode)];
    double addedKm = distLastToCandidate / 1000.0;

    if (distCandidateToCurrent >= stepThreshold) {
      // Keep advancing cleanly as candidate for next fix
      _pendingCandidate = sample;
    } else {
      // Agent stopped after moving >= stepThreshold (e.g. walked 15m and paused)
      _pendingCandidate = null;
    }

    return (
      decision: MovementDecision.committed,
      addedWaypoints: committed,
      addedKm: addedKm,
    );
  }

  Map<String, dynamic> _toMap(GpsSample s, String mode) {
    return {
      'lat': s.lat,
      'lng': s.lng,
      'mode': mode,
      if (s.address != null && s.address!.isNotEmpty) 'address': s.address,
      'timestamp': s.timestamp.toUtc().toIso8601String(),
      'accuracy': s.accuracy,
      'speed': s.speedMps,
    };
  }

  /// Detects if a waypoints list is a stationary indoor spider-web cluster
  /// (e.g. > 5 erratic points trapped within 110m of start point with low speeds,
  /// yet zigzagging back and forth inside the same compound).
  static bool isStationarySpiderWeb(List<Map<String, dynamic>> waypoints) {
    if (waypoints.length <= 5) return false;
    double? startLat;
    double? startLng;
    double maxDistFromStart = 0.0;
    double maxSpeed = 0.0;
    double totalTrackMeters = 0.0;
    double? prevLat;
    double? prevLng;

    for (final w in waypoints) {
      final lat = (w['lat'] as num?)?.toDouble();
      final lng = (w['lng'] as num?)?.toDouble();
      final spd = (w['speed'] as num?)?.toDouble() ?? 0.0;
      if (lat == null || lng == null || lat == 0.0 || lng == 0.0) continue;

      if (spd > maxSpeed) maxSpeed = spd;
      if (startLat == null || startLng == null) {
        startLat = lat;
        startLng = lng;
      } else {
        final dStart = distanceMeters(startLat, startLng, lat, lng);
        if (dStart > maxDistFromStart) maxDistFromStart = dStart;
      }
      if (prevLat != null && prevLng != null) {
        totalTrackMeters += distanceMeters(prevLat, prevLng, lat, lng);
      }
      prevLat = lat;
      prevLng = lng;
    }

    if (startLat == null) return false;
    // Never moved > 50m away
    if (maxDistFromStart < 50.0) return true;
    // Indoor Wi-Fi/multipath spider-web: trapped inside 115m lot with low speed (< 2.5 m/s) while zigzagging > 220m
    if (maxDistFromStart < 115.0 && maxSpeed < 2.5 && totalTrackMeters > 220.0) {
      return true;
    }
    return false;
  }

  /// Selects 3 to 5 evenly distance-spaced waypoint indices across a trip
  /// (e.g., ~24 KM -> 4 stops ~6 KM apart; ~40 KM -> 4 stops ~8-10 KM apart; >42 KM -> 5 stops).
  static List<int> pickDistanceSampledIndices(
    List<Map<String, dynamic>> waypoints, {
    double fallbackKm = 0.0,
  }) {
    if (waypoints.isEmpty) return const [];
    if (waypoints.length == 1) return const [0];

    final List<double> cumKm = List<double>.filled(waypoints.length, 0.0);
    for (int i = 1; i < waypoints.length; i++) {
      final p1 = waypoints[i - 1];
      final p2 = waypoints[i];
      final lat1 = (p1['lat'] as num?)?.toDouble() ?? 0.0;
      final lng1 = (p1['lng'] as num?)?.toDouble() ?? 0.0;
      final lat2 = (p2['lat'] as num?)?.toDouble() ?? 0.0;
      final lng2 = (p2['lng'] as num?)?.toDouble() ?? 0.0;
      if (lat1 != 0.0 && lng1 != 0.0 && lat2 != 0.0 && lng2 != 0.0) {
        cumKm[i] = cumKm[i - 1] + distanceMeters(lat1, lng1, lat2, lng2) / 1000.0;
      } else {
        cumKm[i] = cumKm[i - 1];
      }
    }

    final double routeKm = cumKm.last;
    final double effectiveKm = routeKm > 0.5 ? routeKm : fallbackKm;

    int targetCount = 3;
    if (effectiveKm < 2.0) {
      targetCount = 2;
    } else if (effectiveKm < 20.0) {
      targetCount = 3;
    } else if (effectiveKm <= 42.0) {
      targetCount = 4;
    } else {
      targetCount = 5;
    }
    targetCount = math.min(targetCount, waypoints.length);

    final List<int> picked = [];
    if (routeKm < 0.5) {
      for (int k = 0; k < targetCount; k++) {
        final int idx = math.min(
          waypoints.length - 1,
          ((k * (waypoints.length - 1)) / math.max(1, targetCount - 1)).round(),
        );
        if (!picked.contains(idx)) picked.add(idx);
      }
      return picked;
    }

    for (int k = 0; k < targetCount; k++) {
      final double targetD = (routeKm * k) / math.max(1, targetCount - 1);
      int bestIdx = 0;
      double bestDiff = double.infinity;
      for (int i = 0; i < cumKm.length; i++) {
        final double diff = (cumKm[i] - targetD).abs();
        if (diff < bestDiff) {
          bestDiff = diff;
          bestIdx = i;
        }
      }
      if (!picked.contains(bestIdx)) {
        picked.add(bestIdx);
      }
    }
    return picked;
  }
}
