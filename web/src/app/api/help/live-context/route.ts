import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { DELEGATION_LIMITS, VALIDATION_RULES } from '@/lib/constants';
import { loadPolicy } from '@/lib/attendanceStore';
import { getFailoverSettings } from '@/lib/failoverManager';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    let fuelPrice = 106;
    let conveyanceRateKm = VALIDATION_RULES.STANDARD_CONVEYANCE_RATE_PER_KM;
    let fuelUpdatedAt = '';

    try {
      const { data } = await supabaseAdmin.storage
        .from('fuel-receipts')
        .download('config/fuel_settings.json');
      if (data) {
        const parsed = JSON.parse(await data.text());
        fuelPrice = Number(parsed.fuel_price || 106);
        conveyanceRateKm = Number(parsed.conveyance_rate_km || 3.5);
        fuelUpdatedAt = parsed.updated_at || '';
      }
    } catch (_) {}

    const [policy, failover] = await Promise.all([
      loadPolicy().catch(() => null),
      getFailoverSettings(true).catch(() => null),
    ]);

    const configuredNodes =
      1 +
      (failover?.secondary?.enabled && failover?.secondary?.url ? 1 : 0) +
      (failover?.tertiary?.enabled && failover?.tertiary?.url ? 1 : 0);

    return NextResponse.json({
      syncedAt: new Date().toISOString(),
      fuel: {
        petrolPricePerLiter: fuelPrice,
        conveyanceRatePerKm: conveyanceRateKm,
        updatedAt: fuelUpdatedAt,
      },
      validation: {
        maxRouteVariancePercent: VALIDATION_RULES.MAX_ROUTE_VARIANCE_PERCENT,
        criticalVariancePercent: VALIDATION_RULES.CRITICAL_ROUTE_VARIANCE_PERCENT,
        maxDailyKm: VALIDATION_RULES.MAX_DAILY_KM,
        maxOcrMismatchInr: VALIDATION_RULES.MAX_OCR_MISMATCH_INR,
      },
      delegation: {
        supervisorLimit: DELEGATION_LIMITS.supervisor,
        managerLimit: DELEGATION_LIMITS.manager,
      },
      attendancePolicy: policy
        ? {
            shiftStart: policy.shiftStart,
            shiftEnd: policy.shiftEnd,
            graceMinutes: policy.graceMinutes,
            minFullDayHours: policy.minFullDayHours,
            minHalfDayHours: policy.minHalfDayHours,
            overtimeAfterHours: policy.overtimeAfterHours,
          }
        : {
            shiftStart: '09:00',
            shiftEnd: '18:00',
            graceMinutes: 15,
            minFullDayHours: 8,
            minHalfDayHours: 4,
            overtimeAfterHours: 9,
          },
      storage: {
        configuredNodes,
        storageMode: failover?.storageMode || 'auto',
        storageThresholdMb: failover?.storageThresholdMb || 850,
        dbRowThreshold: failover?.dbRowThreshold || 40000,
        autoBackupEnabled: failover?.autoBackupEnabled !== false,
        autoBackupThresholdPct: failover?.autoBackupThresholdPct ?? 80,
        autoDownloadZipOnPortal: failover?.autoDownloadZipOnPortal !== false,
      },
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Failed to load help context' }, { status: 500 });
  }
}
