'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AttendanceKpiStrip, AttendanceShell } from '@/components/attendance/AttendanceWidgets';
import { DailyAttendanceTable } from '@/components/attendance/DailyAttendanceTable';
import { useAuthStore } from '@/lib/store';
import { getTodayIstIso, type DailyAttendanceRow } from '@/lib/attendanceStore';
import { Download } from 'lucide-react';

export default function DailyAttendancePage() {
  const { user } = useAuthStore();
  const [date, setDate] = useState(getTodayIstIso());
  const [data, setData] = useState<any>(null);
  const [staffFilter, setStaffFilter] = useState<'all' | 'office' | 'field'>('all');
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const loadDay = useCallback(async () => {
    if (!user?.role) return;
    const qs = new URLSearchParams({ date, viewerRole: user.role });
    const res = await fetch(`/api/attendance/summary?${qs.toString()}`, { cache: 'no-store' });
    if (res.ok) setData(await res.json());
  }, [date, user?.role]);

  useEffect(() => {
    loadDay();
  }, [loadDay]);

  const rows: DailyAttendanceRow[] = useMemo(() => {
    const list: DailyAttendanceRow[] = data?.rows || [];
    return list.filter((r) => {
      if (staffFilter !== 'all' && r.staffType !== staffFilter) return false;
      if (deptFilter !== 'ALL' && r.department !== deptFilter) return false;
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        if (!`${r.employeeName} ${r.employeeCode} ${r.department}`.toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }, [data, staffFilter, deptFilter, statusFilter, searchQuery]);

  const exportDaily = () => {
    const qs = new URLSearchParams({
      type: 'daily',
      date,
      staffType: staffFilter,
      viewerRole: user?.role || '',
    });
    window.open(`/api/attendance/export?${qs.toString()}`, '_blank');
  };

  return (
    <AttendanceShell
      title="Daily Attendance Register"
      subtitle="Inspect full daily check-in, check-out, late arrivals, working hours & overtime across Office and Field teams."
      selectedDate={date}
      onDateChange={setDate}
      rightControls={
        <button
          type="button"
          onClick={exportDaily}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
        >
          <Download className="h-3.5 w-3.5" />
          Download Excel (.xlsx)
        </button>
      }
    >
      {data?.summary && <AttendanceKpiStrip summary={data.summary} />}
      <DailyAttendanceTable
        title={`Attendance Sheet — ${date}`}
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
