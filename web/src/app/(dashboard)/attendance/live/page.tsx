'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AttendanceKpiStrip, AttendanceShell } from '@/components/attendance/AttendanceWidgets';
import { DailyAttendanceTable } from '@/components/attendance/DailyAttendanceTable';
import { useAuthStore } from '@/lib/store';
import { getTodayIstIso, type DailyAttendanceRow } from '@/lib/attendanceStore';
import { RefreshCw } from 'lucide-react';

export default function LiveAttendancePage() {
  const { user } = useAuthStore();
  const today = getTodayIstIso();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [staffFilter, setStaffFilter] = useState<'all' | 'office' | 'field'>('all');
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const fetchLive = useCallback(async () => {
    if (!user?.role) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams({ date: today, viewerRole: user.role });
      const res = await fetch(`/api/attendance/summary?${qs.toString()}`, { cache: 'no-store' });
      if (res.ok) setData(await res.json());
    } finally {
      setLoading(false);
    }
  }, [today, user?.role]);

  useEffect(() => {
    fetchLive();
    const timer = setInterval(fetchLive, 15000);
    return () => clearInterval(timer);
  }, [fetchLive]);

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

  return (
    <AttendanceShell
      title="Live Attendance Monitor"
      subtitle={`Auto-refreshing every 15s for ${today} (IST). Shows currently On Duty field shifts & In Office biometric check-ins.`}
      rightControls={
        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-700">
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          LIVE 15s
        </span>
      }
    >
      {data?.summary && <AttendanceKpiStrip summary={data.summary} />}
      <DailyAttendanceTable
        title="Live Employee Check-In / Duty Board"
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
