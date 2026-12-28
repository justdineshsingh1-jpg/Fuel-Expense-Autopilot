'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AttendanceShell } from '@/components/attendance/AttendanceWidgets';
import { Button } from '@/components/ui/Button';
import { useAuthStore } from '@/lib/store';
import { getTodayIstIso } from '@/lib/attendanceStore';
import toast from 'react-hot-toast';

export default function CorrectionsAndPolicyPage() {
  const { user } = useAuthStore();
  const [roster, setRoster] = useState<any[]>([]);
  const [corrections, setCorrections] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);

  const [empId, setEmpId] = useState('');
  const [date, setDate] = useState(getTodayIstIso());
  const [checkInTime, setCheckInTime] = useState('09:00');
  const [checkOutTime, setCheckOutTime] = useState('18:00');
  const [newStatus, setNewStatus] = useState('present');
  const [reason, setReason] = useState('');

  const [policy, setPolicy] = useState<any>({
    shiftStart: '09:00',
    shiftEnd: '18:00',
    graceMinutes: 15,
    minFullDayHours: 8,
    minHalfDayHours: 4,
    overtimeAfterHours: 9,
    weeklyOffDays: [0],
  });

  const loadAll = useCallback(async () => {
    if (!user?.role) return;
    const [corRes, polRes] = await Promise.all([
      fetch(`/api/attendance/corrections?viewerRole=${user.role}`, { cache: 'no-store' }),
      fetch(`/api/attendance/policies?viewerRole=${user.role}`, { cache: 'no-store' }),
    ]);
    if (corRes.ok) {
      const c = await corRes.json();
      setCorrections(c.corrections || []);
      setAuditLogs(c.auditLogs || []);
      setRoster(c.roster || []);
      if (!empId && c.roster?.[0]?.id) setEmpId(c.roster[0].id);
    }
    if (polRes.ok) {
      const p = await polRes.json();
      if (p.policy) setPolicy(p.policy);
    }
  }, [user?.role, empId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const submitCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/attendance/corrections', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        viewerRole: user?.role,
        actorName: user?.name,
        employeeId: empId || roster[0]?.id,
        date,
        newCheckInTime: checkInTime,
        newCheckOutTime: checkOutTime,
        newStatus,
        reason,
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      toast.error(json.error || 'Failed to save correction');
      return;
    }
    toast.success('Attendance corrected & logged in audit trail');
    setReason('');
    loadAll();
  };

  const savePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    const offList: number[] = Array.isArray(policy.weeklyOffDays) ? policy.weeklyOffDays : [0];
    if (offList.length >= 4) {
      const ok = window.confirm(
        `Warning: You selected ${offList.length} days per week as Weekly Off (WO), leaving only ${7 - offList.length} working day(s). Usually only Sunday is Weekly Off.\n\nAre you sure you want to save ${offList.length} Weekly Off days?`
      );
      if (!ok) return;
    }
    const res = await fetch('/api/attendance/policies', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...policy,
        viewerRole: user?.role,
        actorName: user?.name,
      }),
    });
    if (res.ok) {
      toast.success('Attendance policy updated');
      loadAll();
    } else {
      toast.error('Failed to update policy');
    }
  };

  const toggleWeeklyOff = (dayNum: number) => {
    const cur: number[] = policy.weeklyOffDays || [0];
    setPolicy({
      ...policy,
      weeklyOffDays: cur.includes(dayNum) ? cur.filter((d) => d !== dayNum) : [...cur, dayNum],
    });
  };

  return (
    <AttendanceShell
      title="Attendance Corrections, Policy & Audit Trail"
      subtitle="Safely regularize missed punches or forgotten End Shift with full immutable audit logging. Original trip_logs remain untouched."
    >
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Manual Attendance Correction */}
        <form onSubmit={submitCorrection} className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-3 text-xs">
          <h3 className="text-sm font-bold text-slate-900">Regularize / Correct Attendance</h3>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Employee</label>
              <select
                value={empId || roster[0]?.id || ''}
                onChange={(e) => setEmpId(e.target.value)}
                className="w-full border rounded-lg px-2.5 py-2 bg-white"
              >
                {roster.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.fullName} ({r.staffType})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Date</label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full border rounded-lg px-2.5 py-2"
              />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Check-in</label>
              <input
                type="time"
                value={checkInTime}
                onChange={(e) => setCheckInTime(e.target.value)}
                className="w-full border rounded-lg px-2.5 py-2"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Check-out</label>
              <input
                type="time"
                value={checkOutTime}
                onChange={(e) => setCheckOutTime(e.target.value)}
                className="w-full border rounded-lg px-2.5 py-2"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Final Status</label>
              <select
                value={newStatus}
                onChange={(e) => setNewStatus(e.target.value)}
                className="w-full border rounded-lg px-2.5 py-2 bg-white"
              >
                <option value="present">Present</option>
                <option value="late">Late</option>
                <option value="half_day">Half Day</option>
                <option value="leave">Leave</option>
                <option value="absent">Absent</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Audit Reason *</label>
            <input
              type="text"
              required
              placeholder="e.g. Executive forgot to tap End Shift at 6:00 PM"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full border rounded-lg px-3 py-2"
            />
          </div>
          <Button type="submit" size="sm">
            Apply Audited Correction
          </Button>
        </form>

        {/* Attendance Policy Settings */}
        <form onSubmit={savePolicy} className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-3 text-xs">
          <h3 className="text-sm font-bold text-slate-900">Shift &amp; Attendance Policy</h3>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Shift Start</label>
              <input
                type="time"
                value={policy.shiftStart}
                onChange={(e) => setPolicy({ ...policy, shiftStart: e.target.value })}
                className="w-full border rounded-lg px-2.5 py-2"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Shift End</label>
              <input
                type="time"
                value={policy.shiftEnd}
                onChange={(e) => setPolicy({ ...policy, shiftEnd: e.target.value })}
                className="w-full border rounded-lg px-2.5 py-2"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Grace (mins)</label>
              <input
                type="number"
                value={policy.graceMinutes}
                onChange={(e) => setPolicy({ ...policy, graceMinutes: Number(e.target.value) })}
                className="w-full border rounded-lg px-2.5 py-2"
              />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Full Day (hrs)</label>
              <input
                type="number"
                step="0.5"
                value={policy.minFullDayHours}
                onChange={(e) => setPolicy({ ...policy, minFullDayHours: Number(e.target.value) })}
                className="w-full border rounded-lg px-2.5 py-2"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Half Day (hrs)</label>
              <input
                type="number"
                step="0.5"
                value={policy.minHalfDayHours}
                onChange={(e) => setPolicy({ ...policy, minHalfDayHours: Number(e.target.value) })}
                className="w-full border rounded-lg px-2.5 py-2"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Overtime After (hrs)</label>
              <input
                type="number"
                step="0.5"
                value={policy.overtimeAfterHours}
                onChange={(e) => setPolicy({ ...policy, overtimeAfterHours: Number(e.target.value) })}
                className="w-full border rounded-lg px-2.5 py-2"
              />
            </div>
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              Weekly Off Days{' '}
              <span className="font-normal text-slate-500">
                (Click ONLY non-working days — e.g. Sun; unselected days stay Working)
              </span>
            </label>
            <div className="flex flex-wrap gap-1.5">
              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((dName, i) => {
                const isWeeklyOff = (policy.weeklyOffDays || []).includes(i);
                return (
                  <button
                    key={dName}
                    type="button"
                    onClick={() => toggleWeeklyOff(i)}
                    className={`px-2.5 py-1.5 rounded-lg font-bold border text-[11px] transition-colors ${
                      isWeeklyOff
                        ? 'bg-rose-600 text-white border-rose-600'
                        : 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                    }`}
                  >
                    {dName} ({isWeeklyOff ? 'WO • Off' : 'Work'})
                  </button>
                );
              })}
            </div>
            <div className="text-[11px] text-slate-600 mt-1.5 font-medium">
              Selected Weekly Off (WO):{' '}
              <strong className="text-rose-700">
                {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
                  .filter((_, i) => (policy.weeklyOffDays || []).includes(i))
                  .join(', ') || 'None'}
              </strong>{' '}
              • Working Days:{' '}
              <strong className="text-emerald-700">
                {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
                  .filter((_, i) => !(policy.weeklyOffDays || []).includes(i))
                  .join(', ') || 'None'}
              </strong>
            </div>
          </div>
          <Button type="submit" size="sm">
            Save Attendance Policy
          </Button>
        </form>
      </div>

      {/* Corrections & Audit Log History */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b bg-slate-50 font-bold text-sm text-slate-900">
            Recent Attendance Corrections ({corrections.length})
          </div>
          <div className="max-h-72 overflow-y-auto divide-y text-xs">
            {corrections.length === 0 ? (
              <div className="p-6 text-center text-slate-500">No manual corrections applied yet.</div>
            ) : (
              corrections.map((c) => (
                <div key={c.id} className="px-4 py-2.5">
                  <div className="font-bold text-slate-900">
                    {c.employeeName} • {c.date} → {c.newStatus.toUpperCase()}
                  </div>
                  <div className="text-[11px] text-slate-600 mt-0.5">
                    Reason: {c.reason} • By {c.approvedBy}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b bg-slate-50 font-bold text-sm text-slate-900">
            Attendance Audit Log ({auditLogs.length})
          </div>
          <div className="max-h-72 overflow-y-auto divide-y text-xs">
            {auditLogs.length === 0 ? (
              <div className="p-6 text-center text-slate-500">No audit events recorded yet.</div>
            ) : (
              auditLogs.map((a) => (
                <div key={a.id} className="px-4 py-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-800">{a.action} — {a.target}</span>
                    <span className="text-[10px] text-slate-400">
                      {new Date(a.timestamp).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600 mt-0.5">
                    {a.details} ({a.actorName})
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </AttendanceShell>
  );
}
