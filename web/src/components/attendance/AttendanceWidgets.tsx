'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuthStore } from '@/lib/store';
import { canAccessAttendance } from '@/lib/constants';
import { cn } from '@/lib/utils';
import {
  Users,
  CheckCircle2,
  CalendarX2,
  UserMinus,
  Clock,
  Navigation,
  ShieldAlert,
  Calendar,
} from 'lucide-react';

export function AttendanceShell({
  title,
  subtitle,
  selectedDate,
  onDateChange,
  rightControls,
  children,
}: {
  title: string;
  subtitle?: string;
  selectedDate?: string;
  onDateChange?: (d: string) => void;
  rightControls?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { user } = useAuthStore();
  const pathname = usePathname();

  if (!user || !canAccessAttendance(user.role)) {
    return (
      <div className="max-w-lg mx-auto mt-16 bg-white rounded-2xl border border-rose-200 p-8 text-center shadow-sm">
        <ShieldAlert className="h-12 w-12 text-rose-500 mx-auto mb-3" />
        <h2 className="text-lg font-bold text-slate-900">Restricted Module</h2>
        <p className="text-sm text-slate-600 mt-1">
          Attendance Management is restricted to Developer, Managing Director, and Accounts roles.
        </p>
        <Link
          href="/dashboard"
          className="inline-block mt-4 px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700"
        >
          Return to Dashboard
        </Link>
      </div>
    );
  }

  const tabs = [
    { label: 'Overview', href: '/attendance' },
    { label: 'Live Attendance', href: '/attendance/live' },
    { label: 'Shifts & Roster', href: '/attendance/shifts' },
    { label: 'Office Staff (Biometric)', href: '/attendance/biometric' },
    { label: 'Field Executives (Shift)', href: '/attendance/field' },
    { label: 'Monthly Calendar', href: '/attendance/monthly' },
    { label: 'Leaves & Holidays', href: '/attendance/leaves' },
    { label: 'Corrections & Policy', href: '/attendance/corrections' },
    { label: 'Reports', href: '/attendance/reports' },
  ];

  return (
    <div className="space-y-5 pb-14">
      <div className="bg-white rounded-xl border border-slate-200 px-4 pt-3 pb-0 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 pb-3 border-b border-slate-100">
          <div>
            <h1 className="text-xl font-bold text-slate-900">{title}</h1>
            {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {selectedDate !== undefined && onDateChange && (
              <label className="inline-flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-semibold text-slate-700">
                <Calendar className="h-3.5 w-3.5 text-blue-600" />
                <span>Date:</span>
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => onDateChange(e.target.value)}
                  className="bg-transparent text-xs font-bold text-slate-900 focus:outline-none"
                />
              </label>
            )}
            {rightControls}
          </div>
        </div>

        <div className="flex items-center gap-1 overflow-x-auto pt-1">
          {tabs.map((t) => {
            const active = pathname === t.href;
            return (
              <Link
                key={t.href}
                href={t.href}
                className={cn(
                  'px-3 py-2.5 text-xs font-semibold whitespace-nowrap border-b-2 transition-colors',
                  active
                    ? 'border-blue-600 text-blue-700'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                )}
              >
                {t.label}
              </Link>
            );
          })}
        </div>
      </div>

      {children}
    </div>
  );
}

export function AttendanceStatusBadge({
  status,
  isLate,
}: {
  status: string;
  isLate?: boolean;
}) {
  const styles: Record<string, string> = {
    present: 'bg-emerald-100 text-emerald-800',
    late: 'bg-amber-100 text-amber-800',
    in_office: 'bg-blue-100 text-blue-800',
    on_duty: 'bg-indigo-100 text-indigo-800',
    absent: 'bg-rose-100 text-rose-800',
    leave: 'bg-sky-100 text-sky-800',
    incomplete: 'bg-orange-100 text-orange-800',
    half_day: 'bg-yellow-100 text-yellow-800',
    weekly_off: 'bg-slate-100 text-slate-700',
    holiday: 'bg-purple-100 text-purple-800',
  };

  const labels: Record<string, string> = {
    present: 'Present',
    late: 'Late',
    in_office: 'In Office',
    on_duty: 'On Duty',
    absent: 'Absent',
    leave: 'Leave',
    incomplete: 'Incomplete',
    half_day: 'Half Day',
    weekly_off: 'Weekly Off',
    holiday: 'Holiday',
  };

  return (
    <span className="inline-flex items-center gap-1">
      <span
        className={cn(
          'inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold',
          styles[status] || 'bg-slate-100 text-slate-700'
        )}
      >
        {labels[status] || status}
      </span>
      {isLate && (status === 'in_office' || status === 'on_duty') && (
        <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
          Late
        </span>
      )}
    </span>
  );
}

export function AttendanceKpiStrip({
  summary,
}: {
  summary: {
    totalEmployees: number;
    presentToday: number;
    absent: number;
    onLeave: number;
    lateArrivals: number;
    onDuty: number;
    attendanceRatePercent: number;
    incompleteShifts?: number;
  };
}) {
  const absentPct =
    summary.totalEmployees > 0
      ? ((summary.absent / summary.totalEmployees) * 100).toFixed(1)
      : '0.0';
  const leavePct =
    summary.totalEmployees > 0
      ? ((summary.onLeave / summary.totalEmployees) * 100).toFixed(1)
      : '0.0';

  const cards = [
    {
      label: 'Total Employees',
      value: summary.totalEmployees,
      sub: 'Office + Field',
      icon: Users,
      ring: 'bg-emerald-50 text-emerald-600',
    },
    {
      label: 'Present Today',
      value: summary.presentToday,
      sub: `(${summary.attendanceRatePercent}%)`,
      subColor: 'text-emerald-600',
      icon: CheckCircle2,
      ring: 'bg-emerald-50 text-emerald-600',
    },
    {
      label: 'Absent',
      value: summary.absent,
      sub: `(${absentPct}%)`,
      subColor: 'text-rose-600',
      icon: CalendarX2,
      ring: 'bg-rose-50 text-rose-600',
    },
    {
      label: 'On Leave',
      value: summary.onLeave,
      sub: `(${leavePct}%)`,
      subColor: 'text-amber-600',
      icon: UserMinus,
      ring: 'bg-amber-50 text-amber-600',
    },
    {
      label: 'Late Arrivals',
      value: summary.lateArrivals,
      sub: summary.incompleteShifts ? `${summary.incompleteShifts} Incomplete` : 'After grace',
      icon: Clock,
      ring: 'bg-blue-50 text-blue-600',
    },
    {
      label: 'On Duty (Field Staff)',
      value: summary.onDuty,
      sub: 'Active Shifts',
      icon: Navigation,
      ring: 'bg-indigo-50 text-indigo-600',
    },
  ];

  return (
    <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
      {cards.map((c) => (
        <div
          key={c.label}
          className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-sm flex items-center gap-3"
        >
          <div className={cn('h-10 w-10 rounded-full flex items-center justify-center shrink-0', c.ring)}>
            <c.icon className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-slate-500 truncate">{c.label}</p>
            <div className="flex items-baseline gap-1.5 mt-0.5">
              <span className="text-xl font-extrabold text-slate-900">{c.value}</span>
              <span className={cn('text-[11px] font-semibold truncate', c.subColor || 'text-slate-400')}>
                {c.sub}
              </span>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
