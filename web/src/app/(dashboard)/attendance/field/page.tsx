'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AttendanceShell } from '@/components/attendance/AttendanceWidgets';
import { DailyAttendanceTable } from '@/components/attendance/DailyAttendanceTable';
import { useAuthStore } from '@/lib/store';
import { getTodayIstIso, type DailyAttendanceRow } from '@/lib/attendanceStore';
import { Info } from 'lucide-react';

export default function FieldAttendancePage() {
  const { user } = useAuthStore();
  const [date, setDate] = useState(getTodayIstIso());
  const [data, setData] = useState<any>(null);
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const loadField = useCallback(async () => {
    if (!user?.role) return;
    const qs = new URLSearchParams({ date, staffType: 'field', viewerRole: user.role });
    const res = await fetch(`/api/attendance/summary?${qs.toString()}`, { cache: 'no-store' });
    if (res.ok) setData(await res.json());
  }, [date, user?.role]);

  useEffect(() => {
    loadField();
  }, [loadField]);

  const rows: DailyAttendanceRow[] = useMemo(() => {
    const list: DailyAttendanceRow[] = (data?.rows || []).filter((r: DailyAttendanceRow) => r.staffType === 'field');
    return list.filter((r) => {
      if (deptFilter !== 'ALL' && r.department !== deptFilter) return false;
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        if (!`${r.employeeName} ${r.employeeCode} ${r.department}`.toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }, [data, deptFilter, statusFilter, searchQuery]);

  return (
    <AttendanceShell
      title="Field Executive Attendance (Shift & GPS Proof)"
      subtitle="Automatic check-in from Start Shift and checkout from End Shift. Attendance duration uses shift timestamps only (independent of GPS KM)."
      selectedDate={date}
      onDateChange={setDate}
    >
      <div className="bg-blue-50 border border-blue-200 rounded-xl px-4 py-3 flex items-start gap-2.5 text-xs text-blue-900">
        <Info className="h-4 w-4 text-blue-600 shrink-0 mt-0.5" />
        <div>
          <strong>Zero Extra Action for Field Executives:</strong> When an executive taps <strong>Start Shift</strong> in the Fuel App, check-in and odometer evidence are linked automatically. Prior-day shifts without End Shift are flagged as <strong>Incomplete</strong> rather than auto-closed.
        </div>
      </div>

      <DailyAttendanceTable
        title={`Field Executives (${date})`}
        rows={rows}
        departments={data?.departments || []}
        staffFilter="field"
        onStaffFilterChange={() => {}}
        deptFilter={deptFilter}
        onDeptFilterChange={setDeptFilter}
        statusFilter={statusFilter}
        onStatusFilterChange={setStatusFilter}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        hideStaffToggle
      />
    </AttendanceShell>
  );
}
