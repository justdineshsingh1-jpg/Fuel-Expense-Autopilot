'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { Card, CardHeader, CardTitle, CardBody } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import {
  FileSpreadsheet,
  Download,
  Calendar,
  UserCheck,
  Users,
  CheckCircle2,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { buildBillingFilename } from '@/lib/billingFilename';
import { formatCurrency, cn } from '@/lib/utils';

interface AgentOption {
  id: string;
  full_name: string;
  employee_code: string;
  role: string;
  department?: string;
}

interface PreviewRow {
  userId: string;
  employeeCode: string;
  employeeName: string;
  department: string;
  vehicleDetails: string;
  shiftsCount: number;
  odoKm: number;
  appKm: number;
  fuelAmount: number;
  miscAmount: number;
  mobileRecharge: number;
  totalPayable: number;
  estLiters: number;
  odoMileage: number;
}

function getTodayIso(): string {
  const now = new Date();
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  return ist.toISOString().substring(0, 10);
}

function getCurrentMonthIso(): string {
  return getTodayIso().substring(0, 7);
}

function getMonthFirstLast(ym: string): { first: string; last: string } {
  const [y, m] = ym.split('-').map((n) => parseInt(n, 10));
  const lastDay = new Date(y, m, 0).getDate();
  return {
    first: `${ym}-01`,
    last: `${ym}-${String(lastDay).padStart(2, '0')}`,
  };
}

