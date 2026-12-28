import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { supabaseAdmin } from './supabaseAdmin';

export type NodeId = 'primary' | 'secondary' | 'tertiary';
export type FailoverMode = 'auto' | NodeId;

export interface RemoteNodeConfig {
  id: NodeId;
  label: string;
  url: string;
  serviceKey: string;
  storageBucket: string;
  enabled: boolean;
  dbWriteEnabled: boolean;
}

export interface FailoverSettings {
  storageMode: FailoverMode;
  dbMode: FailoverMode;
  storageThresholdMb: number; // Auto-failover storage limit per node (e.g. 850 MB of 1,000 MB)
  dbRowThreshold: number; // Auto-failover DB trip row threshold per node (e.g. 40,000 rows)
  readMergeAllNodes: boolean;
  autoBackupEnabled?: boolean;
  autoBackupThresholdPct?: number; // Default 80 (% of capacity threshold)
  autoDownloadZipOnPortal?: boolean;
  secondary: Omit<RemoteNodeConfig, 'id'>;
  tertiary: Omit<RemoteNodeConfig, 'id'>;
  updatedAt?: string;
  updatedBy?: string;
}

export interface NodeHealthStats {
  id: NodeId;
  label: string;
  configured: boolean;
  enabled: boolean;
  healthy: boolean;
  usersCount: number;
  tripsCount: number;
  storageFilesCount: number;
  storageUsedMb: number;
  error?: string;
}

const FAILOVER_CONFIG_PATH = 'config/failover_settings.json';
const CACHE_TTL_MS = 60_000;

let cachedSettings: FailoverSettings | null = null;
let cachedAtMs = 0;

function defaultSettings(): FailoverSettings {
  const secUrl = process.env.SUPABASE_SECONDARY_URL || '';
  const secKey = process.env.SUPABASE_SECONDARY_SERVICE_KEY || '';
  const terUrl = process.env.SUPABASE_TERTIARY_URL || '';
  const terKey = process.env.SUPABASE_TERTIARY_SERVICE_KEY || '';

  return {
    storageMode: 'auto',
    dbMode: 'auto',
    storageThresholdMb: 850,
    dbRowThreshold: 40000,
    readMergeAllNodes: true,
    autoBackupEnabled: true,
    autoBackupThresholdPct: 80,
    autoDownloadZipOnPortal: true,
    secondary: {
      label: 'Database & Storage #2 (Secondary)',
      url: secUrl,
      serviceKey: secKey,
      storageBucket: process.env.SUPABASE_SECONDARY_BUCKET || 'fuel-receipts',
      enabled: Boolean(secUrl && secKey),
      dbWriteEnabled: Boolean(secUrl && secKey),
    },
    tertiary: {
      label: 'Database & Storage #3 (Tertiary)',
      url: terUrl,
      serviceKey: terKey,
      storageBucket: process.env.SUPABASE_TERTIARY_BUCKET || 'fuel-receipts',
      enabled: Boolean(terUrl && terKey),
      dbWriteEnabled: Boolean(terUrl && terKey),
    },
  };
}

