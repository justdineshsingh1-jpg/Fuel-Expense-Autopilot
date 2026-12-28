import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { checkAttendanceRole } from '@/lib/attendanceAuth';
import {
  ActiveClientNode,
  buildNodeClient,
  FailoverSettings,
  getAllConfiguredDbNodes,
  getFailoverSettings,
  measureNodeHealth,
  NodeHealthStats,
  NodeId,
} from '@/lib/failoverManager';

export const dynamic = 'force-dynamic';

const AUTO_BACKUP_STATUS_PATH = 'config/auto_backup_status.json';
const RAW_FREE_STORAGE_MB = 1000;
const DEFAULT_APK_FIXED_MB = 39.39;
const DEFAULT_PER_TRIP_MB = 0.72;

export interface AutoBackupHistoryItem {
  id: string;
  timestamp: string;
  nodeId: string;
  nodeLabel: string;
  triggerReason: string;
  storageUsedMb: number;
  storagePct: number;
  tripsCount: number;
  snapshotNode: string;
  snapshotPath: string;
  snapshotUrl: string;
  kind: 'auto_threshold' | 'manual_test' | 'pc_zip_downloaded';
  status: 'success' | 'error';
  message: string;
}

export interface AutoBackupStatusDoc {
  lastCheckedAt: string;
  lastAutoSnapshotAt?: string;
  lastAutoSnapshotByNode?: Record<string, string>;
  lastSnapshotPath?: string;
  lastSnapshotNode?: string;
  lastSnapshotUrl?: string;
  lastSnapshotTripsCount?: number;
  lastSnapshotFilesCount?: number;
  lastPcZipDownloadedAt?: string;
  alertDismissedAt?: string;
  history: AutoBackupHistoryItem[];
}