export default function BillingDataDownloadPage() {
  const defaultMonth = getCurrentMonthIso();
  const defaultBounds = getMonthFirstLast(defaultMonth);

  const [agents, setAgents] = useState<AgentOption[]>([]);
  const [loadingAgents, setLoadingAgents] = useState(true);

  const [scope, setScope] = useState<'agent' | 'all'>('agent');
  const [selectedUserId, setSelectedUserId] = useState<string>('');
  const [mode, setMode] = useState<'month' | 'range'>('month');
  const [selectedMonth, setSelectedMonth] = useState<string>(defaultMonth);
  const [fromDate, setFromDate] = useState<string>(defaultBounds.first);
  const [toDate, setToDate] = useState<string>(getTodayIso());
  const [includeMobile, setIncludeMobile] = useState<boolean>(true);

  const [previewRows, setPreviewRows] = useState<PreviewRow[]>([]);
  const [previewMeta, setPreviewMeta] = useState<{ totalRecords: number; fuelPrice: number }>({
    totalRecords: 0,
    fuelPrice: 106,
  });
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);

  // Sync From/To dates whenever Month changes in Whole Month mode
  const handleMonthChange = (ym: string) => {
    setSelectedMonth(ym);
    if (ym && ym.length === 7) {
      const b = getMonthFirstLast(ym);
      setFromDate(b.first);
      setToDate(b.last);
    }
  };

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        setLoadingAgents(true);
        const res = await fetch('/api/users');
        if (!res.ok) throw new Error('Failed to load agents');
        const list = await res.json();
        if (!active || !Array.isArray(list)) return;

        // Prioritize field_agents first, then others sorted alphabetically
        const sorted = [...list].sort((a, b) => {
          const aIsField = a.role === 'field_agent' ? 0 : 1;
          const bIsField = b.role === 'field_agent' ? 0 : 1;
          if (aIsField !== bIsField) return aIsField - bIsField;
          return (a.full_name || '').localeCompare(b.full_name || '');
        });

        setAgents(sorted);
        const firstField = sorted.find((u) => u.role === 'field_agent') || sorted[0];
        if (firstField?.id) {
          setSelectedUserId(firstField.id);
        }
      } catch (e: any) {
        toast.error(e.message || 'Could not load agents list');
      } finally {
        if (active) setLoadingAgents(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const selectedAgent = useMemo(
    () => agents.find((a) => a.id === selectedUserId) || null,
    [agents, selectedUserId]
  );

  const expectedFilename = useMemo(() => {
    return buildBillingFilename({
      scope,
      mode,
      agentName: selectedAgent?.full_name || 'Field_Agent',
      month: selectedMonth,
      fromDate,
      toDate,
    });
  }, [scope, mode, selectedAgent, selectedMonth, fromDate, toDate]);

  const loadPreview = useCallback(async () => {
    if (scope === 'agent' && !selectedUserId) return;
    if (mode === 'range' && fromDate > toDate) return;

    setLoadingPreview(true);
    try {
      const qs = new URLSearchParams({
        scope,
        mode,
        month: selectedMonth,
        fromDate,
        toDate,
        includeMobile: includeMobile ? '1' : '0',
        preview: '1',
      });
      if (scope === 'agent' && selectedUserId) {
        qs.set('userId', selectedUserId);
      }
      const res = await fetch(`/api/reports/billing-excel?${qs.toString()}`);
      if (!res.ok) return;
      const json = await res.json();
      setPreviewRows(Array.isArray(json.summary) ? json.summary : []);
      setPreviewMeta({
        totalRecords: json.totalRecords || 0,
        fuelPrice: json.fuelPrice || 106,
      });
    } catch (_) {
    } finally {
      setLoadingPreview(false);
    }
  }, [scope, selectedUserId, mode, selectedMonth, fromDate, toDate, includeMobile]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadPreview();
    }, 180);
    return () => clearTimeout(timer);
  }, [loadPreview]);

  const triggerExcelDownload = async (opts: {
    dlKey: string;
    dlScope: 'agent' | 'all';
    dlMode: 'month' | 'range';
    dlUserId?: string;
    dlAgentName?: string;
    dlIncludeMobile?: boolean;
  }) => {
    if (opts.dlScope === 'agent' && !opts.dlUserId) {
      toast.error('Please select an Agent Name first.');
      return;
    }
    if (opts.dlMode === 'range' && fromDate > toDate) {
      toast.error('From Date cannot be after To Date.');
      return;
    }

    const mobFlag = opts.dlIncludeMobile !== undefined ? opts.dlIncludeMobile : includeMobile;
    const qs = new URLSearchParams({
      scope: opts.dlScope,
      mode: opts.dlMode,
      month: selectedMonth,
      fromDate,
      toDate,
      includeMobile: mobFlag ? '1' : '0',
    });
    if (opts.dlScope === 'agent' && opts.dlUserId) {
      qs.set('userId', opts.dlUserId);
    }

    const fallbackFilename = buildBillingFilename({
      scope: opts.dlScope,
      mode: opts.dlMode,
      agentName: opts.dlAgentName || 'Field_Agent',
      month: selectedMonth,
      fromDate,
      toDate,
    });

    setDownloadingKey(opts.dlKey);
    try {
      const res = await fetch(`/api/reports/billing-excel?${qs.toString()}`);
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to generate Excel workbook');
      }

      const headerFilename = res.headers.get('X-Suggested-Filename');
      const finalFilename = headerFilename || fallbackFilename;
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = finalFilename;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
      toast.success(`Downloaded ${finalFilename}`);
    } catch (e: any) {
      toast.error(e.message || 'Excel download failed');
    } finally {
      setDownloadingKey(null);
    }
  };

  const totals = useMemo(() => {
    return previewRows.reduce(
      (acc, r) => {
        acc.shifts += r.shiftsCount;
        acc.odoKm += r.odoKm;
        acc.appKm += r.appKm;
        acc.fuel += r.fuelAmount;
        acc.misc += r.miscAmount;
        acc.mobile += r.mobileRecharge;
        acc.payable += r.totalPayable;
        return acc;
      },
      { shifts: 0, odoKm: 0, appKm: 0, fuel: 0, misc: 0, mobile: 0, payable: 0 }
    );
  }, [previewRows]);

  return (
    <div className="space-y-6 pb-16">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-white p-6 rounded-xl border border-gray-200 shadow-sm">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-gray-900">Billing Data Download Center</h2>
          <p className="text-gray-500 text-sm mt-1">
            Fast, formatted Excel (.xlsx) export for Local Conveyance Expenses Sheet &amp; Vehicle Log Book.
          </p>
        </div>
        <div className="flex items-center gap-2 bg-emerald-50 border border-emerald-200 px-3 py-1.5 rounded-lg text-xs font-semibold text-emerald-800">
          <CheckCircle2 className="h-4 w-4 text-emerald-600" />
          <span>Benchmark Rate: ₹{previewMeta.fuelPrice}/L</span>
        </div>
      </div>

      {/* Filters Card */}
      <Card className="shadow-sm border border-gray-200">
        <CardHeader className="border-b border-gray-100 pb-4">
          <CardTitle className="text-base font-bold text-gray-900 flex items-center gap-2">
            <FileSpreadsheet className="h-5 w-5 text-emerald-600" />
            Export Filters &amp; Period Selection
          </CardTitle>
        </CardHeader>
        <CardBody className="space-y-6 pt-5">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* 1. Download Type */}
            <div>
              <label className="block text-xs font-semibold text-gray-600 uppercase tracking-wider mb-1.5">
                Download Type
              </label>
              <div className="grid grid-cols-2 rounded-lg border border-gray-200 p-1 bg-gray-50">
                <button
                  type="button"
                  onClick={() => setScope('agent')}
                  className={cn(
                    'flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded-md transition-all',
                    scope === 'agent'
                      ? 'bg-white text-blue-700 shadow-sm border border-gray-200'
                      : 'text-gray-600 hover:text-gray-900'
                  )}
                >
                  <UserCheck className="h-3.5 w-3.5" />
                  Selected Agent
                </button>
                <button
                  type="button"
                  onClick={() => setScope('all')}
                  className={cn(
                    'flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded-md transition-all',
                    scope === 'all'
                      ? 'bg-white text-blue-700 shadow-sm border border-gray-200'
                      : 'text-gray-600 hover:text-gray-900'
                  )}
                >
                  <Users className="h-3.5 w-3.5" />
                  All Agents
                </button>
              </div>
            </div>

            {/* 2. Agent Name Dropdown */}
            <div>
              <label className="block text-xs font-semibold text-gray-600 uppercase tracking-wider mb-1.5">
                Agent Name
              </label>
              <select
                value={scope === 'all' ? 'ALL' : selectedUserId}
                disabled={scope === 'all' || loadingAgents}
                onChange={(e) => setSelectedUserId(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-gray-300 bg-white text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100 disabled:text-gray-500"
              >
                {scope === 'all' ? (
                  <option value="ALL">All Field Agents ({agents.length})</option>
                ) : loadingAgents ? (
                  <option value="">Loading agents...</option>
                ) : (
                  agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.full_name} {a.employee_code ? `(${a.employee_code})` : ''}
                    </option>
                  ))
                )}
              </select>
            </div>

            {/* 3. Period Mode */}
            <div>
              <label className="block text-xs font-semibold text-gray-600 uppercase tracking-wider mb-1.5">
                Period Selection
              </label>
              <div className="grid grid-cols-2 rounded-lg border border-gray-200 p-1 bg-gray-50">
                <button
                  type="button"
                  onClick={() => {
                    setMode('month');
                    setIncludeMobile(true);
                  }}
                  className={cn(
                    'flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded-md transition-all',
                    mode === 'month'
                      ? 'bg-white text-blue-700 shadow-sm border border-gray-200'
                      : 'text-gray-600 hover:text-gray-900'
                  )}
                >
                  <Calendar className="h-3.5 w-3.5" />
                  Whole Month
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('range');
                    setIncludeMobile(false);
                  }}
                  className={cn(
                    'flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded-md transition-all',
                    mode === 'range'
                      ? 'bg-white text-blue-700 shadow-sm border border-gray-200'
                      : 'text-gray-600 hover:text-gray-900'
                  )}
                >
                  <Calendar className="h-3.5 w-3.5" />
                  Date Range
                </button>
              </div>
            </div>

            {/* 4. Month Selector OR From/To Pickers */}
            {mode === 'month' ? (
              <div>
                <label className="block text-xs font-semibold text-gray-600 uppercase tracking-wider mb-1.5">
                  Select Month
                </label>
                <input
                  type="month"
                  value={selectedMonth}
                  onChange={(e) => handleMonthChange(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-gray-300 bg-white text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-gray-600 uppercase tracking-wider mb-1.5">
                    From Date
                  </label>
                  <input
                    type="date"
                    value={fromDate}
                    onChange={(e) => setFromDate(e.target.value)}
                    className="w-full h-10 px-2.5 rounded-lg border border-gray-300 bg-white text-xs text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 uppercase tracking-wider mb-1.5">
                    To Date
                  </label>
                  <input
                    type="date"
                    value={toDate}
                    onChange={(e) => setToDate(e.target.value)}
                    className="w-full h-10 px-2.5 rounded-lg border border-gray-300 bg-white text-xs text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Options Row + Filename Preview */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pt-2 border-t border-gray-100">
            <label className="inline-flex items-center gap-2 text-xs text-gray-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeMobile}
                onChange={(e) => setIncludeMobile(e.target.checked)}
                className="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
              />
              <span>Include monthly fixed Mobile Recharge allowance (₹300 per active agent)</span>
            </label>

            <div className="text-xs text-gray-500 flex items-center gap-1.5">
              <span>Output file:</span>
              <code className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 font-mono text-[11px]">
                {expectedFilename}
              </code>
            </div>
          </div>

          {/* Primary + One-Click Quick Download Buttons */}
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Button
              onClick={() =>
                triggerExcelDownload({
                  dlKey: 'primary',
                  dlScope: scope,
                  dlMode: mode,
                  dlUserId: selectedUserId,
                  dlAgentName: selectedAgent?.full_name,
                  dlIncludeMobile: includeMobile,
                })
              }
              disabled={downloadingKey !== null || (scope === 'agent' && !selectedUserId)}
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold shadow-sm"
            >
              {downloadingKey === 'primary' ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Download className="mr-2 h-4 w-4" />
              )}
              Download Filtered Excel (.xlsx)
            </Button>

            <Button
              variant="outline"
              onClick={() =>
                triggerExcelDownload({
                  dlKey: 'agent-range',
                  dlScope: 'agent',
                  dlMode: 'range',
                  dlUserId: selectedUserId,
                  dlAgentName: selectedAgent?.full_name,
                  dlIncludeMobile: false,
                })
              }
              disabled={downloadingKey !== null || !selectedUserId}
              className="text-xs border-blue-200 bg-blue-50/70 text-blue-700 hover:bg-blue-100"
            >
              {downloadingKey === 'agent-range' ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <FileSpreadsheet className="mr-1.5 h-3.5 w-3.5" />
              )}
              Selected Agent (Date Range)
            </Button>

            <Button
              variant="outline"
              onClick={() =>
                triggerExcelDownload({
                  dlKey: 'agent-month',
                  dlScope: 'agent',
                  dlMode: 'month',
                  dlUserId: selectedUserId,
                  dlAgentName: selectedAgent?.full_name,
                  dlIncludeMobile: true,
                })
              }
              disabled={downloadingKey !== null || !selectedUserId}
              className="text-xs border-blue-200 bg-blue-50/70 text-blue-700 hover:bg-blue-100"
            >
              {downloadingKey === 'agent-month' ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <FileSpreadsheet className="mr-1.5 h-3.5 w-3.5" />
              )}
              Selected Agent (Whole Month)
            </Button>

            <Button
              variant="outline"
              onClick={() =>
                triggerExcelDownload({
                  dlKey: 'all-month',
                  dlScope: 'all',
                  dlMode: 'month',
                  dlIncludeMobile: true,
                })
              }
              disabled={downloadingKey !== null}
              className="text-xs border-indigo-200 bg-indigo-50/70 text-indigo-700 hover:bg-indigo-100"
            >
              {downloadingKey === 'all-month' ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Users className="mr-1.5 h-3.5 w-3.5" />
              )}
              All Agents (Whole Month)
            </Button>
          </div>
        </CardBody>
      </Card>

      {/* Live Billing Summary Preview */}
      <Card className="shadow-sm border border-gray-200">
        <CardHeader className="flex flex-row items-center justify-between border-b border-gray-100 pb-3">
          <div>
            <CardTitle className="text-base font-bold text-gray-900">
              Live Billing Data Preview ({previewMeta.totalRecords} Shifts Matched)
            </CardTitle>
            <p className="text-xs text-gray-500 mt-0.5">
              {scope === 'agent'
                ? 'Workbook includes formatted Conveyance Expenses Sheet + Log Book.'
                : 'Workbook includes Consolidated Billing Summary + All Agents Expenses + All Agents Log Book.'}
            </p>
          </div>
          <Button variant="ghost" size="sm" onClick={loadPreview} disabled={loadingPreview}>
            <RefreshCw className={cn('h-4 w-4', loadingPreview && 'animate-spin')} />
          </Button>
        </CardHeader>

        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 border-b border-gray-200 text-xs uppercase text-gray-600">
              <tr>
                <th className="px-4 py-3 font-semibold">Emp Code</th>
                <th className="px-4 py-3 font-semibold">Agent Name</th>
                <th className="px-4 py-3 font-semibold">Vehicle Type</th>
                <th className="px-4 py-3 font-semibold text-center">Shifts</th>
                <th className="px-4 py-3 font-semibold text-right">Odometer KM</th>
                <th className="px-4 py-3 font-semibold text-right">App GPS KM</th>
                <th className="px-4 py-3 font-semibold text-right">Fuel (₹)</th>
                <th className="px-4 py-3 font-semibold text-right">Misc (₹)</th>
                <th className="px-4 py-3 font-semibold text-right">Mobile (₹)</th>
                <th className="px-4 py-3 font-semibold text-right">Total Payable</th>
                <th className="px-4 py-3 font-semibold text-center">Avg Mileage</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-200">
              {loadingPreview ? (
                <tr>
                  <td colSpan={11} className="px-4 py-10 text-center text-gray-500">
                    <Loader2 className="h-5 w-5 animate-spin inline mr-2 text-blue-600" />
                    Loading billing records...
                  </td>
                </tr>
              ) : previewRows.length === 0 ? (
                <tr>
                  <td colSpan={11} className="px-4 py-10 text-center text-gray-500">
                    No billing shifts found matching the selected filters.
                  </td>
                </tr>
              ) : (
                previewRows.map((row) => (
                  <tr key={row.userId} className="hover:bg-gray-50">
                    <td className="px-4 py-3 font-mono text-xs text-gray-600">{row.employeeCode}</td>
                    <td className="px-4 py-3 font-semibold text-gray-900">{row.employeeName}</td>
                    <td className="px-4 py-3 text-xs font-semibold text-indigo-700 whitespace-nowrap">{row.vehicleDetails}</td>
                    <td className="px-4 py-3 text-center">{row.shiftsCount}</td>
                    <td className="px-4 py-3 text-right font-medium">{row.odoKm.toLocaleString()} KM</td>
                    <td className="px-4 py-3 text-right text-gray-600">{row.appKm.toLocaleString()} KM</td>
                    <td className="px-4 py-3 text-right">{formatCurrency(row.fuelAmount)}</td>
                    <td className="px-4 py-3 text-right">{formatCurrency(row.miscAmount)}</td>
                    <td className="px-4 py-3 text-right">{formatCurrency(row.mobileRecharge)}</td>
                    <td className="px-4 py-3 text-right font-bold text-emerald-700">
                      {formatCurrency(row.totalPayable)}
                    </td>
                    <td className="px-4 py-3 text-center text-xs font-semibold text-gray-700">
                      {row.odoMileage > 0 ? `${row.odoMileage} km/L` : 'N/A'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
            {previewRows.length > 0 && !loadingPreview && (
              <tfoot className="bg-slate-100 border-t-2 border-slate-300 font-bold text-gray-900">
                <tr>
                  <td className="px-4 py-3" colSpan={3}>
                    TOTAL ({previewRows.length} {previewRows.length === 1 ? 'Agent' : 'Agents'})
                  </td>
                  <td className="px-4 py-3 text-center">{totals.shifts}</td>
                  <td className="px-4 py-3 text-right">{totals.odoKm.toLocaleString()} KM</td>
                  <td className="px-4 py-3 text-right">{totals.appKm.toLocaleString()} KM</td>
                  <td className="px-4 py-3 text-right">{formatCurrency(totals.fuel)}</td>
                  <td className="px-4 py-3 text-right">{formatCurrency(totals.misc)}</td>
                  <td className="px-4 py-3 text-right">{formatCurrency(totals.mobile)}</td>
                  <td className="px-4 py-3 text-right text-emerald-700">{formatCurrency(totals.payable)}</td>
                  <td className="px-4 py-3 text-center">—</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </Card>
    </div>
  );
}
