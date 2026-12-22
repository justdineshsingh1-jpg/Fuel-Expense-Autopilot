import { NextResponse } from 'next/server';
import { canAccessAttendance } from './constants';

export function checkAttendanceRole(request: Request, bodyRole?: string | null) {
  const { searchParams } = new URL(request.url);
  const role =
    bodyRole ||
    request.headers.get('x-viewer-role') ||
    searchParams.get('viewerRole') ||
    '';
  if (!canAccessAttendance(role)) {
    return NextResponse.json(
      { error: 'Access denied. Attendance Management is restricted to Developer, MD, and Accounts.' },
      { status: 403 }
    );
  }
  return null;
}
