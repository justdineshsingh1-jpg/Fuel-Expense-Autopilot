import { NextResponse } from 'next/server';
import { checkAttendanceRole } from '@/lib/attendanceAuth';
import {
  appendAuditLog,
  AttendanceCorrection,
  AttendanceStatus,
  loadAuditLogs,
  loadCorrections,
  loadUnifiedStaffRoster,
  parseIstTimestampToIso,
  saveCorrections,
} from '@/lib/attendanceStore';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const denied = checkAttendanceRole(request);
  if (denied) return denied;

  try {
    const [corrections, auditLogs, roster] = await Promise.all([
      loadCorrections(),
      loadAuditLogs(),
      loadUnifiedStaffRoster(),
    ]);
    return NextResponse.json({ corrections, auditLogs, roster });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const denied = checkAttendanceRole(request, body.viewerRole);
    if (denied) return denied;

    const employeeId = body.employeeId?.toString();
    const date = body.date?.toString();
    const newStatus = (body.newStatus || 'present') as AttendanceStatus;
    const reason = body.reason?.toString().trim();

    if (!employeeId || !date || !reason) {
      return NextResponse.json({ error: 'Employee, date, and reason are required.' }, { status: 400 });
    }

    const roster = await loadUnifiedStaffRoster();
    const emp = roster.find((r) => r.id === employeeId);
    if (!emp) {
      return NextResponse.json({ error: 'Employee not found.' }, { status: 404 });
    }

    const newCheckIn = body.newCheckInTime
      ? parseIstTimestampToIso(`${date} ${body.newCheckInTime}`)
      : null;
    const newCheckOut = body.newCheckOutTime
      ? parseIstTimestampToIso(`${date} ${body.newCheckOutTime}`)
      : null;

    const existing = await loadCorrections();
    const item: AttendanceCorrection = {
      id: `cor_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      employeeId: emp.id,
      employeeCode: emp.employeeCode,
      employeeName: emp.fullName,
      staffType: emp.staffType,
      date,
      oldCheckIn: body.oldCheckIn || null,
      oldCheckOut: body.oldCheckOut || null,
      newCheckIn,
      newCheckOut,
      newStatus,
      reason,
      requestedBy: body.actorName || 'Admin',
      approvedBy: body.actorName || 'Admin',
      status: 'approved',
      createdAt: new Date().toISOString(),
    };

    // Keep latest approved correction per employee + date at top
    const filtered = existing.filter((c) => !(c.employeeId === emp.id && c.date === date));
    await saveCorrections([item, ...filtered]);
    await appendAuditLog({
      actorName: body.actorName || 'Admin',
      actorRole: body.viewerRole || 'developer',
      action: 'ATTENDANCE_CORRECTION',
      target: `${emp.fullName} (${date})`,
      details: `Status -> ${newStatus}; In: ${body.newCheckInTime || '--'}, Out: ${body.newCheckOutTime || '--'}; Reason: ${reason}`,
    });

    return NextResponse.json({ ok: true, correction: item });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
