import { supabaseAdmin } from './supabaseAdmin';

const CACHE_OBJECT_PATH = 'map_history/route_locations_cache.json';

interface RouteLocationCache {
  tripLocations: Record<string, string>;
  coords: Record<string, string>;
}

export interface SampleablePoint {
  lat: number;
  lng: number;
  address?: string | null;
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371.0;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Selects 3 to 5 evenly distance-spaced points along a route by dividing total KM:
 * e.g., ~24 KM -> 4 locations (~6 KM each), ~40 KM -> 4 locations (~8-10 KM each), >42 KM -> 5 locations.
 */
export function samplePointsByDistance(
  waypoints: SampleablePoint[],
  claimedKm: number
): SampleablePoint[] {
  const valid = waypoints.filter(
    (w) =>
      typeof w.lat === 'number' &&
      typeof w.lng === 'number' &&
      w.lat !== 0 &&
      w.lng !== 0
  );
  if (valid.length === 0) return [];
  if (valid.length === 1) return [valid[0]];

  const cumDist: number[] = [0];
  for (let i = 1; i < valid.length; i++) {
    const d = haversineKm(valid[i - 1].lat, valid[i - 1].lng, valid[i].lat, valid[i].lng);
    cumDist.push(cumDist[i - 1] + d);
  }
  const routeKm = cumDist[cumDist.length - 1];
  const effectiveKm = routeKm > 0.5 ? routeKm : claimedKm;

  let targetCount = 3;
  if (effectiveKm < 2) targetCount = 2;
  else if (effectiveKm < 20) targetCount = 3;
  else if (effectiveKm <= 42) targetCount = 4;
  else targetCount = 5;

  targetCount = Math.min(targetCount, valid.length);
  const picked: SampleablePoint[] = [];

  if (routeKm < 0.5) {
    // Fallback evenly by index when only sparse endpoints exist
    for (let k = 0; k < targetCount; k++) {
      const idx = Math.min(
        valid.length - 1,
        Math.round((k * (valid.length - 1)) / Math.max(1, targetCount - 1))
      );
      const pt = valid[idx];
      if (!picked.some((p) => haversineKm(p.lat, p.lng, pt.lat, pt.lng) < 0.35)) {
        picked.push(pt);
      }
    }
    return picked.length > 0 ? picked : [valid[0]];
  }

  for (let k = 0; k < targetCount; k++) {
    const targetD = (routeKm * k) / Math.max(1, targetCount - 1);
    let bestIdx = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < cumDist.length; i++) {
      const diff = Math.abs(cumDist[i] - targetD);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = i;
      }
    }
    const candidate = valid[bestIdx];
    const tooClose = picked.some(
      (p) => haversineKm(p.lat, p.lng, candidate.lat, candidate.lng) < 0.6
    );
    if (!tooClose || picked.length === 0) {
      picked.push(candidate);
    }
  }

  return picked;
}

