import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { checkAttendanceRole } from '@/lib/attendanceAuth';
import { getAllConfiguredDbNodes } from '@/lib/failoverManager';

export const dynamic = 'force-dynamic';

const DEFAULT_BUCKET = 'fuel-receipts';

function extractStorageRef(rawUrl?: string | null): { bucket: string; path: string } | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  const match = trimmed.match(/\/storage\/v1\/object\/(?:public|sign)\/([^/?#]+)\/([^?#]+)/i);
  if (match) {
    return {
      bucket: decodeURIComponent(match[1]),
      path: decodeURIComponent(match[2]),
    };
  }
  return null;
}

function buildPublicDownloadUrl(bucket: string, storagePath: string): string {
  const baseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://isjsbwjxvpmmgwvvksit.supabase.co';
  const cleanPath = storagePath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `${baseUrl}/storage/v1/object/public/${encodeURIComponent(bucket)}/${cleanPath}`;
}

export async function GET(request: Request) {
  const denied = checkAttendanceRole(request);
  if (denied) return denied;

  try {
    const { searchParams } = new URL(request.url);
    const fromDate = searchParams.get('fromDate') || '2020-01-01';
    const toDate = searchParams.get('toDate') || new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
    const includeAttendance = searchParams.get('includeAttendance') !== '0';

    const nodes = await getAllConfiguredDbNodes();

    // 1. Fetch users cleanly (paginated)
    const users: any[] = [];
    const seenUsers = new Set<string>();
    let uOff = 0;
    while (uOff < 10000) {
      const { data, error } = await supabaseAdmin
        .from('users')
        .select('*')
        .order('full_name', { ascending: true })
        .range(uOff, uOff + 999);
      if (error || !data || data.length === 0) break;
      for (const u of data) {
        if (u.id && !seenUsers.has(u.id)) {
          seenUsers.add(u.id);
          users.push(u);
        }
      }
      if (data.length < 1000) break;
      uOff += 1000;
    }

    // 2. Fetch non-active trip_logs in requested date range across configured nodes
    const trips: any[] = [];
    const seenTrips = new Set<string>();
    for (const node of nodes) {
      let tOff = 0;
      while (tOff < 25000) {
        const { data, error } = await node.client
          .from('trip_logs')
          .select('*')
          .gte('log_date', fromDate)
          .lte('log_date', toDate)
          .neq('approval_status', 'active')
          .order('log_date', { ascending: true })
          .range(tOff, tOff + 999);
        if (error || !data || data.length === 0) break;
        for (const row of data) {
          if (row.id && !seenTrips.has(row.id)) {
            seenTrips.add(row.id);
            trips.push(row);
          }
        }
        if (data.length < 1000) break;
        tOff += 1000;
      }
    }

    // 3. Collect unique storage file entries (odometer images, fuel/misc bills, map_history routes)
    const fileMap = new Map<
      string,
      { zipPath: string; bucket: string; storagePath: string; downloadUrl: string; kind: string }
    >();

    const addFile = (bucket: string, storagePath: string, kind: string, explicitUrl?: string) => {
      if (!storagePath) return;
      const key = `${bucket}|${storagePath}`;
      if (fileMap.has(key)) return;
      fileMap.set(key, {
        zipPath: `files/${bucket}/${storagePath}`,
        bucket,
        storagePath,
        downloadUrl: explicitUrl || buildPublicDownloadUrl(bucket, storagePath),
        kind,
      });
    };

    for (const t of trips) {
      for (const col of ['start_odometer_image_url', 'end_odometer_image_url', 'fuel_bill_url', 'misc_bill_url'] as const) {
        const url = t[col];
        const ref = extractStorageRef(url);
        if (ref) {
          addFile(ref.bucket, ref.path, col, url);
        }
      }
      if (t.id) {
        addFile(DEFAULT_BUCKET, `map_history/${t.id}.json`, 'map_history');
      }
      if (t.user_id && t.log_date) {
        addFile(DEFAULT_BUCKET, `map_history/${t.user_id}_${t.log_date}.json`, 'map_history_date');
      }
    }

    // 4. Inline small attendance JSON files if requested
    const attendanceFiles: Record<string, any> = {};
    if (includeAttendance) {
      const staticAttPaths = [
        'attendance/devices.json',
        'attendance/office_staff.json',
        'attendance/policies.json',
        'attendance/leaves.json',
        'attendance/holidays.json',
        'attendance/corrections.json',
        'attendance/shift_templates.json',
        'attendance/weekly_patterns.json',
      ];
      const ymSet = new Set<string>();
      for (const t of trips) {
        if (t.log_date) ymSet.add(String(t.log_date).slice(0, 7));
      }
      ymSet.add(fromDate.slice(0, 7));
      ymSet.add(toDate.slice(0, 7));
      for (const ym of Array.from(ymSet)) {
        if (/^\d{4}-\d{2}$/.test(ym)) {
          staticAttPaths.push(`attendance/punches_${ym}.json`);
          staticAttPaths.push(`attendance/roster_${ym}.json`);
        }
      }

      await Promise.allSettled(
        staticAttPaths.map(async (p) => {
          const { data, error } = await supabaseAdmin.storage.from(DEFAULT_BUCKET).download(p);
          if (!error && data) {
            attendanceFiles[p] = JSON.parse(await data.text());
          }
        })
      );
    }

    return NextResponse.json({
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      fromDate,
      toDate,
      counts: {
        users: users.length,
        trips: trips.length,
        fileCandidates: fileMap.size,
        attendanceFiles: Object.keys(attendanceFiles).length,
      },
      users,
      trips,
      attendanceFiles,
      fileEntries: Array.from(fileMap.values()),
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Failed to build backup manifest' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const contentType = request.headers.get('content-type') || '';

    // Binary file restore upload (< 4 MB per photo / map JSON)
    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      const role = formData.get('viewerRole')?.toString();
      const denied = checkAttendanceRole(request, role);
      if (denied) return denied;

      const file = formData.get('file') as File | null;
      const bucket = formData.get('bucket')?.toString() || DEFAULT_BUCKET;
      const storagePath = formData.get('storagePath')?.toString() || '';
      if (!file || !storagePath) {
        return NextResponse.json({ error: 'file and storagePath are required' }, { status: 400 });
      }

      const buf = Buffer.from(await file.arrayBuffer());
      const contentTypeHint =
        storagePath.endsWith('.json')
          ? 'application/json'
          : storagePath.endsWith('.png')
          ? 'image/png'
          : 'image/jpeg';

      const { error } = await supabaseAdmin.storage.from(bucket).upload(storagePath, buf, {
        contentType: contentTypeHint,
        upsert: true,
      });
      if (error) throw error;
      return NextResponse.json({ ok: true, storagePath });
    }

    const body = await request.json();
    const denied = checkAttendanceRole(request, body.viewerRole);
    if (denied) return denied;

    const action = String(body.action || '');

    if (action === 'restore_trips_batch') {
      const incomingUsers: any[] = Array.isArray(body.users) ? body.users : [];
      const incomingTrips: any[] = Array.isArray(body.trips) ? body.trips : [];

      if (incomingUsers.length > 0) {
        await supabaseAdmin.from('users').upsert(incomingUsers, { onConflict: 'id', ignoreDuplicates: true });
      }

      if (incomingTrips.length > 0) {
        const cleanedTrips = incomingTrips.map((t) => {
          const copy = { ...t };
          delete copy.users;
          return copy;
        });
        const { error } = await supabaseAdmin
          .from('trip_logs')
          .upsert(cleanedTrips, { onConflict: 'id' });
        if (error) throw error;
      }

      return NextResponse.json({
        ok: true,
        restoredUsers: incomingUsers.length,
        restoredTrips: incomingTrips.length,
      });
    }

    if (action === 'restore_attendance') {
      const attendanceFiles: Record<string, any> = body.attendanceFiles || {};
      const keys = Object.keys(attendanceFiles);
      for (const path of keys) {
        if (!path.startsWith('attendance/') || !path.endsWith('.json')) continue;
        await supabaseAdmin.storage
          .from(DEFAULT_BUCKET)
          .upload(path, Buffer.from(JSON.stringify(attendanceFiles[path], null, 2)), {
            contentType: 'application/json',
            upsert: true,
          });
      }
      return NextResponse.json({ ok: true, restoredAttendanceFiles: keys.length });
    }

    if (action === 'purge_archived_data') {
      if (body.confirmPhrase !== 'DELETE' || body.backupVerified !== true) {
        return NextResponse.json(
          { error: 'Safety check failed: backup confirmation and typing DELETE are required.' },
          { status: 400 }
        );
      }

      const fromDate = String(body.fromDate || '');
      const toDate = String(body.toDate || '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate)) {
        return NextResponse.json({ error: 'Valid fromDate and toDate are required.' }, { status: 400 });
      }

      const nodes = await getAllConfiguredDbNodes();
      let deletedTrips = 0;
      let deletedFiles = 0;

      for (const node of nodes) {
        const targetTrips: any[] = [];
        let offset = 0;
        while (offset < 25000) {
          const { data, error } = await node.client
            .from('trip_logs')
            .select('id, user_id, log_date, start_odometer_image_url, end_odometer_image_url, fuel_bill_url, misc_bill_url')
            .gte('log_date', fromDate)
            .lte('log_date', toDate)
            .neq('approval_status', 'active')
            .range(offset, offset + 999);
          if (error || !data || data.length === 0) break;
          targetTrips.push(...data);
          if (data.length < 1000) break;
          offset += 1000;
        }

        if (targetTrips.length === 0) continue;

        // 1. Delete associated Storage photos & route JSONs in chunks of 100
        const bucketPaths = new Map<string, Set<string>>();
        const queueDelete = (bucket: string, path: string) => {
          if (!path) return;
          if (!bucketPaths.has(bucket)) bucketPaths.set(bucket, new Set());
          bucketPaths.get(bucket)!.add(path);
        };

        for (const t of targetTrips) {
          for (const col of ['start_odometer_image_url', 'end_odometer_image_url', 'fuel_bill_url', 'misc_bill_url'] as const) {
            const ref = extractStorageRef(t[col]);
            if (ref) queueDelete(ref.bucket, ref.path);
          }
          if (t.id) queueDelete(node.bucket, `map_history/${t.id}.json`);
          if (t.user_id && t.log_date) queueDelete(node.bucket, `map_history/${t.user_id}_${t.log_date}.json`);
        }

        for (const [bucket, pathSet] of Array.from(bucketPaths.entries())) {
          const paths = Array.from(pathSet);
          for (let i = 0; i < paths.length; i += 100) {
            const chunk = paths.slice(i, i + 100);
            const { data: remData } = await node.client.storage.from(bucket).remove(chunk);
            deletedFiles += Array.isArray(remData) ? remData.length : chunk.length;
          }
        }

        // 2. Delete archived trip_logs rows in chunks of 200 (never touching active shifts or users)
        const ids = targetTrips.map((t) => t.id).filter(Boolean);
        for (let i = 0; i < ids.length; i += 200) {
          const idChunk = ids.slice(i, i + 200);
          const { error: delErr } = await node.client
            .from('trip_logs')
            .delete()
            .in('id', idChunk)
            .neq('approval_status', 'active');
          if (!delErr) deletedTrips += idChunk.length;
        }
      }

      // Optional purge of completed months' attendance punch/roster files if requested
      const purgeMonths: string[] = Array.isArray(body.purgeAttendanceMonths)
        ? body.purgeAttendanceMonths.filter((m: string) => /^\d{4}-\d{2}$/.test(m))
        : [];
      if (purgeMonths.length > 0) {
        const attPaths = purgeMonths.flatMap((ym) => [
          `attendance/punches_${ym}.json`,
          `attendance/roster_${ym}.json`,
        ]);
        const { data: remAtt } = await supabaseAdmin.storage.from(DEFAULT_BUCKET).remove(attPaths);
        deletedFiles += Array.isArray(remAtt) ? remAtt.length : 0;
      }

      return NextResponse.json({
        ok: true,
        deletedTrips,
        deletedFiles,
      });
    }

    return NextResponse.json({ error: 'Unsupported backup action' }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Backup operation failed' }, { status: 500 });
  }
}
