import { NextResponse } from 'next/server';
import { checkAttendanceRole } from '@/lib/attendanceAuth';
import { appendAuditLog, AttendancePolicy, loadPolicy, savePolicy } from '@/lib/attendanceStore';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const denied = checkAttendanceRole(request);
  if (denied) return denied;

  try {
    const policy = await loadPolicy();
    return NextResponse.json({ policy });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const denied = checkAttendanceRole(request, body.viewerRole);
    if (denied) return denied;

    const current = await loadPolicy();
    const next: AttendancePolicy = {
      policyName: body.policyName?.toString().trim() || current.policyName,
      shiftStart: (body.shiftStart?.toString() || current.shiftStart).slice(0, 5),
      shiftEnd: (body.shiftEnd?.toString() || current.shiftEnd).slice(0, 5),
      graceMinutes: Number(body.graceMinutes ?? current.graceMinutes),
      minFullDayHours: Number(body.minFullDayHours ?? current.minFullDayHours),
      minHalfDayHours: Number(body.minHalfDayHours ?? current.minHalfDayHours),
      overtimeAfterHours: Number(body.overtimeAfterHours ?? current.overtimeAfterHours),
      weeklyOffDays: Array.isArray(body.weeklyOffDays)
        ? body.weeklyOffDays.map(Number)
        : current.weeklyOffDays,
      updatedAt: new Date().toISOString(),
      updatedBy: body.actorName || 'Admin',
    };

    await savePolicy(next);
    await appendAuditLog({
      actorName: body.actorName || 'Admin',
      actorRole: body.viewerRole || 'developer',
      action: 'UPDATE_POLICY',
      target: next.policyName,
      details: `Shift ${next.shiftStart}-${next.shiftEnd}, Grace ${next.graceMinutes}m, FullDay ${next.minFullDayHours}h, OT > ${next.overtimeAfterHours}h`,
    });

    return NextResponse.json({ ok: true, policy: next });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
