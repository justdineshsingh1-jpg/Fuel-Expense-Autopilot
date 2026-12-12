import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:geolocator/geolocator.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../models/trip_log.dart';
import '../models/fuel_bill.dart';
import '../services/trip_service.dart';
import '../services/location_service.dart';
import '../services/motion_service.dart';
import '../utils/route_movement_filter.dart';
import 'auth_provider.dart';

class TripProvider with ChangeNotifier {
  final TripService _tripService = TripService();
  final LocationService _locationService = LocationService();
  final MotionService _motionService = MotionService();
  AuthProvider? _authProvider;

  List<TripLog> _trips = [];
  bool _isLoading = false;

  // Active Trip State
  bool _isTripActive = false;
  List<Map<String, dynamic>> _currentWaypoints = [];
  String? _activeTripId;
  String _startReading = '0';
  String _startOdometerImageUrl = '';
  double _liveDistance = 0.0;
  String _currentAddress = 'Locating...';
  double _fuelAmount = 0.0;
  double _miscAmount = 0.0;
  String _miscRemarks = '';
  String? _fuelBillUrl;
  String? _miscBillUrl;
  String _vehicleType = '2 Wheeler';
  String _fuelType = 'Petrol';

  StreamSubscription<dynamic>? _waypointSub;
  int _lastSyncedServerCount = 0;
  bool _isOnline = true;

  // Persistence Key (stores lightweight shift metadata ONLY; waypoints live in native active_route.jsonl)
  static const String _activeTripPrefsKey = 'persisted_active_trip_state';
  static const String _preferredVehiclePrefsKey = 'preferred_vehicle_type';
  DateTime? _activeTripStartedAt;
  String? _justEndedTripId;

  List<TripLog> get trips => _trips;
  bool get isLoading => _isLoading;
  bool get isTripActive => _isTripActive;
  String? get activeTripId => _activeTripId;
  DateTime? get activeTripStartedAt => _activeTripStartedAt;
  String get startReading => _startReading;
  String get startOdometerImageUrl => _startOdometerImageUrl;
  double get liveDistance => _liveDistance;
  String get currentAddress => _currentAddress;
  int get currentWaypointsCount => _currentWaypoints.length;
  List<Map<String, dynamic>> get currentWaypoints => List.unmodifiable(_currentWaypoints);
  double get fuelAmount => _fuelAmount;
  double get miscAmount => _miscAmount;
  String? get fuelBillUrl => _fuelBillUrl;
  String? get miscBillUrl => _miscBillUrl;
  String get miscRemarks => _miscRemarks;
  String get vehicleType => _vehicleType;
  String get fuelType => _fuelType;
  bool get isOnline => _isOnline;

  // Check if active trip is stale (from yesterday or >16 hours old)
  bool get isActiveTripStale {
    if (!_isTripActive || _activeTripStartedAt == null) return false;
    final now = DateTime.now();
    final isToday = _activeTripStartedAt!.year == now.year &&
        _activeTripStartedAt!.month == now.month &&
        _activeTripStartedAt!.day == now.day;
    return !isToday || now.difference(_activeTripStartedAt!).inHours >= 16;
  }

