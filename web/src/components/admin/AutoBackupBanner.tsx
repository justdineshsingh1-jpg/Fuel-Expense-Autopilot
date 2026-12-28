'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useAuthStore } from '@/lib/store';
import { downloadFullBackupZip } from '@/lib/backupZipClient';
import { AlertTriangle, CheckCircle2, DownloadCloud, ExternalLink, Loader2, X } from 'lucide-react';
import toast from 'react-hot-toast';

const ALLOWED_ROLES = ['developer', 'managing_director', 'accounts'];
const SESSION_CHECK_KEY = 'fuel_auto_backup_last_check_ms';
const SESSION_AUTODOWNLOAD_KEY = 'fuel_auto_backup_zip_date';

function getTodayIst(): string {
  return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

export function AutoBackupBanner() {
  const { user } = useAuthStore();
  const [data, setData] = useState<any | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState('');
  const [hidden, setHidden] = useState(false);
  const autoTriggeredRef = useRef(false);

  const canManageBackup = Boolean(user?.role && ALLOWED_ROLES.includes(user.role));

  const runZipDownload = useCallback(
    async (isAuto: boolean, reason?: string) => {
      if (!user?.role || downloading) return;
      setDownloading(true);
      try {
        const today = getTodayIst();
        const result = await downloadFullBackupZip({
          viewerRole: user.role,
          fromDate: '2025-01-01',
          toDate: today,
          includeAttendance: true,
          fileNamePrefix: isAuto ? 'FuelAutopilot_AutoBackup' : 'FuelAutopilot_Backup',
          triggerReason: reason,
          onProgress: setProgress,
        });
        toast.success(
          `${isAuto ? 'Auto-Backup' : 'Backup'} saved to PC (${result.tripsCount} trips, ${result.filesCount} files)!`,
          { duration: 6000 }
        );
      } catch (e: any) {
        toast.error(e.message || 'Auto-backup .zip download failed');
      } finally {
        setDownloading(false);
        setProgress('');
      }
    },
    [user?.role, downloading]
  );

  useEffect(() => {
    if (!canManageBackup || !user?.role) return;

    const checkWatchdog = async () => {
      try {
        const lastCheck = Number(sessionStorage.getItem(SESSION_CHECK_KEY) || 0);
        // Only avoid hammering on rapid page reloads if last check wasn't urgent (<10 min ago),
        // but always reload fresh if no data in state yet.
        if (data && Date.now() - lastCheck < 10 * 60 * 1000) return;

        const qs = new URLSearchParams({ viewerRole: user.role });
        const res = await fetch(`/api/admin/auto-backup?${qs.toString()}`, { cache: 'no-store' });
        if (!res.ok) return;
        const json = await res.json();
        sessionStorage.setItem(SESSION_CHECK_KEY, String(Date.now()));
        setData(json);

        // Notify Admin whenever snapshot just ran automatically on threshold >= 80%
        if (json.snapshotTriggeredNow && json.lastActionMessage) {
          toast.success(`Auto-Backup triggered: ${json.lastActionMessage}`, { duration: 7000 });
        }

        // If threshold crossed and auto-download to PC is enabled & not yet downloaded today
        const today = getTodayIst();
        const localDone = localStorage.getItem(SESSION_AUTODOWNLOAD_KEY) === today;
        if (
          json.needsAttention &&
          json.settings?.autoDownloadZipOnPortal &&
          json.pcZipPendingDownload &&
          !localDone &&
          !autoTriggeredRef.current
        ) {
          autoTriggeredRef.current = true;
          localStorage.setItem(SESSION_AUTODOWNLOAD_KEY, today);
          const first = json.triggeredNodes?.[0];
          const reason = first
            ? `Auto-PC Backup triggered: ${first.label} reached ${first.maxPct}% (${first.storageUsedMb} MB)`
            : 'Auto-PC Backup triggered at capacity threshold';
          toast(reason, { icon: '💾', duration: 6000 });
          runZipDownload(true, reason);
        }
      } catch (_) {}
    };

    checkWatchdog();
    const timer = setInterval(checkWatchdog, 15 * 60 * 1000);
    return () => clearInterval(timer);
  }, [canManageBackup, user?.role, data, runZipDownload]);

  if (!canManageBackup || !data?.needsAttention || hidden) return null;

  const first = data.triggeredNodes?.[0];
  const snapNode = data.status?.lastSnapshotNode;
  const snapAt = data.status?.lastAutoSnapshotAt
    ? new Date(data.status.lastAutoSnapshotAt).toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      })
    : null;

  return (
    <div className="bg-amber-50 border-b border-amber-300 px-4 py-2.5 text-xs text-amber-950">
      <div className="max-w-7xl mx-auto flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
        <div className="flex items-start gap-2.5">
          <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <div className="font-bold">
              Capacity Alert ({data.settings?.autoBackupThresholdPct ?? 80}%+):{' '}
              {first?.label || 'Database Node'} is at {first?.maxPct ?? 80}% (
              {first?.storageUsedMb} MB / {first?.storageCapMb} MB, {first?.tripsCount} trips)
            </div>
            <div className="text-amber-900 flex flex-wrap items-center gap-x-3 gap-y-1">
              {snapNode && snapAt ? (
                <span className="inline-flex items-center gap-1 font-medium text-emerald-800">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                  Auto Cloud Backup saved to <strong>{snapNode}</strong> ({snapAt})
                </span>
              ) : (
                <span>Automatic backup triggered — save your full portable `.zip` below.</span>
              )}
              {data.status?.lastSnapshotUrl && (
                <a
                  href={data.status.lastSnapshotUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="underline font-semibold inline-flex items-center gap-0.5 text-indigo-800"
                >
                  Cloud Snapshot JSON <ExternalLink className="h-3 w-3" />
                </a>
              )}
              {progress && (
                <span className="inline-flex items-center gap-1 font-semibold text-indigo-700">
                  <Loader2 className="h-3 w-3 animate-spin" /> {progress}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={downloading}
            onClick={() => runZipDownload(false, 'Manual .zip download from capacity alert banner')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold disabled:opacity-60"
          >
            {downloading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <DownloadCloud className="h-3.5 w-3.5" />
            )}
            Download Full .zip
          </button>
          <Link
            href="/admin/storage-failover"
            className="inline-flex items-center px-3 py-1.5 rounded-lg bg-white border border-amber-300 hover:bg-amber-100 font-bold text-amber-950"
          >
            Manage Space
          </Link>
          <button
            type="button"
            onClick={() => setHidden(true)}
            aria-label="Dismiss banner"
            className="p-1 text-amber-700 hover:text-amber-950"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
