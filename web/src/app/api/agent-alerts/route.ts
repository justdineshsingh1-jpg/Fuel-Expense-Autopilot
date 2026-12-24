import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { upsertLivePosition } from '@/lib/livePositionStore';
import { getAllowedUserIdsForViewer } from '@/lib/teamScope';
import { normalizeCaptureTimestampToUtc } from '@/lib/attendanceStore';

export const dynamic = 'force-dynamic';

const ALERTS_PATH = 'alerts/agent_alerts.json';
const MAX_ALERTS = 250;

function getIstDateStr(isoOrDate?: string | Date | null): string {
  const d = isoOrDate ? new Date(isoOrDate) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  return new Date(d.getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export interface AgentAlertRecord {
  id: string;
  user_id: string;
  trip_id?: string | null;
  employee_name: string;
  employee_code: string;
  event_type: 'app_closed' | 'agent_offline' | 'agent_online';
  message: string;
  lat?: number | null;
  lng?: number | null;
  timestamp: string;
  read: boolean;
  isLive?: boolean;
}

async function loadStoredAlerts(): Promise<AgentAlertRecord[]> {
  try {
    const { data, error } = await supabaseAdmin.storage
      .from('fuel-receipts')
      .download(ALERTS_PATH);
    if (!error && data) {
      const text = await data.text();
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) {
        return parsed;
      }
    }
  } catch (_) {}
  return [];
}

async function saveStoredAlerts(alerts: AgentAlertRecord[]): Promise<void> {
  const trimmed = alerts.slice(0, MAX_ALERTS);
  const buffer = Buffer.from(JSON.stringify(trimmed));
  await supabaseAdmin.storage
    .from('fuel-receipts')
    .upload(ALERTS_PATH, buffer, {
      contentType: 'application/json',
      upsert: true,
    });
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const viewerId = searchParams.get('viewerId');
    const viewerRole = searchParams.get('viewerRole');
    const allowedIds = await getAllowedUserIdsForViewer(viewerId, viewerRole);
    const allowedSet = allowedIds ? new Set(allowedIds) : null;

    const stored = await loadStoredAlerts();

    // Also inspect today's active shifts for heartbeat timeouts (> 12 mins without ping)
    const sixteenHoursAgo = new Date(Date.now() - 16 * 60 * 60 * 1000).toISOString();
    const { data: activeTrips } = await supabaseAdmin
      .from('trip_logs')
      .select('id, user_id, updated_at, created_at, start_lat, start_lng, users (full_name, employee_code)')
      .eq('approval_status', 'active')
      .gte('created_at', sixteenHoursAgo);

    const liveOfflineAlerts: AgentAlertRecord[] = [];
    const activeTripIds = new Set<string>();
    const nowMs = Date.now();
    const todayIst = getIstDateStr(new Date());

    for (const t of activeTrips || []) {
      activeTripIds.add(t.id);
      const lastPingStr = t.updated_at || t.created_at;
      const lastPingMs = lastPingStr ? new Date(lastPingStr).getTime() : 0;
      const elapsedMins = Math.floor((nowMs - lastPingMs) / 60000);
      if (lastPingMs > 0 && elapsedMins >= 12) {
        const userObj: any = Array.isArray(t.users) ? t.users[0] : t.users;
        const empName = userObj?.full_name || 'Field Agent';
        const empCode = userObj?.employee_code || '';
        liveOfflineAlerts.push({
          id: `live_offline_${t.id}`,
          user_id: t.user_id,
          trip_id: t.id,
          employee_name: empName,
          employee_code: empCode,
          event_type: 'agent_offline',
          message: `${empName} appears offline during active shift (no signal for ${elapsedMins} min).`,
          lat: t.start_lat,
          lng: t.start_lng,
          timestamp: lastPingStr,
          read: false,
          isLive: true,
        });
      }
    }

    // Scope notifications to today's IST alerts (or any alert tied to a still-active shift)
    // so previous days' ended-shift alerts never remain unread or flood the bell counter.
    const relevantStored = stored.filter((a) => {
      const alertDayIst = getIstDateStr(a.timestamp);
      const isActiveShiftAlert = Boolean(a.trip_id && activeTripIds.has(a.trip_id));
      return alertDayIst === todayIst || isActiveShiftAlert;
    });

    const combined = [...liveOfflineAlerts, ...relevantStored].filter((a) =>
      allowedSet ? allowedSet.has(a.user_id) : true
    );
    const unreadCount = combined.filter((a) => !a.read).length;

    return NextResponse.json({
      alerts: combined.slice(0, MAX_ALERTS),
      unreadCount,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const userId = body.user_id?.toString() || '';
    const tripId = body.trip_id?.toString() || null;
    const eventType = (body.event_type?.toString() || 'heartbeat').toLowerCase();
    const lat = body.lat !== undefined && body.lat !== null ? Number(body.lat) : null;
    const lng = body.lng !== undefined && body.lng !== null ? Number(body.lng) : null;
    const timestamp = normalizeCaptureTimestampToUtc(body.timestamp?.toString());

    if (!userId) {
      return NextResponse.json({ error: 'user_id is required' }, { status: 400 });
    }

    // Store real-time coordinates snapshot when present (heartbeat / app_closed / online)
    if (lat !== null && lng !== null && lat !== 0 && lng !== 0) {
      await upsertLivePosition({
        user_id: userId,
        trip_id: tripId,
        lat,
        lng,
        accuracy: body.accuracy !== undefined ? Number(body.accuracy) : null,
        speed: body.speed !== undefined ? Number(body.speed) : null,
        distance_km: body.distance_km !== undefined ? Number(body.distance_km) : null,
        event_type: eventType,
        timestamp,
        address: body.address?.toString() || null,
      });
    }

    // Update heartbeat timestamp on active trip_logs row so live offline monitor stays accurate
    const nowIso = new Date().toISOString();
    const isUuid = tripId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tripId);
    if (isUuid) {
      await supabaseAdmin
        .from('trip_logs')
        .update({ updated_at: nowIso })
        .eq('id', tripId)
        .eq('approval_status', 'active');
    } else {
      await supabaseAdmin
        .from('trip_logs')
        .update({ updated_at: nowIso })
        .eq('user_id', userId)
        .eq('approval_status', 'active');
    }

    if (eventType === 'heartbeat' || eventType === 'presence') {
      return NextResponse.json({ ok: true, heartbeat: nowIso });
    }

    // Lookup employee metadata
    const { data: userRow } = await supabaseAdmin
      .from('users')
      .select('full_name, employee_code')
      .eq('id', userId)
      .maybeSingle();

    const empName = userRow?.full_name || 'Field Agent';
    const empCode = userRow?.employee_code || '';

    let defaultMsg = `${empName} status update.`;
    if (eventType === 'app_closed') {
      defaultMsg = `${empName} closed the Fuel App while shift was active (background tracking active).`;
    } else if (eventType === 'agent_offline') {
      defaultMsg = `${empName} lost internet connection (offline mode active).`;
    } else if (eventType === 'agent_online') {
      defaultMsg = `${empName} is back online and synced route updates.`;
    }

    const newAlert: AgentAlertRecord = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      user_id: userId,
      trip_id: tripId,
      employee_name: empName,
      employee_code: empCode,
      event_type:
        eventType === 'app_closed' || eventType === 'agent_offline' || eventType === 'agent_online'
          ? eventType
          : 'agent_offline',
      message: body.message?.toString() || defaultMsg,
      lat,
      lng,
      timestamp,
      read: false,
    };

    const existing = await loadStoredAlerts();
    const cutoffMs = Date.now() - 48 * 60 * 60 * 1000;
    const recentExisting = existing.filter((a) => {
      const tMs = new Date(a.timestamp).getTime();
      return Number.isFinite(tMs) && tMs >= cutoffMs;
    });

    // Deduplicate consecutive identical alerts for the same agent within 15 minutes
    const latestForUser = recentExisting.find((a) => a.user_id === userId);
    const isDuplicate =
      latestForUser &&
      latestForUser.event_type === newAlert.event_type &&
      Math.abs(new Date(newAlert.timestamp).getTime() - new Date(latestForUser.timestamp).getTime()) < 15 * 60 * 1000;

    if (!isDuplicate) {
      await saveStoredAlerts([newAlert, ...recentExisting]);
    }

    return NextResponse.json({ ok: true, alert: newAlert });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    const body = await request.json();
    const viewerId = body.viewerId?.toString() || null;
    const viewerRole = body.viewerRole?.toString() || null;
    const allowedIds = await getAllowedUserIdsForViewer(viewerId, viewerRole);
    const allowedSet = allowedIds ? new Set(allowedIds) : null;

    const existing = await loadStoredAlerts();
    const cutoffMs = Date.now() - 48 * 60 * 60 * 1000;
    const recentExisting = existing.filter((a) => {
      const tMs = new Date(a.timestamp).getTime();
      return Number.isFinite(tMs) && tMs >= cutoffMs;
    });
    const updated = body.markAllRead
      ? recentExisting.map((a) => (allowedSet && !allowedSet.has(a.user_id) ? a : { ...a, read: true }))
      : recentExisting.map((a) => (a.id === body.id ? { ...a, read: true } : a));

    await saveStoredAlerts(updated);
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
