import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

class MotionSnapshot {
  final bool sensorActive;
  final int secondsSinceMotion;
  final int recentSteps;

  const MotionSnapshot({
    required this.sensorActive,
    required this.secondsSinceMotion,
    required this.recentSteps,
  });

  static const MotionSnapshot unavailable = MotionSnapshot(
    sensorActive: false,
    secondsSinceMotion: 0,
    recentSteps: 0,
  );

  bool get isPhysicallyStill => sensorActive && secondsSinceMotion > 10 && recentSteps < 2;
  bool get hasRecentMotion => sensorActive && (secondsSinceMotion <= 12 || recentSteps >= 2);
}

class MotionService {
  static const MethodChannel _channel = MethodChannel('com.dhanpurna.fuelapp/system');

  Future<void> startMonitoring() async {
    try {
      await _channel.invokeMethod('startMotionSensor');
    } catch (e) {
      debugPrint('MotionService startMonitoring unavailable: $e');
    }
  }

  Future<void> stopMonitoring() async {
    try {
      await _channel.invokeMethod('stopMotionSensor');
    } catch (e) {
      debugPrint('MotionService stopMonitoring unavailable: $e');
    }
  }

  Future<MotionSnapshot> getMotionSnapshot() async {
    try {
      final res = await _channel.invokeMapMethod<String, dynamic>('getMotionState');
      if (res != null) {
        return MotionSnapshot(
          sensorActive: res['sensorActive'] == true,
          secondsSinceMotion: (res['secondsSinceMotion'] as num?)?.toInt() ?? 9999,
          recentSteps: (res['recentSteps'] as num?)?.toInt() ?? 0,
        );
      }
    } catch (e) {
      debugPrint('MotionService getMotionSnapshot unavailable: $e');
    }
    return MotionSnapshot.unavailable;
  }
}
