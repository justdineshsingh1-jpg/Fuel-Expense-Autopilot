import JSZip from 'jszip';

export interface DownloadBackupResult {
  fileName: string;
  tripsCount: number;
  filesCount: number;
  usersCount: number;
}

export async function downloadFullBackupZip(params: {
  viewerRole: string;
  fromDate: string;
  toDate: string;
  includeAttendance?: boolean;
  fileNamePrefix?: string;
  triggerReason?: string;
  onProgress?: (text: string) => void;
}): Promise<DownloadBackupResult> {
  const {
    viewerRole,
    fromDate,
    toDate,
    includeAttendance = true,
    fileNamePrefix = 'FuelAutopilot_Backup',
    triggerReason,
    onProgress,
  } = params;

  onProgress?.('Fetching trip & file list...');
  const qs = new URLSearchParams({
    fromDate,
    toDate,
    includeAttendance: includeAttendance ? '1' : '0',
    viewerRole,
  });
  const res = await fetch(`/api/admin/backup?${qs.toString()}`, { cache: 'no-store' });
  const manifest = await res.json();
  if (!res.ok) throw new Error(manifest.error || 'Backup manifest failed');

  const zip = new JSZip();
  zip.file(
    'manifest.json',
    JSON.stringify(
      {
        schemaVersion: manifest.schemaVersion,
        exportedAt: manifest.exportedAt,
        fromDate: manifest.fromDate,
        toDate: manifest.toDate,
        counts: manifest.counts,
        fileEntries: manifest.fileEntries,
      },
      null,
      2
    )
  );
  zip.file('tables/users.json', JSON.stringify(manifest.users || [], null, 2));
  zip.file('tables/trip_logs.json', JSON.stringify(manifest.trips || [], null, 2));
  zip.file('attendance_bundle.json', JSON.stringify(manifest.attendanceFiles || {}, null, 2));

  const entries: any[] = manifest.fileEntries || [];
  let downloaded = 0;
  const CONCURRENCY = 8;
  for (let i = 0; i < entries.length; i += CONCURRENCY) {
    const chunk = entries.slice(i, i + CONCURRENCY);
    await Promise.allSettled(
      chunk.map(async (f) => {
        try {
          const r = await fetch(f.downloadUrl);
          if (r.ok) {
            const ab = await r.arrayBuffer();
            zip.file(f.zipPath, ab);
            downloaded++;
          }
        } catch (_) {}
      })
    );
    onProgress?.(
      `Downloading photos & routes (${Math.min(i + CONCURRENCY, entries.length)} / ${entries.length})...`
    );
  }

  onProgress?.('Compressing portable .zip archive...');
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  const fileName = `${fileNamePrefix}_${fromDate}_to_${toDate}.zip`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);

  const tripsCount = manifest.trips?.length || 0;

  // Record completion on watchdog audit history (non-blocking)
  fetch('/api/admin/auto-backup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'mark_pc_zip_downloaded',
      viewerRole,
      fileName,
      tripsCount,
      triggerReason: triggerReason || `PC .zip backup (${fromDate} -> ${toDate})`,
    }),
  }).catch(() => {});

  return {
    fileName,
    tripsCount,
    filesCount: downloaded,
    usersCount: manifest.users?.length || 0,
  };
}
