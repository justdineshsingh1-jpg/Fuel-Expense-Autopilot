'use client';

import React, { useState } from 'react';
import { AttendanceShell } from '@/components/attendance/AttendanceWidgets';
import { Button } from '@/components/ui/Button';
import { useAuthStore } from '@/lib/store';
import { getTodayIstIso } from '@/lib/attendanceStore';
import { FileSpreadsheet, FileText } from 'lucide-react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import toast from 'react-hot-toast';

function getMonthBounds(ym: string, todayIst: string): { start: string; end: string } {
  const [yStr, mStr] = ym.split('-');
  const y = parseInt(yStr, 10);
  const m = parseInt(mStr, 10);
  const days = new Date(y, m, 0).getDate();
  const start = `${ym}-01`;
  const monthEnd = `${ym}-${String(days).padStart(2, '0')}`;
  return { start, end: monthEnd > todayIst && ym === todayIst.slice(0, 7) ? todayIst : monthEnd };
}

export default function AttendanceReportsPage() {
  const { user } = useAuthStore();
  const todayIst = getTodayIstIso();
  const [fromDate, setFromDate] = useState(todayIst);
  const [toDate, setToDate] = useState(todayIst);
  const [month, setMonth] = useState(todayIst.slice(0, 7));
  const [staffType, setStaffType] = useState<'all' | 'office' | 'field'>('all');
  const [busy, setBusy] = useState(false);

  const downloadExcel = (type: 'daily' | 'monthly') => {
    const qs = new URLSearchParams({
      type,
      fromDate,
      toDate,
      month,
      staffType,
      viewerRole: user?.role || '',
    });
    window.open(`/api/attendance/export?${qs.toString()}`, '_blank');
  };

  const downloadRangePdf = async () => {
    setBusy(true);
    try {
      const qs = new URLSearchParams({
        fromDate,
        toDate,
        staffType,
        viewerRole: user?.role || '',
      });
      const res = await fetch(`/api/attendance/summary?${qs.toString()}`, { cache: 'no-store' });
      const data = await res.json();
      const doc = new jsPDF({ orientation: 'landscape' });
      const isRange = fromDate !== toDate;
      doc.setFontSize(14);
      doc.text(
        isRange
          ? `Fuel Autopilot — Attendance Report (${fromDate} to ${toDate})`
          : `Fuel Autopilot — Daily Attendance Report (${fromDate})`,
        14,
        15
      );
      doc.setFontSize(9);
      doc.text(
        `Scope: ${staffType.toUpperCase()} | Records: ${data.rows?.length || 0} | Present: ${data.summary?.presentToday || 0} | Absent: ${data.summary?.absent || 0}`,
        14,
        21
      );

      autoTable(doc, {
        startY: 26,
        head: [['Date', 'Code', 'Employee Name', 'Type', 'Dept', 'Shift', 'Check-In', 'Check-Out', 'Hours', 'Status']],
        body: (data.rows || []).map((r: any) => [
          r.date,
          r.employeeCode || '-',
          r.employeeName,
          r.staffType === 'office' ? 'Office' : 'Field',
          r.department,
          r.shiftLabel || `${r.shiftStart}-${r.shiftEnd}`,
          r.checkInDisplay,
          r.checkOutDisplay,
          r.workHoursDisplay,
          String(r.status).toUpperCase(),
        ]),
        styles: { fontSize: 7.5 },
      });
      doc.save(
        isRange
          ? `Attendance_${staffType}_${fromDate}_to_${toDate}.pdf`
          : `Daily_Attendance_${staffType}_${fromDate}.pdf`
      );
      toast.success('Downloaded Attendance PDF');
    } catch {
      toast.error('PDF generation failed');
    } finally {
      setBusy(false);
    }
  };

  const downloadMonthlyPdf = async () => {
    setBusy(true);
    try {
      const qs = new URLSearchParams({ month, staffType, viewerRole: user?.role || '' });
      const res = await fetch(`/api/attendance/monthly?${qs.toString()}`, { cache: 'no-store' });
      const data = await res.json();
      const doc = new jsPDF({ orientation: 'landscape' });
      doc.setFontSize(14);
      doc.text(`Monthly Payroll Attendance Summary — ${month}`, 14, 15);

      autoTable(doc, {
        startY: 22,
        head: [['Code', 'Employee', 'Type', 'Dept', 'Present', 'Half', 'Absent', 'Leave', 'Late', 'Incomplete', 'Total Hours', 'Overtime']],
        body: (data.employees || []).map((e: any) => [
          e.employeeCode || '-',
          e.employeeName,
          e.staffType === 'office' ? 'Office' : 'Field',
          e.department,
          e.presentDays,
          e.halfDays,
          e.absentDays,
          e.leaveDays,
          e.lateDays,
          e.incompleteDays,
          e.totalWorkHoursDisplay,
          e.totalOvertimeDisplay,
        ]),
        styles: { fontSize: 8 },
      });
      doc.save(`Monthly_Attendance_Summary_${staffType}_${month}.pdf`);
      toast.success('Downloaded Monthly Payroll Summary PDF');
    } catch {
      toast.error('PDF generation failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AttendanceShell
      title="Attendance Excel & PDF Reports"
      subtitle="Export Daily or Custom Date-Range Attendance logs, Monthly Muster Registers, Working Hours, Late Arrivals & Overtime reports."
    >
      <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm grid grid-cols-1 md:grid-cols-4 gap-4 text-xs">
        <div>
          <label className="block font-semibold text-slate-600 mb-1">Staff Scope</label>
          <select
            value={staffType}
            onChange={(e) => setStaffType(e.target.value as any)}
            className="w-full border rounded-lg px-3 py-2 bg-white font-semibold"
          >
            <option value="all">All Staff (Office + Field)</option>
            <option value="office">Office Staff (Biometric)</option>
            <option value="field">Field Executives (Shift)</option>
          </select>
        </div>
        <div>
          <label className="block font-semibold text-slate-600 mb-1">From Date</label>
          <input
            type="date"
            value={fromDate}
            max={toDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="w-full border rounded-lg px-3 py-2"
          />
        </div>
        <div>
          <label className="block font-semibold text-slate-600 mb-1">To Date</label>
          <input
            type="date"
            value={toDate}
            min={fromDate}
            max={todayIst}
            onChange={(e) => setToDate(e.target.value)}
            className="w-full border rounded-lg px-3 py-2"
          />
        </div>
        <div>
          <label className="block font-semibold text-slate-600 mb-1">Monthly Matrix Month</label>
          <div className="flex gap-1.5">
            <input
              type="month"
              value={month}
              onChange={(e) => {
                setMonth(e.target.value);
                const b = getMonthBounds(e.target.value, todayIst);
                setFromDate(b.start);
                setToDate(b.end);
              }}
              className="w-full border rounded-lg px-2.5 py-2"
            />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3">
          <h3 className="text-sm font-bold text-slate-900">
            {fromDate === toDate
              ? `Daily Attendance Report (${fromDate})`
              : `Date-Range Attendance Report (${fromDate} to ${toDate})`}
          </h3>
          <p className="text-xs text-slate-600">
            Includes date, assigned shift, check-in, check-out, working hours, late arrival minutes, overtime, and an Employee Summary sheet for multi-day exports.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => downloadExcel('daily')} className="bg-emerald-600 hover:bg-emerald-700 text-white">
              <FileSpreadsheet className="h-4 w-4 mr-1.5" /> Download Excel (.xlsx)
            </Button>
            <Button variant="outline" onClick={downloadRangePdf} disabled={busy}>
              <FileText className="h-4 w-4 mr-1.5" /> Download PDF
            </Button>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3">
          <h3 className="text-sm font-bold text-slate-900">Monthly Matrix &amp; Payroll Summary ({month})</h3>
          <p className="text-xs text-slate-600">
            Day-by-day grid (`1..31`) plus total Present, Half-Day, Absent, Leave, Late, and Overtime hours.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => downloadExcel('monthly')} className="bg-emerald-600 hover:bg-emerald-700 text-white">
              <FileSpreadsheet className="h-4 w-4 mr-1.5" /> Download Register (.xlsx)
            </Button>
            <Button variant="outline" onClick={downloadMonthlyPdf} disabled={busy}>
              <FileText className="h-4 w-4 mr-1.5" /> Download Payroll PDF
            </Button>
          </div>
        </div>
      </div>
    </AttendanceShell>
  );
}
