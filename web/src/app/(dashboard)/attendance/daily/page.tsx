'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AttendanceKpiStrip, AttendanceShell } from '@/components/attendance/AttendanceWidgets';
import { DailyAttendanceTable } from '@/components/attendance/DailyAttendanceTable';
import { useAuthStore } from '@/lib/store';
import { getTodayIstIso, type DailyAttendanceRow } from '@/lib/attendanceStore';
import { Calendar, Download, RefreshCw } from 'lucide-react';

function addDaysIso(iso: string, delta: number): string {
  const ms = new Date(`${iso}T00:00:00Z`).getTime() + delta * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

function getMonthBounds(ym: string, todayIst: string): { start: string; end: string } {
  const [yStr, mStr] = ym.split('-');
  const y = parseInt(yStr, 10);
  const m = parseInt(mStr, 10);
  const days = new Date(y, m, 0).getDate();
  const start = `${ym}-01`;
  const monthEnd = `${ym}-${String(days).padStart(2, '0')}`;
  return { start, end: monthEnd > todayIst && ym === todayIst.slice(0, 7) ? todayIst : monthEnd };
}

export default function DailyAttendancePage() {
  const { user } = useAuthStore();
  const todayIst = getTodayIstIso();

  const [fromDate, setFromDate] = useState(todayIst);
  const [toDate, setToDate] = useState(todayIst);
  const [selectedMonth, setSelectedMonth] = useState(todayIst.slice(0, 7));
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  const [staffFilter, setStaffFilter] = useState<'all' | 'office' | 'field'>('all');
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const loadRange = useCallback(async () => {
    if (!user?.role) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        fromDate,
        toDate,
        viewerRole: user.role,
      });
      const res = await fetch(`/api/attendance/summary?${qs.toString()}`, { cache: 'no-store' });
      if (res.ok) setData(await res.json());
    } finally {
      setLoading(false);
    }
  }, [fromDate, toDate, user?.role]);

  useEffect(() => {
    loadRange();
  }, [loadRange]);

  const rows: DailyAttendanceRow[] = useMemo(() => {
    const list: DailyAttendanceRow[] = data?.rows || [];
    return list.filter((r) => {
      if (staffFilter !== 'all' && r.staffType !== staffFilter) return false;
      if (deptFilter !== 'ALL' && r.department !== deptFilter) return false;
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        if (!`${r.employeeName} ${r.employeeCode} ${r.department} ${r.date}`.toLowerCase().includes(q)) {
          return false;
        }
      }
      return true;
    });
  }, [data, staffFilter, deptFilter, statusFilter, searchQuery]);

  const exportRange = () => {
    const qs = new URLSearchParams({
      type: 'daily',
      fromDate,
      toDate,
      staffType: staffFilter,
      viewerRole: user?.role || '',
    });
    window.open(`/api/attendance/export?${qs.toString()}`, '_blank');
  };

  const applyMonth = (ym: string) => {
    setSelectedMonth(ym);
    const bounds = getMonthBounds(ym, todayIst);
    setFromDate(bounds.start);
    setToDate(bounds.end);
  };

  const isSingleDay = fromDate === toDate;

  return (
    <AttendanceShell
      title="Daily & Date-Range Attendance Register"
      subtitle="View or export attendance for a single day, custom date range, or whole month across Office and Field teams."
      rightControls={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={loadRange}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={exportRange}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 shadow-sm"
          >
            <Download className="h-3.5 w-3.5" />
            Download Excel (.xlsx)
          </button>
        </div>
      }
    >
      {/* Date Range & Whole Month Filter Bar */}
      <div className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <label className="inline-flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 font-semibold text-slate-700">
            <Calendar className="h-3.5 w-3.5 text-blue-600" />
            <span>From:</span>
            <input
              type="date"
              value={fromDate}
              max={toDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="bg-transparent font-bold text-slate-900 focus:outline-none"
            />
          </label>
          <label className="inline-flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 font-semibold text-slate-700">
            <span>To:</span>
            <input
              type="date"
              value={toDate}
              min={fromDate}
              max={todayIst}
              onChange={(e) => setToDate(e.target.value)}
              className="bg-transparent font-bold text-slate-900 focus:outline-none"
            />
          </label>
          <label className="inline-flex items-center gap-1.5 bg-indigo-50/70 border border-indigo-200 rounded-lg px-2.5 py-1.5 font-semibold text-indigo-800">
            <span>Whole Month:</span>
            <input
              type="month"
              value={selectedMonth}
              onChange={(e) => applyMonth(e.target.value)}
              className="bg-transparent font-bold text-indigo-950 focus:outline-none"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold">
          <button
            type="button"
            onClick={() => {
              setFromDate(todayIst);
              setToDate(todayIst);
            }}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700"
          >
            Today
          </button>
          <button
            type="button"
            onClick={() => {
              const y = addDaysIso(todayIst, -1);
              setFromDate(y);
              setToDate(y);
            }}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700"
          >
            Yesterday
          </button>
          <button
            type="button"
            onClick={() => {
              setFromDate(addDaysIso(todayIst, -6));
              setToDate(todayIst);
            }}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700"
          >
            Last 7 Days
          </button>
          <button
            type="button"
            onClick={() => applyMonth(todayIst.slice(0, 7))}
            className="px-2.5 py-1.5 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-800"
          >
            This Month Full
          </button>
        </div>
      </div>

      {data?.summary && <AttendanceKpiStrip summary={data.summary} />}
      <DailyAttendanceTable
        title={
          isSingleDay
            ? `Attendance Sheet — ${fromDate}`
            : `Attendance Register — ${fromDate} to ${toDate} (${rows.length} entries)`
        }
        rows={rows}
        departments={data?.departments || []}
        staffFilter={staffFilter}
        onStaffFilterChange={setStaffFilter}
        deptFilter={deptFilter}
        onDeptFilterChange={setDeptFilter}
        statusFilter={statusFilter}
        onStatusFilterChange={setStatusFilter}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
      />
    </AttendanceShell>
  );
}
