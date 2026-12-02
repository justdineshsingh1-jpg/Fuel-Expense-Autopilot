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
    // lock at 0 movement unless undeniable high-speed outdoor transit is occurring.
    if (motion.isPhysicallyStill) {
      final bool clearHighSpeedVehicle = (sample.speedMps >= 3.5 && sample.accuracy <= 25.0 && distFromLast >= 35.0);
      if (!clearHighSpeedVehicle) {
        _pendingCandidate = null;
        return (decision: MovementDecision.rejectedStationary, addedWaypoints: const [], addedKm: 0.0);
      }
    }

    // 4. Teleportation Spike Check:
    final bool validHardwareSpeed = (sample.speedMps > 0 && sample.speedMps <= 42.0);
    if (!validHardwareSpeed && deltaSec > 0 && distFromLast > 120.0 && (distFromLast / deltaSec) > 42.0) {
      return (decision: MovementDecision.rejectedGlitch, addedWaypoints: const [], addedKm: 0.0);
    }

    // 5. Speed & Accuracy Gate (Protects against 1-7 hour closed-building drift):
    final bool isFastVehicle = sample.speedMps >= 2.5;
    if (!isFastVehicle) {
      // Slow / walking / resuming from stop:
      // Reject degraded indoor accuracy (> 38m, or > 28m if motion sensor isn't actively confirming motion).
      final double maxWalkAccuracy = motion.hasRecentMotion ? 38.0 : 28.0;
      if (sample.accuracy > maxWalkAccuracy) {
        return (decision: MovementDecision.rejectedPoorAccuracy, addedWaypoints: const [], addedKm: 0.0);
      }
    }

    // Minimum distance step scales with GPS accuracy so indoor error circles don't accumulate drift,
    // while crisp outdoor fixes (accuracy <= 18m) detect 12m+ walking movement promptly!
    final double stepThreshold = isFastVehicle
        ? math.max(20.0, sample.accuracy * 0.7)
        : math.max(motion.hasRecentMotion ? 12.0 : 18.0, sample.accuracy * 0.65);

    // If within stationary noise circle of last confirmed point:
    if (distFromLast < stepThreshold) {
      // Snap-back glitch: pending candidate bounced back to last confirmed spot!
      _pendingCandidate = null;
      return (decision: MovementDecision.rejectedStationary, addedWaypoints: const [], addedKm: 0.0);
    }

    // 6. Highway Fast-Path (Crisp outdoor vehicle movement >= 3.0 m/s):
    if (sample.speedMps >= 3.0 && sample.accuracy <= 35.0 && distFromLast >= 25.0) {
      _pendingCandidate = null;
      return (
        decision: MovementDecision.committed,
        addedWaypoints: [_toMap(sample, 'transit')],
        addedKm: distFromLast / 1000.0,
      );
    }

    // 7. 2-Fix Confirmation Hysteresis (Eliminates single-point GPS zigzags & indoor triangles):
    if (_pendingCandidate == null) {
      _pendingCandidate = sample;
      return (decision: MovementDecision.candidatePending, addedWaypoints: const [], addedKm: 0.0);
    }

    final candidate = _pendingCandidate!;
    if (sample.timestamp.difference(candidate.timestamp).inSeconds.abs() > 90) {
      // Previous candidate is stale (> 90s old); treat current as a fresh candidate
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
      'timestamp': s.timestamp.toIso8601String(),
      'accuracy': s.accuracy,
      'speed': s.speedMps,
    };
  }
}
