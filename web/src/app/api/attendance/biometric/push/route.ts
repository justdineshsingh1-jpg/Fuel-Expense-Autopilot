import { NextResponse } from 'next/server';
import { checkAttendanceRole } from '@/lib/attendanceAuth';
import { loadDevices, parseIstTimestampToIso, recordBiometricPunches } from '@/lib/attendanceStore';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const apiKey = body.api_key?.toString() || request.headers.get('x-device-key') || '';
    const deviceCode = (body.device_id || body.deviceCode || 'BIO-01').toString().trim();

    // Allow either registered device API key OR authorized portal role (Developer/MD/Accounts)
    if (apiKey) {
      const devices = await loadDevices();
      const matchedDev = devices.find(
        (d) =>
          d.isActive &&
          d.apiKey === apiKey &&
          (!body.device_id || d.deviceCode.toLowerCase() === deviceCode.toLowerCase() || d.serialNumber === deviceCode)
      );
      if (!matchedDev) {
        return NextResponse.json({ error: 'Invalid biometric device API key.' }, { status: 401 });
      }
    } else {
      const denied = checkAttendanceRole(request, body.viewerRole);
      if (denied) return denied;
    }

    const rawList: any[] = Array.isArray(body.punches) ? body.punches : [body];
    const normalized = rawList
      .map((p) => {
        const bioId = (p.biometric_id || p.biometricId || p.employee_code || p.employeeCode || p.user_id || '')
          .toString()
          .trim();
        const iso = parseIstTimestampToIso(p.punch_time || p.punchTime || p.timestamp) || new Date().toISOString();
        return {
          deviceCode: (p.device_id || p.deviceCode || deviceCode).toString().trim(),
          biometricId: bioId,
          punchTime: iso,
          punchType: (p.punch_type || p.punchType || 'auto') as 'in' | 'out' | 'auto',
          verifyMode: (p.verify_mode || p.verifyMode || 'fingerprint') as 'fingerprint' | 'face' | 'card' | 'csv' | 'manual',
          source: apiKey ? 'webhook' : 'manual_test',
        };
      })
      .filter((p) => Boolean(p.biometricId));

    if (normalized.length === 0) {
      return NextResponse.json({ error: 'At least one biometric_id / employee_code is required.' }, { status: 400 });
    }

    const result = await recordBiometricPunches(normalized);
    return NextResponse.json({ ok: true, ...result });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Biometric push failed' }, { status: 500 });
  }
}
