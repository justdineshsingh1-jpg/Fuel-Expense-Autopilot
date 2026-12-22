'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AttendanceShell } from '@/components/attendance/AttendanceWidgets';
import { ApplyLeaveModal } from '@/components/attendance/AttendanceModals';
import { Button } from '@/components/ui/Button';
import { useAuthStore } from '@/lib/store';
import { getTodayIstIso } from '@/lib/attendanceStore';
import { CalendarPlus, Check, X, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';

export default function LeavesAndHolidaysPage() {
  const { user } = useAuthStore();
  const [leaves, setLeaves] = useState<any[]>([]);
  const [holidays, setHolidays] = useState<any[]>([]);
  const [roster, setRoster] = useState<any[]>([]);
  const [showLeaveModal, setShowLeaveModal] = useState(false);

  const [holDate, setHolDate] = useState(getTodayIstIso());
  const [holName, setHolName] = useState('');

  const loadAll = useCallback(async () => {
    if (!user?.role) return;
    const res = await fetch(`/api/attendance/leaves?viewerRole=${user.role}`, { cache: 'no-store' });
    if (res.ok) {
      const json = await res.json();
      setLeaves(json.leaves || []);
      setHolidays(json.holidays || []);
      setRoster(
        (json.roster || []).map((r: any) => ({
          employeeId: r.id,
          employeeName: r.fullName,
          employeeCode: r.employeeCode,
          staffType: r.staffType,
        }))
      );
    }
  }, [user?.role]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const reviewLeave = async (id: string, status: 'approved' | 'rejected') => {
    const res = await fetch('/api/attendance/leaves', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, status, viewerRole: user?.role, actorName: user?.name }),
    });
    if (res.ok) {
      toast.success(`Leave ${status}`);
      loadAll();
    }
  };

  const addHoliday = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/attendance/leaves', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'holiday',
        date: holDate,
        name: holName,
        viewerRole: user?.role,
        actorName: user?.name,
      }),
    });
    const json = await res.json();
    if (!res.ok) {
      toast.error(json.error || 'Failed to add holiday');
      return;
    }
    toast.success(`Added holiday: ${holName}`);
    setHolName('');
    loadAll();
  };

  const removeHoliday = async (id: string) => {
    await fetch(`/api/attendance/leaves?id=${id}&kind=holiday&viewerRole=${user?.role}`, { method: 'DELETE' });
    loadAll();
  };

  return (
    <AttendanceShell
      title="Leave Management & Company Holidays"
      subtitle="Approve Casual, Sick & Earned leaves and configure organization holidays."
      rightControls={
        <Button size="sm" onClick={() => setShowLeaveModal(true)}>
          <CalendarPlus className="h-3.5 w-3.5 mr-1.5" /> Grant / Apply Leave
        </Button>
      }
    >
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b bg-slate-50 font-bold text-sm text-slate-900">
            Leave Requests ({leaves.length})
          </div>
          <div className="divide-y text-xs">
            {leaves.length === 0 ? (
              <div className="p-8 text-center text-slate-500">No leave requests recorded yet.</div>
            ) : (
              leaves.map((l) => (
                <div key={l.id} className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-900">
                      {l.employeeName} <span className="text-slate-400 font-normal">({l.employeeCode})</span>
                    </div>
                    <div className="text-[11px] text-slate-600 mt-0.5">
                      <span className="font-semibold">{l.leaveType}</span> • {l.fromDate} → {l.toDate} • {l.reason}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                        l.status === 'approved'
                          ? 'bg-emerald-100 text-emerald-700'
                          : l.status === 'rejected'
                            ? 'bg-rose-100 text-rose-700'
                            : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {l.status}
                    </span>
                    {l.status === 'pending' && (
                      <>
                        <button
                          onClick={() => reviewLeave(l.id, 'approved')}
                          className="p-1.5 rounded bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                          title="Approve"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => reviewLeave(l.id, 'rejected')}
                          className="p-1.5 rounded bg-rose-50 text-rose-700 hover:bg-rose-100"
                          title="Reject"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-4">
          <h3 className="text-sm font-bold text-slate-900">Company Holidays</h3>
          <form onSubmit={addHoliday} className="space-y-2.5 text-xs">
            <input
              type="date"
              required
              value={holDate}
              onChange={(e) => setHolDate(e.target.value)}
              className="w-full border rounded-lg px-3 py-2"
            />
            <input
              type="text"
              required
              placeholder="Holiday Name (e.g. Republic Day)"
              value={holName}
              onChange={(e) => setHolName(e.target.value)}
              className="w-full border rounded-lg px-3 py-2"
            />
            <Button type="submit" size="sm" className="w-full">
              Add Holiday
            </Button>
          </form>

          <div className="divide-y text-xs border-t pt-2">
            {holidays.length === 0 ? (
              <div className="py-4 text-center text-slate-400">No holidays configured.</div>
            ) : (
              holidays.map((h) => (
                <div key={h.id} className="py-2 flex items-center justify-between">
                  <div>
                    <div className="font-bold text-slate-800">{h.name}</div>
                    <div className="text-[11px] text-slate-500">{h.date}</div>
                  </div>
                  <button onClick={() => removeHoliday(h.id)} className="text-rose-500 p-1 hover:bg-rose-50 rounded">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <ApplyLeaveModal
        open={showLeaveModal}
        onClose={() => setShowLeaveModal(false)}
        onSaved={loadAll}
        employees={roster}
        defaultDate={getTodayIstIso()}
      />
    </AttendanceShell>
  );
}