export async function getFailoverSettings(forceRefresh = false): Promise<FailoverSettings> {
  const now = Date.now();
  if (!forceRefresh && cachedSettings && now - cachedAtMs < CACHE_TTL_MS) {
    return cachedSettings;
  }

  const base = defaultSettings();
  try {
    let rawText: string | null = null;
    const { data: signedData } = await supabaseAdmin.storage
      .from('fuel-receipts')
      .createSignedUrl(FAILOVER_CONFIG_PATH, 30);

    if (signedData?.signedUrl) {
      const bustUrl = `${signedData.signedUrl}&_t=${Date.now()}`;
      const res = await fetch(bustUrl, { cache: 'no-store' });
      if (res.ok) {
        rawText = await res.text();
      }
    }

    if (!rawText) {
      const { data, error } = await supabaseAdmin.storage
        .from('fuel-receipts')
        .download(FAILOVER_CONFIG_PATH);
      if (!error && data) {
        rawText = await data.text();
      }
    }

    if (rawText) {
      const parsed = JSON.parse(rawText);
      const merged: FailoverSettings = {
        storageMode: parsed.storageMode || base.storageMode,
        dbMode: parsed.dbMode || base.dbMode,
        storageThresholdMb: Number(parsed.storageThresholdMb || base.storageThresholdMb),
        dbRowThreshold: Number(parsed.dbRowThreshold || base.dbRowThreshold),
        readMergeAllNodes:
          parsed.readMergeAllNodes !== undefined ? Boolean(parsed.readMergeAllNodes) : true,
        autoBackupEnabled:
          parsed.autoBackupEnabled !== undefined ? Boolean(parsed.autoBackupEnabled) : true,
        autoBackupThresholdPct: Math.min(
          95,
          Math.max(50, Number(parsed.autoBackupThresholdPct || base.autoBackupThresholdPct || 80))
        ),
        autoDownloadZipOnPortal:
          parsed.autoDownloadZipOnPortal !== undefined ? Boolean(parsed.autoDownloadZipOnPortal) : true,
        secondary: {
          label: parsed.secondary?.label || base.secondary.label,
          url: base.secondary.url || parsed.secondary?.url || '',
          serviceKey: base.secondary.serviceKey || parsed.secondary?.serviceKey || '',
          storageBucket: parsed.secondary?.storageBucket || base.secondary.storageBucket,
          enabled:
            parsed.secondary?.enabled !== undefined
              ? Boolean(parsed.secondary.enabled)
              : Boolean(base.secondary.url || parsed.secondary?.url),
          dbWriteEnabled: Boolean(parsed.secondary?.dbWriteEnabled ?? base.secondary.dbWriteEnabled),
        },
        tertiary: {
          label: parsed.tertiary?.label || base.tertiary.label,
          url: base.tertiary.url || parsed.tertiary?.url || '',
          serviceKey: base.tertiary.serviceKey || parsed.tertiary?.serviceKey || '',
          storageBucket: parsed.tertiary?.storageBucket || base.tertiary.storageBucket,
          enabled:
            parsed.tertiary?.enabled !== undefined
              ? Boolean(parsed.tertiary.enabled)
              : Boolean(base.tertiary.url || parsed.tertiary?.url),
          dbWriteEnabled: Boolean(parsed.tertiary?.dbWriteEnabled ?? base.tertiary.dbWriteEnabled),
        },
        updatedAt: parsed.updatedAt,
        updatedBy: parsed.updatedBy,
      };
      cachedSettings = merged;
      cachedAtMs = now;
      return merged;
    }
  } catch (_) {}

  cachedSettings = base;
  cachedAtMs = now;
  return base;
}

export async function saveFailoverSettings(next: FailoverSettings): Promise<void> {
  const payload = {
    ...next,
    updatedAt: new Date().toISOString(),
  };
  const { error } = await supabaseAdmin.storage
    .from('fuel-receipts')
    .upload(FAILOVER_CONFIG_PATH, Buffer.from(JSON.stringify(payload, null, 2)), {
      contentType: 'application/json',
      upsert: true,
    });
  if (error) throw error;
  cachedSettings = payload;
  cachedAtMs = Date.now();
}

export function buildNodeClient(url: string, serviceKey: string): SupabaseClient | null {
  if (!url || !serviceKey) return null;
  return createClient(url.trim(), serviceKey.trim(), {
    global: {
      fetch: (input, init) => fetch(input, { ...init, cache: 'no-store' }),
    },
  });
}

export interface ActiveClientNode {
  id: NodeId;
  label: string;
  bucket: string;
  client: SupabaseClient;
}

