import { NextResponse } from 'next/server';
import { checkAttendanceRole } from '@/lib/attendanceAuth';
import {
  appendAuditLog,
  loadOfficeStaff,
  loadUnifiedStaffRoster,
  OfficeEmployee,
  saveOfficeStaff,
} from '@/lib/attendanceStore';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const denied = checkAttendanceRole(request);
  if (denied) return denied;

  try {
    const [roster, officeStaff] = await Promise.all([loadUnifiedStaffRoster(), loadOfficeStaff()]);
    return NextResponse.json({ roster, officeStaff });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const denied = checkAttendanceRole(request, body.viewerRole);
    if (denied) return denied;

    const fullName = body.fullName?.toString().trim();
    const employeeCode = body.employeeCode?.toString().trim();
    if (!fullName || !employeeCode) {
      return NextResponse.json({ error: 'Employee name and code are required.' }, { status: 400 });
    }

    const existing = await loadOfficeStaff();
    const biometricId = body.biometricId?.toString().trim() || employeeCode;
    if (
      existing.some(
        (e) =>
          e.employeeCode.toLowerCase() === employeeCode.toLowerCase() ||
          e.biometricId.toLowerCase() === biometricId.toLowerCase()
      )
    ) {
      return NextResponse.json({ error: 'Employee code or Biometric ID already exists.' }, { status: 409 });
    }

    const member: OfficeEmployee = {
      id: `off_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      employeeCode,
      biometricId,
      fullName,
      department: body.department?.toString().trim() || 'Operations',
      designation: body.designation?.toString().trim() || 'Office Staff',
      officeLocation: body.officeLocation?.toString().trim() || 'Head Office',
      shiftStart: (body.shiftStart?.toString() || '09:00').slice(0, 5),
      shiftEnd: (body.shiftEnd?.toString() || '18:00').slice(0, 5),
      isActive: true,
      createdAt: new Date().toISOString(),
    };

    await saveOfficeStaff([member, ...existing]);
    await appendAuditLog({
      actorName: body.actorName || 'Admin',
      actorRole: body.viewerRole || 'developer',
      action: 'ADD_OFFICE_EMPLOYEE',
      target: `${member.employeeCode} (${member.fullName})`,
      details: `Biometric ID: ${member.biometricId}, Dept: ${member.department}, Shift: ${member.shiftStart}-${member.shiftEnd}`,
    });

    return NextResponse.json({ ok: true, employee: member });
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
    if (!id) return NextResponse.json({ error: 'Employee id required' }, { status: 400 });

    const existing = await loadOfficeStaff();
    await saveOfficeStaff(existing.filter((e) => e.id !== id));
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