  // ----------------------------------------------------
  // LOCAL ACTIVE TRIP METADATA PERSISTENCE (Low-Memory)
  // ----------------------------------------------------
  Future<void> _saveActiveTripLocally() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      if (!_isTripActive) {
        await prefs.remove(_activeTripPrefsKey);
        return;
      }
      // Keep SharedPreferences payload tiny (~400 bytes); full polyline persists in native active_route.jsonl
      final data = {
        'isTripActive': _isTripActive,
        'activeTripId': _activeTripId,
        'userId': _authProvider?.user?.id ?? '',
        'startedAt': _activeTripStartedAt?.toIso8601String() ?? DateTime.now().toIso8601String(),
        'startReading': _startReading,
        'startOdometerImageUrl': _startOdometerImageUrl,
        'liveDistance': _liveDistance,
        'currentAddress': _currentAddress,
        'fuelAmount': _fuelAmount,
        'fuelBillUrl': _fuelBillUrl,
        'miscAmount': _miscAmount,
        'miscBillUrl': _miscBillUrl,
        'miscRemarks': _miscRemarks,
        'vehicleType': _vehicleType,
        'fuelType': _fuelType,
      };
      await prefs.setString(_activeTripPrefsKey, jsonEncode(data));
    } catch (e) {
      debugPrint("Error saving active trip locally: $e");
    }
  }

  Future<void> init(AuthProvider auth) async {
    _authProvider = auth;
    try {
      final prefs = await SharedPreferences.getInstance();
      final savedVehicle = prefs.getString(_preferredVehiclePrefsKey);
      if (savedVehicle != null && (savedVehicle == '2 Wheeler' || savedVehicle == '4 Wheeler')) {
        _vehicleType = savedVehicle;
      }
    } catch (_) {}
    await _restoreActiveTripLocally();
    if (auth.isAuthenticated) {
      loadTrips();
    }
  }

  double _computeDistanceKm(List<Map<String, dynamic>> pts) {
    if (pts.length < 2) return 0.0;
    double totalMeters = 0.0;
    for (int i = 0; i < pts.length - 1; i++) {
      final lat1 = (pts[i]['lat'] as num?)?.toDouble() ?? 0.0;
      final lng1 = (pts[i]['lng'] as num?)?.toDouble() ?? 0.0;
      final lat2 = (pts[i + 1]['lat'] as num?)?.toDouble() ?? 0.0;
      final lng2 = (pts[i + 1]['lng'] as num?)?.toDouble() ?? 0.0;
      if (lat1 != 0.0 && lng1 != 0.0 && lat2 != 0.0 && lng2 != 0.0) {
        totalMeters += RouteMovementFilter.distanceMeters(lat1, lng1, lat2, lng2);
      }
    }
    return totalMeters / 1000.0;
  }

  Future<bool> _restoreActiveTripLocally() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final str = prefs.getString(_activeTripPrefsKey);
      if (str == null || str.isEmpty) return false;

      final data = jsonDecode(str);
      if (data['isTripActive'] == true) {
        DateTime? started;
        if (data['startedAt'] != null) {
          started = DateTime.tryParse(data['startedAt'].toString());
        }

        // Check if stored trip is stale (from prior calendar date or >16 hours old)
        if (started != null) {
          final now = DateTime.now();
          final isSameDay = started.year == now.year &&
              started.month == now.month &&
              started.day == now.day;
          if (!isSameDay || now.difference(started).inHours >= 16) {
            debugPrint("Discarding stale active trip from local prefs (${started.toIso8601String()})");
            await prefs.remove(_activeTripPrefsKey);
            await _locationService.stopPersistentTrackingService(clearTrack: true);
            _isTripActive = false;
            return false;
          }
        }

        _isTripActive = true;
        _activeTripStartedAt = started ?? DateTime.now();
        _activeTripId = data['activeTripId'];
        _startReading = data['startReading']?.toString() ?? '0';
        _startOdometerImageUrl = data['startOdometerImageUrl']?.toString() ?? '';
        _liveDistance = (data['liveDistance'] as num?)?.toDouble() ?? 0.0;
        _currentAddress = data['currentAddress']?.toString() ?? 'Locating...';
        _fuelAmount = (data['fuelAmount'] as num?)?.toDouble() ?? 0.0;
        _fuelBillUrl = data['fuelBillUrl']?.toString();
        _miscAmount = (data['miscAmount'] as num?)?.toDouble() ?? 0.0;
        _miscBillUrl = data['miscBillUrl']?.toString();
        _miscRemarks = data['miscRemarks']?.toString() ?? '';
        _vehicleType = data['vehicleType']?.toString() ?? _vehicleType;
        _fuelType = data['fuelType']?.toString() ?? 'Petrol';

        // Pull full crash-proof polyline from native active_route.jsonl
        final nativePts = await _locationService.getNativeTrackedWaypoints();
        if (nativePts.isNotEmpty) {
          _currentWaypoints = nativePts;
        } else if (data['waypoints'] != null && data['waypoints'] is List) {
          // Legacy fallback if shift started on older app version prior to upgrade
          _currentWaypoints = List<Map<String, dynamic>>.from(
            (data['waypoints'] as List).map((w) => Map<String, dynamic>.from(w)),
          );
        }

        if (RouteMovementFilter.isStationarySpiderWeb(_currentWaypoints) && _currentWaypoints.isNotEmpty) {
          _currentWaypoints = [_currentWaypoints.first];
          _liveDistance = 0.0;
        } else if (_currentWaypoints.isNotEmpty) {
          _liveDistance = _computeDistanceKm(_currentWaypoints);
        }

        // Ensure sticky background service is running & listen for updates
        await _startNativeTrackingLoop();
        _ensureActiveTripInList();
        await _saveActiveTripLocally();
        notifyListeners();
        return true;
      }
    } catch (e) {
      debugPrint("Error restoring active trip locally: $e");
    }
    return false;
  }

  Future<void> _startNativeTrackingLoop({Position? seedStartPos}) async {
    await _locationService.startPersistentTrackingService(
      seedStartPos: seedStartPos,
      userId: _authProvider?.user?.id,
      tripId: _activeTripId,
    );
    _isOnline = await _locationService.isNetworkAvailable();
    await _waypointSub?.cancel();
    _waypointSub = _locationService.waypointEvents.listen(
      (event) {
        if (event is Map && event['type'] == 'network') {
          final online = event['isOnline'] == true;
          if (_isOnline != online) {
            _isOnline = online;
            notifyListeners();
          }
          if (online) {
            loadTrips();
          }
        } else {
          syncNativeWaypoints();
        }
      },
      onError: (err) => debugPrint('Waypoint event error: $err'),
    );
    await syncNativeWaypoints();
  }

  /// Syncs confirmed waypoints persisted by the sticky native Android service into UI state.
  /// Crucially recovers any road segments recorded while the Flutter app was accidentally closed.
  Future<void> syncNativeWaypoints() async {
    if (!_isTripActive) return;
    try {
      final nativePts = await _locationService.getNativeTrackedWaypoints();
      if (nativePts.isEmpty) return;

      bool changed = false;
      if (_currentWaypoints.isEmpty) {
        _currentWaypoints = nativePts;
        changed = true;
      } else if (nativePts.length >= _currentWaypoints.length) {
        _currentWaypoints = nativePts;
        changed = true;
      } else {
        // Merge in case legacy memory list had initial points before upgrade
        final existingTs = _currentWaypoints.map((w) => w['timestamp']?.toString() ?? '').toSet();
        for (final p in nativePts) {
          final ts = p['timestamp']?.toString() ?? '';
          if (ts.isEmpty || !existingTs.contains(ts)) {
            _currentWaypoints.add(p);
            changed = true;
          }
        }
      }

      if (RouteMovementFilter.isStationarySpiderWeb(_currentWaypoints) && _currentWaypoints.isNotEmpty) {
        _currentWaypoints = [_currentWaypoints.first];
        _liveDistance = 0.0;
      } else {
        _liveDistance = _computeDistanceKm(_currentWaypoints);
      }

      // Opportunistic reverse geocode for display (once at start or every 3 km)
      if (_currentWaypoints.isNotEmpty) {
        final last = _currentWaypoints.last;
        final lat = (last['lat'] as num?)?.toDouble() ?? 0.0;
        final lng = (last['lng'] as num?)?.toDouble() ?? 0.0;
        if (lat != 0.0 && lng != 0.0 && _locationService.shouldGeocode(lat, lng)) {
          _locationService.markGeocoded(lat, lng);
          _locationService.getAddressFromLatLng(lat, lng).then((addr) {
            if (addr.isNotEmpty && addr != 'Address not found' && addr != 'Failed to get address') {
              _currentAddress = addr;
              if (_currentWaypoints.isNotEmpty) {
                _currentWaypoints.last['address'] = addr;
              }
              _saveActiveTripLocally();
              notifyListeners();
            }
          }).catchError((_) {});
        }
      }

      if (changed) {
        _ensureActiveTripInList();
        await _saveActiveTripLocally();
        notifyListeners();

        // Sync active track to server immediately every 2 new waypoints so Admin Live Map stays current
        if (_activeTripId != null &&
            _currentWaypoints.length >= 2 &&
            _currentWaypoints.length - _lastSyncedServerCount >= 2) {
          _lastSyncedServerCount = _currentWaypoints.length;
          _syncActiveWaypointsToServer();
        }
      }
    } catch (e) {
      debugPrint('syncNativeWaypoints error: $e');
    }
  }

  Future<void> _syncActiveWaypointsToServer() async {
    if (!_isTripActive || _activeTripId == null || _activeTripId!.startsWith('offline_')) return;
    try {
      await _tripService.saveTrip({
        'trip_id': _activeTripId,
        'user_id': _authProvider?.user?.id ?? '',
        'approval_status': 'active',
        'distance_km': _liveDistance,
        'waypoints': _currentWaypoints,
      });
    } catch (_) {}
  }

  void _ensureActiveTripInList() {
    if (!_isTripActive) return;
    final currentUserId = _authProvider?.user?.id ?? '';
    final startR = double.tryParse(_startReading) ?? 0.0;

    final activeItem = TripLog(
      id: _activeTripId ?? 'active_local',
      employeeId: currentUserId,
      date: DateTime.now(),
      startReading: startR,
      startOdometerImageUrl: _startOdometerImageUrl,
      endReading: startR,
      endOdometerImageUrl: '',
      distanceKm: _liveDistance,
      locations: [],
      fuelBill: (_fuelAmount > 0 || (_fuelBillUrl != null && _fuelBillUrl!.isNotEmpty))
          ? FuelBill(
              amount: _fuelAmount,
              imageUrl: _fuelBillUrl ?? '',
              fuelType: _fuelType,
              remarks: '',
            )
          : null,
      miscAmount: _miscAmount,
      miscBillUrl: _miscBillUrl,
      miscRemarks: _miscRemarks,
      status: 'Active',
      flags: [],
      vehicleType: _vehicleType,
    );

    final idx = _trips.indexWhere((t) => t.status.toLowerCase() == 'active' || (t.id != null && t.id == _activeTripId));
    if (idx >= 0) {
      _trips[idx] = activeItem;
    } else {
      _trips.insert(0, activeItem);
    }
  }

  bool _isFuelExpenseType(String type) {
    final lower = type.toLowerCase();
    return lower.contains('fuel') || lower.contains('petrol') || lower.contains('diesel');
  }

  String _extractFuelType(String type) {
    return type.toLowerCase().contains('diesel') ? 'Diesel' : 'Petrol';
  }

  Future<bool> addExpense(String type, double amount, String remarks, String imageUrl) async {
    try {
      if (_isFuelExpenseType(type)) {
        _fuelAmount += amount;
        _fuelBillUrl = imageUrl;
        _fuelType = _extractFuelType(type);
      } else {
        _miscAmount += amount;
        _miscRemarks += '$type: $remarks ($amount) | ';
        _miscBillUrl = imageUrl;
      }

      _ensureActiveTripInList();
      await _saveActiveTripLocally();
      notifyListeners();

      if (_isTripActive && _activeTripId != null) {
        try {
          final payload = {
            'trip_id': _activeTripId,
            'user_id': _authProvider?.user?.id ?? '',
            'approval_status': 'active',
            'fuel_amount': _fuelAmount,
            'fuel_bill_url': _fuelBillUrl,
            'fuel_type': _fuelType,
            'vehicle_type': _vehicleType,
            'misc_amount': _miscAmount,
            'misc_bill_url': _miscBillUrl,
            'misc_particulars': _miscRemarks,
          };
          final updated = await _tripService.saveTrip(payload);
          if (updated.fuelBill?.imageUrl != null && updated.fuelBill!.imageUrl.startsWith('http')) {
            _fuelBillUrl = updated.fuelBill!.imageUrl;
          }
          if (updated.miscBillUrl != null && updated.miscBillUrl!.startsWith('http')) {
            _miscBillUrl = updated.miscBillUrl;
          }
          _ensureActiveTripInList();
          await _saveActiveTripLocally();
          notifyListeners();
        } catch (e) {
          debugPrint("addExpense backend sync deferred: $e");
        }
      }
      return true;
    } catch (e) {
      debugPrint("addExpense error: $e");
      return false;
    }
  }

  Future<bool> editExpense(String type, double amount, String remarks, String imageUrl) async {
    try {
      if (_isFuelExpenseType(type)) {
        _fuelAmount = amount;
        _fuelBillUrl = imageUrl;
        _fuelType = _extractFuelType(type);
      } else {
        _miscAmount = amount;
        _miscRemarks = remarks;
        _miscBillUrl = imageUrl;
      }

      _ensureActiveTripInList();
      await _saveActiveTripLocally();
      notifyListeners();

      if (_isTripActive && _activeTripId != null) {
        try {
          final payload = {
            'trip_id': _activeTripId,
            'user_id': _authProvider?.user?.id ?? '',
            'approval_status': 'active',
            'fuel_amount': _fuelAmount,
            'fuel_bill_url': _fuelBillUrl,
            'fuel_type': _fuelType,
            'vehicle_type': _vehicleType,
            'misc_amount': _miscAmount,
            'misc_bill_url': _miscBillUrl,
            'misc_particulars': _miscRemarks,
          };
          final updated = await _tripService.saveTrip(payload);
          if (updated.fuelBill?.imageUrl != null && updated.fuelBill!.imageUrl.startsWith('http')) {
            _fuelBillUrl = updated.fuelBill!.imageUrl;
          }
          if (updated.miscBillUrl != null && updated.miscBillUrl!.startsWith('http')) {
            _miscBillUrl = updated.miscBillUrl;
          }
          _ensureActiveTripInList();
          await _saveActiveTripLocally();
          notifyListeners();
        } catch (e) {
          debugPrint("editExpense backend sync deferred: $e");
        }
      }
      return true;
    } catch (e) {
      debugPrint("editExpense error: $e");
      return false;
    }
  }

  Future<bool> updateTripBill({
    required String tripId,
    required String billType,
    required double amount,
    required String imageUrl,
    String? remarks,
    String? fuelType,
  }) async {
    try {
      final isFuel = _isFuelExpenseType(billType);
      final resolvedFuel = fuelType ?? _extractFuelType(billType);
      final payload = {
        'action': 'update_bill',
        'trip_id': tripId,
        'user_id': _authProvider?.user?.id ?? '',
        if (isFuel) 'fuel_amount': amount,
        if (isFuel) 'fuel_bill_url': imageUrl,
        if (isFuel) 'fuel_type': resolvedFuel,
        if (!isFuel) 'misc_amount': amount,
        if (!isFuel) 'misc_bill_url': imageUrl,
        if (!isFuel && remarks != null) 'misc_particulars': remarks,
      };

      await _tripService.saveTrip(payload);
      await loadTrips();
      return true;
    } catch (e) {
      debugPrint("updateTripBill error: $e");
      return false;
    }
  }

  DateTime? _lastPresencePingAt;

  void updateAuth(AuthProvider auth) {
    _authProvider = auth;
    if (auth.isAuthenticated) {
      _restoreActiveTripLocally().then((_) {
        loadTrips();
        sendPresenceLocationPing();
      });
    }
  }

  Future<void> sendPresenceLocationPing() async {
    final userId = _authProvider?.user?.id;
    if (userId == null || userId.isEmpty) return;
    final now = DateTime.now();
    if (_lastPresencePingAt != null && now.difference(_lastPresencePingAt!).inSeconds < 60) {
      return;
    }
    _lastPresencePingAt = now;
    try {
      final pos = await _locationService.getCurrentPositionSafe();
      if (pos == null || pos.latitude == 0.0 || pos.longitude == 0.0) return;
      await _tripService.sendPresencePing(
        userId: userId,
        lat: pos.latitude,
        lng: pos.longitude,
        accuracy: pos.accuracy,
        speed: pos.speed,
        distanceKm: _isTripActive ? _liveDistance : null,
        tripId: _isTripActive ? _activeTripId : null,
        address: _currentAddress != 'Locating...' ? _currentAddress : null,
      );
    } catch (_) {}
  }

  bool _isTripStale(TripLog trip) {
    final now = DateTime.now();
    final tripDate = trip.date;
    final isToday = tripDate.year == now.year &&
        tripDate.month == now.month &&
        tripDate.day == now.day;
    return !isToday || now.difference(tripDate).inHours >= 16;
  }

  Future<void> loadTrips() async {
    _isLoading = true;
    notifyListeners();
    try {
      final currentUserId = _authProvider?.user?.id;
      final serverTrips = await _tripService.getTrips(userId: currentUserId);
      if (serverTrips.isNotEmpty) {
        _trips = serverTrips;
      }

      // Look for any active trip on server
      TripLog? serverActiveTrip;
      for (final t in _trips) {
        if (t.status.toLowerCase() == 'active') {
          if (_justEndedTripId != null && (t.id == _justEndedTripId || t.id == null)) {
            continue;
          }
          if (_isTripStale(t)) {
            debugPrint("Auto-retiring stale server active trip: ${t.id} from ${t.date}");
            if (t.id != null && !t.id!.startsWith('offline_')) {
              try {
                _tripService.saveTrip({
                  'trip_id': t.id,
                  'user_id': currentUserId ?? '',
                  'approval_status': 'abandoned',
                });
              } catch (_) {}
            }
            continue;
          }
          serverActiveTrip = t;
          break;
        }
      }

      if (serverActiveTrip != null && !_isTripActive) {
        _isTripActive = true;
        _activeTripStartedAt = serverActiveTrip.date;
        if (serverActiveTrip.id != null && !serverActiveTrip.id!.startsWith('offline_')) {
          _activeTripId = serverActiveTrip.id;
        }
        if (_startReading == '0' || _startReading.isEmpty) {
          _startReading = serverActiveTrip.startReading.toString();
        }
        if (_startOdometerImageUrl.isEmpty) {
          _startOdometerImageUrl = serverActiveTrip.startOdometerImageUrl;
        }
        if (serverActiveTrip.fuelBill != null && serverActiveTrip.fuelBill!.amount > 0) {
          if (_fuelAmount == 0.0 || _fuelBillUrl == null) {
            _fuelAmount = serverActiveTrip.fuelBill!.amount;
            _fuelBillUrl = serverActiveTrip.fuelBill!.imageUrl;
          }
        }
        if (serverActiveTrip.miscAmount > 0) {
          if (_miscAmount == 0.0 || _miscBillUrl == null) {
            _miscAmount = serverActiveTrip.miscAmount;
            _miscBillUrl = serverActiveTrip.miscBillUrl;
            _miscRemarks = serverActiveTrip.miscRemarks;
          }
        }
        await _startNativeTrackingLoop();
        await _saveActiveTripLocally();
      } else if (_isTripActive) {
        await syncNativeWaypoints();
      }

      _ensureActiveTripInList();
    } catch (e) {
      debugPrint("loadTrips error: $e");
    } finally {
      _isLoading = false;
      notifyListeners();
    }
  }

  Future<void> abandonActiveOrStaleTrip() async {
    _isLoading = true;
    notifyListeners();
    try {
      final tripIdToAbandon = _activeTripId;
      await _waypointSub?.cancel();
      _waypointSub = null;
      await _locationService.stopPersistentTrackingService(clearTrack: true);
      _isTripActive = false;
      _activeTripId = null;
      _activeTripStartedAt = null;
      _currentWaypoints = [];
      _liveDistance = 0.0;
      _lastSyncedServerCount = 0;
      _currentAddress = 'Locating...';
      _startReading = '0';
      _startOdometerImageUrl = '';
      _fuelAmount = 0.0;
      _miscAmount = 0.0;
      _miscRemarks = '';
      _fuelBillUrl = null;
      _miscBillUrl = null;

      final prefs = await SharedPreferences.getInstance();
      await prefs.remove(_activeTripPrefsKey);

      if (tripIdToAbandon != null && !tripIdToAbandon.startsWith('offline_')) {
        try {
          await _tripService.saveTrip({
            'trip_id': tripIdToAbandon,
            'user_id': _authProvider?.user?.id ?? '',
            'approval_status': 'abandoned',
          });
        } catch (_) {}
      }

      _trips.removeWhere((t) => t.status.toLowerCase() == 'active' || t.id == tripIdToAbandon);
    } catch (e) {
      debugPrint("Error abandoning trip: $e");
    } finally {
      _isLoading = false;
      notifyListeners();
      loadTrips();
    }
  }

  Future<bool> startTrip(String startReading, String imageUrl, {String vehicleType = '2 Wheeler'}) async {
    _isLoading = true;
    notifyListeners();
    try {
      _justEndedTripId = null;
      _startReading = startReading;
      _startOdometerImageUrl = imageUrl;
      _vehicleType = vehicleType;
      _fuelType = 'Petrol';
      try {
        final prefs = await SharedPreferences.getInstance();
        await prefs.setString(_preferredVehiclePrefsKey, vehicleType);
      } catch (_) {}
      _fuelAmount = 0.0;
      _miscAmount = 0.0;
      _miscRemarks = '';
      _fuelBillUrl = null;
      _miscBillUrl = null;
      _currentWaypoints = [];
      _liveDistance = 0.0;
      _lastSyncedServerCount = 0;
      _currentAddress = 'Locating...';
      _isTripActive = true;
      _activeTripStartedAt = DateTime.now();

      _activeTripId = 'trip_${DateTime.now().millisecondsSinceEpoch}';

      await _locationService.clearNativeTrack();

      // Immediately capture start GPS coordinates
      Position? startPos = await _locationService.getCurrentPositionSafe();
      if (startPos != null) {
        _currentWaypoints.add({
          'lat': startPos.latitude,
          'lng': startPos.longitude,
          'mode': 'start',
          'timestamp': startPos.timestamp.toIso8601String(),
          'accuracy': startPos.accuracy,
          'speed': startPos.speed,
        });
      }

      await _saveActiveTripLocally();

      // Start sticky low-memory native Android tracking service
      await _startNativeTrackingLoop(seedStartPos: startPos);

      final payload = {
        'user_id': _authProvider?.user?.id ?? '',
        'approval_status': 'active',
        'start_reading': startReading,
        'start_odometer_image_url': imageUrl,
        'start_capture_timestamp': DateTime.now().toIso8601String(),
        'vehicle_type': _vehicleType,
        if (startPos != null) 'start_lat': startPos.latitude,
        if (startPos != null) 'start_lng': startPos.longitude,
      };

      final activeTrip = await _tripService.saveTrip(payload);
      if (activeTrip.id != null && !activeTrip.id!.startsWith('offline_')) {
        _activeTripId = activeTrip.id;
        // Update native service prefs with real backend trip UUID for live heartbeat monitoring
        await _locationService.startPersistentTrackingService(
          userId: _authProvider?.user?.id,
          tripId: _activeTripId,
        );
        await _saveActiveTripLocally();
      }

      _ensureActiveTripInList();

      _isLoading = false;
      notifyListeners();
      return true;
    } catch (e) {
      debugPrint("startTrip error: $e");
      _ensureActiveTripInList();
      _isLoading = false;
      notifyListeners();
      return true;
    }
  }

  Future<bool> endTrip(String endReading, String imageUrl, double fallbackFuel, double fallbackMisc, String fallbackRemarks) async {
    _isLoading = true;
    notifyListeners();
    try {
      // CRITICAL: Recover all waypoints recorded by native sticky service (even if UI app was closed mid-trip)
      await syncNativeWaypoints();

      final motion = await _motionService.getMotionSnapshot();
      Position? endPos = await _locationService.getCurrentPositionSafe();
      if (endPos != null) {
        bool appendEnd = true;
        if (_currentWaypoints.isNotEmpty) {
          final last = _currentWaypoints.last;
          final dist = RouteMovementFilter.distanceMeters(
            (last['lat'] as num).toDouble(),
            (last['lng'] as num).toDouble(),
            endPos.latitude,
            endPos.longitude,
          );
          if (dist < 15.0 || (motion.isPhysicallyStill && dist < 120.0) || (dist < 120.0 && endPos.accuracy > 45.0)) {
            appendEnd = false;
          }
        }
        if (appendEnd) {
          _currentWaypoints.add({
            'lat': endPos.latitude,
            'lng': endPos.longitude,
            'mode': 'end',
            'timestamp': endPos.timestamp.toIso8601String(),
            'accuracy': endPos.accuracy,
            'speed': endPos.speed,
          });
        }
      }

      await _waypointSub?.cancel();
      _waypointSub = null;
      await _locationService.stopPersistentTrackingService(clearTrack: true);

      // Collect 3 to 5 evenly distance-spaced location addresses across the route before upload
      await _enrichSampledRouteAddresses(endReading);

      _justEndedTripId = _activeTripId;

      final payload = {
        'trip_id': _activeTripId,
        'user_id': _authProvider?.user?.id ?? '',
        'approval_status': 'pending',
        'start_reading': _startReading,
        'start_odometer_image_url': _startOdometerImageUrl,
        'end_reading': endReading,
        'end_odometer_image_url': imageUrl,
        'end_capture_timestamp': DateTime.now().toIso8601String(),
        'waypoints': _currentWaypoints,
        if (_currentWaypoints.isNotEmpty) 'end_lat': _currentWaypoints.last['lat'],
        if (_currentWaypoints.isNotEmpty) 'end_lng': _currentWaypoints.last['lng'],
        if (endPos != null && _currentWaypoints.isEmpty) 'end_lat': endPos.latitude,
        if (endPos != null && _currentWaypoints.isEmpty) 'end_lng': endPos.longitude,
        if (_currentWaypoints.isNotEmpty) 'start_lat': _currentWaypoints.first['lat'],
        if (_currentWaypoints.isNotEmpty) 'start_lng': _currentWaypoints.first['lng'],
        'fuel_amount': _fuelAmount,
        'fuel_bill_url': _fuelBillUrl,
        'fuel_type': _fuelType,
        'vehicle_type': _vehicleType,
        'misc_amount': _miscAmount,
        'misc_bill_url': _miscBillUrl,
        'misc_particulars': _miscRemarks.isEmpty ? 'Ended via app' : _miscRemarks,
      };

      _isTripActive = false;
      _activeTripStartedAt = null;
      await _saveActiveTripLocally();

      final completedTrip = await _tripService.saveTrip(payload);

      _trips.removeWhere((t) => t.id == _activeTripId || (t.id != null && t.id == completedTrip.id) || t.status.toLowerCase() == 'active');
      _trips.insert(0, completedTrip);

      _currentWaypoints = [];
      _liveDistance = 0.0;
      _lastSyncedServerCount = 0;
      _currentAddress = 'Locating...';
      _fuelAmount = 0.0;
      _miscAmount = 0.0;
      _miscRemarks = '';
      _fuelBillUrl = null;
      _miscBillUrl = null;
      _activeTripId = null;
      _isLoading = false;
      notifyListeners();

      loadTrips();
      return true;
    } catch (e) {
      debugPrint("endTrip error: $e");
      _isTripActive = false;
      _activeTripStartedAt = null;
      await _saveActiveTripLocally();
      _isLoading = false;
      notifyListeners();
      return false;
    }
  }

  Future<void> _enrichSampledRouteAddresses(String endReadingStr) async {
    if (_currentWaypoints.isEmpty) return;
    try {
      final double startR = double.tryParse(_startReading) ?? 0.0;
      final double endR = double.tryParse(endReadingStr) ?? startR;
      final double claimedKm = endR >= startR ? (endR - startR) : _liveDistance;
      final indices = RouteMovementFilter.pickDistanceSampledIndices(
        _currentWaypoints,
        fallbackKm: claimedKm > 0 ? claimedKm : _liveDistance,
      );

      final List<Future<void>> tasks = [];
      for (final idx in indices) {
        final wp = _currentWaypoints[idx];
        final existingAddr = wp['address']?.toString().trim() ?? '';
        if (existingAddr.isNotEmpty) continue;
        final lat = (wp['lat'] as num?)?.toDouble() ?? 0.0;
        final lng = (wp['lng'] as num?)?.toDouble() ?? 0.0;
        if (lat == 0.0 || lng == 0.0) continue;

        tasks.add(
          _locationService.getAddressFromLatLng(lat, lng).then((addr) {
            if (addr.isNotEmpty &&
                addr != 'Address not found' &&
                addr != 'Failed to get address') {
              wp['address'] = addr;
            }
          }).catchError((_) {}),
        );
      }

      if (tasks.isNotEmpty) {
        await Future.wait(tasks).timeout(
          const Duration(seconds: 4),
          onTimeout: () => [],
        );
      }
    } catch (_) {}
  }

  @override
  void dispose() {
    _waypointSub?.cancel();
    super.dispose();
  }
}
