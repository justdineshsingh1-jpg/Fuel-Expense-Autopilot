import { NextResponse } from 'next/server';
import { loadDevices, parseIstTimestampToIso, recordBiometricPunches, saveDevices } from '@/lib/attendanceStore';

export const dynamic = 'force-dynamic';

/**
 * Standard eSSL / ZKTeco ADMS Push Protocol (iClock) Handshake & ATTLOG Receiver.
 * Point biometric machine's Cloud Server IP/Domain to fuel-expense-autopilot.vercel.app (port 443 / HTTPS).
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const sn = (searchParams.get('SN') || '').trim();

  if (sn) {
    try {
      const devices = await loadDevices();
      const idx = devices.findIndex(
        (d) => d.serialNumber.toLowerCase() === sn.toLowerCase() || d.deviceCode.toLowerCase() === sn.toLowerCase()
      );
      if (idx >= 0) {
        devices[idx] = { ...devices[idx], lastSyncAt: new Date().toISOString() };
        await saveDevices(devices);
      }
    } catch (_) {}
  }

  const body = [
    `GET OPTION FROM: ${sn || 'DEVICE'}`,
    'ATTLOGStamp=0',
    'OPERLOGStamp=9999',
    'ATTPHOTOStamp=None',
    'ErrorDelay=30',
    'Delay=10',
    'TransTimes=00:00;14:05',
    'TransInterval=1',
    'TransFlag=TransData\tAttLog\tOpLog',
    'TimeZone=330',
    'Realtime=1',
    'Encrypt=0',
  ].join('\n');

  return new NextResponse(body, {
    status: 200,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

export async function POST(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const sn = (searchParams.get('SN') || '').trim();
    const table = (searchParams.get('table') || 'ATTLOG').toUpperCase();
    const raw = await request.text();

    if (table !== 'ATTLOG') {
      return new NextResponse('OK', { status: 200, headers: { 'Content-Type': 'text/plain' } });
    }

    const devices = await loadDevices();
    const matchedDev = devices.find(
      (d) =>
        (sn && d.serialNumber.toLowerCase() === sn.toLowerCase()) ||
        (sn && d.deviceCode.toLowerCase() === sn.toLowerCase())
    );
    const deviceCode = matchedDev?.deviceCode || sn || 'BIO-01';

    const punches: Array<{
      deviceCode: string;
      biometricId: string;
      punchTime: string;
      punchType: 'in' | 'out' | 'auto';
      verifyMode: 'fingerprint' | 'face' | 'card';
      source: string;
    }> = [];

    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const cols = trimmed.split('\t');
      if (cols.length < 2) continue;
      const bioId = cols[0].trim();
      const iso = parseIstTimestampToIso(cols[1].trim());
      if (!bioId || !iso) continue;

      const statusFlag = (cols[2] || '').trim();
      const verifyCode = (cols[3] || '').trim();
      const punchType: 'in' | 'out' | 'auto' = statusFlag === '0' ? 'in' : statusFlag === '1' ? 'out' : 'auto';
      const verifyMode: 'fingerprint' | 'face' | 'card' =
        verifyCode === '15' ? 'face' : verifyCode === '4' ? 'card' : 'fingerprint';

      punches.push({
        deviceCode,
        biometricId: bioId,
        punchTime: iso,
        punchType,
        verifyMode,
        source: 'adms_iclock',
      });
    }

    if (punches.length > 0) {
      await recordBiometricPunches(punches);
    } else if (matchedDev) {
      const idx = devices.findIndex((d) => d.id === matchedDev.id);
      if (idx >= 0) {
        devices[idx] = { ...devices[idx], lastSyncAt: new Date().toISOString() };
        await saveDevices(devices);
      }
    }

    return new NextResponse(`OK: ${punches.length}`, {
      status: 200,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  } catch (err: any) {
    return new NextResponse(`ERR: ${err.message}`, { status: 500 });
  }
}
