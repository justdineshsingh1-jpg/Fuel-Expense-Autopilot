import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import '../providers/auth_provider.dart';
import '../providers/trip_provider.dart';
import '../utils/permission_utils.dart';
import '../utils/camera_utils.dart';
import '../widgets/status_badge.dart';
import '../widgets/photo_thumbnail.dart';
import 'package:intl/intl.dart';
import 'package:geolocator/geolocator.dart';
import 'dart:async';
import 'dart:io';
import 'package:permission_handler/permission_handler.dart' hide ServiceStatus;
import '../services/app_update_service.dart';
import '../services/gps_prompt_service.dart';
import '../widgets/route_map_widget.dart';
import 'trip_history_screen.dart';
import 'trip_detail_screen.dart';
import 'profile_screen.dart';

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> with WidgetsBindingObserver {
  final TextEditingController _odometerController = TextEditingController();
  final TextEditingController _expenseAmountController = TextEditingController();
  final TextEditingController _expenseRemarksController = TextEditingController();
  String _selectedExpenseType = 'Fuel / Petrol';
  int _currentNavIndex = 0;

  final List<String> _expenseTypes = [
    'Fuel / Petrol',
    'Fuel / Diesel',
    'Bike Servicing',
    'Spare Parts',
    'Toll / Parking',
    'Other (Specify below)'
  ];

  bool _hasLocationAlways = true;
  bool _isGpsEnabled = true;
  StreamSubscription<ServiceStatus>? _gpsStatusSubscription;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    PermissionUtils.requestAllPermissions();
    _checkLocationAlwaysPermission();
    _listenToGpsServiceStatus();

    WidgetsBinding.instance.addPostFrameCallback((_) async {
      _checkRecoveredCameraData();
      Provider.of<TripProvider>(context, listen: false).loadTrips();
      await _checkGpsStatusAndPrompt();
      if (mounted) {
        AppUpdateService.checkAndPromptUpdate(context, forceCheck: true);
      }
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _gpsStatusSubscription?.cancel();
    _odometerController.dispose();
    _expenseAmountController.dispose();
    _expenseRemarksController.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _checkLocationAlwaysPermission();
      _checkGpsStatusAndPrompt();
      if (mounted) {
        final tripProv = Provider.of<TripProvider>(context, listen: false);
        tripProv.syncNativeWaypoints();
        tripProv.sendPresenceLocationPing();
        AppUpdateService.checkAndPromptUpdate(context);
      }
    }
  }

  void _listenToGpsServiceStatus() {
    _gpsStatusSubscription?.cancel();
    _gpsStatusSubscription = Geolocator.getServiceStatusStream().listen((ServiceStatus status) {
      final enabled = status == ServiceStatus.enabled;
      if (mounted) {
        setState(() {
          _isGpsEnabled = enabled;
        });
        if (!enabled) {
          final isShiftActive = Provider.of<TripProvider>(context, listen: false).isTripActive;
          GpsPromptService.ensureGpsWithPrompt(
            context,
            mandatory: isShiftActive,
            lockActiveShift: isShiftActive,
          );
        }
      }
    });
  }

  Future<void> _checkGpsStatusAndPrompt({bool mandatory = false}) async {
    try {
      final currentlyOn = await Geolocator.isLocationServiceEnabled();
      if (mounted) {
        setState(() {
          _isGpsEnabled = currentlyOn;
        });
      }
      if (!currentlyOn && mounted) {
        final isShiftActive = Provider.of<TripProvider>(context, listen: false).isTripActive;
        final turnedOn = await GpsPromptService.ensureGpsWithPrompt(
          context,
          mandatory: mandatory || isShiftActive,
          lockActiveShift: isShiftActive,
        );
        if (mounted) {
          setState(() {
            _isGpsEnabled = turnedOn;
          });
        }
      }
    } catch (_) {}
  }

  Future<void> _checkLocationAlwaysPermission() async {
    try {
      final status = await Permission.locationAlways.status;
      if (mounted) {
        setState(() {
          _hasLocationAlways = status.isGranted;
        });
      }
    } catch (_) {}
  }

  Future<void> _checkRecoveredCameraData() async {
    final lostPath = await CameraUtils.retrieveLostData();
    if (lostPath != null && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Recovered previous camera capture.'),
          backgroundColor: Colors.blue,
        ),
      );
    }
  }

  void _showStartShiftModal(BuildContext context) {
    String? capturedImageUrl;
    bool isStarting = false;
    String selectedVehicleType = Provider.of<TripProvider>(context, listen: false).vehicleType;
    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
      ),
      builder: (ctx) {
        return StatefulBuilder(
          builder: (BuildContext modalCtx, StateSetter modalSetState) {
            return Padding(
              padding: EdgeInsets.only(
                bottom: MediaQuery.of(ctx).viewInsets.bottom,
                left: 16,
                right: 16,
                top: 16,
              ),
              child: SingleChildScrollView(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        const Text('Start Shift', style: TextStyle(fontSize: 20, fontWeight: FontWeight.bold, color: Color(0xFF0F172A))),
                        IconButton(icon: const Icon(Icons.close), onPressed: () => Navigator.pop(ctx)),
                      ],
                    ),
                    const SizedBox(height: 16),
                    const Text('Vehicle Type *', style: TextStyle(fontWeight: FontWeight.bold)),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        for (final option in [
                          {'label': '2 Wheeler', 'icon': Icons.two_wheeler},
                          {'label': '4 Wheeler', 'icon': Icons.directions_car},
                        ])
                          Expanded(
                            child: Padding(
                              padding: EdgeInsets.only(right: option['label'] == '2 Wheeler' ? 8 : 0, left: option['label'] == '4 Wheeler' ? 8 : 0),
                              child: InkWell(
                                borderRadius: BorderRadius.circular(10),
                                onTap: isStarting
                                    ? null
                                    : () => modalSetState(() {
                                          selectedVehicleType = option['label'] as String;
                                        }),
                                child: Container(
                                  padding: const EdgeInsets.symmetric(vertical: 12, horizontal: 10),
                                  decoration: BoxDecoration(
                                    color: selectedVehicleType == option['label']
                                        ? const Color(0xFF1D5BB5).withOpacity(0.1)
                                        : Colors.grey.shade50,
                                    borderRadius: BorderRadius.circular(10),
                                    border: Border.all(
                                      color: selectedVehicleType == option['label']
                                          ? const Color(0xFF1D5BB5)
                                          : Colors.grey.shade300,
                                      width: selectedVehicleType == option['label'] ? 2 : 1,
                                    ),
                                  ),
                                  child: Row(
                                    mainAxisAlignment: MainAxisAlignment.center,
                                    children: [
                                      Icon(
                                        option['icon'] as IconData,
                                        size: 20,
                                        color: selectedVehicleType == option['label']
                                            ? const Color(0xFF1D5BB5)
                                            : Colors.grey.shade600,
                                      ),
                                      const SizedBox(width: 6),
                                      Text(
                                        option['label'] as String,
                                        style: TextStyle(
                                          fontWeight: FontWeight.bold,
                                          fontSize: 13,
                                          color: selectedVehicleType == option['label']
                                              ? const Color(0xFF1D5BB5)
                                              : Colors.grey.shade700,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              ),
                            ),
                          ),
                      ],
                    ),
                    const SizedBox(height: 16),
                    const Text('Start Odometer Reading (KM) *', style: TextStyle(fontWeight: FontWeight.bold)),
                    const SizedBox(height: 8),
                    TextField(
                      controller: _odometerController,
                      keyboardType: const TextInputType.numberWithOptions(decimal: true),
                      decoration: const InputDecoration(
                        hintText: 'e.g. 45201',
                        border: OutlineInputBorder(borderRadius: BorderRadius.all(Radius.circular(8))),
                        contentPadding: EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                      ),
                    ),
                    const SizedBox(height: 16),
                    const Text('Live Dashboard Photo *', style: TextStyle(fontWeight: FontWeight.bold)),
                    const SizedBox(height: 8),
                    InkWell(
                      onTap: isStarting ? null : () async {
                        final url = await CameraUtils.showPhotoSourceDialog(context, title: 'Dashboard Photo');
                        if (url != null) {
                          modalSetState(() { capturedImageUrl = url; });
                        }
                      },
                      child: Container(
                        height: 140,
                        width: double.infinity,
                        decoration: BoxDecoration(
                          color: Colors.grey[100],
                          border: Border.all(color: Colors.grey[300]!, style: BorderStyle.solid),
                          borderRadius: BorderRadius.circular(8),
                        ),
                        child: capturedImageUrl != null 
                          ? (capturedImageUrl!.startsWith('http') 
                              ? Image.network(capturedImageUrl!, fit: BoxFit.cover) 
                              : Image.file(File(capturedImageUrl!), cacheWidth: 600, fit: BoxFit.cover))
                          : const Column(
                              mainAxisAlignment: MainAxisAlignment.center,
                              children: [
                                Icon(Icons.camera_alt_outlined, size: 36, color: Colors.grey),
                                SizedBox(height: 6),
                                Text('Tap to capture or select photo', style: TextStyle(color: Colors.grey, fontWeight: FontWeight.bold)),
                                Text('Camera or Gallery supported', style: TextStyle(color: Colors.grey, fontSize: 12)),
                              ],
                            ),
                      ),
                    ),
                    const SizedBox(height: 24),
                    SizedBox(
                      width: double.infinity,
                      child: ElevatedButton(
                        style: ElevatedButton.styleFrom(
                          backgroundColor: const Color(0xFF1D5BB5),
                          padding: const EdgeInsets.symmetric(vertical: 16),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                        ),
                        onPressed: isStarting ? null : () async {
                          final reading = _odometerController.text.trim();
                          final parsed = double.tryParse(reading);
                          if (parsed == null || parsed < 0) {
                            ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Please enter a valid numeric starting odometer reading.')));
                            return;
                          }
                          if (capturedImageUrl == null) {
                            ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Please capture or select a dashboard photo.')));
                            return;
                          }

                          final messenger = ScaffoldMessenger.of(context);
                          final tripProv = Provider.of<TripProvider>(context, listen: false);

                          modalSetState(() { isStarting = true; });

                          // Ensure GPS is enabled on the device (shows clear prompt + native Play Services Turn On dialog)
                          final isGpsOn = await GpsPromptService.ensureGpsWithPrompt(ctx, mandatory: true);
                          if (mounted) {
                            setState(() {
                              _isGpsEnabled = isGpsOn;
                            });
                          }
                          if (!isGpsOn) {
                            if (ctx.mounted) {
                              modalSetState(() { isStarting = false; });
                            }
                            return;
                          }

                          // Check Background Location (Allow all the time)
                          try {
                            final bgStatus = await Permission.locationAlways.status;
                            if (!bgStatus.isGranted) {
                              final req = await Permission.locationAlways.request();
                              if (!req.isGranted && ctx.mounted) {
                                final proceed = await showDialog<bool>(
                                  context: ctx,
                                  builder: (dCtx) => AlertDialog(
                                    title: const Row(
                                      children: [
                                        Icon(Icons.location_on, color: Color(0xFF1D5BB5)),
                                        SizedBox(width: 8),
                                        Text('Pocket GPS Tracking', style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold)),
                                      ],
                                    ),
                                    content: const Text(
                                      'For your full road route to record while your phone is locked or in your pocket, Android requires Location set to "Allow all the time".\n\nWould you like to open Settings to enable it now?',
                                      style: TextStyle(fontSize: 14),
                                    ),
                                    actions: [
                                      TextButton(
                                        onPressed: () => Navigator.pop(dCtx, true),
                                        child: const Text('Start Anyway'),
                                      ),
                                      ElevatedButton(
                                        style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFF1D5BB5)),
                                        onPressed: () {
                                          Navigator.pop(dCtx, false);
                                          openAppSettings();
                                        },
                                        child: const Text('Open Settings', style: TextStyle(color: Colors.white)),
                                      ),
                                    ],
                                  ),
                                );
                                if (proceed != true) {
                                  if (ctx.mounted) modalSetState(() { isStarting = false; });
                                  return;
                                }
                              }
                            }
                          } catch (_) {}

                          final img = capturedImageUrl!;

                          try {
                            _odometerController.clear();
                            if (ctx.mounted) {
                              Navigator.pop(ctx);
                            }
                            messenger.showSnackBar(const SnackBar(content: Text('Starting shift...')));
                            final ok = await tripProv.startTrip(reading, img, vehicleType: selectedVehicleType);
                            messenger.showSnackBar(SnackBar(
                              content: Text(ok ? 'Shift started successfully!' : 'Shift active in offline mode.'),
                              backgroundColor: ok ? Colors.green : Colors.orange,
                            ));
                          } catch (err) {
                            modalSetState(() { isStarting = false; });
                            messenger.showSnackBar(SnackBar(
                              content: Text('Error starting shift: $err'),
                              backgroundColor: Colors.red,
                            ));
                          }
                        },
                        child: isStarting
                          ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2))
                          : const Text('Confirm & Start Shift', style: TextStyle(fontSize: 16, color: Colors.white, fontWeight: FontWeight.bold)),
                      ),
                    ),
                    const SizedBox(height: 24),
                  ],
                ),
              ),
            );
          }
        );
      },
    );
  }

  void _showAbandonTripConfirmDialog(BuildContext context) {
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Row(
          children: [
            Icon(Icons.warning_amber_rounded, color: Colors.orange),
            SizedBox(width: 8),
            Text('Reset Active Shift?'),
          ],
        ),
        content: const Text(
          'If yesterday\'s shift was not closed or you are unable to end it, this will safely close the previous shift and allow you to start a brand new shift for today.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('Cancel'),
          ),
          ElevatedButton(
            style: ElevatedButton.styleFrom(backgroundColor: const Color(0xFFEF4444)),
            onPressed: () async {
              Navigator.pop(ctx);
              final messenger = ScaffoldMessenger.of(context);
              messenger.showSnackBar(
                const SnackBar(content: Text('Resetting shift...')),
              );
              await Provider.of<TripProvider>(context, listen: false).abandonActiveOrStaleTrip();
              messenger.showSnackBar(
                const SnackBar(
                  content: Text('Shift reset successfully! You can now start today\'s shift.'),
                  backgroundColor: Colors.green,
                ),
              );
            },
            child: const Text('Reset & Start Today', style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold)),
          ),
        ],
      ),
    );
  }

  void _showEndShiftModal(BuildContext context) {
    final TextEditingController endOdoController = TextEditingController();
    String? capturedImageUrl;
    bool isEnding = false;
    String? validationError;
    final tripProv = Provider.of<TripProvider>(context, listen: false);
    final double startReadingVal = double.tryParse(tripProv.startReading) ?? 0.0;

    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
      ),
      builder: (ctx) {
        return StatefulBuilder(
          builder: (BuildContext modalCtx, StateSetter modalSetState) {
            return Padding(
              padding: EdgeInsets.only(
                bottom: MediaQuery.of(ctx).viewInsets.bottom,
                left: 16,
                right: 16,
                top: 16,
              ),
              child: SingleChildScrollView(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        const Text('End Shift', style: TextStyle(fontSize: 20, fontWeight: FontWeight.bold, color: Color(0xFF0F172A))),
                        IconButton(icon: const Icon(Icons.close), onPressed: () => Navigator.pop(ctx)),
                      ],
                    ),
                    const SizedBox(height: 8),
                    Container(
                      padding: const EdgeInsets.all(10),
                      decoration: BoxDecoration(
                        color: Colors.blue.shade50,
                        borderRadius: BorderRadius.circular(8),
                      ),
                      child: Text(
                        'Shift started at: ${startReadingVal.toStringAsFixed(0)} KM',
                        style: TextStyle(color: Colors.blue.shade900, fontWeight: FontWeight.w600, fontSize: 13),
                      ),
                    ),
                    const SizedBox(height: 16),
                    const Text('End Odometer Reading (KM) *', style: TextStyle(fontWeight: FontWeight.bold)),
                    const SizedBox(height: 8),
                    TextField(
                      controller: endOdoController,
                      keyboardType: const TextInputType.numberWithOptions(decimal: true),
                      onChanged: (_) {
                        if (validationError != null) {
                          modalSetState(() { validationError = null; });
                        }
                      },
                      decoration: InputDecoration(
                        hintText: 'e.g. ${(startReadingVal + 10).toStringAsFixed(0)} (Must be >= ${startReadingVal.toStringAsFixed(0)})',
                        border: const OutlineInputBorder(borderRadius: BorderRadius.all(Radius.circular(8))),
                        contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                      ),
                    ),
                    const SizedBox(height: 16),
                    const Text('Live Dashboard Photo *', style: TextStyle(fontWeight: FontWeight.bold)),
                    const SizedBox(height: 8),
                    InkWell(
                      onTap: isEnding ? null : () async {
                        final url = await CameraUtils.showPhotoSourceDialog(context, title: 'End Dashboard Photo');
                        if (url != null) {
                          modalSetState(() {
                            capturedImageUrl = url;
                            validationError = null;
                          });
                        }
                      },
                      child: Container(
                        height: 140,
                        width: double.infinity,
                        decoration: BoxDecoration(
                          color: Colors.grey[100],
                          border: Border.all(
                            color: (validationError != null && capturedImageUrl == null) ? Colors.red : Colors.grey[300]!,
                            width: (validationError != null && capturedImageUrl == null) ? 1.5 : 1.0,
                          ),
                          borderRadius: BorderRadius.circular(8),
                        ),
                        child: capturedImageUrl != null 
                          ? (capturedImageUrl!.startsWith('http') 
                              ? Image.network(capturedImageUrl!, fit: BoxFit.cover) 
                              : Image.file(File(capturedImageUrl!), cacheWidth: 600, fit: BoxFit.cover))
                          : const Column(
                              mainAxisAlignment: MainAxisAlignment.center,
                              children: [
                                Icon(Icons.camera_alt_outlined, size: 36, color: Colors.grey),
                                SizedBox(height: 6),
                                Text('Tap to capture or select photo', style: TextStyle(color: Colors.grey, fontWeight: FontWeight.bold)),
                                Text('Camera or Gallery supported', style: TextStyle(color: Colors.grey, fontSize: 12)),
                              ],
                            ),
                      ),
                    ),
                    const SizedBox(height: 16),

                    // In-modal Visible Error Box
                    if (validationError != null)
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                        margin: const EdgeInsets.only(bottom: 14),
                        decoration: BoxDecoration(
                          color: const Color(0xFFFEF2F2),
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(color: const Color(0xFFFCA5A5)),
                        ),
                        child: Row(
                          children: [
                            const Icon(Icons.error_outline, color: Color(0xFFDC2626), size: 20),
                            const SizedBox(width: 8),
                            Expanded(
                              child: Text(
                                validationError!,
                                style: const TextStyle(color: Color(0xFFB91C1C), fontSize: 13, fontWeight: FontWeight.bold),
                              ),
                            ),
                          ],
                        ),
                      ),

                    SizedBox(
                      width: double.infinity,
                      child: ElevatedButton(
                        style: ElevatedButton.styleFrom(
                          backgroundColor: const Color(0xFFEF4444),
                          padding: const EdgeInsets.symmetric(vertical: 16),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                        ),
                        onPressed: isEnding ? null : () async {
                          final readingStr = endOdoController.text.trim();
                          final endVal = double.tryParse(readingStr);
                          if (endVal == null || endVal <= 0) {
                            modalSetState(() {
                              validationError = 'Please enter a valid ending odometer reading.';
                            });
                            return;
                          }
                          if (capturedImageUrl == null) {
                            modalSetState(() {
                              validationError = 'Please capture the end dashboard photo before ending.';
                            });
                            return;
                          }

                          if (endVal < startReadingVal) {
                            modalSetState(() {
                              validationError = 'End reading (${endVal.toStringAsFixed(0)} KM) cannot be less than start reading (${startReadingVal.toStringAsFixed(0)} KM)!';
                            });
                            return;
                          }

                          modalSetState(() {
                            isEnding = true;
                            validationError = null;
                          });
                          final img = capturedImageUrl!;
                          final messenger = ScaffoldMessenger.of(context);
                          final tripProv = Provider.of<TripProvider>(context, listen: false);

                          try {
                            if (ctx.mounted) {
                              Navigator.pop(ctx);
                            }
                            messenger.showSnackBar(const SnackBar(content: Text('Ending shift and saving all data...')));
                            final ok = await tripProv.endTrip(
                              readingStr,
                              img,
                              0.0,
                              0.0,
                              'Ended via app',
                            );
                            messenger.showSnackBar(SnackBar(
                              content: Text(ok ? 'Shift ended successfully! All data recorded.' : 'Shift saved locally.'),
                              backgroundColor: ok ? Colors.green : Colors.orange,
                            ));
                          } catch (err) {
                            if (ctx.mounted) {
                              modalSetState(() { isEnding = false; });
                            }
                            messenger.showSnackBar(SnackBar(
                              content: Text('Error ending shift: $err'),
                              backgroundColor: Colors.red,
                            ));
                          }
                        },
                        child: isEnding
                          ? const Row(
                              mainAxisAlignment: MainAxisAlignment.center,
                              children: [
                                SizedBox(height: 20, width: 20, child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2)),
                                SizedBox(width: 10),
                                Text('Ending Shift & Submitting...', style: TextStyle(fontSize: 16, color: Colors.white, fontWeight: FontWeight.bold)),
                              ],
                            )
                          : const Text('Confirm & End Trip', style: TextStyle(fontSize: 16, color: Colors.white, fontWeight: FontWeight.bold)),
                      ),
                    ),
                    const SizedBox(height: 24),
                  ],
                ),
              ),
            );
          }
        );
      },
    );
  }

  void _showAddExpenseModal(
    BuildContext context, {
    bool isEditing = false,
    String? initialType,
    double? initialAmount,
    String? initialRemarks,
    String? initialImageUrl,
  }) {
    if (initialType != null && _expenseTypes.contains(initialType)) {
      _selectedExpenseType = initialType;
    }
    if (initialAmount != null && initialAmount > 0) {
      _expenseAmountController.text = initialAmount.toStringAsFixed(0);
    } else {
      _expenseAmountController.clear();
    }
    if (initialRemarks != null) {
      _expenseRemarksController.text = initialRemarks;
    } else {
      _expenseRemarksController.clear();
    }
    String? capturedImageUrl = initialImageUrl;
    bool isSubmitting = false;

    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
      ),
      builder: (ctx) {
        return StatefulBuilder(
          builder: (BuildContext modalCtx, StateSetter modalSetState) {
            return Padding(
              padding: EdgeInsets.only(
                bottom: MediaQuery.of(ctx).viewInsets.bottom,
                left: 16,
                right: 16,
                top: 16,
              ),
              child: SingleChildScrollView(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Text(
                          isEditing ? 'Edit / Replace Bill' : 'Add Expense Bill',
                          style: const TextStyle(fontSize: 20, fontWeight: FontWeight.bold, color: Color(0xFF0F172A)),
                        ),
                        IconButton(icon: const Icon(Icons.close), onPressed: () => Navigator.pop(ctx)),
                      ],
                    ),
                    const SizedBox(height: 16),
                    const Text('Expense Type *', style: TextStyle(fontWeight: FontWeight.bold)),
                    const SizedBox(height: 8),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 16),
                      decoration: BoxDecoration(
                        border: Border.all(color: Colors.grey[400]!),
                        borderRadius: BorderRadius.circular(8),
                      ),
                      child: DropdownButtonHideUnderline(
                        child: DropdownButton<String>(
                          value: _selectedExpenseType,
                          isExpanded: true,
                          items: _expenseTypes.map((String type) {
                            return DropdownMenuItem<String>(
                              value: type,
                              child: Text(type),
                            );
                          }).toList(),
                          onChanged: (String? newValue) {
                            modalSetState(() {
                              if (newValue != null) _selectedExpenseType = newValue;
                            });
                          },
                        ),
                      ),
                    ),
                    const SizedBox(height: 16),
                    const Text('Amount (₹) *', style: TextStyle(fontWeight: FontWeight.bold)),
                    const SizedBox(height: 8),
                    TextField(
                      controller: _expenseAmountController,
                      keyboardType: const TextInputType.numberWithOptions(decimal: true),
                      decoration: const InputDecoration(
                        hintText: 'e.g. 450',
                        border: OutlineInputBorder(borderRadius: BorderRadius.all(Radius.circular(8))),
                        contentPadding: EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                      ),
                    ),
                    const SizedBox(height: 16),
                    const Text('Remarks / Details', style: TextStyle(fontWeight: FontWeight.bold)),
                    const SizedBox(height: 8),
                    TextField(
                      controller: _expenseRemarksController,
                      decoration: const InputDecoration(
                        hintText: 'e.g. Changed engine oil or fuel slip',
                        border: OutlineInputBorder(borderRadius: BorderRadius.all(Radius.circular(8))),
                        contentPadding: EdgeInsets.symmetric(horizontal: 16, vertical: 12),
                      ),
                    ),
                    const SizedBox(height: 16),
                    const Text('Live Bill Photo *', style: TextStyle(fontWeight: FontWeight.bold)),
                    const SizedBox(height: 8),
                    InkWell(
                      onTap: isSubmitting ? null : () async {
                        final url = await CameraUtils.showPhotoSourceDialog(context, title: isEditing ? 'Re-upload / Change Bill Photo' : 'Attach Bill Photo');
                        if (url != null) {
                          modalSetState(() { capturedImageUrl = url; });
                        }
                      },
                      child: Container(
                        height: 130,
                        width: double.infinity,
                        decoration: BoxDecoration(
                          color: Colors.white,
                          border: Border.all(color: Colors.grey[300]!, style: BorderStyle.solid),
                          borderRadius: BorderRadius.circular(8),
                        ),
                        child: capturedImageUrl != null
                          ? Stack(
                              alignment: Alignment.center,
                              children: [
                                (capturedImageUrl!.startsWith('http') 
                                    ? Image.network(capturedImageUrl!, fit: BoxFit.cover, width: double.infinity, height: double.infinity) 
                                    : Image.file(File(capturedImageUrl!), cacheWidth: 600, fit: BoxFit.cover, width: double.infinity, height: double.infinity)),
                                Positioned(
                                  bottom: 8,
                                  right: 8,
                                  child: Container(
                                    padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                                    decoration: BoxDecoration(
                                      color: Colors.black.withOpacity(0.7),
                                      borderRadius: BorderRadius.circular(4),
                                    ),
                                    child: const Row(
                                      children: [
                                        Icon(Icons.camera_alt, color: Colors.white, size: 14),
                                        SizedBox(width: 4),
                                        Text('Tap to Change Photo', style: TextStyle(color: Colors.white, fontSize: 11)),
                                      ],
                                    ),
                                  ),
                                ),
                              ],
                            )
                          : const Column(
                              mainAxisAlignment: MainAxisAlignment.center,
                              children: [
                                Icon(Icons.camera_alt_outlined, size: 32, color: Colors.grey),
                                SizedBox(height: 6),
                                Text('Tap to capture or choose photo', style: TextStyle(color: Colors.grey, fontWeight: FontWeight.bold)),
                                Text('Camera or Gallery supported', style: TextStyle(color: Colors.grey, fontSize: 12)),
                              ],
                            ),
                      ),
                    ),
                    const SizedBox(height: 24),
                    SizedBox(
                      width: double.infinity,
                      child: ElevatedButton(
                        style: ElevatedButton.styleFrom(
                          backgroundColor: const Color(0xFF1D5BB5),
                          padding: const EdgeInsets.symmetric(vertical: 16),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                        ),
                        onPressed: isSubmitting ? null : () async {
                          final amtStr = _expenseAmountController.text.trim();
                          final amt = double.tryParse(amtStr);
                          if (amt == null || amt <= 0) {
                            ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Please enter a valid expense amount.')));
                            return;
                          }
                          if (capturedImageUrl == null) {
                            ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Please attach a photo of the bill.')));
                            return;
                          }

                          modalSetState(() { isSubmitting = true; });
                          final remarks = _expenseRemarksController.text.trim();
                          final imgUrl = capturedImageUrl!;
                          final messenger = ScaffoldMessenger.of(context);
                          final tripProv = Provider.of<TripProvider>(context, listen: false);

                          try {
                            final ok = isEditing
                                ? await tripProv.editExpense(
                                    _selectedExpenseType,
                                    amt,
                                    remarks,
                                    imgUrl,
                                  )
                                : await tripProv.addExpense(
                                    _selectedExpenseType,
                                    amt,
                                    remarks,
                                    imgUrl,
                                  );

                            _expenseAmountController.clear();
                            _expenseRemarksController.clear();
                            if (ctx.mounted) {
                              Navigator.pop(ctx);
                            }
                            messenger.showSnackBar(SnackBar(
                              content: Text(ok 
                                  ? (isEditing ? 'Bill replaced and updated successfully!' : 'Expense bill added and saved!')
                                  : 'Expense saved locally.'),
                              backgroundColor: ok ? Colors.green : Colors.orange,
                            ));
                          } catch (err) {
                            modalSetState(() { isSubmitting = false; });
                            messenger.showSnackBar(SnackBar(
                              content: Text('Error saving expense: $err'),
                              backgroundColor: Colors.red,
                            ));
                          }
                        },
                        child: isSubmitting 
                          ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2))
                          : Text(isEditing ? 'Update & Save Bill' : 'Confirm & Submit', style: const TextStyle(fontSize: 16, color: Colors.white, fontWeight: FontWeight.bold)),
                      ),
                    ),
                    const SizedBox(height: 24),
                  ],
                ),
              ),
            );
          }
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final user = Provider.of<AuthProvider>(context).user;
    final tripProvider = Provider.of<TripProvider>(context);

    return Scaffold(
      backgroundColor: Colors.grey[50],
      drawer: Drawer(
        child: ListView(
          padding: EdgeInsets.zero,
          children: [
            DrawerHeader(
              decoration: const BoxDecoration(color: Color(0xFF0F172A)),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisAlignment: MainAxisAlignment.end,
                children: [
                  const CircleAvatar(
                    backgroundColor: Colors.blue,
                    radius: 30,
                    child: Icon(Icons.person, size: 35, color: Colors.white),
                  ),
                  const SizedBox(height: 10),
                  Text(user?.fullName ?? 'Agent', style: const TextStyle(color: Colors.white, fontSize: 18, fontWeight: FontWeight.bold)),
                  Text(user?.email ?? '', style: const TextStyle(color: Colors.white70, fontSize: 14)),
                ],
              ),
            ),
            ListTile(
              leading: const Icon(Icons.home),
              title: const Text('Home'),
              onTap: () => Navigator.pop(context),
            ),
            ListTile(
              leading: const Icon(Icons.history),
              title: const Text('My History'),
              onTap: () {
                Navigator.pop(context);
                Navigator.push(context, MaterialPageRoute(builder: (_) => const TripHistoryScreen()));
              },
            ),
            ListTile(
              leading: const Icon(Icons.person),
              title: const Text('Profile & Settings'),
              onTap: () {
                Navigator.pop(context);
                Navigator.push(context, MaterialPageRoute(builder: (_) => const ProfileScreen()));
              },
            ),
            const Divider(),
            ListTile(
              leading: const Icon(Icons.logout, color: Colors.red),
              title: const Text('Logout', style: TextStyle(color: Colors.red)),
              onTap: () {
                Provider.of<AuthProvider>(context, listen: false).logout();
              },
            ),
          ],
        ),
      ),
      appBar: AppBar(
        elevation: 0,
        backgroundColor: Colors.white,
        iconTheme: const IconThemeData(color: Colors.black),
        title: const Text('Fuel Expense Autopilot', style: TextStyle(color: Color(0xFF0F172A), fontWeight: FontWeight.bold, fontSize: 18)),
        actions: [
          IconButton(
            icon: const Icon(Icons.history, color: Color(0xFF1D5BB5)),
            tooltip: 'View History',
            onPressed: () {
              Navigator.push(context, MaterialPageRoute(builder: (_) => const TripHistoryScreen()));
            },
          ),
          IconButton(
            icon: const Icon(Icons.logout, color: Colors.black),
            onPressed: () {
              Provider.of<AuthProvider>(context, listen: false).logout();
            },
          )
        ],
      ),
      bottomNavigationBar: BottomNavigationBar(
        currentIndex: _currentNavIndex,
        selectedItemColor: const Color(0xFF1D5BB5),
        unselectedItemColor: Colors.grey,
        onTap: (index) {
          if (index == 1) {
            Navigator.push(context, MaterialPageRoute(builder: (_) => const TripHistoryScreen()));
          } else if (index == 2) {
            Navigator.push(context, MaterialPageRoute(builder: (_) => const ProfileScreen()));
          } else {
            setState(() { _currentNavIndex = index; });
          }
        },
        items: const [
          BottomNavigationBarItem(icon: Icon(Icons.speed), label: 'Dashboard'),
          BottomNavigationBarItem(icon: Icon(Icons.history), label: 'History'),
          BottomNavigationBarItem(icon: Icon(Icons.person_outline), label: 'Profile'),
        ],
      ),
      body: Stack(
        children: [
          RefreshIndicator(
        onRefresh: () async {
          final tripProv = Provider.of<TripProvider>(context, listen: false);
          await tripProv.syncNativeWaypoints();
          await tripProv.loadTrips();
          await _checkGpsStatusAndPrompt();
          if (context.mounted) {
            AppUpdateService.checkAndPromptUpdate(context, forceCheck: true);
          }
        },
        child: SingleChildScrollView(
          physics: const AlwaysScrollableScrollPhysics(),
          padding: const EdgeInsets.all(16.0),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // Offline Mode Banner
              if (!tripProvider.isOnline)
                Container(
                  width: double.infinity,
                  margin: const EdgeInsets.only(bottom: 14),
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: const Color(0xFFFFF7ED),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: Colors.orange.shade400),
                  ),
                  child: const Row(
                    children: [
                      Icon(Icons.wifi_off_rounded, color: Colors.deepOrange, size: 26),
                      SizedBox(width: 10),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text('Offline Mode Active', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13, color: Color(0xFF9A3412))),
                            SizedBox(height: 2),
                            Text('Internet connection is lost. Your route continues saving locally and will sync automatically when back online.', style: TextStyle(fontSize: 11, color: Colors.black87)),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),

              // GPS Disabled Warning Banner
              if (!_isGpsEnabled)
                Container(
                  width: double.infinity,
                  margin: const EdgeInsets.only(bottom: 14),
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: const Color(0xFFFEF2F2),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: Colors.red.shade400),
                  ),
                  child: Row(
                    children: [
                      const Icon(Icons.location_off_rounded, color: Colors.red, size: 28),
                      const SizedBox(width: 10),
                      const Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text('GPS Location is Disabled', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13, color: Color(0xFF991B1B))),
                            SizedBox(height: 2),
                            Text('Your GPS location is turned off. Please enable GPS to track your trip route.', style: TextStyle(fontSize: 11, color: Colors.black87)),
                          ],
                        ),
                      ),
                      TextButton(
                        onPressed: () => _checkGpsStatusAndPrompt(mandatory: true),
                        child: const Text('Enable GPS', style: TextStyle(fontWeight: FontWeight.bold, color: Colors.red)),
                      ),
                    ],
                  ),
                ),

              // Background Location Warning Banner
              if (!_hasLocationAlways)
                Container(
                  width: double.infinity,
                  margin: const EdgeInsets.only(bottom: 14),
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: Colors.amber.shade50,
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: Colors.amber.shade400),
                  ),
                  child: Row(
                    children: [
                      const Icon(Icons.warning_amber_rounded, color: Colors.orange, size: 28),
                      const SizedBox(width: 10),
                      const Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text('Pocket GPS: Action Required', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13, color: Color(0xFF9A3412))),
                            SizedBox(height: 2),
                            Text('Set location to "Allow all the time" in Settings so road travel records while phone is in your pocket.', style: TextStyle(fontSize: 11, color: Colors.black87)),
                          ],
                        ),
                      ),
                      TextButton(
                        onPressed: () async {
                          await openAppSettings();
                          _checkLocationAlwaysPermission();
                        },
                        child: const Text('Settings', style: TextStyle(fontWeight: FontWeight.bold, color: Color(0xFF1D5BB5))),
                      ),
                    ],
                  ),
                ),

              // Active Trip Banner
              if (tripProvider.isTripActive)
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.symmetric(vertical: 24, horizontal: 16),
                  decoration: BoxDecoration(
                    color: const Color(0xFF1D5BB5),
                    borderRadius: BorderRadius.circular(16),
                  ),
                  child: Column(
                    children: [
                      Text('Hi, ${user?.fullName ?? "Executive"}', style: const TextStyle(color: Colors.white, fontSize: 22, fontWeight: FontWeight.bold)),
                      const SizedBox(height: 4),
                      Text(
                        tripProvider.isActiveTripStale 
                          ? '⚠️ Unclosed shift from yesterday/earlier.' 
                          : 'Your trip is currently active.', 
                        style: TextStyle(
                          color: tripProvider.isActiveTripStale ? Colors.amberAccent : Colors.white70, 
                          fontSize: 14,
                          fontWeight: tripProvider.isActiveTripStale ? FontWeight.bold : FontWeight.normal,
                        ),
                      ),
                      const SizedBox(height: 18),
                      SizedBox(
                        width: double.infinity,
                        child: ElevatedButton.icon(
                          style: ElevatedButton.styleFrom(
                            backgroundColor: const Color(0xFFEF4444),
                            padding: const EdgeInsets.symmetric(vertical: 14),
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                          ),
                          onPressed: () async {
                            final gpsOk = await Geolocator.isLocationServiceEnabled();
                            if (!gpsOk) {
                              if (context.mounted) {
                                await _checkGpsStatusAndPrompt(mandatory: true);
                              }
                              return;
                            }
                            if (context.mounted) {
                              _showEndShiftModal(context);
                            }
                          },
                          icon: const Icon(Icons.stop, color: Colors.white),
                          label: const Text('END TRIP', style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold, fontSize: 16)),
                        ),
                      ),
                      const SizedBox(height: 10),
                      TextButton.icon(
                        style: TextButton.styleFrom(
                          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                          tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                        ),
                        onPressed: () => _showAbandonTripConfirmDialog(context),
                        icon: const Icon(Icons.restart_alt, color: Colors.white70, size: 18),
                        label: const Text(
                          'Need to reset or start fresh today?',
                          style: TextStyle(color: Colors.white70, fontSize: 12, decoration: TextDecoration.underline),
                        ),
                      ),
                    ],
                  ),
                )
              else
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.symmetric(vertical: 24, horizontal: 16),
                  decoration: BoxDecoration(
                    color: Colors.white,
                    borderRadius: BorderRadius.circular(16),
                    boxShadow: [BoxShadow(color: Colors.black.withOpacity(0.05), blurRadius: 10, offset: const Offset(0, 4))],
                  ),
                  child: Column(
                    children: [
                      Text('Hi, ${user?.fullName ?? "Executive"}', style: const TextStyle(color: Colors.black87, fontSize: 22, fontWeight: FontWeight.bold)),
                      const SizedBox(height: 4),
                      const Text('You have not started your shift yet.', style: TextStyle(color: Colors.grey, fontSize: 14)),
                      const SizedBox(height: 18),
                      SizedBox(
                        width: double.infinity,
                        child: ElevatedButton.icon(
                          style: ElevatedButton.styleFrom(
                            backgroundColor: const Color(0xFF1D5BB5),
                            padding: const EdgeInsets.symmetric(vertical: 14),
                            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                          ),
                          onPressed: () => _showStartShiftModal(context),
                          icon: const Icon(Icons.play_arrow, color: Colors.white),
                          label: const Text('START SHIFT', style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold, fontSize: 16)),
                        ),
                      ),
                    ],
                  ),
                ),
              
              const SizedBox(height: 16),
              
              // Action Buttons
              Row(
                children: [
                  Expanded(
                    child: InkWell(
                      onTap: tripProvider.isTripActive ? () => _showAddExpenseModal(context) : null,
                      borderRadius: BorderRadius.circular(12),
                      child: Container(
                        padding: const EdgeInsets.symmetric(vertical: 18),
                        decoration: BoxDecoration(
                          color: Colors.white,
                          borderRadius: BorderRadius.circular(12),
                          boxShadow: [BoxShadow(color: Colors.black.withOpacity(0.05), blurRadius: 10)],
                        ),
                        child: Column(
                          children: [
                            Container(
                              padding: const EdgeInsets.all(12),
                              decoration: BoxDecoration(
                                color: tripProvider.isTripActive ? Colors.orange.withOpacity(0.12) : Colors.grey.withOpacity(0.1),
                                shape: BoxShape.circle,
                              ),
                              child: Icon(Icons.receipt_long, color: tripProvider.isTripActive ? Colors.orange : Colors.grey),
                            ),
                            const SizedBox(height: 10),
                            Text('Add Expense', style: TextStyle(fontWeight: FontWeight.bold, color: tripProvider.isTripActive ? Colors.black87 : Colors.grey)),
                          ],
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 16),
                  Expanded(
                    child: InkWell(
                      onTap: () {
                        Navigator.push(context, MaterialPageRoute(builder: (_) => const TripHistoryScreen()));
                      },
                      borderRadius: BorderRadius.circular(12),
                      child: Container(
                        padding: const EdgeInsets.symmetric(vertical: 18),
                        decoration: BoxDecoration(
                          color: Colors.white,
                          borderRadius: BorderRadius.circular(12),
                          boxShadow: [BoxShadow(color: Colors.black.withOpacity(0.05), blurRadius: 10)],
                        ),
                        child: Column(
                          children: [
                            Container(
                              padding: const EdgeInsets.all(12),
                              decoration: BoxDecoration(color: Colors.blue.withOpacity(0.12), shape: BoxShape.circle),
                              child: const Icon(Icons.history, color: Color(0xFF1D5BB5)),
                            ),
                            const SizedBox(height: 10),
                            const Text('Trip History', style: TextStyle(fontWeight: FontWeight.bold, color: Colors.black87)),
                          ],
                        ),
                      ),
                    ),
                  ),
                ],
              ),

              const SizedBox(height: 16),

              // Today's Activity (Active Shift Details)
              if (tripProvider.isTripActive) ...[
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(16),
                  decoration: BoxDecoration(
                    color: Colors.white,
                    borderRadius: BorderRadius.circular(12),
                    boxShadow: [BoxShadow(color: Colors.black.withOpacity(0.05), blurRadius: 10)],
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          const Row(
                            children: [
                              Icon(Icons.directions_run, color: Colors.blue, size: 20),
                              SizedBox(width: 8),
                              Text("Live Shift Activity", style: TextStyle(fontWeight: FontWeight.bold, fontSize: 16)),
                            ],
                          ),
                          Row(
                            children: [
                              Container(
                                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                                decoration: BoxDecoration(
                                  color: Colors.indigo.shade50,
                                  borderRadius: BorderRadius.circular(6),
                                  border: Border.all(color: Colors.indigo.shade200),
                                ),
                                child: Text(
                                  tripProvider.vehicleType,
                                  style: TextStyle(fontSize: 11, fontWeight: FontWeight.bold, color: Colors.indigo.shade800),
                                ),
                              ),
                              const SizedBox(width: 6),
                              Container(
                                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                                decoration: BoxDecoration(color: Colors.green.shade50, borderRadius: BorderRadius.circular(6)),
                                child: const Text('TRACKING', style: TextStyle(fontSize: 11, fontWeight: FontWeight.bold, color: Colors.green)),
                              ),
                            ],
                          ),
                        ],
                      ),
                      const SizedBox(height: 14),
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          const Text('Starting Odometer', style: TextStyle(color: Colors.grey)),
                          Text('${tripProvider.startReading} KM', style: const TextStyle(fontWeight: FontWeight.bold)),
                        ],
                      ),
                      const Divider(height: 20),
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          const Text('Live Distance', style: TextStyle(color: Colors.grey)),
                          Text('${tripProvider.liveDistance.toStringAsFixed(2)} KM', style: const TextStyle(fontWeight: FontWeight.bold, color: Colors.blue)),
                        ],
                      ),
                      const SizedBox(height: 10),
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Icon(Icons.location_on, color: Colors.red, size: 16),
                          const SizedBox(width: 4),
                          Expanded(
                            child: Text(
                              tripProvider.currentAddress,
                              style: const TextStyle(color: Colors.black87, fontSize: 13),
                            ),
                          ),
                        ],
                      ),
                      if (tripProvider.currentWaypoints.isNotEmpty) ...[
                        const SizedBox(height: 14),
                        RouteMapWidget(
                          waypoints: tripProvider.currentWaypoints,
                          isLive: true,
                        ),
                      ],
                      if (tripProvider.fuelAmount > 0 || tripProvider.miscAmount > 0 || tripProvider.fuelBillUrl != null || tripProvider.miscBillUrl != null) ...[
                        const Divider(height: 24),
                        const Row(
                          children: [
                            Icon(Icons.receipt_long, color: Colors.green, size: 18),
                            SizedBox(width: 8),
                            Text('Logged Expenses (Saved)', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 14)),
                          ],
                        ),
                        const SizedBox(height: 10),
                        if (tripProvider.fuelAmount > 0 || tripProvider.fuelBillUrl != null)
                          Container(
                            padding: const EdgeInsets.all(8),
                            margin: const EdgeInsets.only(bottom: 6),
                            decoration: BoxDecoration(
                              color: Colors.grey.shade50,
                              borderRadius: BorderRadius.circular(8),
                              border: Border.all(color: Colors.grey.shade200),
                            ),
                            child: Row(
                              children: [
                                if (tripProvider.fuelBillUrl != null && tripProvider.fuelBillUrl!.isNotEmpty)
                                  ClipRRect(
                                    borderRadius: BorderRadius.circular(6),
                                    child: PhotoThumbnail(path: tripProvider.fuelBillUrl!, size: 48),
                                  ),
                                const SizedBox(width: 10),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text('Fuel / ${tripProvider.fuelType} Bill', style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 13)),
                                      Text('₹${tripProvider.fuelAmount.toStringAsFixed(0)}', style: const TextStyle(color: Colors.green, fontWeight: FontWeight.bold, fontSize: 14)),
                                    ],
                                  ),
                                ),
                                InkWell(
                                  onTap: () {
                                    _showAddExpenseModal(
                                      context,
                                      isEditing: true,
                                      initialType: tripProvider.fuelType == 'Diesel' ? 'Fuel / Diesel' : 'Fuel / Petrol',
                                      initialAmount: tripProvider.fuelAmount,
                                      initialRemarks: '',
                                      initialImageUrl: tripProvider.fuelBillUrl,
                                    );
                                  },
                                  child: Container(
                                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                                    decoration: BoxDecoration(
                                      color: Colors.blue.shade50,
                                      borderRadius: BorderRadius.circular(6),
                                      border: Border.all(color: Colors.blue.shade200),
                                    ),
                                    child: const Row(
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        Icon(Icons.edit, color: Color(0xFF1D5BB5), size: 14),
                                        SizedBox(width: 4),
                                        Text('Change / Re-upload', style: TextStyle(color: Color(0xFF1D5BB5), fontSize: 11, fontWeight: FontWeight.bold)),
                                      ],
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        if (tripProvider.miscAmount > 0 || tripProvider.miscBillUrl != null)
                          Container(
                            padding: const EdgeInsets.all(8),
                            decoration: BoxDecoration(
                              color: Colors.grey.shade50,
                              borderRadius: BorderRadius.circular(8),
                              border: Border.all(color: Colors.grey.shade200),
                            ),
                            child: Row(
                              children: [
                                if (tripProvider.miscBillUrl != null && tripProvider.miscBillUrl!.isNotEmpty)
                                  ClipRRect(
                                    borderRadius: BorderRadius.circular(6),
                                    child: PhotoThumbnail(path: tripProvider.miscBillUrl!, size: 48),
                                  ),
                                const SizedBox(width: 10),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(tripProvider.miscRemarks.isNotEmpty ? tripProvider.miscRemarks : 'Misc Expense', style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 13), maxLines: 1, overflow: TextOverflow.ellipsis),
                                      Text('₹${tripProvider.miscAmount.toStringAsFixed(0)}', style: const TextStyle(color: Colors.green, fontWeight: FontWeight.bold, fontSize: 14)),
                                    ],
                                  ),
                                ),
                                InkWell(
                                  onTap: () {
                                    _showAddExpenseModal(
                                      context,
                                      isEditing: true,
                                      initialType: 'Other Field Expense',
                                      initialAmount: tripProvider.miscAmount,
                                      initialRemarks: tripProvider.miscRemarks,
                                      initialImageUrl: tripProvider.miscBillUrl,
                                    );
                                  },
                                  child: Container(
                                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                                    decoration: BoxDecoration(
                                      color: Colors.blue.shade50,
                                      borderRadius: BorderRadius.circular(6),
                                      border: Border.all(color: Colors.blue.shade200),
                                    ),
                                    child: const Row(
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        Icon(Icons.edit, color: Color(0xFF1D5BB5), size: 14),
                                        SizedBox(width: 4),
                                        Text('Change / Re-upload', style: TextStyle(color: Color(0xFF1D5BB5), fontSize: 11, fontWeight: FontWeight.bold)),
                                      ],
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                      ],
                    ],
                  ),
                ),
                const SizedBox(height: 16),
              ],

              // RECENT TRIPS & HISTORY SECTION DIRECTLY ON HOME SCREEN
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(16),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(12),
                  boxShadow: [BoxShadow(color: Colors.black.withOpacity(0.05), blurRadius: 10)],
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        const Row(
                          children: [
                            Icon(Icons.history, color: Color(0xFF1D5BB5), size: 20),
                            SizedBox(width: 8),
                            Text('Recent Trips & History', style: TextStyle(fontWeight: FontWeight.bold, fontSize: 16)),
                          ],
                        ),
                        TextButton(
                          onPressed: () {
                            Navigator.push(context, MaterialPageRoute(builder: (_) => const TripHistoryScreen()));
                          },
                          child: const Text('View All →', style: TextStyle(fontWeight: FontWeight.bold, color: Color(0xFF1D5BB5))),
                        ),
                      ],
                    ),
                    const Divider(height: 16),
                    if (tripProvider.isLoading && tripProvider.trips.isEmpty)
                      const Padding(
                        padding: EdgeInsets.symmetric(vertical: 24),
                        child: Center(child: CircularProgressIndicator()),
                      )
                    else if (tripProvider.trips.isEmpty)
                      const Padding(
                        padding: EdgeInsets.symmetric(vertical: 20),
                        child: Center(
                          child: Column(
                            children: [
                              Icon(Icons.history_outlined, size: 40, color: Colors.grey),
                              SizedBox(height: 8),
                              Text('No past trips found.', style: TextStyle(color: Colors.grey, fontWeight: FontWeight.w600)),
                              Text('Start a shift to record your travel & fuel expenses.', style: TextStyle(color: Colors.grey, fontSize: 12)),
                            ],
                          ),
                        ),
                      )
                    else
                      ListView.separated(
                        shrinkWrap: true,
                        physics: const NeverScrollableScrollPhysics(),
                        itemCount: tripProvider.trips.length > 4 ? 4 : tripProvider.trips.length,
                        separatorBuilder: (_, __) => const Divider(height: 18),
                        itemBuilder: (context, index) {
                          final trip = tripProvider.trips[index];
                          final double totalExpense = (trip.fuelBill?.amount ?? 0) + trip.miscAmount;
                          final bool isShiftActive = trip.status.toLowerCase() == 'active';

                          return InkWell(
                            onTap: () {
                              Navigator.push(
                                context,
                                MaterialPageRoute(
                                  builder: (context) => TripDetailScreen(trip: trip),
                                ),
                              );
                            },
                            child: Padding(
                              padding: const EdgeInsets.symmetric(vertical: 4),
                              child: Row(
                                children: [
                                  if (trip.fuelBill?.imageUrl != null && trip.fuelBill!.imageUrl.isNotEmpty)
                                    Padding(
                                      padding: const EdgeInsets.only(right: 12),
                                      child: ClipRRect(
                                        borderRadius: BorderRadius.circular(6),
                                        child: PhotoThumbnail(path: trip.fuelBill!.imageUrl, size: 48),
                                      ),
                                    )
                                  else if (trip.startOdometerImageUrl.isNotEmpty)
                                    Padding(
                                      padding: const EdgeInsets.only(right: 12),
                                      child: ClipRRect(
                                        borderRadius: BorderRadius.circular(6),
                                        child: PhotoThumbnail(path: trip.startOdometerImageUrl, size: 48),
                                      ),
                                    ),
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Row(
                                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                                          children: [
                                            Text(
                                              DateFormat('MMM dd, yyyy').format(trip.date),
                                              style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 14),
                                            ),
                                            StatusBadge(status: trip.status),
                                          ],
                                        ),
                                        const SizedBox(height: 4),
                                        Text(
                                          isShiftActive
                                              ? 'Active Shift In Progress'
                                              : 'Distance: ${trip.distanceKm.toStringAsFixed(1)} KM (${trip.startReading.toStringAsFixed(0)} → ${trip.endReading.toStringAsFixed(0)})',
                                          style: TextStyle(
                                            fontSize: 12,
                                            color: isShiftActive ? Colors.orange.shade800 : Colors.black87,
                                            fontWeight: isShiftActive ? FontWeight.bold : FontWeight.normal,
                                          ),
                                        ),
                                        if (totalExpense > 0)
                                          Padding(
                                            padding: const EdgeInsets.only(top: 2),
                                            child: Text(
                                              'Expense: ₹${totalExpense.toStringAsFixed(0)}',
                                              style: TextStyle(color: Colors.green.shade700, fontWeight: FontWeight.bold, fontSize: 12),
                                            ),
                                          ),
                                      ],
                                    ),
                                  ),
                                  const SizedBox(width: 8),
                                  const Icon(Icons.chevron_right, color: Colors.grey, size: 20),
                                ],
                              ),
                            ),
                          );
                        },
                      ),
                  ],
                ),
              ),
              const SizedBox(height: 24),
            ],
          ),
        ),
      ),
      if (tripProvider.isTripActive && !_isGpsEnabled)
        Positioned.fill(
          child: Material(
            color: Colors.black.withOpacity(0.84),
            child: Center(
              child: Container(
                margin: const EdgeInsets.symmetric(horizontal: 24),
                padding: const EdgeInsets.all(24),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(18),
                ),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      padding: const EdgeInsets.all(14),
                      decoration: BoxDecoration(
                        color: Colors.red.shade50,
                        shape: BoxShape.circle,
                      ),
                      child: const Icon(Icons.location_off_rounded, color: Colors.red, size: 42),
                    ),
                    const SizedBox(height: 16),
                    const Text(
                      'GPS Required Until Shift Ends',
                      textAlign: TextAlign.center,
                      style: TextStyle(fontSize: 19, fontWeight: FontWeight.bold, color: Color(0xFF0F172A)),
                    ),
                    const SizedBox(height: 10),
                    const Text(
                      'Your shift is currently active. Location tracking cannot be paused or disabled until you end your shift.\n\nPlease turn ON Phone GPS to unlock the app.',
                      textAlign: TextAlign.center,
                      style: TextStyle(fontSize: 13.5, color: Colors.black87, height: 1.45),
                    ),
                    const SizedBox(height: 20),
                    SizedBox(
                      width: double.infinity,
                      child: ElevatedButton.icon(
                        style: ElevatedButton.styleFrom(
                          backgroundColor: const Color(0xFF1D5BB5),
                          padding: const EdgeInsets.symmetric(vertical: 14),
                          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                        ),
                        icon: const Icon(Icons.gps_fixed, color: Colors.white),
                        label: const Text(
                          'Turn On GPS Now',
                          style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold, fontSize: 15),
                        ),
                        onPressed: () => _checkGpsStatusAndPrompt(mandatory: true),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ],
    ),
    );
  }
}
