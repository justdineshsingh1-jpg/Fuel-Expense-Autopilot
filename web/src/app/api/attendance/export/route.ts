import { NextResponse } from 'next/server';
import ExcelJS from 'exceljs';
import { checkAttendanceRole } from '@/lib/attendanceAuth';
import {
  getAttendanceDashboardData,
  getMonthlyAttendanceData,
  getTodayIstIso,
  StaffType,
} from '@/lib/attendanceStore';

export const dynamic = 'force-dynamic';

const STATUS_SHORT: Record<string, string> = {
  present: 'P',
  late: 'LT',
  in_office: 'IO',
  on_duty: 'OD',
  half_day: 'HD',
  absent: 'A',
  leave: 'L',
  incomplete: 'INC',
  weekly_off: 'WO',
  holiday: 'H',
  upcoming: '-',
};

export async function GET(request: Request) {
  const denied = checkAttendanceRole(request);
  if (denied) return denied;

  try {
    const { searchParams } = new URL(request.url);
    const type = searchParams.get('type') || 'daily';
    const date = searchParams.get('date') || getTodayIstIso();
    const month = searchParams.get('month') || getTodayIstIso().slice(0, 7);
    const staffType = (searchParams.get('staffType') || 'all').toLowerCase() as 'all' | StaffType;

    const wb = new ExcelJS.Workbook();
    wb.creator = 'Fuel Autopilot Attendance';
    let filename = `Attendance_${date}.xlsx`;

    if (type === 'monthly') {
      const data = await getMonthlyAttendanceData(month, staffType);
      filename = `Monthly_Attendance_${staffType}_${month}.xlsx`;
      const ws = wb.addWorksheet('Monthly Register');

      const header = [
        'Emp Code',
        'Employee Name',
        'Category',
        'Department',
        ...data.dates.map((d) => d.slice(8)),
        'Present Days',
        'Half Days',
        'Absent',
        'Leave',
        'Late Days',
        'Incomplete',
        'Total Hours',
        'Overtime Hours',
      ];

      const titleRow = ws.addRow([`Monthly Attendance Register — ${month} (${staffType.toUpperCase()})`]);
      titleRow.font = { bold: true, size: 13 };
      ws.addRow([`Legend: P=Present, LT=Late, IO=In Office, OD=On Duty, HD=Half Day, L=Leave, A=Absent, INC=Incomplete, WO=Weekly Off, H=Holiday`]);
      const hRow = ws.addRow(header);
      hRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      hRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };

      for (const emp of data.employees) {
        ws.addRow([
          emp.employeeCode,
          emp.employeeName,
          emp.staffType === 'office' ? 'Office (Biometric)' : 'Field (Shift)',
          emp.department,
          ...emp.days.map((d) => STATUS_SHORT[d.status] || '-'),
          emp.presentDays,
          emp.halfDays,
          emp.absentDays,
          emp.leaveDays,
          emp.lateDays,
          emp.incompleteDays,
          emp.totalWorkHoursDisplay,
          emp.totalOvertimeDisplay,
        ]);
      }

      ws.columns.forEach((col, i) => {
        col.width = i === 1 ? 26 : i < 4 ? 15 : i < 4 + data.dates.length ? 4.5 : 13;
      });
    } else {
      const data = await getAttendanceDashboardData(date);
      const rows = staffType === 'all' ? data.rows : data.rows.filter((r) => r.staffType === staffType);
      filename = `Daily_Attendance_${staffType}_${date}.xlsx`;
      const ws = wb.addWorksheet('Daily Attendance');

      const titleRow = ws.addRow([`Daily Attendance Sheet — ${date} (${staffType.toUpperCase()})`]);
      titleRow.font = { bold: true, size: 13 };
      const hRow = ws.addRow([
        'Emp Code',
        'Employee Name',
        'Staff Type',
        'Department',
        'Location / Device',
        'Shift Timing',
        'Check-In',
        'Check-Out',
        'Work Hours',
        'Late (mins)',
        'Overtime (mins)',
        'Status',
        'Source',
      ]);
      hRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      hRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };

      for (const r of rows) {
        ws.addRow([
          r.employeeCode,
          r.employeeName,
          r.staffType === 'office' ? 'Office Staff' : 'Field Executive',
          r.department,
          r.deviceCode ? `${r.officeLocation} (${r.deviceCode})` : r.officeLocation,
          r.shiftLabel || `${r.shiftStart} - ${r.shiftEnd}`,
          r.checkInDisplay,
          r.checkOutDisplay,
          r.workHoursDisplay,
          r.lateByMinutes,
          r.overtimeMinutes,
          r.status.replace('_', ' ').toUpperCase(),
          r.source,
        ]);
      }

      ws.columns.forEach((col, i) => {
        col.width = i === 1 ? 28 : i === 4 ? 22 : 15;
      });
    }

    const buffer = await wb.xlsx.writeBuffer();
    return new NextResponse(Buffer.from(buffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'X-Suggested-Filename': filename,
      },
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Export failed' }, { status: 500 });
  }
}
