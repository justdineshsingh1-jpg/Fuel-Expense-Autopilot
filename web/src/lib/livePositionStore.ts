import { supabaseAdmin } from './supabaseAdmin';

const LIVE_POSITIONS_PATH = 'live/agent_positions.json';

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

function approxMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = (lat2 - lat1) * 111139.0;
  const dLng = (lng2 - lng1) * 111139.0 * Math.cos((lat1 * Math.PI) / 180);
  return Math.sqrt(dLat * dLat + dLng * dLng);
}

export async function loadLivePositionsMap(): Promise<Record<string, LivePositionSnapshot>> {
  try {
    const { data, error } = await supabaseAdmin.storage
      .from('fuel-receipts')
      .download(LIVE_POSITIONS_PATH);
    if (!error && data) {
      const parsed = JSON.parse(await data.text());
      if (parsed && typeof parsed === 'object') {
        return parsed;
      }
    }
  } catch (_) {}
  return {};
}

export async function upsertLivePosition(snapshot: LivePositionSnapshot): Promise<void> {
  if (!snapshot.user_id || !snapshot.lat || !snapshot.lng || snapshot.lat === 0 || snapshot.lng === 0) {
    return;
  }
  try {
    const existing = await loadLivePositionsMap();
    const prev = existing[snapshot.user_id];

    const sameTrip =
      prev &&
      ((snapshot.trip_id && prev.trip_id === snapshot.trip_id) ||
        (!snapshot.trip_id && !prev.trip_id));
    const prevTrail: LiveTrailPoint[] = sameTrip && Array.isArray(prev.trail) ? prev.trail : [];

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

    existing[snapshot.user_id] = {
      ...prev,
      ...snapshot,
      trip_id: snapshot.trip_id || prev?.trip_id || null,
      distance_km:
        snapshot.distance_km !== undefined && snapshot.distance_km !== null
          ? snapshot.distance_km
          : prev?.distance_km ?? null,
      address: snapshot.address || prev?.address || null,
      trail: cappedTrail,
    };

    await supabaseAdmin.storage
      .from('fuel-receipts')
      .upload(LIVE_POSITIONS_PATH, Buffer.from(JSON.stringify(existing)), {
        contentType: 'application/json',
        upsert: true,
      });
  } catch (_) {}
}