function cleanAreaName(raw: string): string {
  return raw
    .replace(/\b(Assam|India|\d{6})\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractDistinctAddresses(addrs: Array<string | null | undefined>, maxItems = 5): string {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const a of addrs) {
    if (!a) continue;
    const trimmed = cleanAreaName(a);
    if (!trimmed || trimmed.length < 2) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
    if (result.length >= maxItems) break;
  }
  return result.join(', ');
}

export async function reverseGeocodeArea(
  lat: number,
  lng: number,
  coordCache: Record<string, string>
): Promise<string | null> {
  const bucketKey = `${lat.toFixed(3)},${lng.toFixed(3)}`;
  if (coordCache[bucketKey]) {
    return coordCache[bucketKey];
  }

  // 1. Primary fast lookup via ArcGIS World Reverse Geocoder (accurate Indian locality/village/ward names)
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1800);
    const res = await fetch(
      `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/reverseGeocode?f=json&location=${lng},${lat}`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      const addr = data?.address;
      if (addr) {
        const primary =
          addr.Neighborhood ||
          addr.District ||
          addr.City ||
          (addr.Address && addr.Address !== 'SH23' ? addr.Address : '') ||
          addr.Subregion;
        const secondary = addr.Subregion || addr.City;
        let label = cleanAreaName(primary || secondary || '');
        // Strip unhelpful pure highway numbers if a better locality/city exists
        if ((!label || /^SH\d+$/i.test(label) || /^NH\d+$/i.test(label)) && secondary) {
          label = cleanAreaName(secondary);
        }
        if (label) {
          coordCache[bucketKey] = label;
          return label;
        }
      }
    }
  } catch (_) {}

  // 2. Fallback to Nominatim zoom=18
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18`,
      {
        signal: controller.signal,
        headers: {
          'User-Agent': 'FuelExpenseAutopilot/1.0',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      }
    );
    clearTimeout(timer);
    if (res.ok) {
      const data = await res.json();
      const addr = data?.address;
      if (addr) {
        const primary =
          addr.suburb ||
          addr.neighbourhood ||
          addr.village ||
          addr.town ||
          addr.road ||
          addr.city ||
          addr.county;
        const label = cleanAreaName(primary || '');
        if (label) {
          coordCache[bucketKey] = label;
          return label;
        }
      }
    }
  } catch (_) {}

  return null;
}

export async function summarizeWaypointsLocations(
  waypoints: SampleablePoint[],
  claimedKm: number,
  coordCache: Record<string, string> = {}
): Promise<string | null> {
  const existingAddrs = waypoints
    .map((w) => w.address)
    .filter((a): a is string => typeof a === 'string' && a.trim().length > 2);

  if (existingAddrs.length >= 2) {
    // Pick up to 5 evenly distributed addresses if mobile app already saved many
    if (existingAddrs.length <= 5) {
      return extractDistinctAddresses(existingAddrs, 5);
    }
    const sampled: string[] = [];
    for (let k = 0; k < 5; k++) {
      const idx = Math.min(
        existingAddrs.length - 1,
        Math.round((k * (existingAddrs.length - 1)) / 4)
      );
      sampled.push(existingAddrs[idx]);
    }
    const joined = extractDistinctAddresses(sampled, 5);
    if (joined) return joined;
  }

  const samples = samplePointsByDistance(waypoints, claimedKm);
  if (samples.length === 0) return null;

  const names = await Promise.all(
    samples.map((pt) =>
      pt.address && pt.address.trim().length > 2
        ? Promise.resolve(pt.address.trim())
        : reverseGeocodeArea(pt.lat, pt.lng, coordCache)
    )
  );
  const summary = extractDistinctAddresses(names, 5);
  return summary || null;
}

async function loadCache(): Promise<RouteLocationCache> {
  try {
    const { data, error } = await supabaseAdmin.storage
      .from('fuel-receipts')
      .download(CACHE_OBJECT_PATH);
    if (!error && data) {
      const parsed = JSON.parse(await data.text());
      return {
        tripLocations: parsed?.tripLocations && typeof parsed.tripLocations === 'object' ? parsed.tripLocations : {},
        coords: parsed?.coords && typeof parsed.coords === 'object' ? parsed.coords : {},
      };
    }
  } catch (_) {}
  return { tripLocations: {}, coords: {} };
}

async function saveCache(cache: RouteLocationCache): Promise<void> {
  try {
    // Keep cache compact (last ~3,000 trips and ~4,000 coordinate buckets)
    const tripKeys = Object.keys(cache.tripLocations);
    if (tripKeys.length > 3000) {
      for (const k of tripKeys.slice(0, tripKeys.length - 3000)) {
        delete cache.tripLocations[k];
      }
    }
    const coordKeys = Object.keys(cache.coords);
    if (coordKeys.length > 4000) {
      for (const k of coordKeys.slice(0, coordKeys.length - 4000)) {
        delete cache.coords[k];
      }
    }
    await supabaseAdmin.storage
      .from('fuel-receipts')
      .upload(CACHE_OBJECT_PATH, Buffer.from(JSON.stringify(cache)), {
        contentType: 'application/json',
        upsert: true,
      });
  } catch (_) {}
}

export async function updateCachedTripLocation(
  tripId: string,
  waypoints: SampleablePoint[],
  claimedKm: number
): Promise<void> {
  if (!tripId || !Array.isArray(waypoints) || waypoints.length === 0) return;
  try {
    const cache = await loadCache();
    const summary = await summarizeWaypointsLocations(waypoints, claimedKm, cache.coords);
    if (summary) {
      cache.tripLocations[tripId] = summary;
      await saveCache(cache);
    }
  } catch (_) {}
}

export interface TripLocationInput {
  id: string;
  misc_particulars?: string | null;
  distance_km?: number | string | null;
  start_reading?: number | string | null;
  end_reading?: number | string | null;
  start_lat?: number | string | null;
  start_lng?: number | string | null;
  end_lat?: number | string | null;
  end_lng?: number | string | null;
}

/**
 * Resolves 3-to-5 distance-sampled route addresses for trips missing location text.
 * Uses a single shared Storage JSON cache so repeated downloads and large All-Agents
 * exports stay near-instantaneous, only resolving uncached trips in bounded parallel batches.
 */
export async function resolveMissingTripLocations(
  trips: TripLocationInput[],
  maxUncachedTrips = 25
): Promise<Map<string, string>> {
  const resolved = new Map<string, string>();
  const needsLookup: TripLocationInput[] = [];

  for (const t of trips) {
    const p = (t.misc_particulars || '').trim();
    if (p && !p.toLowerCase().includes('ended via app')) {
      resolved.set(t.id, p);
    } else {
      needsLookup.push(t);
    }
  }

  if (needsLookup.length === 0) return resolved;

  const cache = await loadCache();
  const uncached: TripLocationInput[] = [];

  for (const t of needsLookup) {
    if (cache.tripLocations[t.id]) {
      resolved.set(t.id, cache.tripLocations[t.id]);
    } else {
      uncached.push(t);
    }
  }

  if (uncached.length === 0) return resolved;

  const batch = uncached.slice(0, maxUncachedTrips);
  let cacheDirty = false;
  const deadlineMs = Date.now() + 7000;
  const CONCURRENCY = 6;

  for (let i = 0; i < batch.length; i += CONCURRENCY) {
    if (Date.now() > deadlineMs) break;
    const chunk = batch.slice(i, i + CONCURRENCY);

    await Promise.allSettled(
      chunk.map(async (t) => {
        const sR = Number(t.start_reading || 0);
        const eR = Number(t.end_reading || sR);
        const claimedKm =
          t.distance_km !== null && t.distance_km !== undefined
            ? Number(t.distance_km)
            : Math.max(0, eR - sR);

        let waypoints: SampleablePoint[] = [];
        try {
          const { data: mapFile } = await supabaseAdmin.storage
            .from('fuel-receipts')
            .download(`map_history/${t.id}.json`);
          if (mapFile) {
            const parsed = JSON.parse(await mapFile.text());
            if (Array.isArray(parsed?.waypoints)) {
              waypoints = parsed.waypoints.map((w: any) => ({
                lat: Number(w.lat || 0),
                lng: Number(w.lng || 0),
                address: typeof w.address === 'string' ? w.address : null,
              }));
            }
          }
        } catch (_) {}

        // Fallback to start_lat/lng & end_lat/lng if map_history wasn't saved
        if (waypoints.length === 0) {
          const sLat = Number(t.start_lat || 0);
          const sLng = Number(t.start_lng || 0);
          const eLat = Number(t.end_lat || 0);
          const eLng = Number(t.end_lng || 0);
          if (sLat !== 0 && sLng !== 0) waypoints.push({ lat: sLat, lng: sLng });
          if (eLat !== 0 && eLng !== 0) waypoints.push({ lat: eLat, lng: eLng });
        }

        if (waypoints.length > 0) {
          const locSummary = await summarizeWaypointsLocations(
            waypoints,
            claimedKm,
            cache.coords
          );
          if (locSummary) {
            resolved.set(t.id, locSummary);
            cache.tripLocations[t.id] = locSummary;
            cacheDirty = true;
          }
        }
      })
    );
  }

  if (cacheDirty) {
    await saveCache(cache);
  }

  return resolved;
}

const globalGapStore = globalThis as unknown as {
  __osrmGapCache?: Map<string, Array<{ lat: number; lng: number }>>;
};
if (!globalGapStore.__osrmGapCache) {
  globalGapStore.__osrmGapCache = new Map();
}

async function fetchOsrmRoadSegment(
  p1: { lat: number; lng: number },
  p2: { lat: number; lng: number },
  straightKm: number
): Promise<Array<{ lat: number; lng: number }> | null> {
  const cache = globalGapStore.__osrmGapCache!;
  const key = `${p1.lat.toFixed(4)},${p1.lng.toFixed(4)}->${p2.lat.toFixed(4)},${p2.lng.toFixed(4)}`;
  if (cache.has(key)) {
    return cache.get(key) || null;
  }

  try {
    const url = `https://router.project-osrm.org/route/v1/driving/${p1.lng},${p1.lat};${p2.lng},${p2.lat}?overview=full&geometries=geojson`;
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), 2800);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(tid);
    if (!res.ok) return null;

    const json = await res.json();
    const route = json?.routes?.[0];
    const coords: number[][] = route?.geometry?.coordinates || [];
    const routeKm = Number(route?.distance || 0) / 1000;

    if (coords.length < 2 || routeKm > Math.max(straightKm * 3.5, straightKm + 1.5)) {
      return null;
    }

    const pts = coords.map(([lng, lat]) => ({ lat: Number(lat), lng: Number(lng) }));
    if (cache.size > 800) cache.clear();
    cache.set(key, pts);
    return pts;
  } catch {
    return null;
  }
}

