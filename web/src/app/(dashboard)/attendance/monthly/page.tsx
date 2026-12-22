'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AttendanceShell } from '@/components/attendance/AttendanceWidgets';
import { useAuthStore } from '@/lib/store';
import { getTodayIstIso } from '@/lib/attendanceStore';
import { Download } from 'lucide-react';
import { cn } from '@/lib/utils';

const CELL_STYLE: Record<string, { code: string; cls: string }> = {
  present: { code: 'P', cls: 'bg-emerald-100 text-emerald-800' },
  late: { code: 'LT', cls: 'bg-amber-100 text-amber-800' },
  in_office: { code: 'IO', cls: 'bg-blue-100 text-blue-800' },
  on_duty: { code: 'OD', cls: 'bg-indigo-100 text-indigo-800' },
  half_day: { code: 'HD', cls: 'bg-yellow-100 text-yellow-800' },
  absent: { code: 'A', cls: 'bg-rose-100 text-rose-800' },
  leave: { code: 'L', cls: 'bg-sky-100 text-sky-800' },
  incomplete: { code: 'INC', cls: 'bg-orange-100 text-orange-800' },
  weekly_off: { code: 'WO', cls: 'bg-slate-100 text-slate-600' },
  holiday: { code: 'H', cls: 'bg-purple-100 text-purple-800' },
  upcoming: { code: '-', cls: 'bg-white text-slate-300' },
};

export default function MonthlyAttendancePage() {
  const { user } = useAuthStore();
  const [month, setMonth] = useState(getTodayIstIso().slice(0, 7));
  const [staffType, setStaffType] = useState<'all' | 'office' | 'field'>('all');
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const loadMonth = useCallback(async () => {
    if (!user?.role) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams({ month, staffType, viewerRole: user.role });
      const res = await fetch(`/api/attendance/monthly?${qs.toString()}`, { cache: 'no-store' });
      if (res.ok) setData(await res.json());
    } finally {
      setLoading(false);
    }
  }, [month, staffType, user?.role]);

  useEffect(() => {
    loadMonth();
  }, [loadMonth]);

  const exportMonthly = () => {
    const qs = new URLSearchParams({
      type: 'monthly',
      month,
      staffType,
      viewerRole: user?.role || '',
    });
    window.open(`/api/attendance/export?${qs.toString()}`, '_blank');
  };

  return (
    <AttendanceShell
      title="Monthly Attendance Calendar & Register"
      subtitle="Color-coded monthly muster roll with working hours, late arrivals, leaves, weekly offs, and Excel export."
      rightControls={
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-bold bg-white"
          />
          <select
            value={staffType}
            onChange={(e) => setStaffType(e.target.value as any)}
            className="border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-semibold bg-white"
          >
            <option value="all">All Staff</option>
            <option value="office">Office Staff</option>
            <option value="field">Field Executives</option>
          </select>
          <button
            type="button"
            onClick={exportMonthly}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
          >
            <Download className="h-3.5 w-3.5" />
            Export Register (.xlsx)
          </button>
        </div>
      }
    >
      {/* Legend */}
      <div className="bg-white rounded-xl border border-slate-200 px-4 py-2.5 flex flex-wrap items-center gap-2 text-[11px] font-semibold">
        <span className="text-slate-500 mr-1">Legend:</span>
        {[
          ['present', 'P = Present'],
          ['late', 'LT = Late'],
          ['on_duty', 'OD = On Duty'],
          ['in_office', 'IO = In Office'],
          ['half_day', 'HD = Half Day'],
          ['leave', 'L = Leave'],
          ['absent', 'A = Absent'],
          ['weekly_off', 'WO = Weekly Off'],
          ['holiday', 'H = Holiday'],
          ['incomplete', 'INC = Incomplete'],
        ].map(([k, label]) => (
          <span key={k} className={cn('px-2 py-0.5 rounded font-bold', CELL_STYLE[k].cls)}>
            {label}
          </span>
        ))}
      </div>

      {/* Calendar Matrix */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
        <table className="min-w-full text-[11px] divide-y divide-slate-200">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="sticky left-0 z-10 bg-slate-50 px-3 py-2.5 text-left font-bold min-w-[180px] border-r">
                Employee
              </th>
              {(data?.dates || []).map((d: string) => (
                <th key={d} className="px-1.5 py-2 text-center font-bold min-w-[30px]">
                  {d.slice(8)}
                </th>
              ))}
              <th className="px-2.5 py-2 text-center font-bold border-l">P</th>
              <th className="px-2 py-2 text-center font-bold">A</th>
              <th className="px-2 py-2 text-center font-bold">L</th>
              <th className="px-2 py-2 text-center font-bold">Late</th>
              <th className="px-2.5 py-2 text-right font-bold">Hours</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={40} className="p-8 text-center text-slate-500">
                  Loading monthly calendar...
                </td>
              </tr>
            ) : (data?.employees || []).length === 0 ? (
              <tr>
                <td colSpan={40} className="p-8 text-center text-slate-500">
                  No employees found for selected filter.
                </td>
              </tr>
            ) : (
              data.employees.map((emp: any) => (
                <tr key={emp.employeeId} className="hover:bg-slate-50">
                  <td className="sticky left-0 z-10 bg-white px-3 py-2 border-r">
                    <div className="font-bold text-slate-900 truncate max-w-[175px]">{emp.employeeName}</div>
                    <div className="text-[10px] text-slate-400">
                      {emp.employeeCode} • {emp.staffType === 'office' ? 'Office' : 'Field'}
                    </div>
                  </td>
                  {emp.days.map((day: any) => {
                    const st = CELL_STYLE[day.status] || CELL_STYLE.upcoming;
                    return (
                      <td key={day.date} className="px-0.5 py-1.5 text-center" title={`${day.date}: ${day.status} (${day.checkInDisplay} - ${day.checkOutDisplay})`}>
                        <span className={cn('inline-block w-6 py-0.5 rounded font-bold text-[10px]', st.cls)}>
                          {st.code}
                        </span>
                      </td>
                    );
                  })}
                  <td className="px-2.5 py-2 text-center font-bold text-emerald-700 border-l">{emp.presentDays}</td>
                  <td className="px-2 py-2 text-center font-bold text-rose-700">{emp.absentDays}</td>
                  <td className="px-2 py-2 text-center font-bold text-sky-700">{emp.leaveDays}</td>
                  <td className="px-2 py-2 text-center font-bold text-amber-700">{emp.lateDays}</td>
                  <td className="px-2.5 py-2 text-right font-bold text-slate-900 whitespace-nowrap">
                    {emp.totalWorkHoursDisplay}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </AttendanceShell>
  );
}
