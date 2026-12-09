import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:http/http.dart' as http;
import 'package:ota_update/ota_update.dart';
import 'package:permission_handler/permission_handler.dart';

class AppUpdateInfo {
  final bool hasUpdate;
  final String version;
  final int buildNumber;
  final String downloadUrl;
  final String releaseNotes;
  final bool forceUpdate;

  AppUpdateInfo({
    required this.hasUpdate,
    required this.version,
    required this.buildNumber,
    required this.downloadUrl,
    required this.releaseNotes,
    this.forceUpdate = false,
  });
}

class AppUpdateService {
  static const MethodChannel _channel = MethodChannel('com.dhanpurna.fuelapp/system');

  // Fallback constants synced with pubspec.yaml (overridden dynamically via Android PackageInfo)
  static const int fallbackBuildNumber = 15;
  static const String fallbackVersionName = '1.0.14';

  static int _currentBuildNumber = fallbackBuildNumber;
  static String _currentVersionName = fallbackVersionName;
  static bool _versionLoaded = false;

  static bool _isDialogShowing = false;
  static DateTime? _lastDismissedAt;

  static int get currentBuildNumber => _currentBuildNumber;
  static String get currentVersionName => _currentVersionName;

  static const String versionCheckUrl =
      'https://isjsbwjxvpmmgwvvksit.supabase.co/storage/v1/object/public/apks/version.json';

  static Future<void> ensureLoadedVersion() async {
    if (_versionLoaded) return;
    try {
      final res = await _channel.invokeMapMethod<String, dynamic>('getAppVersion');
      if (res != null) {
        final b = int.tryParse(res['buildNumber']?.toString() ?? '');
        final v = res['versionName']?.toString();
        if (b != null && b > 0) _currentBuildNumber = b;
        if (v != null && v.isNotEmpty) _currentVersionName = v;
        _versionLoaded = true;
      }
    } catch (e) {
      debugPrint('AppUpdateService getAppVersion fallback: $e');
    }
  }

  static Future<AppUpdateInfo?> checkUpdate() async {
    await ensureLoadedVersion();
    try {
      final cacheBustedUrl = '$versionCheckUrl?t=${DateTime.now().millisecondsSinceEpoch}';
      final res = await http.get(
        Uri.parse(cacheBustedUrl),
        headers: {'Cache-Control': 'no-cache, no-store, must-revalidate'},
      ).timeout(const Duration(seconds: 8));

      if (res.statusCode == 200) {
        final data = jsonDecode(res.body);
        final remoteBuild = int.tryParse(data['buildNumber']?.toString() ?? '0') ?? 0;
        final remoteVersion = data['version']?.toString() ?? '1.0.0';
        final rawDownloadUrl = data['downloadUrl']?.toString() ??
            'https://isjsbwjxvpmmgwvvksit.supabase.co/storage/v1/object/public/apks/FuelExpenseAutopilot.apk';
        final downloadUrl = rawDownloadUrl.contains('?')
            ? '$rawDownloadUrl&v=$remoteBuild'
            : '$rawDownloadUrl?v=$remoteBuild';
        final releaseNotes =
            data['releaseNotes']?.toString() ?? 'Bug fixes and performance improvements.';
        final forceUpdate = data['forceUpdate'] == true;

        if (remoteBuild > _currentBuildNumber) {
          return AppUpdateInfo(
            hasUpdate: true,
            version: remoteVersion,
            buildNumber: remoteBuild,
            downloadUrl: downloadUrl,
            releaseNotes: releaseNotes,
            forceUpdate: forceUpdate,
          );
        }
      }
    } catch (e) {
      debugPrint('AppUpdateService check error: $e');
    }
    return null;
  }