/**
 * Snaps straight-line gaps (> 140 m) onto driving roads using OSRM geometry
 * so stationary wakeup delays or GPS dead spots never draw diagonal lines across buildings.
 */
export async function snapLargeGapsToRoads<
  T extends { lat: number; lng: number; timestamp?: string; mode?: string; address?: string; speed?: number; accuracy?: number }
>(waypoints: T[]): Promise<T[]> {
  if (!Array.isArray(waypoints) || waypoints.length < 2) return waypoints;

  const gaps: Array<{ idx: number; straightKm: number }> = [];
  for (let i = 1; i < waypoints.length; i++) {
    const p1 = waypoints[i - 1];
    const p2 = waypoints[i];
    const km = haversineKm(p1.lat, p1.lng, p2.lat, p2.lng);
    if (km > 0.14 && km <= 25.0) {
      gaps.push({ idx: i, straightKm: km });
    }
  }
  if (gaps.length === 0) return waypoints;

  // Resolve up to 8 largest gaps in parallel (cached in memory across 15s live polls)
  const targetGaps = [...gaps].sort((a, b) => b.straightKm - a.straightKm).slice(0, 8);
  const gapPolys = new Map<number, Array<{ lat: number; lng: number }>>();

  await Promise.allSettled(
    targetGaps.map(async ({ idx, straightKm }) => {
      const roadPts = await fetchOsrmRoadSegment(waypoints[idx - 1], waypoints[idx], straightKm);
      if (roadPts && roadPts.length >= 2) {
        gapPolys.set(idx, roadPts);
      }
    })
  );

  if (gapPolys.size === 0) return waypoints;

  const snapped: T[] = [waypoints[0]];
  for (let i = 1; i < waypoints.length; i++) {
    const roadPts = gapPolys.get(i);
    const p1 = waypoints[i - 1];
    const p2 = waypoints[i];

    if (roadPts && roadPts.length >= 2) {
      const t1 = p1.timestamp ? new Date(p1.timestamp).getTime() : 0;
      const t2 = p2.timestamp ? new Date(p2.timestamp).getTime() : 0;
      const validTimes = Number.isFinite(t1) && Number.isFinite(t2) && t2 > t1;

      const inner = roadPts.filter(
        (pt) => haversineKm(pt.lat, pt.lng, p1.lat, p1.lng) > 0.01 && haversineKm(pt.lat, pt.lng, p2.lat, p2.lng) > 0.01
      );
      inner.forEach((pt, k) => {
        const frac = (k + 1) / (inner.length + 1);
        const interpTs = validTimes ? new Date(Math.round(t1 + (t2 - t1) * frac)).toISOString() : p2.timestamp;
        snapped.push({
          ...p1,
          lat: pt.lat,
          lng: pt.lng,
          mode: 'transit',
          address: undefined,
          timestamp: interpTs,
        });
      });
    }
    snapped.push(p2);
  }
  return snapped;
}
