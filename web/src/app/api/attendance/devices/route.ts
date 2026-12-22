import { NextResponse } from 'next/server';
import crypto from 'crypto';
import { checkAttendanceRole } from '@/lib/attendanceAuth';
import { appendAuditLog, BiometricDevice, loadDevices, saveDevices } from '@/lib/attendanceStore';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const denied = checkAttendanceRole(request);
  if (denied) return denied;

  try {
    const devices = await loadDevices();
    return NextResponse.json({ devices });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const denied = checkAttendanceRole(request, body.viewerRole);
    if (denied) return denied;

    const existing = await loadDevices();
    const nextIdx = existing.length + 1;
    const deviceCode = (body.deviceCode?.toString().trim() || `BIO-${String(nextIdx).padStart(2, '0')}`).toUpperCase();

    if (existing.some((d) => d.deviceCode === deviceCode)) {
      return NextResponse.json({ error: `Device code ${deviceCode} already exists.` }, { status: 409 });
    }

    const device: BiometricDevice = {
      id: `dev_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      deviceCode,
      deviceName: body.deviceName?.toString().trim() || `${deviceCode} Biometric Terminal`,
      officeLocation: body.officeLocation?.toString().trim() || 'Head Office',
      serialNumber: body.serialNumber?.toString().trim() || '',
      protocol: body.protocol || 'adms_iclock',
      apiKey: `bio_${crypto.randomBytes(12).toString('hex')}`,
      isActive: true,
      lastSyncAt: null,
      lastPunchCount: 0,
      createdAt: new Date().toISOString(),
    };

    await saveDevices([device, ...existing]);
    await appendAuditLog({
      actorName: body.actorName || 'Admin',
      actorRole: body.viewerRole || 'developer',
      action: 'REGISTER_DEVICE',
      target: device.deviceCode,
      details: `${device.deviceName} at ${device.officeLocation} (${device.protocol})`,
    });

    return NextResponse.json({ ok: true, device });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  const denied = checkAttendanceRole(request);
  if (denied) return denied;

  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    if (!id) return NextResponse.json({ error: 'Device id required' }, { status: 400 });

    const existing = await loadDevices();
    const target = existing.find((d) => d.id === id);
    await saveDevices(existing.filter((d) => d.id !== id));
    if (target) {
      await appendAuditLog({
        actorName: searchParams.get('actorName') || 'Admin',
        actorRole: searchParams.get('viewerRole') || 'developer',
        action: 'REMOVE_DEVICE',
        target: target.deviceCode,
        details: `Removed device ${target.deviceName}`,
      });
    }
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
