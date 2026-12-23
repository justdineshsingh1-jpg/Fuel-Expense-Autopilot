'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AttendanceShell } from '@/components/attendance/AttendanceWidgets';
import { useAuthStore } from '@/lib/store';
import { cn } from '@/lib/utils';
import toast from 'react-hot-toast';
import type { ShiftTemplate } from '@/lib/attendanceStore';
import type { WorkbookImportPreview, SheetImportPreview } from '@/lib/rosterImporter';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  FileSpreadsheet,
  Moon,
  Plus,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';

interface RosterDaySchedule {
  date: string;
  shiftCode: string;
  shiftName: string;
  shiftLabel: string;
  shiftStart: string;
  shiftEnd: string;
  isOff: boolean;
  isFlexible: boolean;
  isOvernight: boolean;
  source: 'override' | 'pattern' | 'member_default' | 'policy';
}

interface RosterRow {
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  staffType: 'office' | 'field';
  role: string;
  department: string;
  officeLocation: string;
  days: RosterDaySchedule[];
}

interface WeeklyRosterResponse {
  weekStart: string;
  weekDates: string[];
  todayIst: string;
  shiftTemplates: ShiftTemplate[];
  rows: RosterRow[];
}

function addDaysIso(iso: string, delta: number): string {
  const ms = new Date(`${iso}T00:00:00Z`).getTime() + delta * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

function formatShortDay(iso: string): { dayName: string; dayNum: string } {
  const d = new Date(`${iso}T00:00:00Z`);
  return {
    dayName: d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' }),
    dayNum: d.toLocaleDateString('en-US', { day: '2-digit', month: 'short', timeZone: 'UTC' }),
  };
}

export default function ShiftsAndRosterPage() {
  const { user } = useAuthStore();
  const [weekStart, setWeekStart] = useState<string>('');
  const [data, setData] = useState<WeeklyRosterResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [staffFilter, setStaffFilter] = useState<'all' | 'office' | 'field'>('all');
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [saveAsPattern, setSaveAsPattern] = useState(false);

  // Active cell editor modal/popover
  const [editingCell, setEditingCell] = useState<{
    employeeId: string;
    employeeName: string;
    date: string;
    current: RosterDaySchedule;
  } | null>(null);
  const [customStart, setCustomStart] = useState('09:00');
  const [customEnd, setCustomEnd] = useState('18:00');
  const [customCode, setCustomCode] = useState('CUST');
  const [customFlexible, setCustomFlexible] = useState(false);
  const [customOff, setCustomOff] = useState(false);

  // Shift templates modal
  const [showTplModal, setShowTplModal] = useState(false);
  const [tplDrafts, setTplDrafts] = useState<ShiftTemplate[]>([]);

  // Excel import modal
  const [showImportModal, setShowImportModal] = useState(false);
  const [uploadingPreview, setUploadingPreview] = useState(false);
  const [previewData, setPreviewData] = useState<WorkbookImportPreview | null>(null);
  const [staffList, setStaffList] = useState<Array<{ id: string; employeeCode: string; fullName: string; department: string }>>([]);
  const [selectedSheetName, setSelectedSheetName] = useState<string>('');
  const [selectedBlockIds, setSelectedBlockIds] = useState<string[]>([]);
  const [weekStartByBlock, setWeekStartByBlock] = useState<Record<string, string>>({});
  const [nameMapping, setNameMapping] = useState<Record<string, string>>({});
  const [importSavePattern, setImportSavePattern] = useState(false);
  const [applyingImport, setApplyingImport] = useState(false);

  const headers = useMemo(
    () => ({ 'x-viewer-role': user?.role || '' }),
    [user?.role]
  );

  const fetchRoster = useCallback(
    async (targetWeek?: string) => {
      if (!user) return;
      setLoading(true);
      try {
        const qs = targetWeek ? `?weekStart=${encodeURIComponent(targetWeek)}` : '';
        const res = await fetch(`/api/attendance/roster${qs}`, { headers });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Failed to load roster');
        setData(json);
        if (!targetWeek && json.weekStart) setWeekStart(json.weekStart);
        setTplDrafts(json.shiftTemplates || []);
      } catch (e: any) {
        toast.error(e.message || 'Could not load roster');
      } finally {
        setLoading(false);
      }
    },
    [user, headers]
  );

  useEffect(() => {
    fetchRoster(weekStart || undefined);
  }, [fetchRoster, weekStart]);

  const departments = useMemo(() => {
    const set = new Set<string>();
    (data?.rows || []).forEach((r) => {
      if (r.department) set.add(r.department);
    });
    return Array.from(set).sort();
  }, [data?.rows]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (data?.rows || []).filter((r) => {
      if (staffFilter !== 'all' && r.staffType !== staffFilter) return false;
      if (deptFilter !== 'ALL' && r.department !== deptFilter) return false;
      if (q && !`${r.employeeName} ${r.employeeCode} ${r.department}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [data?.rows, staffFilter, deptFilter, searchQuery]);

  const saveCells = async (
    cells: Array<{
      employeeId: string;
      date: string;
      shiftCode: string;
      shiftName: string;
      shiftStart: string;
      shiftEnd: string;
      isOff: boolean;
      isFlexible: boolean;
      isOvernight: boolean;
    }>,
    alsoSavePattern = saveAsPattern
  ) => {
    setSaving(true);
    try {
      const res = await fetch('/api/attendance/roster', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          role: user?.role,
          updatedBy: user?.name || 'Admin',
          action: 'set_cells',
          saveAsPattern: alsoSavePattern,
          cells,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Save failed');
      toast.success(`Saved ${cells.length} shift assignment${cells.length > 1 ? 's' : ''}`);
      setEditingCell(null);
      await fetchRoster(data?.weekStart || weekStart);
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const applyTemplateToCell = async (tpl: ShiftTemplate) => {
    if (!editingCell) return;
    await saveCells([
      {
        employeeId: editingCell.employeeId,
        date: editingCell.date,
        shiftCode: tpl.code,
        shiftName: tpl.name,
        shiftStart: tpl.startTime,
        shiftEnd: tpl.endTime,
        isOff: tpl.isOff,
        isFlexible: tpl.isFlexible,
        isOvernight: tpl.isOvernight,
      },
    ]);
  };

  const applyCustomToCell = async () => {
    if (!editingCell) return;
    const isOvernight = !customOff && !customFlexible && customEnd < customStart;
    await saveCells([
      {
        employeeId: editingCell.employeeId,
        date: editingCell.date,
        shiftCode: customOff ? 'OFF' : customFlexible ? 'OUT' : customCode.toUpperCase() || 'CUST',
        shiftName: customOff
          ? 'Week Off'
          : customFlexible
          ? 'Out Duty (Flexible)'
          : `Custom (${customStart}–${customEnd})`,
        shiftStart: customOff ? '00:00' : customStart,
        shiftEnd: customOff ? '00:00' : customEnd,
        isOff: customOff,
        isFlexible: customFlexible,
        isOvernight,
      },
    ]);
  };

  const quickFillRow = async (row: RosterRow, mode: 'mon_sat_a_sun_off' | 'mon_sat_b_sun_off' | 'alt_ab' | 'out_all') => {
    const tpls = data?.shiftTemplates || [];
    const fallbackOff: ShiftTemplate = {
      id: 'tpl_off',
      code: 'OFF',
      name: 'Week Off',
      startTime: '00:00',
      endTime: '00:00',
      isOff: true,
      isFlexible: false,
      isOvernight: false,
      color: '#dc2626',
    };
    const fallbackOut: ShiftTemplate = {
      id: 'tpl_out',
      code: 'OUT',
      name: 'Out Duty (Flexible)',
      startTime: '09:00',
      endTime: '18:00',
      isOff: false,
      isFlexible: true,
      isOvernight: false,
      color: '#0d9488',
    };
    const tplA: ShiftTemplate = tpls.find((t) => t.code === 'A') || tpls[0] || fallbackOut;
    const tplB: ShiftTemplate = tpls.find((t) => t.code === 'B') || tplA;
    const tplOut: ShiftTemplate = tpls.find((t) => t.code === 'OUT' || t.isFlexible) || fallbackOut;
    const tplOff: ShiftTemplate = tpls.find((t) => t.code === 'OFF' || t.isOff) || fallbackOff;

    const cells = row.days.map((d, idx) => {
      const isSunday = idx === 6;
      let chosen: ShiftTemplate = tplA;
      if (mode === 'mon_sat_a_sun_off') chosen = isSunday ? tplOff : tplA;
      else if (mode === 'mon_sat_b_sun_off') chosen = isSunday ? tplOff : tplB;
      else if (mode === 'alt_ab') chosen = isSunday ? tplOff : idx % 2 === 0 ? tplA : tplB;
      else if (mode === 'out_all') chosen = isSunday ? tplOff : tplOut;
      return {
        employeeId: row.employeeId,
        date: d.date,
        shiftCode: chosen.code,
        shiftName: chosen.name,
        shiftStart: chosen.startTime,
        shiftEnd: chosen.endTime,
        isOff: chosen.isOff,
        isFlexible: chosen.isFlexible,
        isOvernight: chosen.isOvernight,
      };
    });

    await saveCells(cells);
  };

  const handleCopyPrevWeek = async () => {
    if (!data?.weekStart) return;
    setSaving(true);
    try {
      const res = await fetch('/api/attendance/roster', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          role: user?.role,
          updatedBy: user?.name || 'Admin',
          action: 'copy_previous_week',
          weekStart: data.weekStart,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Copy failed');
      toast.success(`Copied ${json.savedCount} shifts from previous week`);
      await fetchRoster(data.weekStart);
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveTemplates = async () => {
    setSaving(true);
    try {
      const res = await fetch('/api/attendance/roster', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          role: user?.role,
          updatedBy: user?.name || 'Admin',
          action: 'save_templates',
          templates: tplDrafts,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to save shift templates');
      toast.success('Shift templates updated');
      setShowTplModal(false);
      await fetchRoster(data?.weekStart || weekStart);
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setSaving(false);
    }
  };

  const handleExcelUpload = async (file: File) => {
    setUploadingPreview(true);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('role', user?.role || '');
      const res = await fetch('/api/attendance/roster/import', {
        method: 'POST',
        headers: { 'x-viewer-role': user?.role || '' },
        body: form,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to read workbook');
      const prev: WorkbookImportPreview = json.preview;
      setPreviewData(prev);
      setStaffList(json.staff || []);

      if (prev.usefulSheets.length > 0) {
        const firstSheet = prev.usefulSheets[0];
        setSelectedSheetName(firstSheet.sheetName);
        const firstBlock = firstSheet.blocks[0];
        setSelectedBlockIds(firstBlock ? [firstBlock.blockId] : []);
        const baseMonday = data?.weekStart || weekStart || addDaysIso(new Date().toISOString().slice(0, 10), 0);
        const blkWeeks: Record<string, string> = {};
        firstSheet.blocks.forEach((b, i) => {
          blkWeeks[b.blockId] = addDaysIso(baseMonday, i * 7);
        });
        setWeekStartByBlock(blkWeeks);
      } else {
        setSelectedSheetName('');
        setSelectedBlockIds([]);
      }

      const initialMap: Record<string, string> = {};
      for (const m of prev.employeeMatches) {
        if (m.matchedEmployeeId) initialMap[m.rawName] = m.matchedEmployeeId;
      }
      setNameMapping(initialMap);
      toast.success(
        `Scanned "${prev.fileName}": ${prev.usefulSheets.length} roster sheet(s) ready, ${prev.skippedSheets.length} non-roster sheet(s) skipped.`
      );
    } catch (e: any) {
      toast.error(e.message || 'Excel parse error');
    } finally {
      setUploadingPreview(false);
    }
  };

  const activeSheet: SheetImportPreview | undefined = useMemo(
    () => previewData?.usefulSheets.find((s) => s.sheetName === selectedSheetName),
    [previewData, selectedSheetName]
  );

  const activeSheetRawNames = useMemo(() => {
    if (!activeSheet) return [];
    const set = new Set<string>();
    activeSheet.blocks
      .filter((b) => selectedBlockIds.includes(b.blockId))
      .forEach((b) => b.uniqueNames.forEach((n) => set.add(n)));
    return Array.from(set);
  }, [activeSheet, selectedBlockIds]);

  const handleApplyImport = async () => {
    if (!activeSheet || selectedBlockIds.length === 0) {
      toast.error('Select a sheet and at least one week block to import');
      return;
    }
    setApplyingImport(true);
    try {
      const res = await fetch('/api/attendance/roster/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          role: user?.role,
          updatedBy: user?.name || 'Admin',
          fileName: previewData?.fileName,
          sheet: activeSheet,
          blockIds: selectedBlockIds,
          weekStartByBlock,
          targetWeekStart: data?.weekStart || weekStart,
          nameToEmployeeId: nameMapping,
          saveAsRecurringPattern: importSavePattern,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Import failed');
      toast.success(`Imported ${json.savedCount} shift assignments!`);
      setShowImportModal(false);
      await fetchRoster(weekStartByBlock[selectedBlockIds[0]] || data?.weekStart || weekStart);
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setApplyingImport(false);
    }
  };

  const openCellEditor = (row: RosterRow, day: RosterDaySchedule) => {
    setEditingCell({
      employeeId: row.employeeId,
      employeeName: row.employeeName,
      date: day.date,
      current: day,
    });
    setCustomStart(day.isOff ? '09:00' : day.shiftStart);
    setCustomEnd(day.isOff ? '18:00' : day.shiftEnd);
    setCustomCode(day.shiftCode === 'OFF' ? 'CUST' : day.shiftCode);
    setCustomFlexible(day.isFlexible);
    setCustomOff(day.isOff);
  };

  return (
    <AttendanceShell
      title="Dynamic Shifts & Weekly Roster"
      subtitle="Assign rotating day shifts, overnight night-shifts (e.g. 9pm–6am), out-duty flexible days, or rotating week-offs per employee, or upload your multi-sheet Excel roster."
      rightControls={
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => {
              setTplDrafts(data?.shiftTemplates || []);
              setShowTplModal(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-50"
          >
            <Clock className="h-3.5 w-3.5 text-blue-600" />
            Manage Shifts
          </button>
          <button
            onClick={() => setShowImportModal(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-xs font-bold text-white hover:bg-emerald-700 shadow-sm"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Upload Excel / CSV Roster
          </button>
        </div>
      }
    >
      {/* Shift Templates Legend Bar */}
      <div className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Active Shift Templates (Click &quot;Manage Shifts&quot; to customize timings)
          </span>
          <span className="text-[11px] text-slate-500">
            Out Duty = no late penalty • Overnight = pairs next-morning checkout punch
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {(data?.shiftTemplates || []).map((t) => (
            <div
              key={t.id}
              className={cn(
                'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-semibold',
                t.isOff
                  ? 'bg-rose-50 text-rose-700 border-rose-200'
                  : t.isFlexible
                  ? 'bg-teal-50 text-teal-700 border-teal-200'
                  : t.isOvernight
                  ? 'bg-slate-800 text-white border-slate-700'
                  : 'bg-blue-50 text-blue-800 border-blue-200'
              )}
            >
              <span className="font-extrabold">{t.code}</span>
              <span className="opacity-75">
                {t.isOff ? 'Week Off' : t.isFlexible ? 'Out Duty (Flex)' : `${t.startTime}–${t.endTime}`}
              </span>
              {t.isOvernight && <Moon className="h-3 w-3 text-amber-300" />}
            </div>
          ))}
        </div>
      </div>

      {/* Week Navigation & Filters */}
      <div className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => data?.weekStart && setWeekStart(addDaysIso(data.weekStart, -7))}
            className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700"
            title="Previous Week"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <label className="inline-flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-semibold text-slate-700">
            <Calendar className="h-3.5 w-3.5 text-blue-600" />
            <span>Week Starting (Mon):</span>
            <input
              type="date"
              value={data?.weekStart || weekStart}
              onChange={(e) => setWeekStart(e.target.value)}
              className="bg-transparent font-bold text-slate-900 focus:outline-none"
            />
          </label>
          <button
            onClick={() => data?.weekStart && setWeekStart(addDaysIso(data.weekStart, 7))}
            className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700"
            title="Next Week"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          <button
            onClick={handleCopyPrevWeek}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-blue-200 bg-blue-50 text-xs font-bold text-blue-700 hover:bg-blue-100 disabled:opacity-50"
          >
            <Copy className="h-3.5 w-3.5" />
            Copy Previous Week
          </button>
          <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 ml-1 cursor-pointer">
            <input
              type="checkbox"
              checked={saveAsPattern}
              onChange={(e) => setSaveAsPattern(e.target.checked)}
              className="rounded border-slate-300"
            />
            Also save edits as weekly default
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs font-bold">
            {(['all', 'field', 'office'] as const).map((t) => (
              <button
                key={t}
                onClick={() => setStaffFilter(t)}
                className={cn(
                  'px-2.5 py-1 rounded-md capitalize',
                  staffFilter === t ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600'
                )}
              >
                {t}
              </button>
            ))}
          </div>
          <select
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            className="border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-white"
          >
            <option value="ALL">All Departments</option>
            {departments.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
          <div className="relative">
            <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2" />
            <input
              type="text"
              placeholder="Search employee..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-8 pr-3 py-1.5 border border-slate-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>
      </div>

      {/* Weekly Mon-Sun Matrix */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-3 text-left font-bold sticky left-0 bg-slate-50 z-10 min-w-[210px] border-r border-slate-200">
                  Employee ({filteredRows.length})
                </th>
                {(data?.weekDates || []).map((d) => {
                  const { dayName, dayNum } = formatShortDay(d);
                  const isToday = d === data?.todayIst;
                  return (
                    <th
                      key={d}
                      className={cn(
                        'px-2.5 py-2.5 text-center font-bold min-w-[120px]',
                        isToday && 'bg-blue-50/80 text-blue-700'
                      )}
                    >
                      <div>{dayName}</div>
                      <div className="text-[10px] font-medium opacity-75">{dayNum}</div>
                    </th>
                  );
                })}
                <th className="px-3 py-2.5 text-center font-bold min-w-[115px]">Quick Fill</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {loading ? (
                <tr>
                  <td colSpan={9} className="px-4 py-12 text-center text-slate-500">
                    <RefreshCw className="h-5 w-5 animate-spin inline mr-2 text-blue-600" />
                    Loading weekly roster...
                  </td>
                </tr>
              ) : filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-12 text-center text-slate-500">
                    No employees match your filter.
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => (
                  <tr key={row.employeeId} className="hover:bg-slate-50/50">
                    <td className="px-4 py-2.5 sticky left-0 bg-white z-10 border-r border-slate-100">
                      <div className="font-bold text-slate-900 truncate max-w-[190px]">
                        {row.employeeName}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {row.employeeCode || '—'} • {row.staffType === 'field' ? 'Field' : 'Office'} •{' '}
                        {row.department}
                      </div>
                    </td>
                    {row.days.map((day) => (
                      <td key={day.date} className="px-1.5 py-2 text-center">
                        <button
                          onClick={() => openCellEditor(row, day)}
                          title={`Click to change shift (${day.source})`}
                          className={cn(
                            'w-full rounded-lg border px-2 py-1.5 text-center transition-all hover:shadow-sm',
                            day.isOff
                              ? 'bg-rose-50 border-rose-200 text-rose-700 hover:bg-rose-100'
                              : day.isFlexible
                              ? 'bg-teal-50 border-teal-200 text-teal-800 hover:bg-teal-100'
                              : day.isOvernight
                              ? 'bg-slate-800 border-slate-700 text-white hover:bg-slate-700'
                              : day.source === 'override' || day.source === 'pattern'
                              ? 'bg-blue-50 border-blue-200 text-blue-900 hover:bg-blue-100'
                              : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                          )}
                        >
                          <div className="font-extrabold text-[11px] flex items-center justify-center gap-1">
                            <span>{day.shiftCode}</span>
                            {day.isOvernight && <Moon className="h-2.5 w-2.5 text-amber-300" />}
                          </div>
                          <div className="text-[10px] opacity-80 whitespace-nowrap">
                            {day.isOff
                              ? 'Week Off'
                              : day.isFlexible
                              ? 'Out Duty'
                              : `${day.shiftStart}–${day.shiftEnd}`}
                          </div>
                        </button>
                      </td>
                    ))}
                    <td className="px-2 py-2 text-center">
                      <select
                        value=""
                        onChange={(e) => {
                          const v = e.target.value as any;
                          if (v) quickFillRow(row, v);
                        }}
                        className="border border-slate-200 rounded-md px-1.5 py-1 text-[10px] font-semibold text-slate-700 bg-white max-w-[105px]"
                      >
                        <option value="">Fill week...</option>
                        <option value="mon_sat_a_sun_off">Mon–Sat A / Sun OFF</option>
                        <option value="mon_sat_b_sun_off">Mon–Sat B / Sun OFF</option>
                        <option value="alt_ab">Alt A/B / Sun OFF</option>
                        <option value="out_all">Out Duty / Sun OFF</option>
                      </select>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit Single Cell Modal */}
      {editingCell && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-md w-full p-5 shadow-xl space-y-4">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">{editingCell.employeeName}</h3>
                <p className="text-xs text-slate-500">
                  Assign shift for <strong>{editingCell.date}</strong> (currently:{' '}
                  {editingCell.current.shiftLabel})
                </p>
              </div>
              <button
                onClick={() => setEditingCell(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div>
              <div className="text-[11px] font-bold uppercase text-slate-500 mb-2">
                Quick Pick Template
              </div>
              <div className="grid grid-cols-2 gap-2">
                {(data?.shiftTemplates || []).map((tpl) => (
                  <button
                    key={tpl.id}
                    disabled={saving}
                    onClick={() => applyTemplateToCell(tpl)}
                    className={cn(
                      'text-left px-3 py-2 rounded-xl border text-xs font-semibold hover:shadow-sm transition-all',
                      tpl.isOff
                        ? 'bg-rose-50 border-rose-200 text-rose-700'
                        : tpl.isFlexible
                        ? 'bg-teal-50 border-teal-200 text-teal-800'
                        : tpl.isOvernight
                        ? 'bg-slate-800 border-slate-700 text-white'
                        : 'bg-blue-50 border-blue-200 text-blue-900'
                    )}
                  >
                    <div className="font-extrabold flex items-center justify-between">
                      <span>{tpl.code}</span>
                      {tpl.isOvernight && <Moon className="h-3 w-3 text-amber-300" />}
                    </div>
                    <div className="text-[10px] opacity-80 truncate">{tpl.name}</div>
                  </button>
                ))}
              </div>
            </div>

            <div className="border-t border-slate-100 pt-3 space-y-2.5">
              <div className="text-[11px] font-bold uppercase text-slate-500">
                Or Custom Shift Timing
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-[10px] font-semibold text-slate-600">Code</label>
                  <input
                    value={customCode}
                    onChange={(e) => setCustomCode(e.target.value)}
                    className="w-full border border-slate-200 rounded-lg px-2 py-1.5 text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-semibold text-slate-600">Start</label>
                  <input
                    type="time"
                    value={customStart}
                    onChange={(e) => setCustomStart(e.target.value)}
                    disabled={customOff}
                    className="w-full border border-slate-200 rounded-lg px-2 py-1.5 text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-semibold text-slate-600">End</label>
                  <input
                    type="time"
                    value={customEnd}
                    onChange={(e) => setCustomEnd(e.target.value)}
                    disabled={customOff}
                    className="w-full border border-slate-200 rounded-lg px-2 py-1.5 text-xs font-bold"
                  />
                </div>
              </div>
              <div className="flex items-center gap-4 text-xs">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={customFlexible}
                    onChange={(e) => {
                      setCustomFlexible(e.target.checked);
                      if (e.target.checked) setCustomOff(false);
                    }}
                  />
                  Out Duty / Flexible (No Late Flag)
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={customOff}
                    onChange={(e) => {
                      setCustomOff(e.target.checked);
                      if (e.target.checked) setCustomFlexible(false);
                    }}
                  />
                  Week Off
                </label>
              </div>
              <button
                onClick={applyCustomToCell}
                disabled={saving}
                className="w-full py-2 rounded-xl bg-blue-600 text-white text-xs font-bold hover:bg-blue-700 disabled:opacity-50"
              >
                Apply Custom Timing
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Manage Shift Templates Modal */}
      {showTplModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-2xl w-full p-5 shadow-xl max-h-[88vh] flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-base font-bold text-slate-900">Shift Templates</h3>
                <p className="text-xs text-slate-500">
                  Add or modify shifts (Day, Evening, Overnight e.g. 21:00–06:00, or Out Duty).
                </p>
              </div>
              <button onClick={() => setShowTplModal(false)} className="text-slate-400 hover:text-slate-700">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="overflow-y-auto py-3 space-y-2 flex-1">
              {tplDrafts.map((t, idx) => (
                <div
                  key={`${t.id}_${idx}`}
                  className="grid grid-cols-12 gap-2 items-center bg-slate-50 border border-slate-200 rounded-xl p-2 text-xs"
                >
                  <input
                    value={t.code}
                    onChange={(e) => {
                      const next = [...tplDrafts];
                      next[idx] = { ...t, code: e.target.value.toUpperCase().slice(0, 6) };
                      setTplDrafts(next);
                    }}
                    placeholder="Code"
                    className="col-span-2 border border-slate-200 rounded-lg px-2 py-1.5 font-extrabold bg-white"
                  />
                  <input
                    value={t.name}
                    onChange={(e) => {
                      const next = [...tplDrafts];
                      next[idx] = { ...t, name: e.target.value };
                      setTplDrafts(next);
                    }}
                    placeholder="Label"
                    className="col-span-4 border border-slate-200 rounded-lg px-2 py-1.5 font-semibold bg-white"
                  />
                  <input
                    type="time"
                    value={t.startTime}
                    disabled={t.isOff}
                    onChange={(e) => {
                      const next = [...tplDrafts];
                      const startTime = e.target.value;
                      next[idx] = {
                        ...t,
                        startTime,
                        isOvernight: !t.isOff && t.endTime < startTime,
                      };
                      setTplDrafts(next);
                    }}
                    className="col-span-2 border border-slate-200 rounded-lg px-1.5 py-1.5 bg-white"
                  />
                  <input
                    type="time"
                    value={t.endTime}
                    disabled={t.isOff}
                    onChange={(e) => {
                      const next = [...tplDrafts];
                      const endTime = e.target.value;
                      next[idx] = {
                        ...t,
                        endTime,
                        isOvernight: !t.isOff && endTime < t.startTime,
                      };
                      setTplDrafts(next);
                    }}
                    className="col-span-2 border border-slate-200 rounded-lg px-1.5 py-1.5 bg-white"
                  />
                  <div className="col-span-2 flex items-center justify-end gap-1.5">
                    <label className="text-[10px] font-bold flex items-center gap-0.5" title="Flexible / Out Duty">
                      <input
                        type="checkbox"
                        checked={t.isFlexible}
                        onChange={(e) => {
                          const next = [...tplDrafts];
                          next[idx] = { ...t, isFlexible: e.target.checked };
                          setTplDrafts(next);
                        }}
                      />
                      Flex
                    </label>
                    <button
                      onClick={() => setTplDrafts(tplDrafts.filter((_, i) => i !== idx))}
                      className="text-rose-500 hover:text-rose-700 p-1"
                      title="Remove template"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
              <button
                onClick={() =>
                  setTplDrafts([
                    ...tplDrafts,
                    {
                      id: `tpl_${Date.now()}`,
                      code: 'NEW',
                      name: 'Custom Shift',
                      startTime: '09:00',
                      endTime: '18:00',
                      isOff: false,
                      isFlexible: false,
                      isOvernight: false,
                      color: '#2563eb',
                    },
                  ])
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-dashed border-blue-300 text-blue-700 text-xs font-bold hover:bg-blue-50"
              >
                <Plus className="h-3.5 w-3.5" /> Add Shift Template
              </button>
            </div>

            <div className="pt-3 border-t border-slate-100 flex justify-end gap-2">
              <button
                onClick={() => setShowTplModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-bold text-slate-700"
              >
                Cancel
              </button>
              <button
                onClick={handleSaveTemplates}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-bold hover:bg-blue-700 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" /> Save Templates
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Smart Multi-Sheet Excel / CSV Importer Modal */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl border border-slate-200 max-w-4xl w-full p-5 shadow-xl max-h-[90vh] flex flex-col">
            <div className="flex items-start justify-between pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-emerald-600" />
                  Smart Multi-Sheet Excel / CSV Roster Importer
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Automatically filters out hidden &amp; non-roster sheets (e.g. Vehicle Details, Room Details, Rough) and parses Week 01–04 matrices, shift legends, overnight timings, and Out Duty sheets.
                </p>
              </div>
              <button onClick={() => setShowImportModal(false)} className="text-slate-400 hover:text-slate-700">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="overflow-y-auto py-4 space-y-4 flex-1 text-xs">
              {/* File picker */}
              <label className="flex flex-col items-center justify-center border-2 border-dashed border-emerald-300 bg-emerald-50/40 rounded-xl p-5 cursor-pointer hover:bg-emerald-50 transition-colors">
                <Upload className="h-6 w-6 text-emerald-600 mb-1.5" />
                <span className="font-bold text-slate-800">
                  {uploadingPreview
                    ? 'Scanning workbook sheets...'
                    : previewData
                    ? `Uploaded: ${previewData.fileName} (click to choose another file)`
                    : 'Click to select .xlsx or .csv roster file'}
                </span>
                <span className="text-[11px] text-slate-500 mt-0.5">
                  Supports A/B/C/OFF matrices, inline timings (09am-06pm, 09pm-06am), Shift Columns &amp; Dated Logs
                </span>
                <input
                  type="file"
                  accept=".xlsx,.csv"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleExcelUpload(f);
                  }}
                />
              </label>

              {previewData && (
                <>
                  {/* Skipped vs Useful Summary */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
                      <div className="font-bold text-emerald-900 mb-1.5 flex items-center gap-1.5">
                        <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                        Useful Roster Sheets ({previewData.usefulSheets.length})
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {previewData.usefulSheets.map((s) => (
                          <button
                            key={s.sheetName}
                            onClick={() => {
                              setSelectedSheetName(s.sheetName);
                              const blk0 = s.blocks[0];
                              setSelectedBlockIds(blk0 ? [blk0.blockId] : []);
                              const baseMonday = data?.weekStart || weekStart || new Date().toISOString().slice(0, 10);
                              const blkWeeks: Record<string, string> = {};
                              s.blocks.forEach((b, i) => {
                                blkWeeks[b.blockId] = addDaysIso(baseMonday, i * 7);
                              });
                              setWeekStartByBlock(blkWeeks);
                            }}
                            className={cn(
                              'px-2.5 py-1.5 rounded-lg border text-left transition-all',
                              selectedSheetName === s.sheetName
                                ? 'bg-emerald-600 text-white border-emerald-700 font-bold'
                                : 'bg-white text-slate-800 border-emerald-200 hover:bg-emerald-100'
                            )}
                          >
                            <div>{s.sheetName}</div>
                            <div className="text-[10px] opacity-80">
                              {s.blocks.length} block(s) • {s.totalAssignments} shifts
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                      <div className="font-bold text-slate-700 mb-1.5 flex items-center gap-1.5">
                        <AlertTriangle className="h-4 w-4 text-amber-500" />
                        Auto-Skipped Sheets ({previewData.skippedSheets.length})
                      </div>
                      {previewData.skippedSheets.length === 0 ? (
                        <p className="text-slate-500">None — all sheets had valid roster data.</p>
                      ) : (
                        <div className="space-y-1 max-h-28 overflow-y-auto">
                          {previewData.skippedSheets.map((sk) => (
                            <div key={sk.sheetName} className="flex items-center justify-between text-[11px]">
                              <span className="font-semibold text-slate-700">{sk.sheetName}</span>
                              <span className="text-slate-500">{sk.reason}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Selected Sheet Blocks & Target Weeks */}
                  {activeSheet && (
                    <div className="rounded-xl border border-slate-200 p-3 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-bold text-slate-900">
                          Sheet: {activeSheet.sheetName}{' '}
                          <span className="text-slate-500 font-normal">({activeSheet.layout})</span>
                        </div>
                        {activeSheet.detectedLegend.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {activeSheet.detectedLegend.map((l) => (
                              <span
                                key={l.code}
                                className="px-2 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-200 text-[10px] font-bold"
                              >
                                {l.code}: {l.start}–{l.end}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <div className="space-y-2">
                        <div className="text-[11px] font-bold text-slate-600">
                          Select Week Block(s) to Apply &amp; Target Monday Date:
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {activeSheet.blocks.map((blk) => {
                            const checked = selectedBlockIds.includes(blk.blockId);
                            return (
                              <div
                                key={blk.blockId}
                                className={cn(
                                  'flex items-center justify-between gap-2 p-2.5 rounded-lg border',
                                  checked ? 'border-blue-300 bg-blue-50/50' : 'border-slate-200 bg-white'
                                )}
                              >
                                <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-800">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={(e) => {
                                      setSelectedBlockIds((prev) =>
                                        e.target.checked
                                          ? [...prev, blk.blockId]
                                          : prev.filter((id) => id !== blk.blockId)
                                      );
                                    }}
                                  />
                                  <div>
                                    <div>{blk.label}</div>
                                    <div className="text-[10px] font-normal text-slate-500">
                                      {blk.uniqueNames.length} staff • {blk.entries.length} shift cells
                                    </div>
                                  </div>
                                </label>
                                {!blk.hasExplicitDates ? (
                                  <input
                                    type="date"
                                    value={weekStartByBlock[blk.blockId] || data?.weekStart || ''}
                                    onChange={(e) =>
                                      setWeekStartByBlock((prev) => ({
                                        ...prev,
                                        [blk.blockId]: e.target.value,
                                      }))
                                    }
                                    className="border border-slate-200 rounded px-2 py-1 text-[11px] font-semibold bg-white"
                                  />
                                ) : (
                                  <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded">
                                    Uses Sheet Dates
                                  </span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {/* Employee Name Mapping */}
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-[11px] font-bold text-slate-600">
                            Employee Matching ({activeSheetRawNames.filter((n) => nameMapping[n]).length}/
                            {activeSheetRawNames.length} mapped)
                          </span>
                          <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={importSavePattern}
                              onChange={(e) => setImportSavePattern(e.target.checked)}
                            />
                            Also save as recurring weekly pattern
                          </label>
                        </div>
                        <div className="max-h-52 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
                          {activeSheetRawNames.map((rawName) => {
                            const matchInfo = previewData.employeeMatches.find((m) => m.rawName === rawName);
                            const mappedId = nameMapping[rawName] || '';
                            return (
                              <div
                                key={rawName}
                                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2"
                              >
                                <div className="flex items-center gap-2">
                                  <span className="font-bold text-slate-800">{rawName}</span>
                                  {matchInfo?.confidence === 'exact' && (
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px] font-bold">
                                      Exact Match
                                    </span>
                                  )}
                                  {matchInfo?.confidence === 'partial' && (
                                    <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 text-[10px] font-bold">
                                      Suggested
                                    </span>
                                  )}
                                  {!mappedId && (
                                    <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 text-[10px]">
                                      Unmapped (will skip)
                                    </span>
                                  )}
                                </div>
                                <select
                                  value={mappedId}
                                  onChange={(e) =>
                                    setNameMapping((prev) => ({ ...prev, [rawName]: e.target.value }))
                                  }
                                  className="border border-slate-200 rounded-lg px-2 py-1 text-xs font-semibold bg-white min-w-[220px]"
                                >
                                  <option value="">-- Skip / Do Not Map --</option>
                                  {staffList.map((s) => (
                                    <option key={s.id} value={s.id}>
                                      {s.fullName} ({s.employeeCode || s.department})
                                    </option>
                                  ))}
                                </select>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="pt-3 border-t border-slate-100 flex justify-end gap-2">
              <button
                onClick={() => setShowImportModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-bold text-slate-700"
              >
                Close
              </button>
              <button
                onClick={handleApplyImport}
                disabled={applyingImport || !activeSheet || selectedBlockIds.length === 0}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {applyingImport ? 'Applying Roster...' : 'Apply Roster to System'}
              </button>
            </div>
          </div>
        </div>
      )}
    </AttendanceShell>
  );
}
