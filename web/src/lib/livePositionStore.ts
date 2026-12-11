import { supabaseAdmin } from './supabaseAdmin';

const LIVE_POSITIONS_PATH = 'live/agent_positions.json';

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
    // Never overwrite fresher live distance with null
    existing[snapshot.user_id] = {
      ...prev,
      ...snapshot,
      distance_km:
        snapshot.distance_km !== undefined && snapshot.distance_km !== null
          ? snapshot.distance_km
          : prev?.distance_km ?? null,
      address: snapshot.address || prev?.address || null,
    };
    await supabaseAdmin.storage
      .from('fuel-receipts')
      .upload(LIVE_POSITIONS_PATH, Buffer.from(JSON.stringify(existing)), {
        contentType: 'application/json',
        upsert: true,
      });
  } catch (_) {}
}
