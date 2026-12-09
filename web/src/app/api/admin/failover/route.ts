import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import {
  buildNodeClient,
  FailoverSettings,
  getFailoverSettings,
  measureNodeHealth,
  NodeId,
  saveFailoverSettings,
} from '@/lib/failoverManager';

export const dynamic = 'force-dynamic';

function maskKey(key: string): string {
  if (!key || key.length < 12) return key ? '••••••' : '';
  return `${key.substring(0, 6)}••••••${key.substring(key.length - 4)}`;
}

export async function GET() {
  try {
    const settings = await getFailoverSettings(true);

    const secClient =
      settings.secondary.url && settings.secondary.serviceKey
        ? buildNodeClient(settings.secondary.url, settings.secondary.serviceKey)
        : null;
    const terClient =
      settings.tertiary.url && settings.tertiary.serviceKey
        ? buildNodeClient(settings.tertiary.url, settings.tertiary.serviceKey)
        : null;

    const [primaryStats, secondaryStats, tertiaryStats] = await Promise.all([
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

    return NextResponse.json({
      settings: {
        ...settings,
        secondary: {
          ...settings.secondary,
          serviceKey: maskKey(settings.secondary.serviceKey),
          hasKey: Boolean(settings.secondary.serviceKey),
        },
        tertiary: {
          ...settings.tertiary,
          serviceKey: maskKey(settings.tertiary.serviceKey),
          hasKey: Boolean(settings.tertiary.serviceKey),
        },
      },
      nodes: [primaryStats, secondaryStats, tertiaryStats],
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();

    // Action 1: Cleanup stale APKs on primary storage
    if (body.action === 'cleanup_apks') {
      let deletedCount = 0;
      const { data: apksList } = await supabaseAdmin.storage.from('apks').list('', { limit: 500 });
      const obsolete = (apksList || [])
        .map((x) => x.name)
        .filter((n) => n !== 'FuelExpenseAutopilot.apk' && n !== 'version.json' && n.endsWith('.apk'));
      if (obsolete.length > 0) {
        await supabaseAdmin.storage.from('apks').remove(obsolete);
        deletedCount += obsolete.length;
      }

      const { data: dlList } = await supabaseAdmin.storage.from('fuel-receipts').list('downloads', { limit: 500 });
      const obsoleteDl = (dlList || [])
        .map((x) => `downloads/${x.name}`)
        .filter((n) => n.endsWith('.apk'));
      if (obsoleteDl.length > 0) {
        await supabaseAdmin.storage.from('fuel-receipts').remove(obsoleteDl);
        deletedCount += obsoleteDl.length;
      }

      return NextResponse.json({
        ok: true,
        message: `Removed ${deletedCount} obsolete/duplicate APK files.`,
      });
    }

    // Action 2: Sync master users table from Primary -> Secondary / Tertiary node
    if (body.action === 'sync_users') {
      const targetNodeId: NodeId = body.targetNode === 'tertiary' ? 'tertiary' : 'secondary';
      const current = await getFailoverSettings(true);
      const nodeConf = targetNodeId === 'secondary' ? current.secondary : current.tertiary;
      const targetClient = buildNodeClient(nodeConf.url, nodeConf.serviceKey);
      if (!targetClient) {
        return NextResponse.json({ error: `Node ${targetNodeId} is not configured.` }, { status: 400 });
      }

      const { data: primaryUsers, error: uErr } = await supabaseAdmin.from('users').select('*');
      if (uErr) throw uErr;

      if (primaryUsers && primaryUsers.length > 0) {
        const { error: upsertErr } = await targetClient
          .from('users')
          .upsert(primaryUsers, { onConflict: 'id' });
        if (upsertErr) throw upsertErr;
      }

      return NextResponse.json({
        ok: true,
        message: `Synced ${primaryUsers?.length || 0} user accounts cleanly to ${targetNodeId}.`,
      });
    }

    // Action 3: Save failover configuration
    const current = await getFailoverSettings(true);
    const nextSecKey =
      body.secondary?.serviceKey && !String(body.secondary.serviceKey).includes('••••')
        ? String(body.secondary.serviceKey).trim()
        : current.secondary.serviceKey;
    const nextTerKey =
      body.tertiary?.serviceKey && !String(body.tertiary.serviceKey).includes('••••')
        ? String(body.tertiary.serviceKey).trim()
        : current.tertiary.serviceKey;

    const updated: FailoverSettings = {
      storageMode: body.storageMode || current.storageMode,
      dbMode: body.dbMode || current.dbMode,
      storageThresholdMb: Number(body.storageThresholdMb || current.storageThresholdMb),
      dbRowThreshold: Number(body.dbRowThreshold || current.dbRowThreshold),
      readMergeAllNodes:
        body.readMergeAllNodes !== undefined ? Boolean(body.readMergeAllNodes) : current.readMergeAllNodes,
      secondary: {
        label: body.secondary?.label || current.secondary.label,
        url: body.secondary?.url !== undefined ? String(body.secondary.url).trim() : current.secondary.url,
        serviceKey: nextSecKey,
        storageBucket: body.secondary?.storageBucket || current.secondary.storageBucket || 'fuel-receipts',
        enabled: Boolean(body.secondary?.enabled ?? current.secondary.enabled),
        dbWriteEnabled: Boolean(body.secondary?.dbWriteEnabled ?? current.secondary.dbWriteEnabled),
      },
      tertiary: {
        label: body.tertiary?.label || current.tertiary.label,
        url: body.tertiary?.url !== undefined ? String(body.tertiary.url).trim() : current.tertiary.url,
        serviceKey: nextTerKey,
        storageBucket: body.tertiary?.storageBucket || current.tertiary.storageBucket || 'fuel-receipts',
        enabled: Boolean(body.tertiary?.enabled ?? current.tertiary.enabled),
        dbWriteEnabled: Boolean(body.tertiary?.dbWriteEnabled ?? current.tertiary.dbWriteEnabled),
      },
      updatedBy: body.updatedBy || 'Admin',
    };

    await saveFailoverSettings(updated);
    return NextResponse.json({ ok: true, message: 'Multi-Database & Storage Failover settings saved.' });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Failover configuration error' }, { status: 500 });
  }
}
