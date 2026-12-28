'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import toast from 'react-hot-toast';
import { Card, CardBody, CardHeader, CardTitle } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { cn, formatCurrency } from '@/lib/utils';
import { downloadFullBackupZip } from '@/lib/backupZipClient';
import {
  Activity,
  Archive,
  BellRing,
  CheckCircle2,
  Clock,
  DownloadCloud,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  FolderOpen,
  History,
  Loader2,
  Play,
  RotateCcw,
  Save,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react';

interface LoadedBackup {
  fileName: string;
  exportedAt: string;
  fromDate: string;
  toDate: string;
  users: any[];
  trips: any[];
  attendanceFiles: Record<string, any>;
  fileEntries: Array<{
    zipPath: string;
    bucket: string;
    storagePath: string;
    kind: string;
  }>;
  zipInstance: JSZip;
}

function getTodayIst(): string {
  return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

function addDaysIst(iso: string, delta: number): string {
  return new Date(new Date(`${iso}T00:00:00Z`).getTime() + delta * 86400_000).toISOString().slice(0, 10);
}

export function BackupRestoreSection({
  viewerRole,
  onMutated,
}: {
  viewerRole: string;
  onMutated: () => void;
}) {
  const todayIst = getTodayIst();
  const [activeTab, setActiveTab] = useState<'backup_purge' | 'view_offline' | 'restore_db'>('backup_purge');

  // Export & Purge state
  const [fromDate, setFromDate] = useState('2026-01-01');
  const [toDate, setToDate] = useState(addDaysIst(todayIst, -30));
  const [includeAttendance, setIncludeAttendance] = useState(true);
  const [downloadingBackup, setDownloadingBackup] = useState(false);
  const [progressText, setProgressText] = useState('');

  const [verifiedBackupRange, setVerifiedBackupRange] = useState<{
    fromDate: string;
    toDate: string;
    tripsCount: number;
    filesCount: number;
  } | null>(null);
  const [confirmSaved, setConfirmSaved] = useState(false);
  const [confirmPhrase, setConfirmPhrase] = useState('');
  const [purging, setPurging] = useState(false);

  // Auto-backup Watchdog & Capacity Forecast state
  const [watchdog, setWatchdog] = useState<any | null>(null);
  const [loadingWatchdog, setLoadingWatchdog] = useState(false);
  const [runningWatchdog, setRunningWatchdog] = useState(false);
  const [savingWatchdog, setSavingWatchdog] = useState(false);
  const [autoBackupEnabled, setAutoBackupEnabled] = useState(true);
  const [autoBackupThresholdPct, setAutoBackupThresholdPct] = useState('80');
  const [autoDownloadZipOnPortal, setAutoDownloadZipOnPortal] = useState(true);

  const loadWatchdog = useCallback(async () => {
    if (!viewerRole) return;
    setLoadingWatchdog(true);
    try {
      const qs = new URLSearchParams({ viewerRole });
      const res = await fetch(`/api/admin/auto-backup?${qs.toString()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const json = await res.json();
      setWatchdog(json);
      if (json.settings) {
        setAutoBackupEnabled(json.settings.autoBackupEnabled !== false);
        setAutoBackupThresholdPct(String(json.settings.autoBackupThresholdPct ?? 80));
        setAutoDownloadZipOnPortal(json.settings.autoDownloadZipOnPortal !== false);
      }
    } catch (_) {
    } finally {
      setLoadingWatchdog(false);
    }
  }, [viewerRole]);

  useEffect(() => {
    loadWatchdog();
  }, [loadWatchdog]);

  const handleSaveWatchdogSettings = async () => {
    setSavingWatchdog(true);
    try {
      const res = await fetch('/api/admin/failover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          autoBackupEnabled,
          autoBackupThresholdPct: Math.min(95, Math.max(50, Number(autoBackupThresholdPct) || 80)),
          autoDownloadZipOnPortal,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to save watchdog settings');
      toast.success('Auto-backup threshold settings saved!');
      loadWatchdog();
    } catch (e: any) {
      toast.error(e.message || 'Save error');
    } finally {
      setSavingWatchdog(false);
    }
  };

  const handleRunWatchdogNow = async () => {
    setRunningWatchdog(true);
    try {
      const res = await fetch('/api/admin/auto-backup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'run_now', viewerRole }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Watchdog snapshot failed');
      setWatchdog(json);
      toast.success(json.lastActionMessage || 'Cloud auto-backup snapshot saved!');
    } catch (e: any) {
      toast.error(e.message || 'Watchdog snapshot failed');
    } finally {
      setRunningWatchdog(false);
    }
  };

  // Loaded offline backup (.zip)
  const [loadedBackup, setLoadedBackup] = useState<LoadedBackup | null>(null);
  const [loadingZip, setLoadingZip] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTrip, setSelectedTrip] = useState<any | null>(null);
  const [previewAssets, setPreviewAssets] = useState<{
    startUrl?: string;
    endUrl?: string;
    fuelUrl?: string;
    miscUrl?: string;
    waypointCount: number;
  }>({ waypointCount: 0 });
  const [restoring, setRestoring] = useState(false);

  const rangeChangedSinceBackup =
    !verifiedBackupRange ||
    verifiedBackupRange.fromDate !== fromDate ||
    verifiedBackupRange.toDate !== toDate;

  const handleDownloadBackup = async () => {
    setDownloadingBackup(true);
    setProgressText('Fetching trip & file list...');
    try {
      const result = await downloadFullBackupZip({
        viewerRole,
        fromDate,
        toDate,
        includeAttendance,
        fileNamePrefix: 'FuelAutopilot_Backup',
        onProgress: setProgressText,
      });

      setVerifiedBackupRange({
        fromDate,
        toDate,
        tripsCount: result.tripsCount,
        filesCount: result.filesCount,
      });
      setConfirmSaved(false);
      setConfirmPhrase('');
      loadWatchdog();
      toast.success(
        `Backup saved (${result.tripsCount} trips, ${result.filesCount} photos/routes)!`
      );
    } catch (e: any) {
      toast.error(e.message || 'Backup failed');
    } finally {
      setDownloadingBackup(false);
      setProgressText('');
    }
  };

  const handlePurgeOldData = async () => {
    if (!verifiedBackupRange || rangeChangedSinceBackup) {
      toast.error('Please download a fresh backup for this date range first.');
      return;
    }
    if (!confirmSaved || confirmPhrase !== 'DELETE') {
      toast.error('Check the backup confirmation box and type DELETE to proceed.');
      return;
    }

    setPurging(true);
    try {
      const res = await fetch('/api/admin/backup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'purge_archived_data',
          viewerRole,
          fromDate,
          toDate,
          backupVerified: true,
          confirmPhrase: 'DELETE',
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Cleanup failed');
      toast.success(`Freed space: deleted ${json.deletedTrips} archived trips & ${json.deletedFiles} files!`);
      setVerifiedBackupRange(null);
      setConfirmSaved(false);
      setConfirmPhrase('');
      onMutated();
    } catch (e: any) {
      toast.error(e.message || 'Cleanup failed');
    } finally {
      setPurging(false);
    }
  };

  const handleLoadBackupZip = async (file: File) => {
    setLoadingZip(true);
    try {
      const zip = await JSZip.loadAsync(await file.arrayBuffer());
      const manifestRaw = await zip.file('manifest.json')?.async('string');
      const usersRaw = await zip.file('tables/users.json')?.async('string');
      const tripsRaw = await zip.file('tables/trip_logs.json')?.async('string');
      const attRaw = await zip.file('attendance_bundle.json')?.async('string');

      if (!manifestRaw || !tripsRaw) {
        throw new Error('Invalid Fuel Autopilot backup .zip file');
      }
      const manifest = JSON.parse(manifestRaw);
      const users = usersRaw ? JSON.parse(usersRaw) : [];
      const trips = JSON.parse(tripsRaw);
      const attendanceFiles = attRaw ? JSON.parse(attRaw) : {};

      setLoadedBackup({
        fileName: file.name,
        exportedAt: manifest.exportedAt || '',
        fromDate: manifest.fromDate || '',
        toDate: manifest.toDate || '',
        users,
        trips,
        attendanceFiles,
        fileEntries: manifest.fileEntries || [],
        zipInstance: zip,
      });
      setSelectedTrip(null);
      toast.success(`Loaded "${file.name}" offline (${trips.length} trips)! Zero DB space used.`);
    } catch (e: any) {
      toast.error(e.message || 'Could not read backup archive');
    } finally {
      setLoadingZip(false);
    }
  };

  const userNameMap = useMemo(() => {
    const m = new Map<string, { name: string; code: string; dept: string }>();
    for (const u of loadedBackup?.users || []) {
      m.set(u.id, {
        name: u.full_name || 'Agent',
        code: u.employee_code || '',
        dept: u.department || 'Operations',
      });
    }
    return m;
  }, [loadedBackup?.users]);

  const filteredOfflineTrips = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (loadedBackup?.trips || []).filter((t) => {
      if (!q) return true;
      const u = userNameMap.get(t.user_id);
      const hay = `${u?.name || ''} ${u?.code || ''} ${t.log_date || ''} ${t.approval_status || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [loadedBackup?.trips, searchQuery, userNameMap]);

  const openOfflineTripPreview = async (trip: any) => {
    if (!loadedBackup) return;
    setSelectedTrip(trip);

    // Revoke previous blob URLs
    [previewAssets.startUrl, previewAssets.endUrl, previewAssets.fuelUrl, previewAssets.miscUrl].forEach(
      (u) => u && URL.revokeObjectURL(u)
    );

    const loadImgUrl = async (rawUrl?: string | null) => {
      if (!rawUrl) return undefined;
      const match = String(rawUrl).match(/\/storage\/v1\/object\/(?:public|sign)\/([^/?#]+)\/([^?#]+)/i);
      if (!match) return undefined;
      const zipPath = `files/${decodeURIComponent(match[1])}/${decodeURIComponent(match[2])}`;
      const f = loadedBackup.zipInstance.file(zipPath);
      if (!f) return undefined;
      const blob = await f.async('blob');
      return URL.createObjectURL(blob);
    };

    let wpCount = 0;
    const mapFile =
      loadedBackup.zipInstance.file(`files/fuel-receipts/map_history/${trip.id}.json`) ||
      loadedBackup.zipInstance.file(`files/fuel-receipts/map_history/${trip.user_id}_${trip.log_date}.json`);
    if (mapFile) {
      try {
        const parsed = JSON.parse(await mapFile.async('string'));
        wpCount = Array.isArray(parsed?.waypoints) ? parsed.waypoints.length : 0;
      } catch (_) {}
    }

    const [startUrl, endUrl, fuelUrl, miscUrl] = await Promise.all([
      loadImgUrl(trip.start_odometer_image_url),
      loadImgUrl(trip.end_odometer_image_url),
      loadImgUrl(trip.fuel_bill_url),
      loadImgUrl(trip.misc_bill_url),
    ]);

    setPreviewAssets({ startUrl, endUrl, fuelUrl, miscUrl, waypointCount: wpCount });
  };

  const exportOfflineExcel = () => {
    if (!loadedBackup) return;
    const rows = filteredOfflineTrips.map((t) => {
      const u = userNameMap.get(t.user_id);
      return {
        Date: t.log_date,
        'Emp Code': u?.code || '',
        'Employee Name': u?.name || t.user_id,
        Department: u?.dept || '',
        'Start Reading': t.start_reading ?? '',
        'End Reading': t.end_reading ?? '',
        'Distance (KM)': t.distance_km ?? 0,
        'GPS Track (KM)': t.osrm_distance_km ?? 0,
        'Fuel (INR)': t.fuel_amount ?? 0,
        'Misc (INR)': t.misc_amount ?? 0,
        Status: t.approval_status,
      };
    });
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Archived Trips');
    XLSX.writeFile(wb, `Archived_Trips_${loadedBackup.fromDate}_to_${loadedBackup.toDate}.xlsx`);
    toast.success('Exported offline Excel report!');
  };

  const handleRestoreToDb = async () => {
    if (!loadedBackup) return;
    setRestoring(true);
    try {
      setProgressText('Restoring users & trip records...');
      const trips = loadedBackup.trips || [];
      for (let i = 0; i < trips.length; i += 100) {
        const chunk = trips.slice(i, i + 100);
        const res = await fetch('/api/admin/backup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'restore_trips_batch',
            viewerRole,
            users: i === 0 ? loadedBackup.users : [],
            trips: chunk,
          }),
        });
        if (!res.ok) throw new Error('Failed restoring trip rows');
      }

      if (Object.keys(loadedBackup.attendanceFiles || {}).length > 0) {
        setProgressText('Restoring attendance records...');
        await fetch('/api/admin/backup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'restore_attendance',
            viewerRole,
            attendanceFiles: loadedBackup.attendanceFiles,
          }),
        });
      }

      const entries = loadedBackup.fileEntries || [];
      let uploaded = 0;
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        const f = loadedBackup.zipInstance.file(entry.zipPath);
        if (!f) continue;
        const blob = await f.async('blob');
        const fd = new FormData();
        fd.append('viewerRole', viewerRole);
        fd.append('bucket', entry.bucket || 'fuel-receipts');
        fd.append('storagePath', entry.storagePath);
        fd.append('file', blob, entry.storagePath.split('/').pop() || 'file');
        const upRes = await fetch('/api/admin/backup', { method: 'POST', body: fd });
        if (upRes.ok) uploaded++;
        if (i % 5 === 0) {
          setProgressText(`Restoring photos & routes (${i + 1} / ${entries.length})...`);
        }
      }

      toast.success(`Restored ${trips.length} trips and ${uploaded} files back into live database!`);
      onMutated();
    } catch (e: any) {
      toast.error(e.message || 'Restore failed');
    } finally {
      setRestoring(false);
      setProgressText('');
    }
  };

  return (
    <Card className="border-t-4 border-t-indigo-600">
      <CardHeader className="border-b border-gray-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <CardTitle className="text-base font-bold flex items-center gap-2 text-gray-900">
            <Archive className="h-5 w-5 text-indigo-600" />
            Portable Archive Backup, Offline Viewer &amp; Safe Space Cleanup
          </CardTitle>
          <p className="text-xs text-gray-500 mt-0.5">
            Download full `.zip` backups to your PC, inspect old trips/photos anytime without using DB space, free up space when near capacity, or restore back into Supabase.
          </p>
        </div>

        <div className="inline-flex rounded-lg bg-slate-100 p-1 text-xs font-bold shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('backup_purge')}
            className={cn(
              'px-3 py-1.5 rounded-md transition-colors',
              activeTab === 'backup_purge' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600'
            )}
          >
            1. Backup &amp; Free Space
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('view_offline')}
            className={cn(
              'px-3 py-1.5 rounded-md transition-colors',
              activeTab === 'view_offline' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600'
            )}
          >
            2. View Backup Offline
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('restore_db')}
            className={cn(
              'px-3 py-1.5 rounded-md transition-colors',
              activeTab === 'restore_db' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600'
            )}
          >
            3. Restore to DB
          </button>
        </div>
      </CardHeader>

      <CardBody className="pt-4 space-y-4">
        {activeTab === 'backup_purge' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs items-end">
              <div>
                <label className="block font-semibold text-gray-600 mb-1">From Date</label>
                <input
                  type="date"
                  value={fromDate}
                  max={toDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  className="w-full h-9 border border-gray-300 rounded-lg px-3 font-semibold"
                />
              </div>
              <div>
                <label className="block font-semibold text-gray-600 mb-1">To Date (Cutoff)</label>
                <input
                  type="date"
                  value={toDate}
                  min={fromDate}
                  max={todayIst}
                  onChange={(e) => setToDate(e.target.value)}
                  className="w-full h-9 border border-gray-300 rounded-lg px-3 font-semibold"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setFromDate('2025-01-01');
                    setToDate(addDaysIst(todayIst, -30));
                  }}
                  className="px-2.5 py-2 rounded-lg border border-gray-200 bg-gray-50 hover:bg-gray-100 font-semibold text-gray-700"
                >
                  Older than 30d
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFromDate('2025-01-01');
                    setToDate(todayIst);
                  }}
                  className="px-2.5 py-2 rounded-lg border border-gray-200 bg-gray-50 hover:bg-gray-100 font-semibold text-gray-700"
                >
                  All Completed Up To Today
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 bg-indigo-50/60 border border-indigo-200 rounded-xl p-4">
              <div className="space-y-1">
                <div className="text-sm font-bold text-indigo-950">
                  Step 1: Download Full Portable Backup (`.zip`)
                </div>
                <label className="inline-flex items-center gap-2 text-xs text-indigo-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeAttendance}
                    onChange={(e) => setIncludeAttendance(e.target.checked)}
                  />
                  Include Attendance, Shifts &amp; Biometric Logs
                </label>
                {progressText && (
                  <div className="text-xs font-semibold text-indigo-700 flex items-center gap-1.5 pt-1">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    {progressText}
                  </div>
                )}
              </div>

              <Button
                type="button"
                onClick={handleDownloadBackup}
                disabled={downloadingBackup}
                className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold"
              >
                {downloadingBackup ? (
                  <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
                ) : (
                  <DownloadCloud className="h-4 w-4 mr-1.5" />
                )}
                Download Full Backup (.zip)
              </Button>
            </div>

            {/* Step 2: Safe Purge (Unlocked ONLY after downloading verified backup for same dates) */}
            <div
              className={cn(
                'rounded-xl border p-4 space-y-3 transition-opacity',
                verifiedBackupRange && !rangeChangedSinceBackup
                  ? 'border-rose-300 bg-rose-50/60'
                  : 'border-slate-200 bg-slate-50 opacity-75'
              )}
            >
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="h-5 w-5 text-rose-600 shrink-0 mt-0.5" />
                <div>
                  <h4 className="text-sm font-bold text-gray-900">
                    Step 2 (Optional): Free Up Database &amp; Storage Space
                  </h4>
                  <p className="text-xs text-gray-600 mt-0.5">
                    Deletes archived trips &amp; photos between <strong>{fromDate}</strong> and{' '}
                    <strong>{toDate}</strong> from live Supabase (never deletes employees or active shifts). Locked until you download Step 1 above.
                  </p>
                </div>
              </div>

              {verifiedBackupRange && !rangeChangedSinceBackup ? (
                <div className="space-y-3 pt-1">
                  <div className="text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-3 py-2 rounded-lg flex items-center gap-1.5">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                    Backup verified for {verifiedBackupRange.fromDate} → {verifiedBackupRange.toDate} ({verifiedBackupRange.tripsCount} trips, {verifiedBackupRange.filesCount} files downloaded).
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                    <label className="inline-flex items-center gap-2 text-xs font-semibold text-rose-900 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={confirmSaved}
                        onChange={(e) => setConfirmSaved(e.target.checked)}
                      />
                      I saved the downloaded `.zip` safely
                    </label>
                    <input
                      type="text"
                      value={confirmPhrase}
                      onChange={(e) => setConfirmPhrase(e.target.value)}
                      placeholder='Type DELETE to confirm'
                      className="h-9 px-3 border border-rose-300 rounded-lg text-xs font-bold bg-white"
                    />
                    <Button
                      type="button"
                      onClick={handlePurgeOldData}
                      disabled={purging || !confirmSaved || confirmPhrase !== 'DELETE'}
                      className="bg-rose-600 hover:bg-rose-700 text-white font-bold"
                    >
                      {purging ? (
                        <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
                      ) : (
                        <Trash2 className="h-4 w-4 mr-1.5" />
                      )}
                      Delete Backed-Up Data
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="text-xs text-slate-500 font-medium">
                  Download Step 1 backup for the current date range to unlock safe cleanup.
                </div>
              )}
            </div>

            {/* Step 3: Live Capacity Forecast (100 Users/Day) & Auto-Backup Watchdog (@ 80%) */}
            <div className="rounded-xl border border-indigo-200 bg-white p-4 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-gray-100 pb-3">
                <div>
                  <h4 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                    <BellRing className="h-4 w-4 text-indigo-600" />
                    Auto-Backup Watchdog &amp; 100-Users/Day Capacity Forecast
                  </h4>
                  <p className="text-xs text-gray-500 mt-0.5">
                    Monitors capacity daily and on portal open. When any node hits{' '}
                    <strong>{autoBackupThresholdPct || 80}%</strong>, automatically saves a cloud DB snapshot off-node, alerts Admins, and triggers a `.zip` backup.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={loadWatchdog}
                    disabled={loadingWatchdog}
                    className="text-xs"
                  >
                    <Activity className={cn('h-3.5 w-3.5 mr-1', loadingWatchdog && 'animate-spin')} />
                    Refresh
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={handleRunWatchdogNow}
                    disabled={runningWatchdog}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                  >
                    {runningWatchdog ? (
                      <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" />
                    ) : (
                      <Play className="h-3.5 w-3.5 mr-1" />
                    )}
                    Run Cloud Snapshot Now
                  </Button>
                </div>
              </div>

              {watchdog?.forecast && (
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                    <div className="text-gray-500 font-semibold">Total Combined Storage</div>
                    <div className="text-base font-extrabold text-gray-900 mt-0.5">
                      {watchdog.forecast.totalRawFreeMb} MB free
                    </div>
                    <div className="text-[11px] text-gray-500">
                      of {watchdog.forecast.totalRawCapMb} MB ({watchdog.forecast.healthyNodeCount} online nodes)
                    </div>
                  </div>
                  <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                    <div className="text-gray-500 font-semibold">At 100 Users / Day</div>
                    <div className="text-base font-extrabold text-indigo-700 mt-0.5">
                      ~{watchdog.forecast.dailyMbAt100Users} MB/day
                    </div>
                    <div className="text-[11px] text-gray-500">
                      Avg ~{watchdog.forecast.observedPerTripMb} MB per trip (photos + GPS)
                    </div>
                  </div>
                  <div className="bg-amber-50 border border-amber-200 rounded-lg p-3">
                    <div className="text-amber-800 font-semibold">Until {autoBackupThresholdPct}% Auto-Backup</div>
                    <div className="text-base font-extrabold text-amber-900 mt-0.5">
                      ~{watchdog.forecast.estimatedDaysUntil80PctTrigger} days
                    </div>
                    <div className="text-[11px] text-amber-700">
                      Safe limit: ~{watchdog.forecast.estimatedDaysLeftSafeAt100Users}d ({watchdog.forecast.totalSafeCapMb} MB)
                    </div>
                  </div>
                  <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3">
                    <div className="text-emerald-800 font-semibold">Full Exhaustion (100 Users/d)</div>
                    <div className="text-base font-extrabold text-emerald-900 mt-0.5">
                      ~{watchdog.forecast.estimatedDaysLeftRawAt100Users} days
                    </div>
                    <div className="text-[11px] text-emerald-700">
                      DB rows free: {watchdog.forecast.totalDbRowsFree.toLocaleString()} / {watchdog.forecast.totalDbRowCap.toLocaleString()}
                    </div>
                  </div>
                </div>
              )}

              {/* Per-node progress bars */}
              {Array.isArray(watchdog?.nodes) && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                  {watchdog.nodes
                    .filter((n: any) => n.configured)
                    .map((n: any) => (
                      <div key={n.id} className="border border-gray-200 rounded-lg p-3 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-gray-800 truncate">{n.label}</span>
                          <span
                            className={cn(
                              'px-2 py-0.5 rounded-full text-[10px] font-bold',
                              n.maxPct >= Number(autoBackupThresholdPct || 80)
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-emerald-100 text-emerald-800'
                            )}
                          >
                            {n.maxPct}% Used
                          </span>
                        </div>
                        <div className="w-full h-2 bg-gray-100 rounded-full overflow-hidden">
                          <div
                            className={cn(
                              'h-full rounded-full transition-all',
                              n.storagePct >= Number(autoBackupThresholdPct || 80)
                                ? 'bg-rose-500'
                                : n.storagePct >= 60
                                ? 'bg-amber-500'
                                : 'bg-emerald-500'
                            )}
                            style={{ width: `${Math.min(100, n.storagePct)}%` }}
                          />
                        </div>
                        <div className="flex justify-between text-[11px] text-gray-500">
                          <span>Storage: {n.storageUsedMb} / {n.storageCapMb} MB</span>
                          <span>Rows: {n.tripsCount.toLocaleString()} / {n.dbRowCap.toLocaleString()}</span>
                        </div>
                      </div>
                    ))}
                </div>
              )}

              {/* Auto-backup settings */}
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-4">
                  <label className="inline-flex items-center gap-1.5 font-semibold text-gray-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoBackupEnabled}
                      onChange={(e) => setAutoBackupEnabled(e.target.checked)}
                    />
                    Auto-Backup Active
                  </label>
                  <label className="inline-flex items-center gap-1.5 font-semibold text-gray-700">
                    Trigger at %:
                    <input
                      type="number"
                      min={50}
                      max={95}
                      value={autoBackupThresholdPct}
                      onChange={(e) => setAutoBackupThresholdPct(e.target.value)}
                      className="w-16 h-8 px-2 border border-gray-300 rounded bg-white font-bold text-center"
                    />
                  </label>
                  <label className="inline-flex items-center gap-1.5 font-semibold text-gray-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoDownloadZipOnPortal}
                      onChange={(e) => setAutoDownloadZipOnPortal(e.target.checked)}
                    />
                    Auto-Download `.zip` to PC when Admin opens portal at {autoBackupThresholdPct}%+
                  </label>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleSaveWatchdogSettings}
                  disabled={savingWatchdog}
                  className="text-xs font-bold shrink-0"
                >
                  {savingWatchdog ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Save className="h-3.5 w-3.5 mr-1" />}
                  Save Watchdog Rules
                </Button>
              </div>

              {/* Watchdog History Log */}
              <div className="space-y-2">
                <div className="text-xs font-bold text-gray-700 flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5 text-gray-500" />
                  Auto-Backup Activity &amp; Snapshot Log
                  {watchdog?.status?.lastCheckedAt && (
                    <span className="font-normal text-gray-400">
                      (Last checked: {new Date(watchdog.status.lastCheckedAt).toLocaleString('en-IN')})
                    </span>
                  )}
                </div>
                {Array.isArray(watchdog?.status?.history) && watchdog.status.history.length > 0 ? (
                  <div className="max-h-48 overflow-y-auto border border-gray-200 rounded-lg divide-y divide-gray-100 text-xs">
                    {watchdog.status.history.map((h: any) => (
                      <div key={h.id} className="px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-gray-900">
                            <span
                              className={cn(
                                'inline-block mr-1.5 px-1.5 py-0.5 rounded text-[10px] font-bold',
                                h.status === 'success' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'
                              )}
                            >
                              {h.kind === 'pc_zip_downloaded'
                                ? 'PC .ZIP'
                                : h.kind === 'manual_test'
                                ? 'MANUAL SNAPSHOT'
                                : 'AUTO @ THRESHOLD'}
                            </span>
                            {h.message}
                          </div>
                          <div className="text-[11px] text-gray-500">
                            {new Date(h.timestamp).toLocaleString('en-IN')} • {h.triggerReason}
                          </div>
                        </div>
                        {h.snapshotUrl && (
                          <a
                            href={h.snapshotUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-indigo-700 font-bold hover:underline shrink-0"
                          >
                            Download JSON <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-xs text-gray-400 italic py-2">
                    No auto-backup runs recorded yet. Click &ldquo;Run Cloud Snapshot Now&rdquo; above to test saving a cloud backup to Fuelapp DB2.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {(activeTab === 'view_offline' || activeTab === 'restore_db') && (
          <div className="space-y-4">
            {/* Zip Loader */}
            <label className="flex flex-col items-center justify-center border-2 border-dashed border-indigo-300 bg-indigo-50/30 rounded-xl p-5 cursor-pointer hover:bg-indigo-50/60 transition-colors">
              <FolderOpen className="h-6 w-6 text-indigo-600 mb-1.5" />
              <span className="text-xs font-bold text-gray-800">
                {loadingZip
                  ? 'Opening archive...'
                  : loadedBackup
                  ? `Loaded: ${loadedBackup.fileName} (${loadedBackup.trips.length} trips, ${loadedBackup.fileEntries.length} files) — Click to switch file`
                  : 'Select saved FuelAutopilot_Backup_*.zip file from your computer'}
              </span>
              <input
                type="file"
                accept=".zip"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleLoadBackupZip(f);
                }}
              />
            </label>

            {loadedBackup && activeTab === 'restore_db' && (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="text-sm font-bold text-amber-950 flex items-center gap-1.5">
                    <History className="h-4 w-4 text-amber-700" />
                    Restore Backup Into Live Supabase Database
                  </div>
                  <p className="text-xs text-amber-900">
                    Re-inserts <strong>{loadedBackup.trips.length}</strong> trip records and uploads{' '}
                    <strong>{loadedBackup.fileEntries.length}</strong> photos/routes safely without duplicating existing rows.
                  </p>
                  {progressText && (
                    <div className="text-xs font-bold text-amber-800 flex items-center gap-1.5 pt-1">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      {progressText}
                    </div>
                  )}
                </div>
                <Button
                  type="button"
                  onClick={handleRestoreToDb}
                  disabled={restoring}
                  className="bg-amber-600 hover:bg-amber-700 text-white font-bold shrink-0"
                >
                  {restoring ? (
                    <Loader2 className="h-4 w-4 mr-1.5 animate-spin" />
                  ) : (
                    <RotateCcw className="h-4 w-4 mr-1.5" />
                  )}
                  Restore Backup to DB
                </Button>
              </div>
            )}

            {loadedBackup && activeTab === 'view_offline' && (
              <div className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter archived trips by agent, code, date, status..."
                    className="h-9 px-3 border border-gray-300 rounded-lg text-xs flex-1 max-w-sm"
                  />
                  <Button
                    type="button"
                    size="sm"
                    onClick={exportOfflineExcel}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5 mr-1.5" />
                    Export Archived Excel (.xlsx)
                  </Button>
                </div>

                <div className="border border-gray-200 rounded-xl overflow-hidden max-h-96 overflow-y-auto">
                  <table className="min-w-full divide-y divide-gray-200 text-xs">
                    <thead className="bg-slate-50 text-slate-600 sticky top-0">
                      <tr>
                        <th className="px-3 py-2.5 text-left font-bold">Date</th>
                        <th className="px-3 py-2.5 text-left font-bold">Agent</th>
                        <th className="px-3 py-2.5 text-left font-bold">Odometer</th>
                        <th className="px-3 py-2.5 text-left font-bold">Distance</th>
                        <th className="px-3 py-2.5 text-left font-bold">Expenses</th>
                        <th className="px-3 py-2.5 text-left font-bold">Status</th>
                        <th className="px-3 py-2.5 text-right font-bold">Inspect</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 bg-white">
                      {filteredOfflineTrips.slice(0, 300).map((t) => {
                        const u = userNameMap.get(t.user_id);
                        return (
                          <tr key={t.id} className="hover:bg-slate-50">
                            <td className="px-3 py-2 font-semibold whitespace-nowrap">{t.log_date}</td>
                            <td className="px-3 py-2 font-bold text-gray-900">
                              {u?.name || t.user_id?.slice(0, 8)}
                              <span className="text-gray-400 font-normal ml-1">({u?.code || '—'})</span>
                            </td>
                            <td className="px-3 py-2 text-gray-600 whitespace-nowrap">
                              {t.start_reading ?? '—'} → {t.end_reading ?? '—'}
                            </td>
                            <td className="px-3 py-2 font-bold text-blue-700 whitespace-nowrap">
                              {Number(t.distance_km || 0).toFixed(1)} KM
                            </td>
                            <td className="px-3 py-2 text-emerald-700 font-semibold whitespace-nowrap">
                              {formatCurrency(Number(t.fuel_amount || 0) + Number(t.misc_amount || 0))}
                            </td>
                            <td className="px-3 py-2 uppercase font-bold text-[10px] text-gray-600">
                              {t.approval_status}
                            </td>
                            <td className="px-3 py-2 text-right">
                              <button
                                type="button"
                                onClick={() => openOfflineTripPreview(t)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-indigo-50 text-indigo-700 font-bold hover:bg-indigo-100"
                              >
                                <Eye className="h-3 w-3" /> View Photos
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {selectedTrip && (
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="text-sm font-bold text-gray-900">
                        Archived Trip Preview — {userNameMap.get(selectedTrip.user_id)?.name} ({selectedTrip.log_date})
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedTrip(null)}
                        className="text-gray-400 hover:text-gray-700"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                    <div className="text-xs text-gray-600">
                      GPS Route Points Stored in Archive: <strong>{previewAssets.waypointCount} pts</strong> • Claimed:{' '}
                      <strong>{Number(selectedTrip.distance_km || 0).toFixed(1)} KM</strong>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      {[
                        { label: 'Start Odometer', url: previewAssets.startUrl },
                        { label: 'End Odometer', url: previewAssets.endUrl },
                        { label: 'Fuel Bill', url: previewAssets.fuelUrl },
                        { label: 'Misc Bill', url: previewAssets.miscUrl },
                      ].map((item) => (
                        <div key={item.label} className="bg-white border border-gray-200 rounded-lg p-2 text-center">
                          <div className="text-[11px] font-bold text-gray-600 mb-1.5">{item.label}</div>
                          {item.url ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={item.url} alt={item.label} className="h-28 w-full object-cover rounded" />
                          ) : (
                            <div className="h-28 flex items-center justify-center text-[11px] text-gray-400 bg-gray-50 rounded">
                              Not attached
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </CardBody>
    </Card>
  );
}
