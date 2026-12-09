import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:geolocator/geolocator.dart';
import 'package:fuel_expense_autopilot/services/motion_service.dart';
import 'package:fuel_expense_autopilot/utils/route_movement_filter.dart';

void main() {
  group('Route GPS and Distance Calculations', () {
    test('Calculates distance correctly between known GPS coordinates', () {
      // Tinsukia Station to Borguri (approx 4.1 KM)
      const start = LatLng(27.4924, 95.3468);
      const mid = LatLng(27.5000, 95.3300);
      const end = LatLng(27.5120, 95.3150);

      final d1 = Geolocator.distanceBetween(start.latitude, start.longitude, mid.latitude, mid.longitude);
      final d2 = Geolocator.distanceBetween(mid.latitude, mid.longitude, end.latitude, end.longitude);
      final totalKm = (d1 + d2) / 1000.0;

      expect(totalKm, greaterThan(3.5));
      expect(totalKm, lessThan(5.0));
    });

    test('Parses raw waypoints list correctly into LatLng coordinates', () {
      final rawWaypoints = [
        {'lat': 27.4924, 'lng': 95.3468, 'timestamp': '2026-11-18T10:00:00Z'},
        {'lat': 27.5000, 'lng': 95.3300, 'timestamp': '2026-11-18T10:05:00Z'},
        {'lat': 0.0, 'lng': 0.0, 'timestamp': '2026-11-18T10:10:00Z'}, // Invalid 0,0
        {'lat': null, 'lng': null, 'timestamp': '2026-11-18T10:15:00Z'}, // Nulls
        {'lat': 27.5120, 'lng': 95.3150, 'timestamp': '2026-11-18T10:20:00Z'},
      ];

      final List<LatLng> validPts = [];
      for (final w in rawWaypoints) {
        final lat = (w['lat'] as num?)?.toDouble();
        final lng = (w['lng'] as num?)?.toDouble();
        if (lat != null && lng != null && lat != 0.0 && lng != 0.0) {
          validPts.add(LatLng(lat, lng));
        }
      }

      expect(validPts.length, equals(3));
      expect(validPts[0].latitude, equals(27.4924));
      expect(validPts[1].latitude, equals(27.5000));
      expect(validPts[2].latitude, equals(27.5120));
    });

    test('Rejects teleportation / cellular tower spike (e.g. 2.15 KM jump in 5s)', () {
      const officePos = LatLng(26.1362, 91.7924); // Guwahati office
      const stalePos = LatLng(26.1520, 91.8050);  // ~2.15 KM away

      final dist = Geolocator.distanceBetween(
        officePos.latitude, officePos.longitude,
        stalePos.latitude, stalePos.longitude,
      );
      const deltaSec = 5; // Arrived 5 seconds apart
      final impliedSpeedMps = dist / deltaSec;

      expect(dist, greaterThan(2000)); // ~2.15 KM
      // Implied speed is ~430 m/s (~1550 km/h) -> must be rejected
      final isTeleportation = (dist > 100.0) && (impliedSpeedMps > 33.3);
      expect(isTeleportation, isTrue);
    });

    test('Rejects stationary office pacing / jitter (< 15m or speed < 0.8 m/s)', () {
      const p1 = LatLng(26.136200, 91.792400);
      // Office movement of ~4 meters
      const officePacing = LatLng(26.136230, 91.792420);
      // Real vehicular movement of ~60 meters
      const vehicleDrive = LatLng(26.136700, 91.792700);

      final paceDist = Geolocator.distanceBetween(p1.latitude, p1.longitude, officePacing.latitude, officePacing.longitude);
      final driveDist = Geolocator.distanceBetween(p1.latitude, p1.longitude, vehicleDrive.latitude, vehicleDrive.longitude);

      const speedOffice = 0.2; // 0.2 m/s
      const speedVehicle = 7.5; // ~27 km/h

      final isRealPace = (paceDist >= 15.0 && speedOffice >= 0.8) || paceDist >= 35.0;
      final isRealDrive = (driveDist >= 15.0 && speedVehicle >= 0.8) || driveDist >= 35.0;

      expect(isRealPace, isFalse); // Office pacing rejected
      expect(isRealDrive, isTrue);  // Vehicle drive accepted
    });

    test('Clustered points within office bounds (< 0.0015 deg) detected correctly', () {
      final officePoints = [
        const LatLng(26.136200, 91.792400),
        const LatLng(26.136215, 91.792410),
      ];

      final bounds = LatLngBounds.fromPoints(officePoints);
      final latDiff = (bounds.north - bounds.south).abs();
      final lngDiff = (bounds.east - bounds.west).abs();

      // Diff is tiny (~0.000015 deg), bounds clustering check must trigger
      final isClustered = latDiff < 0.0015 && lngDiff < 0.0015;
      expect(isClustered, isTrue);
    });

    test('Anti-Spider-Web: Collapses 54 indoor bouncing coordinates to 0.0 KM', () {
      const officeAnchor = LatLng(26.136200, 91.792400);
      final List<LatLng> indoorBounces = [];
      // Generate 54 points bouncing within 35 meters
      for (int i = 0; i < 54; i++) {
        final offset = (i % 2 == 0 ? 0.0002 : -0.0002) * (i / 54.0);
        indoorBounces.add(LatLng(officeAnchor.latitude + offset, officeAnchor.longitude + offset));
      }

      final bool hasLeftAnchor = indoorBounces.any(
        (p) => Geolocator.distanceBetween(officeAnchor.latitude, officeAnchor.longitude, p.latitude, p.longitude) >= 50.0
      );

      expect(hasLeftAnchor, isFalse); // Never left office compound
    });

    test('Road trip breakout: Rider moving down street breaks out of anchor zone', () {
      const startPt = LatLng(27.492400, 95.346800); // Tinsukia start
      const downStreet1 = LatLng(27.493000, 95.347500); // ~100m away down street

      final dist = Geolocator.distanceBetween(startPt.latitude, startPt.longitude, downStreet1.latitude, downStreet1.longitude);
      final bool hasLeftAnchor = dist >= 50.0;

      expect(dist, greaterThan(50.0));
      expect(hasLeftAnchor, isTrue); // Road trip successfully begins
    });
  });

  group('RouteMovementFilter - Stationary Table vs Real Walk & Highway', () {
    test('Phone motionless on table for 4 hours records 0.00 KM despite indoor GPS drift', () {
      final filter = RouteMovementFilter();
      final List<Map<String, dynamic>> waypoints = [];
      double totalKm = 0.0;
      DateTime t = DateTime(2026, 12, 2, 10, 0, 0);

      // Motionless on desk (accelerometer active, no movement for minutes/hours)
      const tableStill = MotionSnapshot(sensorActive: true, secondsSinceMotion: 180, recentSteps: 0);

      // Start pin at Century Plaza Guwahati (26.1362, 91.7924)
      final r0 = filter.evaluate(
        sample: GpsSample(lat: 26.136200, lng: 91.792400, accuracy: 18.0, speedMps: 0.0, timestamp: t),
        waypoints: waypoints,
        motion: tableStill,
      );
      waypoints.addAll(r0.addedWaypoints);
      totalKm += r0.addedKm;

      // Simulate 4 hours of noisy indoor drift jumping 40m - 95m every 10 minutes
      final bounces = [
        (26.136650, 91.792950, 55.0), // ~70m NE
        (26.135600, 91.792850, 48.0), // ~80m SE (triangle bounce!)
        (26.136220, 91.792410, 22.0), // back to desk
        (26.136900, 91.792100, 75.0), // ~85m NW
        (26.136190, 91.792390, 19.0), // back to desk
      ];

      for (final b in bounces) {
        t = t.add(const Duration(minutes: 45));
        final res = filter.evaluate(
          sample: GpsSample(lat: b.$1, lng: b.$2, accuracy: b.$3, speedMps: 0.2, timestamp: t),
          waypoints: waypoints,
          motion: tableStill,
        );
        waypoints.addAll(res.addedWaypoints);
        totalKm += res.addedKm;
      }

      expect(totalKm, equals(0.0));
      expect(waypoints.length, equals(1));
    });

    test('Triangle zigzag GPS glitch without sensor still records 0.00 KM (hysteresis + accuracy check)', () {
      final filter = RouteMovementFilter();
      final List<Map<String, dynamic>> waypoints = [];
      double totalKm = 0.0;
      DateTime t = DateTime(2026, 12, 2, 11, 0, 0);

      // Sensor asleep / unavailable inside closed building
      const sensorAsleep = MotionSnapshot.unavailable;

      final r0 = filter.evaluate(
        sample: GpsSample(lat: 26.136200, lng: 91.792400, accuracy: 15.0, speedMps: 0.0, timestamp: t),
        waypoints: waypoints,
        motion: sensorAsleep,
      );
      waypoints.addAll(r0.addedWaypoints);

      // Jump 1: +55m East with crisp-ish accuracy (goes pending)
      t = t.add(const Duration(seconds: 12));
      final r1 = filter.evaluate(
        sample: GpsSample(lat: 26.136200, lng: 91.792950, accuracy: 25.0, speedMps: 0.3, timestamp: t),
        waypoints: waypoints,
        motion: sensorAsleep,
      );
      waypoints.addAll(r1.addedWaypoints);
      totalKm += r1.addedKm;

      // Jump 2: Swings across start to +70m SW (wild zigzag oscillation -> rejected, not committed!)
      t = t.add(const Duration(seconds: 12));
      final r2 = filter.evaluate(
        sample: GpsSample(lat: 26.135650, lng: 91.792100, accuracy: 26.0, speedMps: 0.1, timestamp: t),
        waypoints: waypoints,
        motion: sensorAsleep,
      );
      waypoints.addAll(r2.addedWaypoints);
      totalKm += r2.addedKm;

      // Jump 3: Snaps back to start point
      t = t.add(const Duration(seconds: 12));
      final r3 = filter.evaluate(
        sample: GpsSample(lat: 26.136210, lng: 91.792405, accuracy: 16.0, speedMps: 0.0, timestamp: t),
        waypoints: waypoints,
        motion: sensorAsleep,
      );
      waypoints.addAll(r3.addedWaypoints);
      totalKm += r3.addedKm;

      expect(totalKm, equals(0.0));
      expect(waypoints.length, equals(1));
    });

    test('Person walking 18 meters outdoors with real motion records movement accurately', () {
      final filter = RouteMovementFilter();
      final List<Map<String, dynamic>> waypoints = [];
      double totalKm = 0.0;
      DateTime t = DateTime(2026, 12, 2, 12, 0, 0);

      const walkingMotion = MotionSnapshot(sensorActive: true, secondsSinceMotion: 1, recentSteps: 14);

      // Start outdoors
      final r0 = filter.evaluate(
        sample: GpsSample(lat: 26.136200, lng: 91.792400, accuracy: 8.0, speedMps: 0.0, timestamp: t),
        waypoints: waypoints,
        motion: walkingMotion,
      );
      waypoints.addAll(r0.addedWaypoints);

      // Walk ~18m North (0.000162 deg lat ~ 18m)
      t = t.add(const Duration(seconds: 12));
      final r1 = filter.evaluate(
        sample: GpsSample(lat: 26.136362, lng: 91.792400, accuracy: 10.0, speedMps: 1.4, timestamp: t),
        waypoints: waypoints,
        motion: walkingMotion,
      );
      waypoints.addAll(r1.addedWaypoints);
      totalKm += r1.addedKm;
      expect(r1.decision, equals(MovementDecision.candidatePending));

      // Next fix confirms agent stayed ~18-20m away from start
      t = t.add(const Duration(seconds: 8));
      final r2 = filter.evaluate(
        sample: GpsSample(lat: 26.136370, lng: 91.792405, accuracy: 9.0, speedMps: 0.2, timestamp: t),
        waypoints: waypoints,
        motion: walkingMotion,
      );
      waypoints.addAll(r2.addedWaypoints);
      totalKm += r2.addedKm;

      expect(r2.decision, equals(MovementDecision.committed));
      expect(totalKm, greaterThan(0.015));
      expect(totalKm, lessThan(0.025));
      expect(waypoints.length, equals(2));
    });

    test('Mid-shift 3-hour stop in closed building adds 0.00 KM then resumes highway tracking cleanly', () {
      final filter = RouteMovementFilter();
      final List<Map<String, dynamic>> waypoints = [];
      double totalKm = 0.0;
      DateTime t = DateTime(2026, 12, 2, 10, 0, 0);

      const activeRide = MotionSnapshot(sensorActive: true, secondsSinceMotion: 1, recentSteps: 0);
      const buildingStop = MotionSnapshot(sensorActive: true, secondsSinceMotion: 1200, recentSteps: 0);

      // Start
      waypoints.addAll(filter.evaluate(
        sample: GpsSample(lat: 27.488600, lng: 95.356800, accuracy: 10.0, speedMps: 0.0, timestamp: t),
        waypoints: waypoints,
        motion: activeRide,
      ).addedWaypoints);

      // Drive 500m on bike (speed 10 m/s = 36 km/h)
      t = t.add(const Duration(seconds: 50));
      final ride1 = filter.evaluate(
        sample: GpsSample(lat: 27.493100, lng: 95.356800, accuracy: 12.0, speedMps: 10.0, timestamp: t),
        waypoints: waypoints,
        motion: activeRide,
      );
      waypoints.addAll(ride1.addedWaypoints);
      totalKm += ride1.addedKm;
      final kmBeforeStop = totalKm;
      expect(kmBeforeStop, closeTo(0.50, 0.05));

      // Stop inside closed building for 3 hours with indoor cell/GPS drift
      for (int i = 0; i < 6; i++) {
        t = t.add(const Duration(minutes: 30));
        final drift = filter.evaluate(
          sample: GpsSample(
            lat: 27.493100 + (i % 2 == 0 ? 0.0005 : -0.0004),
            lng: 95.356800 + (i % 2 == 0 ? 0.0004 : -0.0005),
            accuracy: 65.0,
            speedMps: 0.0,
            timestamp: t,
          ),
          waypoints: waypoints,
          motion: buildingStop,
        );
        waypoints.addAll(drift.addedWaypoints);
        totalKm += drift.addedKm;
      }

      // Distance MUST remain frozen during 3-hour building stop
      expect(totalKm, equals(kmBeforeStop));

      // Resume riding 500m further on highway
      t = t.add(const Duration(seconds: 50));
      final ride2 = filter.evaluate(
        sample: GpsSample(lat: 27.497600, lng: 95.356800, accuracy: 14.0, speedMps: 11.0, timestamp: t),
        waypoints: waypoints,
        motion: activeRide,
      );
      waypoints.addAll(ride2.addedWaypoints);
      totalKm += ride2.addedKm;

      expect(totalKm, closeTo(1.00, 0.08));
      expect(waypoints.length, equals(3));
    });

    test('Wi-Fi multipath jump to nearby shop (85m, speed 0.0) while phone sleeps on desk records 0.00 KM', () {
      final filter = RouteMovementFilter();
      final List<Map<String, dynamic>> waypoints = [];
      double totalKm = 0.0;
      DateTime t = DateTime(2026, 12, 2, 18, 0, 0);

      // Even if accelerometer slept (sensorActive: false)
      const sensorAsleep = MotionSnapshot.unavailable;

      waypoints.addAll(filter.evaluate(
        sample: GpsSample(lat: 26.136200, lng: 91.792400, accuracy: 14.0, speedMps: 0.0, timestamp: t),
        waypoints: waypoints,
        motion: sensorAsleep,
      ).addedWaypoints);

      // Simulate repeated Wi-Fi jumps to nearby showroom ~85m SE with good reported accuracy (18m) & speed 0
      for (int i = 0; i < 6; i++) {
        t = t.add(const Duration(seconds: 15));
        final targetLat = (i < 3) ? 26.135550 : 26.136550; // Showroom SE or Shop N
        final targetLng = (i < 3) ? 91.792950 : 91.792700;
        final res = filter.evaluate(
          sample: GpsSample(lat: targetLat, lng: targetLng, accuracy: 18.0, speedMps: 0.0, timestamp: t),
          waypoints: waypoints,
          motion: sensorAsleep,
        );
        waypoints.addAll(res.addedWaypoints);
        totalKm += res.addedKm;
      }

      expect(totalKm, equals(0.0));
      expect(waypoints.length, equals(1));
    });

    test('isStationarySpiderWeb detects 0.91 KM indoor compound zigzag while preserving 18m walks & rides', () {
      final spiderWeb = [
        {'lat': 26.136200, 'lng': 91.792400, 'speed': 0.0},
        {'lat': 26.135550, 'lng': 91.792950, 'speed': 0.1},
        {'lat': 26.136210, 'lng': 91.792410, 'speed': 0.0},
        {'lat': 26.135540, 'lng': 91.792960, 'speed': 0.2},
        {'lat': 26.136205, 'lng': 91.792405, 'speed': 0.0},
        {'lat': 26.135560, 'lng': 91.792940, 'speed': 0.1},
        {'lat': 26.136200, 'lng': 91.792400, 'speed': 0.0},
      ];
      expect(RouteMovementFilter.isStationarySpiderWeb(spiderWeb), isTrue);

      final realShortWalk = [
        {'lat': 26.136200, 'lng': 91.792400, 'speed': 0.0},
        {'lat': 26.136362, 'lng': 91.792400, 'speed': 1.4},
      ];
      expect(RouteMovementFilter.isStationarySpiderWeb(realShortWalk), isFalse);
    });

    test('Pocket / smooth-mount road travel (3+ KM, acc 42m, isPhysicallyStill) still records full route', () {
      final filter = RouteMovementFilter();
      final List<Map<String, dynamic>> waypoints = [];
      double totalKm = 0.0;
      DateTime t = DateTime(2026, 12, 7, 13, 0, 0);

      // Simulate accelerometer throttled / smooth handlebar mount reporting motionless
      const throttledSensor = MotionSnapshot(
        sensorActive: true,
        secondsSinceMotion: 180,
        recentSteps: 0,
      );

      // 1. Start at Tinsukia office
      waypoints.addAll(filter.evaluate(
        sample: GpsSample(lat: 27.488717, lng: 95.356971, accuracy: 4.0, speedMps: 0.2, timestamp: t),
        waypoints: waypoints,
        motion: throttledSensor,
      ).addedWaypoints);
      expect(waypoints.length, equals(1));

      // 2. Single stray 180m cell bounce while still at office -> must NOT commit
      t = t.add(const Duration(seconds: 15));
      filter.evaluate(
        sample: GpsSample(lat: 27.490300, lng: 95.356971, accuracy: 48.0, speedMps: 0.0, timestamp: t),
        waypoints: waypoints,
        motion: throttledSensor,
      );
      t = t.add(const Duration(seconds: 12));
      final snapBack = filter.evaluate(
        sample: GpsSample(lat: 27.488725, lng: 95.356975, accuracy: 10.0, speedMps: 0.0, timestamp: t),
        waypoints: waypoints,
        motion: throttledSensor,
      );
      expect(snapBack.addedWaypoints, isEmpty);
      expect(waypoints.length, equals(1));

      // 3. Genuine 3+ KM highway ride with 42m pocket accuracy & missing speed (0.0 m/s) or slow 2.5 m/s
      final coords = [
        (27.4910, 95.3500, 42.0, 0.0),  // ~730m W -> enters candidate
        (27.4915, 95.3490, 40.0, 0.0),  // ~115m further -> confirms candidate!
        (27.4945, 95.3400, 38.0, 2.5),  // slow city traffic (2.5 m/s, 38m acc)
        (27.4950, 95.3390, 36.0, 2.5),  // confirms
        (27.498374, 95.327317, 15.0, 8.0), // reaches Dihingia Gaon highway speed
      ];
      for (final c in coords) {
        t = t.add(const Duration(seconds: 40));
        final res = filter.evaluate(
          sample: GpsSample(lat: c.$1, lng: c.$2, accuracy: c.$3, speedMps: c.$4, timestamp: t),
          waypoints: waypoints,
          motion: throttledSensor,
        );
        waypoints.addAll(res.addedWaypoints);
        totalKm += res.addedKm;
      }

      expect(waypoints.length, greaterThanOrEqualTo(4));
      expect(totalKm, greaterThan(2.5));
    });

    test('Distance location sampler selects 3-to-5 evenly spaced waypoints (~6-8 KM spacing)', () {
      // Simulate 40 KM linear route across 41 points (~1 KM apart)
      final route40km = List<Map<String, dynamic>>.generate(41, (i) {
        return {
          'lat': 27.4887 + (i * 0.009), // ~1.0 KM north per step
          'lng': 95.3570,
        };
      });
      final idx40 = RouteMovementFilter.pickDistanceSampledIndices(route40km, fallbackKm: 40);
      expect(idx40.length, equals(4));
      expect(idx40.first, equals(0));
      expect(idx40.last, equals(40));

      // Simulate 24 KM route -> 4 points (~6-8 KM apart)
      final route24km = route40km.sublist(0, 25);
      final idx24 = RouteMovementFilter.pickDistanceSampledIndices(route24km, fallbackKm: 24);
      expect(idx24.length, equals(4));

      // Simulate 55 KM route -> 5 points
      final route55km = List<Map<String, dynamic>>.generate(56, (i) {
        return {'lat': 27.4887 + (i * 0.009), 'lng': 95.3570};
      });
      final idx55 = RouteMovementFilter.pickDistanceSampledIndices(route55km, fallbackKm: 55);
      expect(idx55.length, equals(5));
    });
  });
}
