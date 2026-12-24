import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:geolocator/geolocator.dart';

class GpsPromptService {
  static const MethodChannel _channel = MethodChannel('com.dhanpurna.fuelapp/system');
  static bool _isDialogShowing = false;
  static DateTime? _lastDismissedAt;

  /// Invokes Google Play Services native Location / Location Accuracy dialog ("Turn on").
  /// Returns true if device location + high accuracy are active after the prompt.
  static Future<bool> requestNativeLocationTurnOn() async {
    try {
      final bool? enabled = await _channel.invokeMethod<bool>('ensureGpsEnabled');
      if (enabled == true) {
        return await Geolocator.isLocationServiceEnabled();
      }
    } catch (e) {
      debugPrint('Play Services location resolution unavailable: $e');
    }
    return await Geolocator.isLocationServiceEnabled();
  }

  /// Checks if GPS is enabled; if disabled, shows an in-app prompt instructing the agent
  /// to enable GPS and lets them turn it on in one tap via the native Android prompt or Settings.
  /// Returns true if GPS is enabled after handling, false otherwise.
  static Future<bool> ensureGpsWithPrompt(
    BuildContext context, {
    bool mandatory = false,
    bool lockActiveShift = false,
  }) async {
    bool isGpsOn = await Geolocator.isLocationServiceEnabled();
    if (isGpsOn) {
      // On mandatory checks (e.g. starting a shift), also verify High Accuracy / Play Services prompt
      if (mandatory) {
        await requestNativeLocationTurnOn();
      }
      return true;
    }

    if (!mandatory && !lockActiveShift) {
      // Avoid nagging on every micro-resume if agent recently dismissed
      if (_lastDismissedAt != null &&
          DateTime.now().difference(_lastDismissedAt!).inMinutes < 2) {
        return false;
      }
    }

    if (_isDialogShowing || !context.mounted) {
      return false;
    }

    _isDialogShowing = true;
    try {
      final bool? turnedOn = await showDialog<bool>(
        context: context,
        barrierDismissible: !mandatory && !lockActiveShift,
        builder: (ctx) => PopScope(
          canPop: !lockActiveShift,
          child: AlertDialog(
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
          title: Row(
            children: [
              Container(
                padding: const EdgeInsets.all(8),
                decoration: BoxDecoration(
                  color: Colors.red.shade50,
                  borderRadius: BorderRadius.circular(8),
                ),
                child: const Icon(Icons.location_off_rounded, color: Colors.red, size: 24),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: Text(
                  lockActiveShift ? 'GPS Locked During Active Shift' : 'GPS Location is Disabled',
                  style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 17),
                ),
              ),
            ],
          ),
          content: Text(
            lockActiveShift
                ? 'Your shift is currently active.\n\nGPS cannot remain disabled until your shift ends. Turn ON Location now to continue using the app.'
                : 'Your GPS location is currently turned off.\n\nPlease enable GPS / Location Accuracy so your live trip route and travel distance can be recorded properly.',
            style: const TextStyle(fontSize: 14, color: Colors.black87, height: 1.4),
          ),
          actions: [
            if (!lockActiveShift)
              TextButton(
                onPressed: () {
                  _lastDismissedAt = DateTime.now();
                  Navigator.pop(ctx, false);
                },
                child: Text(
                  mandatory ? 'Cancel' : 'Later',
                  style: const TextStyle(color: Colors.grey),
                ),
              ),
            ElevatedButton.icon(
              style: ElevatedButton.styleFrom(
                backgroundColor: const Color(0xFF1D5BB5),
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
              ),
              icon: const Icon(Icons.gps_fixed, color: Colors.white, size: 18),
              label: const Text(
                'Enable GPS',
                style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold),
              ),
              onPressed: () async {
                bool ok = await requestNativeLocationTurnOn();
                if (!ok) {
                  await Geolocator.openLocationSettings();
                  await Future.delayed(const Duration(milliseconds: 500));
                  ok = await Geolocator.isLocationServiceEnabled();
                }
                if (ctx.mounted && (!lockActiveShift || ok)) {
                  Navigator.pop(ctx, ok);
                }
              },
            ),
          ],
          ),
        ),
      );

      if (turnedOn == true) {
        return true;
      }
      return await Geolocator.isLocationServiceEnabled();
    } finally {
      _isDialogShowing = false;
    }
  }
}
