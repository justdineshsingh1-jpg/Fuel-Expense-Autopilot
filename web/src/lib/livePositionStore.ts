import { supabaseAdmin } from './supabaseAdmin';
import { normalizeCaptureTimestampToUtc, parseIstTimestampToIso } from './attendanceStore';

const BUCKET = 'fuel-receipts';
const LIVE_POSITIONS_PATH = 'live/agent_positions.json';
const LIVE_AGENTS_DIR = 'live/agents';

export interface LiveTrailPoint {
  lat: number;
  lng: number;
  timestamp: string;
  mode?: string;
  speed?: number | null;
}

export interface LivePositionSnapshot {
  user_id: string;
  trip_id?: string | null;
  lat: number;
  lng: number;
  accuracy?: number | null;
  speed?: number | null;
  distance_km?: number | null;
  event_type: string;
  timestamp: string;
  address?: string | null;
  trail?: LiveTrailPoint[];
}

function agentPosPath(userId: string): string {
  const safe = userId.replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${LIVE_AGENTS_DIR}/${safe}.json`;
}

function approxMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = (lat2 - lat1) * 111139.0;
  const dLng = (lng2 - lng1) * 111139.0 * Math.cos((lat1 * Math.PI) / 180);
  return Math.sqrt(dLat * dLat + dLng * dLng);
}

function toIstDateIso(isoStr?: string | null): string {
  if (!isoStr) return '';
  const ms = new Date(isoStr).getTime();
  if (Number.isNaN(ms)) return '';
  return new Date(ms + 5.5 * 60 * 60 * 1000).toISOString().substring(0, 10);
}

function normalizeSnapshotTimestamps(snap: LivePositionSnapshot): LivePositionSnapshot {
  return {
    ...snap,
    timestamp: normalizeCaptureTimestampToUtc(snap.timestamp),
    trail: Array.isArray(snap.trail)
      ? snap.trail.map((pt) => ({
          ...pt,
          timestamp: parseIstTimestampToIso(pt.timestamp) || pt.timestamp,
        }))
      : snap.trail,
  };
}

async function loadLegacyPositionsMap(): Promise<Record<string, LivePositionSnapshot>> {
  try {
    const { data, error } = await supabaseAdmin.storage.from(BUCKET).download(LIVE_POSITIONS_PATH);
    if (!error && data) {
      const parsed = JSON.parse(await data.text());
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch (_) {}
  return {};
}

export async function loadLivePositionForUser(userId: string): Promise<LivePositionSnapshot | null> {
  if (!userId) return null;
  try {
    const { data, error } = await supabaseAdmin.storage.from(BUCKET).download(agentPosPath(userId));
    if (!error && data) {
      const parsed = JSON.parse(await data.text());
      if (parsed && typeof parsed === 'object') return normalizeSnapshotTimestamps(parsed as LivePositionSnapshot);
    }
  } catch (_) {}
  const legacy = await loadLegacyPositionsMap();
  return legacy[userId] ? normalizeSnapshotTimestamps(legacy[userId]) : null;
}

/**
 * Loads live positions across agents using per-user sharded files (`live/agents/{userId}.json`)
 * so 200+ concurrent agents never contend on a single blob.
 */
export async function loadLivePositionsMap(options?: {
  includeTrails?: boolean;
  activeSinceIso?: string;
}): Promise<Record<string, LivePositionSnapshot>> {
  const includeTrails = options?.includeTrails ?? false;
  const activeSinceMs = options?.activeSinceIso ? new Date(options.activeSinceIso).getTime() : 0;
  const result: Record<string, LivePositionSnapshot> = {};

  try {
    const { data: files } = await supabaseAdmin.storage
      .from(BUCKET)
      .list(LIVE_AGENTS_DIR, { limit: 1000 });

    const targetFiles = (files || []).filter((f) => {
      if (!f.name || !f.name.endsWith('.json')) return false;
      if (activeSinceMs > 0 && f.updated_at) {
        const upMs = new Date(f.updated_at).getTime();
        if (!Number.isNaN(upMs) && upMs < activeSinceMs) return false;
      }
      return true;
    });

    const BATCH = 25;
    for (let i = 0; i < targetFiles.length; i += BATCH) {
      const slice = targetFiles.slice(i, i + BATCH);
      const downloads = await Promise.allSettled(
        slice.map(async (f) => {
          const { data, error } = await supabaseAdmin.storage
            .from(BUCKET)
            .download(`${LIVE_AGENTS_DIR}/${f.name}`);
          if (error || !data) return null;
          return JSON.parse(await data.text()) as LivePositionSnapshot;
        })
      );
      for (const d of downloads) {
        if (d.status === 'fulfilled' && d.value?.user_id) {
          const snap = normalizeSnapshotTimestamps(d.value);
          result[snap.user_id] = includeTrails ? snap : { ...snap, trail: undefined };
        }
      }
    }
  } catch (_) {}

  // Fallback for any agent whose last ping pre-dates sharding
  if (Object.keys(result).length === 0) {
    const legacy = await loadLegacyPositionsMap();
    for (const [uid, rawSnap] of Object.entries(legacy)) {
      if (!rawSnap) continue;
      const snap = normalizeSnapshotTimestamps(rawSnap);
      result[uid] = includeTrails ? snap : { ...snap, trail: undefined };
    }
  }

  return result;
}

/**
 * Writes ONLY this agent's sharded file (`live/agents/{userId}.json`) so 200+ concurrent
 * heartbeats/GPS pings never overwrite one another or hit Storage size bottlenecks.
 */
export async function upsertLivePosition(rawSnapshot: LivePositionSnapshot): Promise<void> {
  if (!rawSnapshot.user_id || !rawSnapshot.lat || !rawSnapshot.lng || rawSnapshot.lat === 0 || rawSnapshot.lng === 0) {
    return;
  }
  const snapshot: LivePositionSnapshot = {
    ...rawSnapshot,
    timestamp: normalizeCaptureTimestampToUtc(rawSnapshot.timestamp),
  };
  try {
    const prev = await loadLivePositionForUser(snapshot.user_id);

    const isStartingNew = snapshot.event_type === 'shift_start';
    const hasTrip = Boolean(snapshot.trip_id);
    const sameIstDate = prev?.timestamp
      ? toIstDateIso(prev.timestamp) === toIstDateIso(snapshot.timestamp)
      : false;
    const sameTrip = Boolean(
      !isStartingNew &&
        prev &&
        ((hasTrip && prev.trip_id === snapshot.trip_id) ||
          (!hasTrip && !prev.trip_id && sameIstDate))
    );
    const prevTrail: LiveTrailPoint[] = sameTrip && Array.isArray(prev?.trail) ? prev!.trail! : [];

    const nextTrail = [...prevTrail];
    const lastPt = nextTrail.length > 0 ? nextTrail[nextTrail.length - 1] : null;
    if (!lastPt || approxMeters(lastPt.lat, lastPt.lng, snapshot.lat, snapshot.lng) >= 3.0) {
      nextTrail.push({
        lat: snapshot.lat,
        lng: snapshot.lng,
        timestamp: snapshot.timestamp,
        mode: snapshot.event_type === 'shift_start' ? 'start' : 'transit',
        speed: snapshot.speed ?? null,
      });
    }
    const cappedTrail = nextTrail.length > 1500 ? nextTrail.slice(nextTrail.length - 1500) : nextTrail;

    const updatedSnap: LivePositionSnapshot = {
      ...snapshot,
      trip_id: snapshot.trip_id || null,
      distance_km:
        snapshot.distance_km !== undefined && snapshot.distance_km !== null
          ? snapshot.distance_km
          : sameTrip
            ? prev?.distance_km ?? 0
            : 0,
      address: snapshot.address || (sameTrip ? prev?.address : null) || null,
      trail: cappedTrail,
    };

    await supabaseAdmin.storage
      .from(BUCKET)
      .upload(agentPosPath(snapshot.user_id), Buffer.from(JSON.stringify(updatedSnap)), {
        contentType: 'application/json',
        upsert: true,
      });
  } catch (_) {}
}
