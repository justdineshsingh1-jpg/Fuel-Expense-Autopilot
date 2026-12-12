import 'trip_location.dart';
import 'fuel_bill.dart';
import 'fraud_flag.dart';

class TripLog {
  final String? id;
  final String employeeId;
  final DateTime date;
  final double startReading;
  final String startOdometerImageUrl;
  final double? startOcrReading;
  final double endReading;
  final String endOdometerImageUrl;
  final double? endOcrReading;
  final double distanceKm;
  final List<TripLocation> locations;
  final FuelBill? fuelBill;
  final double miscAmount;
  final String? miscBillUrl;
  final String miscRemarks;
  final String status; // 'Draft', 'Pending', 'Approved', 'Rejected', 'Flagged'
  final List<FraudFlag> flags;
  final String? vehicleType;

  TripLog({
    this.id,
    required this.employeeId,
    required this.date,
    required this.startReading,
    required this.startOdometerImageUrl,
    this.startOcrReading,
    required this.endReading,
    required this.endOdometerImageUrl,
    this.endOcrReading,
    required this.distanceKm,
    required this.locations,
    this.fuelBill,
    this.miscAmount = 0.0,
    this.miscBillUrl,
    this.miscRemarks = '',
    required this.status,
    required this.flags,
    this.vehicleType,
  });

  factory TripLog.fromJson(Map<String, dynamic> json) {
    return TripLog(
      id: json['id'] as String?,
      employeeId: json['employeeId'] as String,
      date: DateTime.parse(json['date'] as String),
      startReading: (json['startReading'] as num).toDouble(),
      startOdometerImageUrl: json['startOdometerImageUrl'] as String,
      startOcrReading: json['startOcrReading'] != null ? (json['startOcrReading'] as num).toDouble() : null,
      endReading: (json['endReading'] as num).toDouble(),
      endOdometerImageUrl: json['endOdometerImageUrl'] as String,
      endOcrReading: json['endOcrReading'] != null ? (json['endOcrReading'] as num).toDouble() : null,
      distanceKm: (json['distanceKm'] as num).toDouble(),
      locations: (json['locations'] as List<dynamic>?)?.map((e) => TripLocation.fromJson(e as Map<String, dynamic>)).toList() ?? [],
      fuelBill: json['fuelBill'] != null ? FuelBill.fromJson(json['fuelBill'] as Map<String, dynamic>) : null,
      miscAmount: json['miscAmount'] != null ? (json['miscAmount'] as num).toDouble() : 0.0,
      miscBillUrl: json['miscBillUrl'] as String?,
      miscRemarks: json['miscRemarks'] as String? ?? '',
      status: json['status'] as String,
      flags: (json['flags'] as List<dynamic>?)?.map((e) => FraudFlag.fromJson(e as Map<String, dynamic>)).toList() ?? [],
      vehicleType: json['vehicleType'] as String?,
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'id': id,
      'employeeId': employeeId,
      'date': date.toIso8601String(),
      'startReading': startReading,
      'startOdometerImageUrl': startOdometerImageUrl,
      'startOcrReading': startOcrReading,
      'endReading': endReading,
      'endOdometerImageUrl': endOdometerImageUrl,
      'endOcrReading': endOcrReading,
      'distanceKm': distanceKm,
      'locations': locations.map((e) => e.toJson()).toList(),
      'fuelBill': fuelBill?.toJson(),
      'miscAmount': miscAmount,
      'miscBillUrl': miscBillUrl,
      'miscRemarks': miscRemarks,
      'status': status,
      'flags': flags.map((e) => e.toJson()).toList(),
      'vehicleType': vehicleType,
    };
  }

  TripLog copyWith({
    String? id,
    String? employeeId,
    DateTime? date,
    double? startReading,
    String? startOdometerImageUrl,
    double? startOcrReading,
    double? endReading,
    String? endOdometerImageUrl,
    double? endOcrReading,
    double? distanceKm,
    List<TripLocation>? locations,
    FuelBill? fuelBill,
    double? miscAmount,
    String? miscBillUrl,
    String? miscRemarks,
    String? status,
    List<FraudFlag>? flags,
    String? vehicleType,
  }) {
    return TripLog(
      id: id ?? this.id,
      employeeId: employeeId ?? this.employeeId,
      date: date ?? this.date,
      startReading: startReading ?? this.startReading,
      startOdometerImageUrl: startOdometerImageUrl ?? this.startOdometerImageUrl,
      startOcrReading: startOcrReading ?? this.startOcrReading,
      endReading: endReading ?? this.endReading,
      endOdometerImageUrl: endOdometerImageUrl ?? this.endOdometerImageUrl,
      endOcrReading: endOcrReading ?? this.endOcrReading,
      distanceKm: distanceKm ?? this.distanceKm,
      locations: locations ?? this.locations,
      fuelBill: fuelBill ?? this.fuelBill,
      miscAmount: miscAmount ?? this.miscAmount,
      miscBillUrl: miscBillUrl ?? this.miscBillUrl,
      miscRemarks: miscRemarks ?? this.miscRemarks,
      status: status ?? this.status,
      flags: flags ?? this.flags,
      vehicleType: vehicleType ?? this.vehicleType,
    );
  }
}
