import { NextResponse } from 'next/server';
import { checkAttendanceRole } from '@/lib/attendanceAuth';
import {
  getAttendanceDashboardData,
  getAttendanceRangeData,
  getTodayIstIso,
  StaffType,
} from '@/lib/attendanceStore';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const denied = checkAttendanceRole(request);
  if (denied) return denied;

  try {
    const { searchParams } = new URL(request.url);
    const date = searchParams.get('date') || getTodayIstIso();
    const fromDate = searchParams.get('fromDate') || '';
    const toDate = searchParams.get('toDate') || '';
    const staffType = (searchParams.get('staffType') || 'all').toLowerCase() as 'all' | StaffType;
    const department = searchParams.get('department') || 'ALL';
    const status = searchParams.get('status') || 'ALL';
    const search = (searchParams.get('search') || '').trim().toLowerCase();

    const useRange = Boolean(fromDate && toDate && fromDate !== toDate);
    const data = useRange
      ? await getAttendanceRangeData(fromDate, toDate)
      : await getAttendanceDashboardData(fromDate || date);

    const departments = Array.from(new Set(data.rows.map((r) => r.department).filter(Boolean))).sort();

    const filteredRows = data.rows.filter((r) => {
      if (staffType !== 'all' && r.staffType !== staffType) return false;
      if (department !== 'ALL' && r.department !== department) return false;
      if (status !== 'ALL' && r.status !== status) return false;
      if (search) {
        const hay = `${r.employeeName} ${r.employeeCode} ${r.biometricId} ${r.department}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    return NextResponse.json({
      ...data,
      departments,
      rows: filteredRows,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Failed to compute attendance' }, { status: 500 });
  }
}
