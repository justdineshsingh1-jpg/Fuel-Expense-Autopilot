import { NextResponse } from 'next/server';
import { checkAttendanceRole } from '@/lib/attendanceAuth';
import {
  appendAuditLog,
  CompanyHoliday,
  LeaveRequest,
  loadHolidays,
  loadLeaves,
  loadUnifiedStaffRoster,
  saveHolidays,
  saveLeaves,
} from '@/lib/attendanceStore';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const denied = checkAttendanceRole(request);
  if (denied) return denied;

  try {
    const [leaves, holidays, roster] = await Promise.all([
      loadLeaves(),
      loadHolidays(),
      loadUnifiedStaffRoster(),
    ]);
    return NextResponse.json({ leaves, holidays, roster });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const denied = checkAttendanceRole(request, body.viewerRole);
    if (denied) return denied;

    if (body.kind === 'holiday') {
      const date = body.date?.toString().trim();
      const name = body.name?.toString().trim();
      if (!date || !name) {
        return NextResponse.json({ error: 'Holiday date and name required.' }, { status: 400 });
      }
      const holidays = await loadHolidays();
      if (holidays.some((h) => h.date === date)) {
        return NextResponse.json({ error: 'Holiday already exists on that date.' }, { status: 409 });
      }
      const item: CompanyHoliday = {
        id: `hol_${Date.now()}`,
        date,
        name,
        optional: Boolean(body.optional),
      };
      await saveHolidays([...holidays, item].sort((a, b) => a.date.localeCompare(b.date)));
      await appendAuditLog({
        actorName: body.actorName || 'Admin',
        actorRole: body.viewerRole || 'developer',
        action: 'ADD_HOLIDAY',
        target: item.date,
        details: item.name,
      });
      return NextResponse.json({ ok: true, holiday: item });
    }

    const employeeId = body.employeeId?.toString();
    const fromDate = body.fromDate?.toString();
    const toDate = body.toDate?.toString() || fromDate;
    if (!employeeId || !fromDate || !toDate) {
      return NextResponse.json({ error: 'Employee, from date, and to date required.' }, { status: 400 });
    }

    const roster = await loadUnifiedStaffRoster();
    const emp = roster.find((r) => r.id === employeeId);
    if (!emp) {
      return NextResponse.json({ error: 'Employee not found.' }, { status: 404 });
    }

    const existing = await loadLeaves();
    const leave: LeaveRequest = {
      id: `lv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      employeeId: emp.id,
      employeeCode: emp.employeeCode,
      employeeName: emp.fullName,
      staffType: emp.staffType,
      department: emp.department,
      leaveType: (body.leaveType || 'CL') as 'CL' | 'SL' | 'EL',
      fromDate,
      toDate,
      reason: body.reason?.toString().trim() || 'Leave request',
      status: body.autoApprove ? 'approved' : 'pending',
      reviewedBy: body.autoApprove ? body.actorName || 'Admin' : null,
      reviewedAt: body.autoApprove ? new Date().toISOString() : null,
      createdAt: new Date().toISOString(),
    };

    await saveLeaves([leave, ...existing]);
    await appendAuditLog({
      actorName: body.actorName || 'Admin',
      actorRole: body.viewerRole || 'developer',
      action: leave.status === 'approved' ? 'GRANT_LEAVE' : 'CREATE_LEAVE',
      target: emp.fullName,
      details: `${leave.leaveType} (${leave.fromDate} to ${leave.toDate})`,
    });

    return NextResponse.json({ ok: true, leave });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  try {
    const body = await request.json();
    const denied = checkAttendanceRole(request, body.viewerRole);
    if (denied) return denied;

    const id = body.id?.toString();
    const status = body.status as 'approved' | 'rejected';
    if (!id || (status !== 'approved' && status !== 'rejected')) {
      return NextResponse.json({ error: 'Valid leave id and status required.' }, { status: 400 });
    }

    const existing = await loadLeaves();
    let targetName = id;
    const updated = existing.map((l) => {
      if (l.id === id) {
        targetName = `${l.employeeName} (${l.fromDate})`;
        return {
          ...l,
          status,
          reviewedBy: body.actorName || 'Admin',
          reviewedAt: new Date().toISOString(),
        };
      }
      return l;
    });

    await saveLeaves(updated);
    await appendAuditLog({
      actorName: body.actorName || 'Admin',
      actorRole: body.viewerRole || 'developer',
      action: status === 'approved' ? 'APPROVE_LEAVE' : 'REJECT_LEAVE',
      target: targetName,
      details: `Leave marked ${status}`,
    });
    return NextResponse.json({ ok: true });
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
    const kind = searchParams.get('kind');
    if (!id) return NextResponse.json({ error: 'ID required' }, { status: 400 });

    if (kind === 'holiday') {
      const holidays = await loadHolidays();
      await saveHolidays(holidays.filter((h) => h.id !== id));
    } else {
      const leaves = await loadLeaves();
      await saveLeaves(leaves.filter((l) => l.id !== id));
    }
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