export async function getAllConfiguredDbNodes(): Promise<ActiveClientNode[]> {
  const settings = await getFailoverSettings();
  const nodes: ActiveClientNode[] = [
    {
      id: 'primary',
      label: 'Primary Database (#1)',
      bucket: 'fuel-receipts',
      client: supabaseAdmin,
    },
  ];

  if (settings.readMergeAllNodes && settings.secondary.enabled && settings.secondary.url && settings.secondary.serviceKey) {
    const c = buildNodeClient(settings.secondary.url, settings.secondary.serviceKey);
    if (c) {
      nodes.push({
        id: 'secondary',
        label: settings.secondary.label,
        bucket: settings.secondary.storageBucket || 'fuel-receipts',
        client: c,
      });
    }
  }

  if (settings.readMergeAllNodes && settings.tertiary.enabled && settings.tertiary.url && settings.tertiary.serviceKey) {
    const c = buildNodeClient(settings.tertiary.url, settings.tertiary.serviceKey);
    if (c) {
      nodes.push({
        id: 'tertiary',
        label: settings.tertiary.label,
        bucket: settings.tertiary.storageBucket || 'fuel-receipts',
        client: c,
      });
    }
  }

  return nodes;
}

async function listFolderSizeRecursive(
  client: SupabaseClient,
  bucket: string,
  prefix: string,
  depth = 0
): Promise<{ files: number; bytes: number }> {
  if (depth > 2) return { files: 0, bytes: 0 };
  const { data, error } = await client.storage.from(bucket).list(prefix, { limit: 1000 });
  if (error || !data) return { files: 0, bytes: 0 };

  let files = 0;
  let bytes = 0;
  for (const item of data) {
    if (item.id === null) {
      const subPath = prefix ? `${prefix}/${item.name}` : item.name;
      const sub = await listFolderSizeRecursive(client, bucket, subPath, depth + 1);
      files += sub.files;
      bytes += sub.bytes;
    } else {
      files += 1;
      bytes += Number(item.metadata?.size || 0);
    }
  }
  return { files, bytes };
}

export async function measureNodeHealth(
  id: NodeId,
  label: string,
  client: SupabaseClient | null,
  bucket: string,
  enabled: boolean,
  includeExtraApkBucket = false
): Promise<NodeHealthStats> {
  if (!client) {
    return {
      id,
      label,
      configured: false,
      enabled: false,
      healthy: false,
      usersCount: 0,
      tripsCount: 0,
      storageFilesCount: 0,
      storageUsedMb: 0,
    };
  }

  try {
    const [uRes, tRes, storeRes, apksRes] = await Promise.all([
      client.from('users').select('id', { count: 'exact', head: true }),
      client.from('trip_logs').select('id', { count: 'exact', head: true }),
      listFolderSizeRecursive(client, bucket, ''),
      includeExtraApkBucket
        ? listFolderSizeRecursive(client, 'apks', '')
        : Promise.resolve({ files: 0, bytes: 0 }),
    ]);

    const totalBytes = storeRes.bytes + apksRes.bytes;
    const uErr = uRes.error
      ? uRes.error.message || (uRes.status === 403 ? 'HTTP 403: Grant table privileges to service_role' : `Error ${uRes.status}`)
      : '';
    const tErr = tRes.error
      ? tRes.error.message || (tRes.status === 403 ? 'HTTP 403: Grant table privileges to service_role' : `Error ${tRes.status}`)
      : '';
    const errMsg = uErr || tErr || undefined;
    return {
      id,
      label,
      configured: true,
      enabled,
      healthy: !errMsg,
      usersCount: uRes.count || 0,
      tripsCount: tRes.count || 0,
      storageFilesCount: storeRes.files + apksRes.files,
      storageUsedMb: Number((totalBytes / (1024 * 1024)).toFixed(2)),
      ...(errMsg ? { error: errMsg } : {}),
    };
  } catch (e: any) {
    return {
      id,
      label,
      configured: true,
      enabled,
      healthy: false,
      usersCount: 0,
      tripsCount: 0,
      storageFilesCount: 0,
      storageUsedMb: 0,
      error: e.message || 'Connection failed',
    };
  }
}

/**
 * Selects ordered storage failover targets: [preferred, fallback1, fallback2].
 * Automatically routes away from Primary once threshold is exceeded when mode === 'auto'.
 */
