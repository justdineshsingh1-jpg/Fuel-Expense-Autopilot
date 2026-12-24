import { NextResponse } from 'next/server';
import ExcelJS from 'exceljs';
import { checkAttendanceRole } from '@/lib/attendanceAuth';
import {
  formatMinutesLabel,
  getAttendanceDashboardData,
  getAttendanceRangeData,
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
    const fromDate = searchParams.get('fromDate') || date;
    const toDate = searchParams.get('toDate') || fromDate;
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
      const isRange = fromDate !== toDate;
      const data = isRange
        ? await getAttendanceRangeData(fromDate, toDate)
        : await getAttendanceDashboardData(fromDate);
      const rows = staffType === 'all' ? data.rows : data.rows.filter((r) => r.staffType === staffType);
      filename = isRange
        ? `Attendance_${staffType}_${fromDate}_to_${toDate}.xlsx`
        : `Daily_Attendance_${staffType}_${fromDate}.xlsx`;

      const ws = wb.addWorksheet(isRange ? 'Detailed Attendance' : 'Daily Attendance');
      const titleLabel = isRange
        ? `Attendance Report — ${fromDate} to ${toDate} (${staffType.toUpperCase()})`
        : `Daily Attendance Sheet — ${fromDate} (${staffType.toUpperCase()})`;
      const titleRow = ws.addRow([titleLabel]);
      titleRow.font = { bold: true, size: 13 };

      const hRow = ws.addRow([
        'Date',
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
          r.date,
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
        col.width = i === 0 ? 12 : i === 2 ? 28 : i === 5 || i === 6 ? 22 : 14;
      });

      // Add per-employee rollup summary sheet when exporting multiple days
      if (isRange) {
        const wsSum = wb.addWorksheet('Employee Summary');
        const sumTitle = wsSum.addRow([`Employee Attendance Summary — ${fromDate} to ${toDate}`]);
        sumTitle.font = { bold: true, size: 13 };
        const sHead = wsSum.addRow([
          'Emp Code',
          'Employee Name',
          'Staff Type',
          'Department',
          'Present Days',
          'Half Days',
          'Late Days',
          'Absent',
          'Leave',
          'Week Off',
          'Holiday',
          'Incomplete',
          'Total Work Hours',
          'Overtime Hours',
        ]);
        sHead.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        sHead.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };

        const byEmp = new Map<
          string,
          {
            code: string;
            name: string;
            staffType: string;
            dept: string;
            present: number;
            half: number;
            late: number;
            absent: number;
            leave: number;
            wo: number;
            holiday: number;
            incomplete: number;
            workMins: number;
            otMins: number;
          }
        >();

        for (const r of rows) {
          const cur = byEmp.get(r.employeeId) || {
            code: r.employeeCode,
            name: r.employeeName,
            staffType: r.staffType === 'office' ? 'Office Staff' : 'Field Executive',
            dept: r.department,
            present: 0,
            half: 0,
            late: 0,
            absent: 0,
            leave: 0,
            wo: 0,
            holiday: 0,
            incomplete: 0,
            workMins: 0,
            otMins: 0,
          };
          if (['present', 'late', 'in_office', 'on_duty'].includes(r.status)) cur.present++;
          if (r.status === 'half_day') {
            cur.half++;
            cur.present += 0.5;
          }
          if (r.isLate || r.status === 'late') cur.late++;
          if (r.status === 'absent') cur.absent++;
          if (r.status === 'leave') cur.leave++;
          if (r.status === 'weekly_off') cur.wo++;
          if (r.status === 'holiday') cur.holiday++;
          if (r.status === 'incomplete') cur.incomplete++;
          cur.workMins += r.workMinutes;
          cur.otMins += r.overtimeMinutes;
          byEmp.set(r.employeeId, cur);
        }

        for (const s of Array.from(byEmp.values())) {
          wsSum.addRow([
            s.code,
            s.name,
            s.staffType,
            s.dept,
            s.present,
            s.half,
            s.late,
            s.absent,
            s.leave,
            s.wo,
            s.holiday,
            s.incomplete,
            formatMinutesLabel(s.workMins),
            formatMinutesLabel(s.otMins),
          ]);
        }

        wsSum.columns.forEach((col, i) => {
          col.width = i === 1 ? 28 : i === 3 ? 16 : 13;
        });
      }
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