function getTodayIst(): string {
  return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

function extractStorageRef(rawUrl?: string | null): { bucket: string; path: string } | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const match = rawUrl.trim().match(/\/storage\/v1\/object\/(?:public|sign)\/([^/?#]+)\/([^?#]+)/i);
  if (!match) return null;
  return {
    bucket: decodeURIComponent(match[1]),
    path: decodeURIComponent(match[2]),
  };
}

function buildPublicUrlForClient(nodeUrl: string, bucket: string, storagePath: string): string {
  const cleanBase = nodeUrl.replace(/\/+$/, '');
  const cleanPath = storagePath
    .split('/')
    .map((s) => encodeURIComponent(s))
    .join('/');
  return `${cleanBase}/storage/v1/object/public/${encodeURIComponent(bucket)}/${cleanPath}`;
}

async function readAutoBackupStatus(): Promise<AutoBackupStatusDoc> {
  try {
    let rawText: string | null = null;
    const { data: signed } = await supabaseAdmin.storage
      .from('fuel-receipts')
      .createSignedUrl(AUTO_BACKUP_STATUS_PATH, 30);
    if (signed?.signedUrl) {
      const res = await fetch(`${signed.signedUrl}&_t=${Date.now()}`, { cache: 'no-store' });
      if (res.ok) rawText = await res.text();
    }
    if (!rawText) {
      const { data } = await supabaseAdmin.storage
        .from('fuel-receipts')
        .download(AUTO_BACKUP_STATUS_PATH);
      if (data) rawText = await data.text();
    }
    if (rawText) {
      const parsed = JSON.parse(rawText);
      return {
        lastCheckedAt: parsed.lastCheckedAt || new Date().toISOString(),
        lastAutoSnapshotAt: parsed.lastAutoSnapshotAt,
        lastAutoSnapshotByNode: parsed.lastAutoSnapshotByNode || {},
        lastSnapshotPath: parsed.lastSnapshotPath,
        lastSnapshotNode: parsed.lastSnapshotNode,
        lastSnapshotUrl: parsed.lastSnapshotUrl,
        lastSnapshotTripsCount: parsed.lastSnapshotTripsCount,
        lastSnapshotFilesCount: parsed.lastSnapshotFilesCount,
        lastPcZipDownloadedAt: parsed.lastPcZipDownloadedAt,
        alertDismissedAt: parsed.alertDismissedAt,
        history: Array.isArray(parsed.history) ? parsed.history.slice(0, 15) : [],
      };
    }
  } catch (_) {}
  return {
    lastCheckedAt: new Date().toISOString(),
    lastAutoSnapshotByNode: {},
    history: [],
  };
}

async function writeAutoBackupStatus(doc: AutoBackupStatusDoc): Promise<void> {
  await supabaseAdmin.storage
    .from('fuel-receipts')
    .upload(AUTO_BACKUP_STATUS_PATH, Buffer.from(JSON.stringify(doc, null, 2)), {
      contentType: 'application/json',
      upsert: true,
    });
}

function getNodeUrl(nodeId: NodeId, settings: FailoverSettings): string {
  if (nodeId === 'primary') {
    return process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://isjsbwjxvpmmgwvvksit.supabase.co';
  }
  if (nodeId === 'secondary') return settings.secondary.url;
  return settings.tertiary.url;
}

async function measureAllActiveNodes(settings: FailoverSettings): Promise<NodeHealthStats[]> {
  const secClient =
    settings.secondary.url && settings.secondary.serviceKey
      ? buildNodeClient(settings.secondary.url, settings.secondary.serviceKey)
      : null;
  const terClient =
    settings.tertiary.url && settings.tertiary.serviceKey
      ? buildNodeClient(settings.tertiary.url, settings.tertiary.serviceKey)
      : null;

  return Promise.all([
    measureNodeHealth('primary', 'Primary Database (#1)', supabaseAdmin, 'fuel-receipts', true, true),
    measureNodeHealth(
      'secondary',
      settings.secondary.label,
      secClient,
      settings.secondary.storageBucket || 'fuel-receipts',
      settings.secondary.enabled
    ),
    measureNodeHealth(
      'tertiary',
      settings.tertiary.label,
      terClient,
      settings.tertiary.storageBucket || 'fuel-receipts',
      settings.tertiary.enabled
    ),
  ]);
}

async function createAndUploadCloudSnapshot(
  sourceNodeId: NodeId | 'all',
  nodeHealthList: NodeHealthStats[],
  settings: FailoverSettings
): Promise<{
  snapshotNodeLabel: string;
  snapshotPath: string;
  snapshotUrl: string;
  tripsCount: number;
  filesCount: number;
}> {
  const dbNodes = await getAllConfiguredDbNodes();

  // 1. Collect users
  const users: any[] = [];
  const seenU = new Set<string>();
  let uOff = 0;
  while (uOff < 10000) {
    const { data, error } = await supabaseAdmin
      .from('users')
      .select('*')
      .order('full_name', { ascending: true })
      .range(uOff, uOff + 999);
    if (error || !data || data.length === 0) break;
    for (const u of data) {
      if (u.id && !seenU.has(u.id)) {
        seenU.add(u.id);
        users.push(u);
      }
    }
    if (data.length < 1000) break;
    uOff += 1000;
  }

  // 2. Collect non-active trips from target node (or all nodes)
  const targetDbNodes =
    sourceNodeId === 'all' ? dbNodes : dbNodes.filter((n) => n.id === sourceNodeId);
  const trips: any[] = [];
  const seenT = new Set<string>();
  for (const n of targetDbNodes.length > 0 ? targetDbNodes : dbNodes) {
    let tOff = 0;
    while (tOff < 25000) {
      const { data, error } = await n.client
        .from('trip_logs')
        .select('*')
        .neq('approval_status', 'active')
        .order('log_date', { ascending: true })
        .range(tOff, tOff + 999);
      if (error || !data || data.length === 0) break;
      for (const row of data) {
        if (row.id && !seenT.has(row.id)) {
          seenT.add(row.id);
          trips.push({ ...row, _source_node: n.id });
        }
      }
      if (data.length < 1000) break;
      tOff += 1000;
    }
  }

  // 3. Collect attendance files
  const attendanceFiles: Record<string, any> = {};
  const { data: attList } = await supabaseAdmin.storage
    .from('fuel-receipts')
    .list('attendance', { limit: 500 });
  for (const f of attList || []) {
    if (!f.name || !f.name.endsWith('.json')) continue;
    const { data: blob } = await supabaseAdmin.storage
      .from('fuel-receipts')
      .download(`attendance/${f.name}`);
    if (blob) {
      try {
        attendanceFiles[f.name] = JSON.parse(await blob.text());
      } catch (_) {}
    }
  }

  // 4. Build file manifest (links to all receipt/odometer photos & map history JSONs)
  const fileManifest: Array<{ kind: string; bucket: string; path: string; url: string }> = [];
  const seenFile = new Set<string>();
  for (const t of trips) {
    const urls = [
      { kind: 'start_odometer', url: t.start_odometer_image_url },
      { kind: 'end_odometer', url: t.end_odometer_image_url },
      { kind: 'fuel_bill', url: t.fuel_bill_url },
      { kind: 'misc_bill', url: t.misc_bill_url },
    ];
    for (const u of urls) {
      const ref = extractStorageRef(u.url);
      if (ref) {
        const key = `${ref.bucket}:${ref.path}`;
        if (!seenFile.has(key)) {
          seenFile.add(key);
          fileManifest.push({ kind: u.kind, bucket: ref.bucket, path: ref.path, url: u.url });
        }
      }
    }
    const mapPaths = [`map_history/${t.id}.json`];
    if (t.user_id && t.log_date) mapPaths.push(`map_history/${t.user_id}_${t.log_date}.json`);
    for (const mp of mapPaths) {
      const key = `fuel-receipts:${mp}`;
      if (!seenFile.has(key)) {
        seenFile.add(key);
        fileManifest.push({
          kind: 'map_history',
          bucket: 'fuel-receipts',
          path: mp,
          url: buildPublicUrlForClient(getNodeUrl('primary', settings), 'fuel-receipts', mp),
        });
      }
    }
  }

  // 5. Pick healthiest destination node OTHER than triggered source node (off-node safety!)
  const candidates: ActiveClientNode[] = [];
  for (const n of dbNodes) {
    const stat = nodeHealthList.find((h) => h.id === n.id);
    if (stat?.healthy) candidates.push(n);
  }
  const alternate = candidates
    .filter((c) => c.id !== sourceNodeId)
    .sort((a, b) => {
      const sa = nodeHealthList.find((h) => h.id === a.id)?.storageUsedMb ?? 9999;
      const sb = nodeHealthList.find((h) => h.id === b.id)?.storageUsedMb ?? 9999;
      return sa - sb;
    })[0];
  const destNode = alternate || dbNodes[0];

  const todayIst = getTodayIst();
  const snapshotPath = `auto-backups/auto_backup_${sourceNodeId}_${todayIst}.json`;
  const payload = {
    schemaVersion: 1,
    snapshotType: 'auto_cloud_snapshot',
    exportedAt: new Date().toISOString(),
    sourceNode: sourceNodeId,
    counts: {
      users: users.length,
      trips: trips.length,
      attendanceFiles: Object.keys(attendanceFiles).length,
      fileManifest: fileManifest.length,
    },
    users,
    trips,
    attendanceFiles,
    fileManifest,
  };

  const { error: uploadErr } = await destNode.client.storage
    .from(destNode.bucket)
    .upload(snapshotPath, Buffer.from(JSON.stringify(payload)), {
      contentType: 'application/json',
      upsert: true,
    });
  if (uploadErr) {
    throw new Error(`Failed to upload cloud snapshot to ${destNode.label}: ${uploadErr.message}`);
  }

  return {
    snapshotNodeLabel: destNode.label,
    snapshotPath,
    snapshotUrl: buildPublicUrlForClient(getNodeUrl(destNode.id, settings), destNode.bucket, snapshotPath),
    tripsCount: trips.length,
    filesCount: fileManifest.length,
  };
}

async function evaluateAndMaybeBackup(forceRun = false, kind: 'auto_threshold' | 'manual_test' = 'auto_threshold') {
  const settings = await getFailoverSettings(true);
  const thresholdPct = settings.autoBackupThresholdPct ?? 80;
  const storageCapMb = settings.storageThresholdMb || 850;
  const dbRowCap = settings.dbRowThreshold || 40000;
  const enabled = settings.autoBackupEnabled !== false;

  const [nodes, statusDoc] = await Promise.all([
    measureAllActiveNodes(settings),
    readAutoBackupStatus(),
  ]);

  const healthyNodes = nodes.filter((n) => n.configured && n.enabled && n.healthy);

  const enrichedNodes = nodes.map((n) => {
    const storagePct = Math.round((n.storageUsedMb / storageCapMb) * 100);
    const rawStoragePct = Math.round((n.storageUsedMb / RAW_FREE_STORAGE_MB) * 100);
    const dbPct = Math.round((n.tripsCount / dbRowCap) * 100);
    const maxPct = Math.max(storagePct, dbPct);
    const triggered = Boolean(n.healthy && enabled && maxPct >= thresholdPct);
    return {
      ...n,
      storageCapMb,
      rawStorageCapMb: RAW_FREE_STORAGE_MB,
      storagePct,
      rawStoragePct,
      dbRowCap,
      dbPct,
      maxPct,
      triggered,
    };
  });

  // Capacity + 100 users/day forecast across all online nodes
  const totalTrips = healthyNodes.reduce((s, n) => s + n.tripsCount, 0);
  const totalStorageUsedMb = Number(healthyNodes.reduce((s, n) => s + n.storageUsedMb, 0).toFixed(2));
  const totalRawCapMb = healthyNodes.length * RAW_FREE_STORAGE_MB;
  const totalSafeCapMb = healthyNodes.length * storageCapMb;
  const totalRawFreeMb = Number(Math.max(0, totalRawCapMb - totalStorageUsedMb).toFixed(2));
  const totalSafeFreeMb = Number(Math.max(0, totalSafeCapMb - totalStorageUsedMb).toFixed(2));
  const totalDbRowCap = healthyNodes.length * dbRowCap;
  const totalDbRowsFree = Math.max(0, totalDbRowCap - totalTrips);

  // Estimate per-trip storage cleanly (subtracting fixed ~39.39 MB APK bucket when Primary is measured)
  const primaryNode = nodes.find((n) => n.id === 'primary');
  const tripOnlyMb =
    primaryNode && primaryNode.tripsCount > 0
      ? Math.max(0, totalStorageUsedMb - DEFAULT_APK_FIXED_MB)
      : 0;
  const observedPerTripMb =
    totalTrips >= 10 && tripOnlyMb > 1
      ? Number(Math.max(0.25, Math.min(2.5, tripOnlyMb / totalTrips)).toFixed(2))
      : DEFAULT_PER_TRIP_MB;
  const dailyMbAt100Users = Number((observedPerTripMb * 100).toFixed(1));
  const estimatedDaysLeftRawAt100Users = Math.max(0, Math.floor(totalRawFreeMb / dailyMbAt100Users));
  const estimatedDaysLeftSafeAt100Users = Math.max(0, Math.floor(totalSafeFreeMb / dailyMbAt100Users));
  const estimatedDaysUntil80PctTrigger = Math.max(
    0,
    Math.floor(Math.max(0, totalSafeCapMb * (thresholdPct / 100) - totalStorageUsedMb) / dailyMbAt100Users)
  );

  const triggeredNodes = enrichedNodes.filter((n) => n.triggered);
  const nowIso = new Date().toISOString();
  statusDoc.lastCheckedAt = nowIso;
  statusDoc.lastAutoSnapshotByNode = statusDoc.lastAutoSnapshotByNode || {};

  // Trigger snapshot if >= threshold (at most once every 12h per node) OR forceRun
  const nodesNeedingSnapshot = forceRun
    ? ([triggeredNodes[0] || enrichedNodes.find((n) => n.id === 'primary')].filter(Boolean))
    : triggeredNodes.filter((n) => {
        const lastIso = statusDoc.lastAutoSnapshotByNode?.[n.id];
        if (!lastIso) return true;
        return Date.now() - new Date(lastIso).getTime() > 12 * 3600 * 1000;
      });

  let snapshotTriggeredNow = false;
  let lastActionMessage = '';

  for (const target of nodesNeedingSnapshot) {
    if (!target) continue;
    const reason =
      kind === 'manual_test'
        ? `Manual Watchdog Snapshot (${target.label} at ${target.maxPct}%)`
        : `${target.label} reached ${target.maxPct}% (${target.storageUsedMb} MB / ${storageCapMb} MB, ${target.tripsCount} trips)`;
    try {
      const snap = await createAndUploadCloudSnapshot(
        forceRun && triggeredNodes.length === 0 ? 'all' : target.id,
        nodes,
        settings
      );
      statusDoc.lastAutoSnapshotAt = nowIso;
      statusDoc.lastAutoSnapshotByNode[target.id] = nowIso;
      statusDoc.lastSnapshotPath = snap.snapshotPath;
      statusDoc.lastSnapshotNode = snap.snapshotNodeLabel;
      statusDoc.lastSnapshotUrl = snap.snapshotUrl;
      statusDoc.lastSnapshotTripsCount = snap.tripsCount;
      statusDoc.lastSnapshotFilesCount = snap.filesCount;

      statusDoc.history.unshift({
        id: `${Date.now()}_${target.id}`,
        timestamp: nowIso,
        nodeId: target.id,
        nodeLabel: target.label,
        triggerReason: reason,
        storageUsedMb: target.storageUsedMb,
        storagePct: target.storagePct,
        tripsCount: snap.tripsCount,
        snapshotNode: snap.snapshotNodeLabel,
        snapshotPath: snap.snapshotPath,
        snapshotUrl: snap.snapshotUrl,
        kind,
        status: 'success',
        message: `Auto cloud backup saved (${snap.tripsCount} trips, ${snap.filesCount} media refs) -> ${snap.snapshotNodeLabel}`,
      });
      statusDoc.history = statusDoc.history.slice(0, 15);
      snapshotTriggeredNow = true;
      lastActionMessage = `Cloud snapshot saved to ${snap.snapshotNodeLabel} (${snap.tripsCount} trips, ${snap.filesCount} files).`;
    } catch (e: any) {
      statusDoc.history.unshift({
        id: `${Date.now()}_${target.id}_err`,
        timestamp: nowIso,
        nodeId: target.id,
        nodeLabel: target.label,
        triggerReason: reason,
        storageUsedMb: target.storageUsedMb,
        storagePct: target.storagePct,
        tripsCount: target.tripsCount,
        snapshotNode: 'Error',
        snapshotPath: '',
        snapshotUrl: '',
        kind,
        status: 'error',
        message: e.message || 'Auto-backup failed',
      });
      statusDoc.history = statusDoc.history.slice(0, 15);
      lastActionMessage = e.message || 'Auto-backup failed';
    }
  }

  await writeAutoBackupStatus(statusDoc).catch(() => {});

  const todayIst = getTodayIst();
  const pcZipDownloadedToday = Boolean(
    statusDoc.lastPcZipDownloadedAt &&
      new Date(new Date(statusDoc.lastPcZipDownloadedAt).getTime() + 5.5 * 3600 * 1000)
        .toISOString()
        .slice(0, 10) === todayIst
  );

  return {
    settings: {
      autoBackupEnabled: enabled,
      autoBackupThresholdPct: thresholdPct,
      autoDownloadZipOnPortal: settings.autoDownloadZipOnPortal !== false,
      storageThresholdMb: storageCapMb,
      dbRowThreshold: dbRowCap,
    },
    forecast: {
      healthyNodeCount: healthyNodes.length,
      totalRawCapMb,
      totalSafeCapMb,
      totalStorageUsedMb,
      totalRawFreeMb,
      totalSafeFreeMb,
      totalTrips,
      totalDbRowCap,
      totalDbRowsFree,
      observedPerTripMb,
      dailyMbAt100Users,
      estimatedDaysLeftRawAt100Users,
      estimatedDaysLeftSafeAt100Users,
      estimatedDaysUntil80PctTrigger,
    },
    nodes: enrichedNodes,
    triggeredNodes,
    needsAttention: triggeredNodes.length > 0,
    pcZipPendingDownload: triggeredNodes.length > 0 && !pcZipDownloadedToday,
    snapshotTriggeredNow,
    lastActionMessage,
    status: statusDoc,
  };
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const isCron = searchParams.get('cron') === '1';
  const hasVercelCronHeader = request.headers.get('x-vercel-cron') === '1';
  const cronSecret = process.env.CRON_SECRET;
  const hasSecret = Boolean(
    cronSecret && request.headers.get('authorization') === `Bearer ${cronSecret}`
  );

  if (!(isCron && (hasVercelCronHeader || hasSecret))) {
    const denied = checkAttendanceRole(request);
    if (denied) return denied;
  }

  try {
    const result = await evaluateAndMaybeBackup(false, 'auto_threshold');
    return NextResponse.json(result);
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Auto-backup check failed' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const denied = checkAttendanceRole(request, body?.viewerRole);
    if (denied) return denied;

    if (body.action === 'run_now') {
      const result = await evaluateAndMaybeBackup(true, 'manual_test');
      return NextResponse.json({
        ok: true,
        ...result,
      });
    }

    if (body.action === 'mark_pc_zip_downloaded') {
      const statusDoc = await readAutoBackupStatus();
      const nowIso = new Date().toISOString();
      statusDoc.lastPcZipDownloadedAt = nowIso;
      statusDoc.history.unshift({
        id: `${Date.now()}_pc_zip`,
        timestamp: nowIso,
        nodeId: 'all',
        nodeLabel: 'Admin PC (.zip)',
        triggerReason: body.triggerReason || 'Automatic/Manual PC .zip backup completed',
        storageUsedMb: Number(body.storageUsedMb || 0),
        storagePct: Number(body.storagePct || 0),
        tripsCount: Number(body.tripsCount || 0),
        snapshotNode: 'Local PC Download',
        snapshotPath: body.fileName || `FuelAutopilot_Backup_${getTodayIst()}.zip`,
        snapshotUrl: '',
        kind: 'pc_zip_downloaded',
        status: 'success',
        message: `Full portable .zip saved to Admin PC (${body.fileName || 'archive.zip'})`,
      });
      statusDoc.history = statusDoc.history.slice(0, 15);
      await writeAutoBackupStatus(statusDoc);
      return NextResponse.json({ ok: true, status: statusDoc });
    }

    if (body.action === 'dismiss_alert') {
      const statusDoc = await readAutoBackupStatus();
      statusDoc.alertDismissedAt = new Date().toISOString();
      await writeAutoBackupStatus(statusDoc);
      return NextResponse.json({ ok: true, status: statusDoc });
    }

    return NextResponse.json({ error: 'Unknown auto-backup action' }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Auto-backup POST failed' }, { status: 500 });
  }
}
