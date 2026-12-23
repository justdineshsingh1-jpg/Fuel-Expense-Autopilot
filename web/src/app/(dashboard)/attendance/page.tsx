'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AttendanceKpiStrip,
  AttendanceShell,
} from '@/components/attendance/AttendanceWidgets';
import { DailyAttendanceTable } from '@/components/attendance/DailyAttendanceTable';
import {
  AddOfficeEmployeeModal,
  ApplyLeaveModal,
  RegisterDeviceModal,
} from '@/components/attendance/AttendanceModals';
import { useAuthStore } from '@/lib/store';
import { getTodayIstIso, type DailyAttendanceRow } from '@/lib/attendanceStore';
import {
  Fingerprint,
  Wifi,
  UserPlus,
  CalendarPlus,
  Download,
  Clock,
  Navigation,
  Calendar,
  BarChart3,
  Settings,
  RefreshCw,
} from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell } from 'recharts';
import toast from 'react-hot-toast';

export default function AttendanceOverviewPage() {
  const { user } = useAuthStore();
  const [date, setDate] = useState(getTodayIstIso());
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>(null);

  const [staffFilter, setStaffFilter] = useState<'all' | 'office' | 'field'>('all');
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const [showDeviceModal, setShowDeviceModal] = useState(false);
  const [showEmpModal, setShowEmpModal] = useState(false);
  const [showLeaveModal, setShowLeaveModal] = useState(false);

  const fetchData = useCallback(async () => {
    if (!user?.role) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        date,
        viewerRole: user.role,
      });
      const res = await fetch(`/api/attendance/summary?${qs.toString()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error('Failed to load attendance data');
      const json = await res.json();
      setData(json);
    } catch (err: any) {
      toast.error(err.message || 'Could not load attendance');
    } finally {
      setLoading(false);
    }
  }, [date, user?.role]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const allRows: DailyAttendanceRow[] = useMemo(() => data?.rows || [], [data]);
  const departments: string[] = useMemo(() => data?.departments || [], [data]);

  const filteredRows = useMemo(() => {
    return allRows.filter((r) => {
      if (staffFilter !== 'all' && r.staffType !== staffFilter) return false;
      if (deptFilter !== 'ALL' && r.department !== deptFilter) return false;
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const hay = `${r.employeeName} ${r.employeeCode} ${r.biometricId} ${r.department}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allRows, staffFilter, deptFilter, statusFilter, searchQuery]);

  const primaryDevice = (data?.devices || [])[0] || null;

  const downloadDailyExcel = () => {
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
      title="Attendance Dashboard"
      subtitle="Real-time attendance for office staff (Biometric) and field executives (Start/End Shift)."
      selectedDate={date}
      onDateChange={setDate}
      rightControls={
        <button
          type="button"
          onClick={fetchData}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      }
    >
      {/* Top KPI Cards */}
      <AttendanceKpiStrip
        summary={
          data?.summary || {
            totalEmployees: 0,
            presentToday: 0,
            absent: 0,
            onLeave: 0,
            lateArrivals: 0,
            onDuty: 0,
            attendanceRatePercent: 0,
          }
        }
      />

      {/* Main Split Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
        {/* Left 2 Columns */}
        <div className="lg:col-span-2 space-y-4">
          {/* Office Staff Biometric Device Card */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-slate-900">
                  Office Staff – Biometric Attendance ({date})
                </h2>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-700">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-600 animate-pulse" />
                  {primaryDevice?.onlineStatus === 'online' ? 'Live' : 'Ready'}
                </span>
              </div>
              <Link
                href="/attendance/biometric"
                className="text-xs font-semibold text-blue-600 hover:underline"
              >
                View Live Attendance →
              </Link>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 bg-emerald-50/50 border border-emerald-100 rounded-xl p-3.5">
              <div className="flex items-center gap-3.5">
                <div className="h-16 w-20 rounded-xl bg-slate-900 text-emerald-400 flex flex-col items-center justify-center shrink-0 shadow-inner">
                  <Fingerprint className="h-7 w-7" />
                  <span className="text-[9px] font-mono text-slate-300 mt-1">
                    {primaryDevice?.deviceCode || 'BIO-01'}
                  </span>
                </div>
                <div>
                  <div className="text-sm font-bold text-slate-900">
                    {primaryDevice
                      ? primaryDevice.onlineStatus === 'online'
                        ? 'Biometric Attendance Active'
                        : 'Biometric Device Registered'
                      : 'Connect Your Office Biometric Device'}
                  </div>
                  <p className="text-xs text-slate-600 mt-0.5">
                    {primaryDevice
                      ? `${data?.summary?.officeCount || 0} office staff enrolled • ${data?.recentPunches?.length || 0} punches synced on ${date}.`
                      : 'Register your office fingerprint/face device, point ADMS push, or upload CSV/.dat punch logs.'}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-y-1.5 gap-x-3 text-xs border-t md:border-t-0 md:border-l border-emerald-200/70 pt-2 md:pt-0 md:pl-4">
                <span className="text-slate-500">Location</span>
                <span className="font-semibold text-slate-900 truncate">
                  {primaryDevice?.officeLocation || 'Not registered yet'}
                </span>
                <span className="text-slate-500">Device ID</span>
                <span className="font-semibold text-slate-900">
                  {primaryDevice?.deviceCode || '—'}
                </span>
                <span className="text-slate-500">Status</span>
                <span className="font-bold text-emerald-700">
                  {primaryDevice
                    ? primaryDevice.onlineStatus === 'online'
                      ? 'Online'
                      : 'Awaiting Sync'
                    : 'Pending Setup'}
                </span>
                <span className="text-slate-500">Last Sync</span>
                <span className="font-semibold text-slate-800">
                  {primaryDevice?.lastSyncAt
                    ? new Date(primaryDevice.lastSyncAt).toLocaleTimeString('en-IN', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })
                    : 'No punch received yet'}
                </span>
              </div>
            </div>
          </div>

          {/* Unified Daily Attendance Table */}
          <DailyAttendanceTable
            title={`Daily Attendance (${date})`}
            rows={filteredRows}
            departments={departments}
            staffFilter={staffFilter}
            onStaffFilterChange={setStaffFilter}
            deptFilter={deptFilter}
            onDeptFilterChange={setDeptFilter}
            statusFilter={statusFilter}
            onStatusFilterChange={setStatusFilter}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
          />
        </div>

        {/* Right Column */}
        <div className="space-y-4">
          {/* Biometric Devices Panel */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-bold text-slate-900">Biometric Devices</h3>
              <Link href="/attendance/biometric" className="text-xs font-semibold text-blue-600 hover:underline">
                Manage →
              </Link>
            </div>
            {(data?.devices || []).length === 0 ? (
              <div className="text-xs text-slate-500 bg-slate-50 border border-dashed border-slate-200 rounded-lg p-3 text-center">
                No biometric machines registered yet. Click <strong>Register Biometric Device</strong> below to connect yours.
              </div>
            ) : (
              <div className="space-y-2">
                {data.devices.map((d: any) => (
                  <div
                    key={d.id}
                    className="flex items-center justify-between bg-slate-50 border border-slate-100 rounded-lg px-3 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Wifi
                        className={`h-4 w-4 shrink-0 ${
                          d.onlineStatus === 'online' ? 'text-emerald-600' : 'text-amber-500'
                        }`}
                      />
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 truncate">
                          {d.deviceCode} — {d.officeLocation}
                        </div>
                        <div className="text-[10px] text-slate-500 truncate">{d.deviceName}</div>
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                        d.onlineStatus === 'online'
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {d.onlineStatus === 'online' ? 'Online' : 'Awaiting Sync'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Quick Actions */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
            <h3 className="text-sm font-bold text-slate-900 mb-3">Quick Actions</h3>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setShowDeviceModal(true)}
                className="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 hover:border-blue-300 hover:bg-blue-50/40 text-left transition-colors"
              >
                <Fingerprint className="h-4 w-4 text-blue-600 shrink-0" />
                <span className="text-xs font-semibold text-slate-800">Register Biometric Device</span>
              </button>

              <button
                type="button"
                onClick={() => setShowEmpModal(true)}
                className="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 hover:border-emerald-300 hover:bg-emerald-50/40 text-left transition-colors"
              >
                <UserPlus className="h-4 w-4 text-emerald-600 shrink-0" />
                <span className="text-xs font-semibold text-slate-800">Add Office Employee</span>
              </button>

              <button
                type="button"
                onClick={() => setShowLeaveModal(true)}
                className="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 hover:border-amber-300 hover:bg-amber-50/40 text-left transition-colors"
              >
                <CalendarPlus className="h-4 w-4 text-amber-600 shrink-0" />
                <span className="text-xs font-semibold text-slate-800">Apply Leave</span>
              </button>

              <button
                type="button"
                onClick={downloadDailyExcel}
                className="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40 text-left transition-colors"
              >
                <Download className="h-4 w-4 text-indigo-600 shrink-0" />
                <span className="text-xs font-semibold text-slate-800">Download Report</span>
              </button>
            </div>
          </div>

          {/* 7-Day Attendance Trend */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
            <h3 className="text-sm font-bold text-slate-900 mb-2">Attendance Trend (7 Days)</h3>
            <div className="h-44 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data?.trend7Days || []} margin={{ top: 8, right: 4, left: -24, bottom: 0 }}>
                  <XAxis dataKey="label" tick={{ fontSize: 10 }} />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 10 }} unit="%" />
                  <Tooltip formatter={(val: any) => [`${val}%`, 'Present']} />
                  <Bar dataKey="overallPct" radius={[5, 5, 0, 0]}>
                    {(data?.trend7Days || []).map((entry: any, i: number) => (
                      <Cell
                        key={entry.date}
                        fill={i === (data?.trend7Days?.length || 1) - 1 ? '#7c3aed' : '#34d399'}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Module Shortcut Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          {
            title: 'Office Attendance',
            sub: 'Biometric & Logs',
            href: '/attendance/biometric',
            icon: Fingerprint,
            color: 'bg-blue-50 text-blue-700 border-blue-200',
          },
          {
            title: 'Field Staff Attendance',
            sub: 'Shift & GPS Proof',
            href: '/attendance/field',
            icon: Navigation,
            color: 'bg-white text-slate-800 border-slate-200',
          },
          {
            title: 'Shifts & Weekly Roster',
            sub: 'Flexible Shifts & Excel',
            href: '/attendance/shifts',
            icon: Clock,
            color: 'bg-indigo-50 text-indigo-700 border-indigo-200',
          },
          {
            title: 'Leave Management',
            sub: 'CL / SL / Holidays',
            href: '/attendance/leaves',
            icon: Calendar,
            color: 'bg-white text-slate-800 border-slate-200',
          },
          {
            title: 'Monthly Report',
            sub: 'Calendar & Excel',
            href: '/attendance/monthly',
            icon: BarChart3,
            color: 'bg-white text-slate-800 border-slate-200',
          },
          {
            title: 'Attendance Policy',
            sub: 'Shifts & Corrections',
            href: '/attendance/corrections',
            icon: Settings,
            color: 'bg-white text-slate-800 border-slate-200',
          },
        ].map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className={`rounded-xl border p-4 flex flex-col items-center justify-center text-center shadow-sm hover:shadow transition-all ${item.color}`}
          >
            <item.icon className="h-5 w-5 mb-1.5" />
            <div className="text-xs font-bold">{item.title}</div>
            <div className="text-[10px] opacity-75 mt-0.5">{item.sub}</div>
          </Link>
        ))}
      </div>

      <RegisterDeviceModal
        open={showDeviceModal}
        onClose={() => setShowDeviceModal(false)}
        onSaved={fetchData}
      />
      <AddOfficeEmployeeModal
        open={showEmpModal}
        onClose={() => setShowEmpModal(false)}
        onSaved={fetchData}
      />
      <ApplyLeaveModal
        open={showLeaveModal}
        onClose={() => setShowLeaveModal(false)}
        onSaved={fetchData}
        employees={allRows}
        defaultDate={date}
      />
    </AttendanceShell>
  );
}