export async function getOrderedStorageTargets(): Promise<ActiveClientNode[]> {
  const settings = await getFailoverSettings();

  const primary: ActiveClientNode = {
    id: 'primary',
    label: 'Primary Storage (#1)',
    bucket: 'fuel-receipts',
    client: supabaseAdmin,
  };

  const secondaryClient =
    settings.secondary.enabled && settings.secondary.url && settings.secondary.serviceKey
      ? buildNodeClient(settings.secondary.url, settings.secondary.serviceKey)
      : null;
  const secondary: ActiveClientNode | null = secondaryClient
    ? {
        id: 'secondary',
        label: settings.secondary.label,
        bucket: settings.secondary.storageBucket || 'fuel-receipts',
        client: secondaryClient,
      }
    : null;

  const tertiaryClient =
    settings.tertiary.enabled && settings.tertiary.url && settings.tertiary.serviceKey
      ? buildNodeClient(settings.tertiary.url, settings.tertiary.serviceKey)
      : null;
  const tertiary: ActiveClientNode | null = tertiaryClient
    ? {
        id: 'tertiary',
        label: settings.tertiary.label,
        bucket: settings.tertiary.storageBucket || 'fuel-receipts',
        client: tertiaryClient,
      }
    : null;

  const available = [primary, secondary, tertiary].filter((x): x is ActiveClientNode => Boolean(x));

  if (settings.storageMode !== 'auto') {
    const chosen = available.find((n) => n.id === settings.storageMode);
    if (chosen) {
      return [chosen, ...available.filter((n) => n.id !== chosen.id)];
    }
    return available;
  }

  // Auto threshold check only if a secondary or tertiary node is actually available
  if (available.length > 1) {
    try {
      const pStats = await measureNodeHealth('primary', primary.label, primary.client, primary.bucket, true, true);
      if (pStats.storageUsedMb >= settings.storageThresholdMb && secondary) {
        const sStats = await measureNodeHealth(
          'secondary',
          secondary.label,
          secondary.client,
          secondary.bucket,
          true
        );
        if (sStats.healthy && sStats.storageUsedMb < settings.storageThresholdMb) {
          return [secondary, tertiary, primary].filter((x): x is ActiveClientNode => Boolean(x));
        }
        if (tertiary) {
          return [tertiary, secondary, primary];
        }
      }
    } catch (_) {}
  }

  return available;
}

export async function getOrderedDbWriteTargets(): Promise<ActiveClientNode[]> {
  const settings = await getFailoverSettings();
  const primary: ActiveClientNode = {
    id: 'primary',
    label: 'Primary Database (#1)',
    bucket: 'fuel-receipts',
    client: supabaseAdmin,
  };

  const secondary: ActiveClientNode | null =
    settings.secondary.enabled && settings.secondary.dbWriteEnabled && settings.secondary.url && settings.secondary.serviceKey
      ? (() => {
          const c = buildNodeClient(settings.secondary.url, settings.secondary.serviceKey);
          return c ? { id: 'secondary', label: settings.secondary.label, bucket: settings.secondary.storageBucket || 'fuel-receipts', client: c } : null;
        })()
      : null;

  const tertiary: ActiveClientNode | null =
    settings.tertiary.enabled && settings.tertiary.dbWriteEnabled && settings.tertiary.url && settings.tertiary.serviceKey
      ? (() => {
          const c = buildNodeClient(settings.tertiary.url, settings.tertiary.serviceKey);
          return c ? { id: 'tertiary', label: settings.tertiary.label, bucket: settings.tertiary.storageBucket || 'fuel-receipts', client: c } : null;
        })()
      : null;

  const available = [primary, secondary, tertiary].filter((x): x is ActiveClientNode => Boolean(x));
  if (settings.dbMode !== 'auto') {
    const chosen = available.find((n) => n.id === settings.dbMode);
    if (chosen) return [chosen, ...available.filter((n) => n.id !== chosen.id)];
    return available;
  }

  if (available.length > 1) {
    try {
      const { count } = await supabaseAdmin.from('trip_logs').select('id', { count: 'exact', head: true });
      if ((count || 0) >= settings.dbRowThreshold && secondary) {
        return [secondary, tertiary, primary].filter((x): x is ActiveClientNode => Boolean(x));
      }
    } catch (_) {}
  }

  return available;
}
