'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Card, CardBody, CardHeader, CardTitle } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { useAuthStore } from '@/lib/store';
import { ROLE_LABELS } from '@/lib/constants';
import { cn } from '@/lib/utils';
import {
  HELP_SECTIONS,
  MANUAL_CHANGELOG,
  MANUAL_VERSION,
  type HelpSectionItem,
} from '@/lib/adminHelpData';
import {
  AlertTriangle,
  Archive,
  ArrowRight,
  Bell,
  BookOpen,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Fingerprint,
  Info,
  Key,
  Play,
  Printer,
  RefreshCw,
  Satellite,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';

interface LiveContextData {
  syncedAt: string;
  fuel: {
    petrolPricePerLiter: number;
    conveyanceRatePerKm: number;
  };
  validation: {
    maxRouteVariancePercent: number;
    criticalVariancePercent: number;
    maxDailyKm: number;
  };
  delegation: {
    supervisorLimit: number;
    managerLimit: number;
  };
  attendancePolicy: {
    shiftStart: string;
    shiftEnd: string;
    graceMinutes: number;
    minFullDayHours: number;
    minHalfDayHours: number;
    overtimeAfterHours: number;
  };
  storage: {
    configuredNodes: number;
    storageThresholdMb: number;
    dbRowThreshold: number;
    autoBackupEnabled: boolean;
    autoBackupThresholdPct: number;
  };
}

function SectionVisualPreview({
  type,
  live,
}: {
  type: HelpSectionItem['visualType'];
  live: LiveContextData | null;
}) {
  const variancePct = live?.validation?.maxRouteVariancePercent ?? 18;
  const maxKm = live?.validation?.maxDailyKm ?? 350;
  const supLimit = live?.delegation?.supervisorLimit ?? 1000;
  const mgrLimit = live?.delegation?.managerLimit ?? 2500;
  const petrol = live?.fuel?.petrolPricePerLiter ?? 106;
  const convRate = live?.fuel?.conveyanceRatePerKm ?? 3.5;
  const shiftStart = live?.attendancePolicy?.shiftStart ?? '09:00';
  const shiftEnd = live?.attendancePolicy?.shiftEnd ?? '18:00';
  const grace = live?.attendancePolicy?.graceMinutes ?? 15;
  const autoPct = live?.storage?.autoBackupThresholdPct ?? 80;
  const nodesCount = live?.storage?.configuredNodes ?? 2;

  switch (type) {
    case 'navigation':
      return (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-2">
          <div className="bg-white border border-slate-200 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-slate-800">
              <span className="px-2 py-0.5 bg-slate-100 rounded border">① ≡ Menu</span>
              <span className="text-slate-500 font-medium hidden sm:inline">Operations Portal</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="px-2 py-1 rounded bg-blue-50 text-blue-700 border border-blue-200 font-semibold">
                ② Live Location
              </span>
              <span className="px-2 py-1 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold">
                ③ Billing Excel
              </span>
              <span className="px-2 py-1 rounded bg-rose-50 text-rose-700 border border-rose-200 font-semibold inline-flex items-center gap-1">
                <Bell className="h-3 w-3" /> ④ Alerts
              </span>
            </div>
          </div>
          <div className="bg-amber-50 border border-amber-300 rounded-lg px-3 py-2 flex items-center justify-between text-amber-950 font-semibold">
            <span className="inline-flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
              ⑤ Capacity Alert Strip (Appears automatically at {autoPct}%+ storage)
            </span>
            <span className="px-2 py-0.5 rounded bg-amber-600 text-white text-[10px]">Download .zip</span>
          </div>
        </div>
      );

    case 'live_map':
      return (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-2.5">
          <div className="flex flex-wrap gap-1.5 bg-white p-2 rounded-lg border border-slate-200">
            <span className="px-2 py-1 rounded bg-slate-100 font-semibold">① Team Filter</span>
            <span className="px-2 py-1 rounded bg-slate-100 font-semibold">② Agent Dropdown</span>
            <span className="px-2 py-1 rounded bg-slate-100 font-semibold">③ Date Picker</span>
            <span className="px-2 py-1 rounded bg-emerald-100 text-emerald-800 font-bold">● LIVE 15s</span>
            <span className="px-2 py-1 rounded bg-blue-100 text-blue-800 font-bold">Full Screen</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div className="sm:col-span-2 rounded-lg border border-blue-200 bg-gradient-to-br from-blue-50 to-emerald-50 p-3 flex flex-col justify-between min-h-[115px]">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white border font-semibold text-[11px]">
                  <Satellite className="h-3 w-3 text-blue-600" /> Map / Satellite
                </span>
                <span className="text-[11px] font-bold text-blue-800 bg-white/90 px-2 py-0.5 rounded border border-blue-200">
                  Click blue line = Total GPS KM
                </span>
              </div>
              <div className="flex items-center justify-center gap-2 my-2">
                <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white font-bold text-[10px]">START</span>
                <span className="h-1 flex-1 bg-blue-600 rounded-full" />
                <span className="px-2 py-0.5 rounded-full bg-blue-600 text-white font-bold text-[10px]">LIVE / END</span>
              </div>
              <div className="bg-white rounded border px-2 py-1 flex items-center justify-between text-[11px]">
                <span className="inline-flex items-center gap-1 font-bold text-blue-700">
                  <Play className="h-3 w-3" /> Playback Bar
                </span>
                <div className="flex gap-1 font-bold">
                  <span className="px-1.5 rounded bg-amber-500 text-white">1x</span>
                  <span className="px-1.5 rounded bg-slate-100">2x</span>
                  <span className="px-1.5 rounded bg-slate-100">5x</span>
                  <span className="px-1.5 rounded bg-slate-100">10x</span>
                </div>
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-1.5">
              <div className="font-bold text-slate-800 text-[11px]">Agent Status Colors:</div>
              <div className="flex items-center justify-between">
                <span className="px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold text-[10px]">● LIVE</span>
                <span className="text-[11px] text-slate-600">Tracking now</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold text-[10px]">BG</span>
                <span className="text-[11px] text-slate-600">App closed</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="px-1.5 py-0.5 rounded-full bg-rose-100 text-rose-800 font-bold text-[10px]">OFFLINE</span>
                <span className="text-[11px] text-slate-600">No signal</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="px-1.5 py-0.5 rounded-full bg-blue-100 text-blue-800 font-bold text-[10px]">ENDED</span>
                <span className="text-[11px] text-slate-600">Shift done</span>
              </div>
            </div>
          </div>
        </div>
      );

    case 'approvals':
      return (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-2.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5">
              <div className="font-bold text-emerald-900 flex items-center gap-1">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                ① Clean Claims Tab
              </div>
              <p className="text-[11px] text-emerald-800 mt-0.5">
                All photos present + GPS &amp; Odometer match within <strong>{variancePct}%</strong> + under{' '}
                <strong>{maxKm} KM/day</strong> → Safe for quick <strong>Batch Approve</strong>.
              </p>
            </div>
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5">
              <div className="font-bold text-amber-900 flex items-center gap-1">
                <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                ② Exceptions Tab
              </div>
              <p className="text-[11px] text-amber-800 mt-0.5">
                Missing receipt/photo, high distance variance, or negative odometer → Click row to inspect Route &amp; Photos.
              </p>
            </div>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold">
            <span className="px-2 py-1 rounded bg-blue-50 text-blue-800 border border-blue-200">
              Supervisor: Up to ₹{supLimit.toLocaleString('en-IN')}
            </span>
            <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
            <span className="px-2 py-1 rounded bg-indigo-50 text-indigo-800 border border-indigo-200">
              Manager: Up to ₹{mgrLimit.toLocaleString('en-IN')}
            </span>
            <ArrowRight className="h-3.5 w-3.5 text-slate-400" />
            <span className="px-2 py-1 rounded bg-emerald-50 text-emerald-800 border border-emerald-200">
              MD / Developer: Unlimited
            </span>
          </div>
        </div>
      );

    case 'flags':
      return (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-2">
          <div className="flex flex-wrap gap-1.5 font-bold text-[11px]">
            <span className="px-2 py-1 rounded bg-rose-100 text-rose-800">Critical (&gt;{live?.validation?.criticalVariancePercent ?? 30}% variance)</span>
            <span className="px-2 py-1 rounded bg-amber-100 text-amber-800">High (&gt;{variancePct}% variance / &gt;{maxKm} KM)</span>
            <span className="px-2 py-1 rounded bg-slate-200 text-slate-800">Missing Receipt / OCR Mismatch</span>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg px-3 py-2 text-[11px] text-slate-700">
            Open any flag card → Compare <strong>GPS Map Route</strong> vs <strong>Odometer Photo</strong> → Choose{' '}
            <strong className="text-emerald-700">Approve</strong>,{' '}
            <strong className="text-amber-700">Return</strong>, or{' '}
            <strong className="text-rose-700">Reject</strong> with remarks.
          </div>
        </div>
      );

    case 'executive_dashboard':
      return (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
            <div className="bg-white border rounded-lg p-2">
              <div className="text-[10px] text-slate-500 font-semibold">Pending Claims</div>
              <div className="font-extrabold text-slate-900 text-sm">Count &amp; ₹</div>
            </div>
            <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-2">
              <div className="text-[10px] text-emerald-700 font-semibold">Clean Claims</div>
              <div className="font-extrabold text-emerald-900 text-sm">Auto-Verified</div>
            </div>
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-2">
              <div className="text-[10px] text-amber-700 font-semibold">Flagged Claims</div>
              <div className="font-extrabold text-amber-900 text-sm">Needs Review</div>
            </div>
            <div className="bg-blue-50 border border-blue-200 rounded-lg p-2">
              <div className="text-[10px] text-blue-700 font-semibold">One-Click Export</div>
              <div className="font-extrabold text-blue-900 text-sm">PDF &amp; Excel</div>
            </div>
          </div>
        </div>
      );

    case 'attendance':
      return (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-2.5">
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 text-[11px] font-semibold">
            {[
              ['Overview', '/attendance'],
              ['Live Board', '/attendance/live'],
              ['Daily Range', '/attendance/daily'],
              ['Shifts & Roster', '/attendance/shifts'],
              ['Biometric Sync', '/attendance/biometric'],
              ['Field Shifts', '/attendance/field'],
              ['Monthly Grid', '/attendance/monthly'],
              ['Leaves/Holiday', '/attendance/leaves'],
              ['Corrections', '/attendance/corrections'],
              ['Excel/PDF Reports', '/attendance/reports'],
            ].map(([name, href]) => (
              <Link
                key={href}
                href={href}
                className="px-2 py-1.5 rounded bg-white border border-slate-200 hover:border-blue-400 hover:text-blue-700 text-center truncate"
              >
                {name}
              </Link>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div className="bg-white border border-slate-200 rounded-lg p-2 text-[11px]">
              <div className="font-bold text-indigo-800 flex items-center gap-1">
                <Fingerprint className="h-3.5 w-3.5" /> Office Biometric (3 Ways)
              </div>
              <p className="text-slate-600 mt-0.5">
                ① Cloud ADMS URL • ② PC LAN Python Bridge • ③ Upload <code>.csv / .dat / .xlsx</code>
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-2 text-[11px]">
              <div className="font-bold text-blue-800 flex items-center gap-1">
                <Clock className="h-3.5 w-3.5" /> Current Shift Policy
              </div>
              <p className="text-slate-600 mt-0.5">
                {shiftStart}–{shiftEnd} • Grace: <strong>{grace}m</strong> • Full Day:{' '}
                <strong>{live?.attendancePolicy?.minFullDayHours ?? 8}h</strong>
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-2 text-[11px]">
              <div className="font-bold text-slate-800 mb-1">Calendar Color Codes:</div>
              <div className="flex flex-wrap gap-1 text-[10px] font-bold">
                <span className="px-1.5 rounded bg-emerald-100 text-emerald-800">P Present</span>
                <span className="px-1.5 rounded bg-amber-100 text-amber-800">LT Late</span>
                <span className="px-1.5 rounded bg-indigo-100 text-indigo-800">OD Field</span>
                <span className="px-1.5 rounded bg-rose-100 text-rose-800">A Absent</span>
                <span className="px-1.5 rounded bg-sky-100 text-sky-800">L Leave</span>
                <span className="px-1.5 rounded bg-purple-100 text-purple-800">H Holiday</span>
                <span className="px-1.5 rounded bg-orange-100 text-orange-800">INC Incomplete</span>
              </div>
            </div>
          </div>
        </div>
      );

    case 'billing_export':
      return (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div className="bg-white border rounded-lg p-2">
              <div className="font-bold text-slate-800">① Who</div>
              <div className="text-[11px] text-slate-600">Selected Agent OR All Agents</div>
            </div>
            <div className="bg-white border rounded-lg p-2">
              <div className="font-bold text-slate-800">② Period</div>
              <div className="text-[11px] text-slate-600">Whole Month OR Custom From–To Dates</div>
            </div>
            <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-2">
              <div className="font-bold text-emerald-900">③ Instant Excel (.xlsx)</div>
              <div className="text-[11px] text-emerald-800">e.g. All_Agents_Dec_2026.xlsx</div>
            </div>
          </div>
        </div>
      );

    case 'fuel_settings':
      return (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <div className="bg-white border rounded-lg px-3 py-2">
              <div className="text-[10px] text-slate-500 font-semibold">Live Petrol Rate</div>
              <div className="text-sm font-extrabold text-slate-900">₹{petrol} / Liter</div>
            </div>
            <div className="bg-white border rounded-lg px-3 py-2">
              <div className="text-[10px] text-slate-500 font-semibold">Live Conveyance Rate</div>
              <div className="text-sm font-extrabold text-blue-700">₹{convRate} / KM</div>
            </div>
          </div>
          <div className="text-[11px] text-slate-600">
            Test impact in the <strong>Live Calculator</strong> before clicking Save (automatically synced here!).
          </div>
        </div>
      );

    case 'users':
      return (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-2">
          <div className="bg-white border rounded-lg p-2.5 flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-slate-800 inline-flex items-center gap-1">
              <Users className="h-3.5 w-3.5 text-blue-600" /> + Add New Agent / Staff
            </span>
            <div className="flex flex-wrap gap-1.5 text-[11px]">
              <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-800 font-semibold">2 Wheeler / 4 Wheeler</span>
              <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 font-semibold">Assign 1 or Multiple Team Leaders</span>
              <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold inline-flex items-center gap-1">
                <Key className="h-3 w-3" /> Reset Password = password123
              </span>
            </div>
          </div>
        </div>
      );

    case 'storage_backup':
      return (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-2.5">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
            <div className="bg-white border border-emerald-200 rounded-lg p-2">
              <div className="font-bold text-emerald-800">Active Nodes: {nodesCount} Online</div>
              <div className="text-slate-600">Auto-switches at {live?.storage?.storageThresholdMb ?? 850} MB / node</div>
            </div>
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-2">
              <div className="font-bold text-amber-900">Auto-Backup Watchdog ({autoPct}%)</div>
              <div className="text-amber-800">Saves cloud copy + alerts Admin + auto-downloads .zip</div>
            </div>
            <div className="bg-indigo-50 border border-indigo-200 rounded-lg p-2">
              <div className="font-bold text-indigo-900">3 Portable Tabs</div>
              <div className="text-indigo-800">① Backup &amp; Purge • ② View Offline • ③ Restore DB</div>
            </div>
          </div>
          <div className="bg-white border rounded-lg px-3 py-2 flex flex-wrap items-center gap-2 text-[11px] font-semibold">
            <span className="inline-flex items-center gap-1 text-indigo-700">
              <Download className="h-3.5 w-3.5" /> Step 1: Download .zip
            </span>
            <ArrowRight className="h-3 w-3 text-slate-400" />
            <span className="inline-flex items-center gap-1 text-rose-700">
              <Trash2 className="h-3.5 w-3.5" /> Step 2: Type DELETE to free space
            </span>
            <ArrowRight className="h-3 w-3 text-slate-400" />
            <span className="inline-flex items-center gap-1 text-emerald-700">
              <Archive className="h-3.5 w-3.5" /> Anytime: View Offline (0 DB space) or Restore
            </span>
          </div>
        </div>
      );

    case 'profile':
      return (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-slate-700">
            View Employee Code, Role Badge &amp; Department • Update your Password (min 8 characters)
          </span>
          <span className="px-2 py-1 rounded bg-white border font-semibold text-slate-800">My Profile</span>
        </div>
      );
  }
}

export default function AdminHelpManualPage() {
  const { user } = useAuthStore();
  const [live, setLive] = useState<LiveContextData | null>(null);
  const [loadingLive, setLoadingLive] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('ALL');

  const fetchLiveContext = useCallback(async () => {
    setLoadingLive(true);
    try {
      const res = await fetch('/api/help/live-context', { cache: 'no-store' });
      if (res.ok) {
        setLive(await res.json());
      }
    } catch (_) {
    } finally {
      setLoadingLive(false);
    }
  }, []);

  useEffect(() => {
    fetchLiveContext();
  }, [fetchLiveContext]);

  const filteredSections = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return HELP_SECTIONS.filter((s) => {
      if (roleFilter !== 'ALL' && !s.roles.includes(roleFilter as any)) return false;
      if (!q) return true;
      const haystack = `${s.title} ${s.shortDesc} ${s.whatItIsFor} ${s.keywords.join(' ')} ${s.steps
        .map((st) => `${st.title} ${st.detail}`)
        .join(' ')}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [searchQuery, roleFilter]);

  return (
    <div className="space-y-6 pb-16 max-w-6xl mx-auto">
      {/* Hero Banner */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-blue-900 text-white rounded-2xl p-6 shadow-md print:bg-white print:text-black print:border">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider bg-white/10 px-3 py-1 rounded-full text-blue-200 print:text-blue-800 print:bg-blue-50">
              <BookOpen className="h-3.5 w-3.5" />
              Visual Training &amp; Operations Manual • Updated {MANUAL_VERSION}
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
              Fuel Autopilot — How to Use Every Admin Section
            </h1>
            <p className="text-sm text-blue-100 max-w-2xl print:text-slate-600">
              Plain-English visual guide for Admins, Team Leaders, Managers, and Accounts. Live rates, approval limits, shift rules, and storage limits below update automatically whenever system settings change.
            </p>
          </div>

          <div className="flex flex-wrap gap-2 print:hidden shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={fetchLiveContext}
              disabled={loadingLive}
              className="bg-white/10 border-white/25 text-white hover:bg-white/20 text-xs font-bold"
            >
              <RefreshCw className={cn('h-3.5 w-3.5 mr-1.5', loadingLive && 'animate-spin')} />
              Sync Live Rules
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() => window.print()}
              className="bg-white text-slate-900 hover:bg-blue-50 text-xs font-bold"
            >
              <Printer className="h-3.5 w-3.5 mr-1.5" />
              Print / Save PDF
            </Button>
          </div>
        </div>

        {/* Live System Rules Auto-Sync Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mt-5 pt-4 border-t border-white/15 text-xs">
          <div className="bg-white/10 rounded-xl p-3 print:border">
            <div className="text-blue-200 text-[11px] font-semibold print:text-slate-500">Live Fuel &amp; KM Rates</div>
            <div className="font-extrabold text-sm mt-0.5">
              ₹{live?.fuel?.petrolPricePerLiter ?? 106}/L • ₹{live?.fuel?.conveyanceRatePerKm ?? 3.5}/km
            </div>
          </div>
          <div className="bg-white/10 rounded-xl p-3 print:border">
            <div className="text-blue-200 text-[11px] font-semibold print:text-slate-500">Approval Limits</div>
            <div className="font-extrabold text-sm mt-0.5">
              TL ₹{live?.delegation?.supervisorLimit ?? 1000} • Mgr ₹{live?.delegation?.managerLimit ?? 2500}
            </div>
          </div>
          <div className="bg-white/10 rounded-xl p-3 print:border">
            <div className="text-blue-200 text-[11px] font-semibold print:text-slate-500">Default Shift &amp; Grace</div>
            <div className="font-extrabold text-sm mt-0.5">
              {live?.attendancePolicy?.shiftStart ?? '09:00'}–{live?.attendancePolicy?.shiftEnd ?? '18:00'} ({live?.attendancePolicy?.graceMinutes ?? 15}m)
            </div>
          </div>
          <div className="bg-white/10 rounded-xl p-3 print:border">
            <div className="text-blue-200 text-[11px] font-semibold print:text-slate-500">Storage &amp; Auto-Backup</div>
            <div className="font-extrabold text-sm mt-0.5">
              {live?.storage?.configuredNodes ?? 2} Nodes • Trigger @ {live?.storage?.autoBackupThresholdPct ?? 80}%
            </div>
          </div>
        </div>
      </div>

      {/* Search & Role Filter */}
      <Card className="print:hidden">
        <CardBody className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1">
            <Search className="h-4 w-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search anything (e.g. biometric, backup, excel, 10x playback, reset password)..."
              className="w-full h-10 pl-9 pr-4 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
          </div>
          <div className="flex flex-wrap gap-1.5 text-xs font-bold">
            {[
              { id: 'ALL', label: 'All Sections' },
              { id: 'team_leader', label: 'Team Leader' },
              { id: 'manager', label: 'Manager' },
              { id: 'accounts', label: 'Accounts' },
              { id: 'developer', label: 'Full Admin (Dev/MD)' },
            ].map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setRoleFilter(pill.id)}
                className={cn(
                  'px-3 py-2 rounded-lg border transition-colors',
                  roleFilter === pill.id
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
                )}
              >
                {pill.label}
              </button>
            ))}
            {user?.role && roleFilter !== user.role && user.role !== 'field_agent' && (
              <button
                type="button"
                onClick={() => setRoleFilter(user.role)}
                className="px-3 py-2 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
              >
                My Role ({ROLE_LABELS[user.role] || user.role})
              </button>
            )}
          </div>
        </CardBody>
      </Card>

      {/* Quick Jump Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 print:hidden">
        {filteredSections.map((sec) => (
          <a
            key={sec.id}
            href={`#${sec.id}`}
            className="bg-white border border-gray-200 hover:border-indigo-400 hover:shadow-sm rounded-xl p-3 transition-all flex flex-col justify-between"
          >
            <div className="text-[11px] font-extrabold text-indigo-600">SECTION {sec.number}</div>
            <div className="text-xs font-bold text-gray-900 mt-1 line-clamp-2">{sec.title}</div>
          </a>
        ))}
      </div>

      {/* Latest Updates Log ("What's New") */}
      <Card className="border-l-4 border-l-emerald-500">
        <CardHeader className="border-b border-gray-100 flex flex-row items-center justify-between">
          <CardTitle className="text-base font-bold flex items-center gap-2 text-gray-900">
            <Sparkles className="h-4 w-4 text-emerald-600" />
            Latest Portal Updates (What Changed Recently)
          </CardTitle>
          <Badge variant="approved">Auto-Updated Manual</Badge>
        </CardHeader>
        <CardBody className="divide-y divide-gray-100">
          {MANUAL_CHANGELOG.map((item) => (
            <div key={item.title} className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <div className="text-xs font-bold text-gray-900">
                  <span className="inline-block px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 mr-2">
                    {item.date}
                  </span>
                  {item.title}
                </div>
                <p className="text-xs text-gray-600 mt-1">{item.summary}</p>
              </div>
              <Link
                href={item.sectionHref}
                className="text-xs font-bold text-indigo-700 hover:underline inline-flex items-center gap-1 shrink-0 print:hidden"
              >
                Open Feature <ExternalLink className="h-3 w-3" />
              </Link>
            </div>
          ))}
        </CardBody>
      </Card>

      {/* Detailed Visual Section Guides */}
      <div className="space-y-5">
        {filteredSections.length === 0 ? (
          <Card>
            <CardBody className="text-center py-10 text-sm text-gray-500">
              No help sections matched &ldquo;{searchQuery}&rdquo;. Try clearing the search box.
            </CardBody>
          </Card>
        ) : (
          filteredSections.map((sec) => (
            <Card key={sec.id} id={sec.id} className="scroll-mt-20 border-t-4 border-t-indigo-600">
              <CardHeader className="border-b border-gray-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 text-[11px] font-extrabold">
                      SECTION {sec.number}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[11px] font-semibold">
                      Access: {sec.roleLabel}
                    </span>
                  </div>
                  <CardTitle className="text-lg font-extrabold text-gray-900 mt-1.5">
                    {sec.title}
                  </CardTitle>
                  <p className="text-xs text-gray-600 mt-0.5">{sec.shortDesc}</p>
                </div>

                {(!user?.role || sec.roles.includes(user.role as any)) && (
                  <Link
                    href={sec.href}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shrink-0 print:hidden"
                  >
                    Open Page <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                )}
              </CardHeader>

              <CardBody className="space-y-4 pt-4">
                {/* Plain English Explanation */}
                <div className="bg-blue-50/70 border border-blue-200 rounded-xl px-4 py-3 text-xs text-blue-950">
                  <strong className="text-blue-900">What this page is for: </strong>
                  {sec.whatItIsFor}
                </div>

                {/* Interactive Visual Screen Map */}
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-gray-500 mb-1.5">
                    Visual Screen Guide
                  </div>
                  <SectionVisualPreview type={sec.visualType} live={live} />
                </div>

                {/* Step-by-Step Instructions */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {sec.steps.map((step, idx) => (
                    <div key={step.title} className="border border-gray-200 rounded-xl p-3 bg-white">
                      <div className="flex items-center gap-2 font-bold text-xs text-gray-900">
                        <span className="h-5 w-5 rounded-full bg-indigo-600 text-white flex items-center justify-center text-[11px] font-extrabold shrink-0">
                          {idx + 1}
                        </span>
                        {step.title}
                      </div>
                      <p className="text-xs text-gray-600 mt-1.5 leading-relaxed">{step.detail}</p>
                    </div>
                  ))}
                </div>

                {/* Good to Know */}
                {sec.goodToKnow.length > 0 && (
                  <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3 space-y-1">
                    <div className="text-xs font-bold text-emerald-900 flex items-center gap-1.5">
                      <Info className="h-3.5 w-3.5 text-emerald-600" />
                      Good to Know / Quick Tips
                    </div>
                    <ul className="list-disc pl-5 text-xs text-emerald-900 space-y-0.5">
                      {sec.goodToKnow.map((tip) => (
                        <li key={tip}>{tip}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </CardBody>
            </Card>
          ))
        )}
      </div>

      {/* Daily / Weekly / Monthly Routine Cheat Sheet */}
      <Card className="border-t-4 border-t-slate-800">
        <CardHeader className="border-b border-gray-100">
          <CardTitle className="text-base font-bold flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-emerald-600" />
            Daily, Weekly &amp; Monthly Admin Checklist
          </CardTitle>
        </CardHeader>
        <CardBody className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-gray-50 text-gray-700 font-bold border-b">
              <tr>
                <th className="px-4 py-2.5">When</th>
                <th className="px-4 py-2.5">Where to Go</th>
                <th className="px-4 py-2.5">Simple Action Checklist</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              <tr>
                <td className="px-4 py-3 font-bold text-emerald-800">Every Morning (9:30 AM)</td>
                <td className="px-4 py-3 font-semibold">Live Location + Attendance Live</td>
                <td className="px-4 py-3 text-gray-700">
                  Check which field agents are <strong>LIVE</strong>, verify office biometric punches arrived, and inspect any red Bell alerts.
                </td>
              </tr>
              <tr>
                <td className="px-4 py-3 font-bold text-blue-800">Daily / Evening</td>
                <td className="px-4 py-3 font-semibold">Pending Approvals + Flag Review</td>
                <td className="px-4 py-3 text-gray-700">
                  Batch-approve <strong>Clean</strong> trips; open <strong>Exceptions</strong> to check odometer photos vs GPS map before approving or returning.
                </td>
              </tr>
              <tr>
                <td className="px-4 py-3 font-bold text-amber-800">Every Week</td>
                <td className="px-4 py-3 font-semibold">Attendance → Shifts &amp; Leaves</td>
                <td className="px-4 py-3 text-gray-700">
                  Set upcoming rotating shifts (or upload Excel roster) and approve/reject pending staff leave requests.
                </td>
              </tr>
              <tr>
                <td className="px-4 py-3 font-bold text-indigo-800">End of Month</td>
                <td className="px-4 py-3 font-semibold">Billing Export + Attendance Reports + Storage Backup</td>
                <td className="px-4 py-3 text-gray-700">
                  Download monthly Billing <code>.xlsx</code> and Attendance Excel/PDF; save a full portable <code>.zip</code> backup and clear old data if storage passes 80%.
                </td>
              </tr>
            </tbody>
          </table>
        </CardBody>
      </Card>
    </div>
  );
}
