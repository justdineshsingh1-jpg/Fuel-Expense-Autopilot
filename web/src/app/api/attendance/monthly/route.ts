import { NextResponse } from 'next/server';
import { checkAttendanceRole } from '@/lib/attendanceAuth';
import { getMonthlyAttendanceData, getTodayIstIso, StaffType } from '@/lib/attendanceStore';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const denied = checkAttendanceRole(request);
  if (denied) return denied;

  try {
    const { searchParams } = new URL(request.url);
    const month = searchParams.get('month') || getTodayIstIso().slice(0, 7);
    const staffType = (searchParams.get('staffType') || 'all').toLowerCase() as 'all' | StaffType;
    const data = await getMonthlyAttendanceData(month, staffType);
    return NextResponse.json(data);
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Failed to load monthly attendance' }, { status: 500 });
  }
}
