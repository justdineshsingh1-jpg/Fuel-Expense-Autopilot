'use client';

import React, { useMemo, useState } from 'react';
import { Search, Camera, MapPin, Wrench } from 'lucide-react';
import { AttendanceStatusBadge } from './AttendanceWidgets';
import type { DailyAttendanceRow } from '@/lib/attendanceStore';
import { cn } from '@/lib/utils';

export function DailyAttendanceTable({
  rows,
  departments,
  staffFilter,
  onStaffFilterChange,
  deptFilter,
  onDeptFilterChange,
  statusFilter,
  onStatusFilterChange,
  searchQuery,
  onSearchChange,
  hideStaffToggle = false,
  title = "Today's Attendance",
  rightHeaderSlot,
}: {
  rows: DailyAttendanceRow[];
  departments: string[];
  staffFilter: 'all' | 'office' | 'field';
  onStaffFilterChange: (v: 'all' | 'office' | 'field') => void;
  deptFilter: string;
  onDeptFilterChange: (v: string) => void;
  statusFilter?: string;
  onStatusFilterChange?: (v: string) => void;
  searchQuery: string;
  onSearchChange: (v: string) => void;
  hideStaffToggle?: boolean;
  title?: string;
  rightHeaderSlot?: React.ReactNode;
}) {
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const showDateColumn = useMemo(() => {
    const distinctDates = new Set(rows.map((r) => r.date));
    return distinctDates.size > 1;
  }, [rows]);
  const [visibleLimit, setVisibleLimit] = useState(250);
  const visibleRows = useMemo(() => rows.slice(0, visibleLimit), [rows, visibleLimit]);

  return (
    <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-100 flex flex-col md:flex-row md:items-center md:justify-between gap-2.5">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-bold text-slate-900">{title}</h3>
          <span className="text-[11px] font-semibold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full">
            {rows.length}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!hideStaffToggle && (
            <select
              value={staffFilter}
              onChange={(e) => onStaffFilterChange(e.target.value as any)}
              className="border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white"
            >
              <option value="all">All Staff</option>
              <option value="office">Office Staff</option>
              <option value="field">Field Staff</option>
            </select>
          )}

          <select
            value={deptFilter}
            onChange={(e) => onDeptFilterChange(e.target.value)}
            className="border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white"
          >
            <option value="ALL">All Departments</option>
            {departments.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          {onStatusFilterChange && (
            <select
              value={statusFilter || 'ALL'}
              onChange={(e) => onStatusFilterChange(e.target.value)}
              className="border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white"
            >
              <option value="ALL">All Statuses</option>
              <option value="present">Present</option>
              <option value="late">Late</option>
              <option value="in_office">In Office</option>
              <option value="on_duty">On Duty</option>
              <option value="incomplete">Incomplete</option>
              <option value="half_day">Half Day</option>
              <option value="leave">Leave</option>
              <option value="absent">Absent</option>
            </select>
          )}

          <div className="relative">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search employee..."
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              className="border border-slate-200 rounded-lg pl-8 pr-3 py-1.5 text-xs text-slate-800 w-44 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          {rightHeaderSlot}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-100 text-xs">
          <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider text-[10px]">
            <tr>
              <th className="px-4 py-2.5 text-left font-bold">#</th>
              {showDateColumn && <th className="px-4 py-2.5 text-left font-bold">Date</th>}
              <th className="px-4 py-2.5 text-left font-bold">Employee</th>
              <th className="px-4 py-2.5 text-left font-bold">Department</th>
              <th className="px-4 py-2.5 text-left font-bold">Assigned Shift</th>
              <th className="px-4 py-2.5 text-left font-bold">Check-in</th>
              <th className="px-4 py-2.5 text-left font-bold">Check-out</th>
              <th className="px-4 py-2.5 text-left font-bold">Work Hours</th>
              <th className="px-4 py-2.5 text-left font-bold">Status</th>
              <th className="px-4 py-2.5 text-left font-bold">Source / Proof</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={showDateColumn ? 10 : 9} className="px-4 py-10 text-center text-slate-500">
                  No employees match the selected filters.
                </td>
              </tr>
            ) : (
              visibleRows.map((r, idx) => {
                const initials = r.employeeName
                  .trim()
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((p) => p[0])
                  .join('')
                  .toUpperCase();
                return (
                  <tr key={`${r.employeeId}_${r.date}`} className="hover:bg-slate-50/70 transition-colors">
                    <td className="px-4 py-2.5 text-slate-400 font-semibold">{idx + 1}</td>
                    {showDateColumn && (
                      <td className="px-4 py-2.5 font-semibold text-slate-700 whitespace-nowrap">
                        {r.date}
                      </td>
                    )}
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2.5">
                        <div
                          className={cn(
                            'h-7 w-7 rounded-full flex items-center justify-center text-[10px] font-bold text-white shrink-0',
                            r.staffType === 'office' ? 'bg-blue-600' : 'bg-indigo-600'
                          )}
                        >
                          {initials || 'EM'}
                        </div>
                        <div className="min-w-0">
                          <div className="font-bold text-slate-900 truncate max-w-[190px]">
                            {r.employeeName}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {r.employeeCode || r.biometricId || '—'} •{' '}
                            {r.staffType === 'office' ? 'Office Biometric' : 'Field Shift'}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-slate-700 font-medium">{r.department}</td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <span
                        className={cn(
                          'inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold border',
                          r.shiftCode === 'OFF'
                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                            : r.isFlexibleShift || r.shiftCode === 'OUT'
                            ? 'bg-teal-50 text-teal-700 border-teal-200'
                            : 'bg-slate-100 text-slate-700 border-slate-200'
                        )}
                      >
                        {r.shiftLabel || `${r.shiftStart}–${r.shiftEnd}`}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-semibold text-slate-900 whitespace-nowrap">
                      {r.checkInDisplay}
                    </td>
                    <td className="px-4 py-2.5 font-semibold text-slate-900 whitespace-nowrap">
                      {r.checkOutDisplay}
                    </td>
                    <td className="px-4 py-2.5 font-bold text-slate-800 whitespace-nowrap">
                      {r.workHoursDisplay}
                      {r.overtimeMinutes > 0 && (
                        <span className="ml-1.5 text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">
                          +OT {Math.floor(r.overtimeMinutes / 60)}h{r.overtimeMinutes % 60}m
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <AttendanceStatusBadge status={r.status} isLate={r.isLate} />
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-600">
                        {r.isCorrected && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-purple-50 text-purple-700 font-semibold">
                            <Wrench className="h-3 w-3" /> Corrected
                          </span>
                        )}
                        {r.source === 'biometric' && (
                          <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 font-semibold">
                            {r.deviceCode || 'Biometric'}
                          </span>
                        )}
                        {r.source === 'field_shift' && (
                          <>
                            <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 font-semibold">
                              {r.shiftCount > 1 ? `${r.shiftCount} Shifts` : 'App Shift'}
                            </span>
                            {r.startOdoUrl && (
                              <button
                                type="button"
                                onClick={() => setPreviewUrl(r.startOdoUrl!)}
                                className="text-blue-600 hover:underline inline-flex items-center gap-0.5"
                                title="View Start Odometer Photo"
                              >
                                <Camera className="h-3 w-3" />
                              </button>
                            )}
                            {r.startLat && r.startLng && (
                              <a
                                href={`https://www.google.com/maps?q=${r.startLat},${r.startLng}`}
                                target="_blank"
                                rel="noreferrer"
                                className="text-emerald-600 hover:underline"
                                title="View Shift Check-in GPS"
                              >
                                <MapPin className="h-3 w-3" />
                              </a>
                            )}
                          </>
                        )}
                        {r.source === 'none' && <span className="text-slate-400">—</span>}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      {rows.length > visibleRows.length && (
        <div className="px-4 py-2.5 border-t border-slate-100 bg-slate-50 flex items-center justify-between text-xs text-slate-600">
          <span>
            Showing {visibleRows.length} of {rows.length} entries (full dataset is included in Excel export).
          </span>
          <button
            type="button"
            onClick={() => setVisibleLimit((v) => v + 500)}
            className="px-3 py-1 rounded-md bg-white border border-slate-200 font-bold text-blue-700 hover:bg-blue-50"
          >
            Load 500 More
          </button>
        </div>
      )}

      {previewUrl && (
        <div
          className="fixed inset-0 z-[1300] bg-black/75 flex items-center justify-center p-4"
          onClick={() => setPreviewUrl(null)}
        >
          <div className="bg-white rounded-xl p-2 max-w-md w-full" onClick={(e) => e.stopPropagation()}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={previewUrl} alt="Shift Evidence" className="w-full rounded-lg max-h-[75vh] object-contain" />
          </div>
        </div>
      )}
    </div>
  );
}