  static Future<void> checkAndPromptUpdate(
    BuildContext context, {
    bool showNoUpdateNotice = false,
    bool forceCheck = false,
  }) async {
    if (_isDialogShowing) return;

    if (!forceCheck &&
        !showNoUpdateNotice &&
        _lastDismissedAt != null &&
        DateTime.now().difference(_lastDismissedAt!).inMinutes < 30) {
      return;
    }

    final info = await checkUpdate();
    if (info != null && info.hasUpdate && context.mounted) {
      _showUpdateDialog(context, info);
    } else if (showNoUpdateNotice && context.mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Your app is up to date! (v$_currentVersionName Build $_currentBuildNumber)'),
          backgroundColor: Colors.green,
        ),
      );
    }
  }

  static void _showUpdateDialog(BuildContext context, AppUpdateInfo info) {
    if (_isDialogShowing) return;
    _isDialogShowing = true;

    showDialog(
      context: context,
      barrierDismissible: !info.forceUpdate,
      builder: (ctx) {
        return AlertDialog(
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
          title: Row(
            children: [
              Container(
                padding: const EdgeInsets.all(8),
                decoration: BoxDecoration(
                  color: Colors.blue.shade50,
                  borderRadius: BorderRadius.circular(8),
                ),
                child: const Icon(Icons.system_update_rounded, color: Color(0xFF1D5BB5), size: 24),
              ),
              const SizedBox(width: 10),
              const Expanded(
                child: Text(
                  'New Update Available',
                  style: TextStyle(fontWeight: FontWeight.bold, fontSize: 18),
                ),
              ),
            ],
          ),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'Version ${info.version} (Build ${info.buildNumber}) is ready to install.',
                style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 14, color: Color(0xFF1D5BB5)),
              ),
              const SizedBox(height: 8),
              Text(info.releaseNotes, style: const TextStyle(fontSize: 13, color: Colors.black87)),
              const SizedBox(height: 12),
              const Text(
                'Please install the latest version to get bug fixes and uninterrupted GPS tracking.',
                style: TextStyle(fontSize: 12, color: Colors.grey),
              ),
            ],
          ),
          actions: [
            if (!info.forceUpdate)
              TextButton(
                onPressed: () {
                  _lastDismissedAt = DateTime.now();
                  Navigator.pop(ctx);
                },
                child: const Text('Later', style: TextStyle(color: Colors.grey)),
              ),
            ElevatedButton.icon(
              style: ElevatedButton.styleFrom(
                backgroundColor: const Color(0xFF1D5BB5),
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
              ),
              icon: const Icon(Icons.download_rounded, color: Colors.white, size: 18),
              label: const Text(
                'Install Latest Version',
                style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold),
              ),
              onPressed: () {
                Navigator.pop(ctx);
                _startDownload(context, info);
              },
            ),
          ],
        );
      },
    ).whenComplete(() {
      _isDialogShowing = false;
    });
  }

  static void _startDownload(BuildContext context, AppUpdateInfo info) async {
    // Check "Install unknown apps" permission first on Android 8+
    try {
      var installStatus = await Permission.requestInstallPackages.status;
      if (!installStatus.isGranted) {
        if (context.mounted) {
          final proceed = await showDialog<bool>(
            context: context,
            barrierDismissible: false,
            builder: (ctx) => AlertDialog(
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
              title: const Text('Allow App Install Permission', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 17)),
              content: const Text(
                'To install updates automatically over the air, please enable "Allow from this source" for Fuel App on the next screen, then return here.',
                style: TextStyle(fontSize: 14),
              ),
              actions: [
                TextButton(
                  onPressed: () => Navigator.pop(ctx, false),
                  child: const Text('Cancel', style: TextStyle(color: Colors.grey)),
                ),
                ElevatedButton(
                  style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFF1D5BB5)),
                  onPressed: () => Navigator.pop(ctx, true),
                  child: const Text('Continue', style: TextStyle(color: Colors.white)),
                ),
              ],
            ),
          );
          if (proceed != true) return;
        }
        installStatus = await Permission.requestInstallPackages.request();
        if (!installStatus.isGranted && context.mounted) {
          _showFallbackDownloadDialog(
            context,
            info,
            'Install permission was not granted. You can grant it in Settings or download directly via your browser.',
          );
          return;
        }
      }
    } catch (e) {
      debugPrint('Install permission check error: $e');
    }

    if (!context.mounted) return;

    final progressNotifier = ValueNotifier<double>(0.0);
    final statusNotifier = ValueNotifier<String>('Starting download...');
    bool isClosed = false;
    _isDialogShowing = true;

    void closeProgressDialog() {
      if (!isClosed && context.mounted) {
        isClosed = true;
        Navigator.of(context, rootNavigator: true).pop();
      }
    }

    showDialog(
      context: context,
      barrierDismissible: false,
      builder: (ctx) {
        return AlertDialog(
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
          title: const Row(
            children: [
              Icon(Icons.downloading, color: Color(0xFF1D5BB5)),
              SizedBox(width: 8),
              Text('Installing Update...', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 18)),
            ],
          ),
          content: ValueListenableBuilder<double>(
            valueListenable: progressNotifier,
            builder: (_, progress, __) {
              return ValueListenableBuilder<String>(
                valueListenable: statusNotifier,
                builder: (_, statusText, __) {
                  return Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      const SizedBox(height: 8),
                      LinearProgressIndicator(
                        value: progress > 0 ? (progress / 100.0).clamp(0.0, 1.0) : null,
                        minHeight: 10,
                        borderRadius: BorderRadius.circular(5),
                        backgroundColor: Colors.grey.shade200,
                        valueColor: const AlwaysStoppedAnimation<Color>(Color(0xFF1D5BB5)),
                      ),
                      const SizedBox(height: 14),
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Expanded(
                            child: Text(
                              statusText,
                              style: const TextStyle(fontSize: 12, color: Colors.black87),
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                          Text(
                            '${progress.toInt()}%',
                            style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 13, color: Color(0xFF1D5BB5)),
                          ),
                        ],
                      ),
                      const SizedBox(height: 8),
                      const Text(
                        'Tap "Update" on Android\'s installer prompt once download reaches 100%.',
                        style: TextStyle(fontSize: 11, color: Colors.grey),
                      ),
                    ],
                  );
                },
              );
            },
          ),
        );
      },
    ).whenComplete(() {
      isClosed = true;
      _isDialogShowing = false;
      progressNotifier.dispose();
      statusNotifier.dispose();
    });

    try {
      OtaUpdate().execute(
        info.downloadUrl,
        destinationFilename: 'FuelExpenseAutopilot.apk',
      ).listen(
        (OtaEvent event) {
          if (event.status == OtaStatus.DOWNLOADING) {
            final val = double.tryParse(event.value ?? '0') ?? 0.0;
            if (!isClosed) {
              progressNotifier.value = val;
              statusNotifier.value = 'Downloading latest version...';
            }
          } else if (event.status == OtaStatus.INSTALLING) {
            if (!isClosed) {
              progressNotifier.value = 100.0;
              statusNotifier.value = 'Opening Android installer...';
            }
            closeProgressDialog();
          } else if (event.status == OtaStatus.ALREADY_RUNNING_ERROR) {
            if (!isClosed) {
              statusNotifier.value = 'Update download already in progress...';
            }
          } else if (event.status == OtaStatus.PERMISSION_NOT_GRANTED_ERROR ||
              event.status == OtaStatus.INTERNAL_ERROR ||
              event.status == OtaStatus.DOWNLOAD_ERROR ||
              event.status == OtaStatus.CHECKSUM_ERROR) {
            closeProgressDialog();
            if (context.mounted) {
              _showFallbackDownloadDialog(
                context,
                info,
                'Could not complete automatic install (${event.value ?? event.status.name}).',
              );
            }
          }
        },
        onError: (e) {
          closeProgressDialog();
          if (context.mounted) {
            _showFallbackDownloadDialog(context, info, 'Update failed: $e');
          }
        },
      );
    } catch (e) {
      closeProgressDialog();
      if (context.mounted) {
        _showFallbackDownloadDialog(context, info, 'Could not start update: $e');
      }
    }
  }

  static void _showFallbackDownloadDialog(BuildContext context, AppUpdateInfo info, String message) {
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
        title: const Text('Update Download Option', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 17)),
        content: Text('$message\n\nYou can retry in-app update or download the latest APK directly via browser.'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('Close'),
          ),
          TextButton(
            onPressed: () {
              Navigator.pop(ctx);
              _startDownload(context, info);
            },
            child: const Text('Retry'),
          ),
          ElevatedButton(
            style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFF1D5BB5)),
            onPressed: () async {
              Navigator.pop(ctx);
              try {
                await _channel.invokeMethod('openUrl', {'url': info.downloadUrl});
              } catch (_) {}
            },
            child: const Text('Open in Browser', style: TextStyle(color: Colors.white)),
          ),
        ],
      ),
    );
  }
}
