import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:geocoding/geocoding.dart';
import 'package:geolocator/geolocator.dart';

class LocationService {
  static const MethodChannel _channel = MethodChannel('com.dhanpurna.fuelapp/system');
  static const EventChannel _eventChannel = EventChannel('com.dhanpurna.fuelapp/location_events');

  Position? _lastGeocodedPos;
  Stream<dynamic>? _waypointEventStream;

  Stream<dynamic> get waypointEvents {
    _waypointEventStream ??= _eventChannel.receiveBroadcastStream();
    return _waypointEventStream!;
  }

  /// Starts the sticky native Android Foreground Service (~5 MB RAM, survives app close / Recents swipe).
  Future<bool> startPersistentTrackingService({
    Position? seedStartPos,
    String? userId,
    String? tripId,
  }) async {
    try {
      bool serviceEnabled = await Geolocator.isLocationServiceEnabled();
      if (!serviceEnabled) {
        debugPrint('Location services are disabled on device.');
      }

      LocationPermission permission = await Geolocator.checkPermission();
      if (permission == LocationPermission.denied) {
        permission = await Geolocator.requestPermission();
      }

      if (seedStartPos != null) {
        await seedStartWaypoint(seedStartPos);
      }

      final bool? started = await _channel.invokeMethod<bool>('startBackgroundService', {
        'userId': userId ?? '',
        'tripId': tripId ?? '',
      });
      return started == true;
    } catch (e) {
      debugPrint('startPersistentTrackingService error: $e');
      return false;
    }
  }

  Future<bool> isNetworkAvailable() async {
    try {
      final bool? online = await _channel.invokeMethod<bool>('isNetworkAvailable');
      return online ?? true;
    } catch (_) {
      return true;
    }
  }

  Future<void> seedStartWaypoint(Position pos) async {
    try {
      await _channel.invokeMethod('seedStartWaypoint', {
        'lat': pos.latitude,
        'lng': pos.longitude,
        'accuracy': pos.accuracy,
        'speed': pos.speed,
        'timestampMs': pos.timestamp.millisecondsSinceEpoch,
      });
    } catch (e) {
      debugPrint('seedStartWaypoint error: $e');
    }
  }

  Future<List<Map<String, dynamic>>> getNativeTrackedWaypoints() async {
    try {
      final raw = await _channel.invokeListMethod<dynamic>('getTrackedWaypoints');
      if (raw == null) return [];
      return raw.map((item) => Map<String, dynamic>.from(item as Map)).toList();
    } catch (e) {
      debugPrint('getNativeTrackedWaypoints error: $e');
      return [];
    }
  }

  Future<void> stopPersistentTrackingService({bool clearTrack = true}) async {
    _lastGeocodedPos = null;
    try {
      await _channel.invokeMethod('stopBackgroundService');
      if (clearTrack) {
        await _channel.invokeMethod('clearTrackedWaypoints');
      }
    } catch (e) {
      debugPrint('stopPersistentTrackingService error: $e');
    }
  }

  Future<void> clearNativeTrack() async {
    _lastGeocodedPos = null;
    try {
      await _channel.invokeMethod('clearTrackedWaypoints');
    } catch (e) {
      debugPrint('clearNativeTrack error: $e');
    }
  }

  bool shouldGeocode(double lat, double lng) {
    if (_lastGeocodedPos == null) return true;
    final dist = Geolocator.distanceBetween(
      _lastGeocodedPos!.latitude,
      _lastGeocodedPos!.longitude,
      lat,
      lng,
    );
    return dist >= 3000.0;
  }

  void markGeocoded(double lat, double lng) {
    _lastGeocodedPos = Position(
      latitude: lat,
      longitude: lng,
      timestamp: DateTime.now(),
      accuracy: 0,
      altitude: 0,
      altitudeAccuracy: 0,
      heading: 0,
      headingAccuracy: 0,
      speed: 0,
      speedAccuracy: 0,
    );
  }

  Future<Position?> getCurrentPositionSafe() async {
    try {
      final lastKnown = await Geolocator.getLastKnownPosition();
      if (lastKnown != null) {
        final ageInSec = DateTime.now().difference(lastKnown.timestamp).inSeconds.abs();
        if (ageInSec < 25 && lastKnown.accuracy <= 35.0) {
          return lastKnown;
        }
      }
    } catch (_) {}

    try {
      final pos = await Geolocator.getCurrentPosition(
        desiredAccuracy: LocationAccuracy.high,
        timeLimit: const Duration(seconds: 5),
      );
      if (pos.accuracy <= 100.0) return pos;
    } catch (_) {}

    try {
      final lastKnown = await Geolocator.getLastKnownPosition();
      if (lastKnown != null) {
        final ageInSec = DateTime.now().difference(lastKnown.timestamp).inSeconds.abs();
        if (ageInSec < 90 && lastKnown.accuracy <= 65.0) {
          return lastKnown;
        }
      }
    } catch (_) {}
    return null;
  }

  Future<Position> getCurrentLocation() async {
    return await Geolocator.getCurrentPosition(
      desiredAccuracy: LocationAccuracy.high,
    );
  }

  Future<String> getAddressFromLatLng(double lat, double lng) async {
    try {
      List<Placemark> placemarks = await placemarkFromCoordinates(lat, lng)
          .timeout(const Duration(seconds: 3));
      if (placemarks.isNotEmpty) {
        Placemark place = placemarks[0];
        final List<String> parts = [];
        void addUnique(String? val) {
          final v = val?.trim() ?? '';
          if (v.isNotEmpty && !parts.any((e) => e.toLowerCase() == v.toLowerCase())) {
            parts.add(v);
          }
        }
        addUnique(place.subLocality);
        addUnique(place.locality);
        if (parts.isEmpty) addUnique(place.street);
        if (parts.isEmpty) addUnique(place.subAdministrativeArea);
        if (parts.isNotEmpty) return parts.join(', ');
      }
      return 'Address not found';
    } catch (e) {
      return 'Failed to get address';
    }
  }
}
