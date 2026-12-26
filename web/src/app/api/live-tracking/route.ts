import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { loadLivePositionForUser, loadLivePositionsMap } from '@/lib/livePositionStore';
import { haversineKm, reverseGeocodeArea, snapLargeGapsToRoads, summarizeWaypointsLocations } from '@/lib/routeLocationResolver';
import { getAllowedUserIdsForViewer, getTeamMemberIdsForLeader } from '@/lib/teamScope';
import { parseIstTimestampToIso, resolveShiftTimestamp } from '@/lib/attendanceStore';

export const dynamic = 'force-dynamic';

const globalGeoStore = globalThis as unknown as {
  __liveMapGeoCache?: Record<string, string>;
};
if (!globalGeoStore.__liveMapGeoCache) {
  globalGeoStore.__liveMapGeoCache = {};
}

export interface LiveAgentStatusRecord {
  userId: string;
  employeeName: string;
  employeeCode: string;
  role: string;
  department: string;
  vehicleDetails: string;
  status: 'live' | 'app_closed' | 'offline' | 'ended' | 'idle';
  isShiftActive: boolean;
  tripId: string | null;
  logDate: string | null;
  approvalStatus: string | null;
  lat: number | null;
  lng: number | null;
  address: string;
  visitedLocations: string;
  speedMps: number;
  accuracyMeters: number | null;
  distanceKm: number;
  gpsDistanceKm: number;
  startReading: number | null;
  endReading: number | null;
  fuelAmount: number;
  miscAmount: number;
  startTime: string | null;
  lastUpdatedAt: string | null;
  minutesSinceSignal: number | null;
  waypoints: Array<{ lat: number; lng: number; timestamp?: string; mode?: string; address?: string }>;
}

function getTodayIstIso(): string {
  return new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().substring(0, 10);
}

function toIstDateIso(isoStr?: string | null): string {
  if (!isoStr) return '';
  const ms = new Date(isoStr).getTime();
  if (Number.isNaN(ms)) return '';
  return new Date(ms + 5.5 * 60 * 60 * 1000).toISOString().substring(0, 10);
}

function mergeWaypoints(
  base: Array<{ lat: number; lng: number; timestamp?: string; mode?: string; address?: string; speed?: number; accuracy?: number }>,
  extra: Array<{ lat: number; lng: number; timestamp?: string; mode?: string; address?: string; speed?: number; accuracy?: number }>
) {
  const combined = [...base, ...extra]
    .filter((w) => w && w.lat && w.lng && w.lat !== 0 && w.lng !== 0)
    .map((w) => ({
      ...w,
      timestamp: w.timestamp ? parseIstTimestampToIso(w.timestamp) || w.timestamp : w.timestamp,
    }));
  combined.sort((a, b) => {
    const tA = a.timestamp ? new Date(a.timestamp).getTime() : 0;
    const tB = b.timestamp ? new Date(b.timestamp).getTime() : 0;
    if (!Number.isNaN(tA) && !Number.isNaN(tB) && tA !== tB) return tA - tB;
    return String(a.timestamp || '').localeCompare(String(b.timestamp || ''));
  });
  const deduped: typeof combined = [];
  for (const pt of combined) {
    const prev = deduped.length > 0 ? deduped[deduped.length - 1] : null;
    if (!prev) {
      deduped.push(pt);
      continue;
    }
    const distM = haversineKm(prev.lat, prev.lng, pt.lat, pt.lng) * 1000;
    if (distM >= 2.0 || pt.mode === 'start' || pt.mode === 'end') {
      deduped.push(pt);
    }
  }
  return deduped;
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const todayIso = getTodayIstIso();
    const targetDate = searchParams.get('date') || todayIso;
    const targetUserId = searchParams.get('userId') || '';
    const focusUserId = searchParams.get('focusUserId') || '';
    const viewerId = searchParams.get('viewerId');
    const viewerRole = searchParams.get('viewerRole');
    const teamLeaderId = searchParams.get('teamLeaderId');
    const isToday = targetDate === todayIso;
    const includeRoutes = searchParams.get('includeRoutes') !== '0';

    const [allowedViewerIds, teamLeaderMemberIds] = await Promise.all([
      getAllowedUserIdsForViewer(viewerId, viewerRole),
      teamLeaderId && teamLeaderId !== 'ALL'
        ? getTeamMemberIdsForLeader(teamLeaderId)
        : Promise.resolve(null as string[] | null),
    ]);
    const allowedViewerSet = allowedViewerIds ? new Set(allowedViewerIds) : null;
    const teamLeaderMemberSet = teamLeaderMemberIds ? new Set(teamLeaderMemberIds) : null;
    if (allowedViewerSet && targetUserId && targetUserId !== 'ALL' && !allowedViewerSet.has(targetUserId)) {
      return NextResponse.json({
        serverTime: new Date().toISOString(),
        targetDate,
        isToday,
        agents: [],
      });
    }

    const sixteenHoursAgo = new Date(Date.now() - 16 * 60 * 60 * 1000).toISOString();

    const fetchUsers = async () => {
      const rows: any[] = [];
      let offset = 0;
      while (offset < 10000) {
        let q = supabaseAdmin
          .from('users')
          .select('id, full_name, employee_code, role, department, vehicle_details, reporting_to, is_active')
          .order('full_name', { ascending: true })
          .range(offset, offset + 999);
        if (targetUserId && targetUserId !== 'ALL') {
          q = q.eq('id', targetUserId);
        }
        const { data, error } = await q;
        if (error || !data || data.length === 0) break;
        rows.push(...data);
        if (data.length < 1000 || (targetUserId && targetUserId !== 'ALL')) break;
        offset += 1000;
      }
      return rows;
    };

    const fetchTrips = async () => {
      const rows: any[] = [];
      let offset = 0;
      while (offset < 5000) {
        let q = supabaseAdmin
          .from('trip_logs')
          .select(
            'id, user_id, log_date, start_reading, end_reading, distance_km, osrm_distance_km, osrm_calculated_km, fuel_amount, misc_amount, misc_particulars, approval_status, start_lat, start_lng, end_lat, end_lng, start_capture_timestamp, end_capture_timestamp, created_at, updated_at'
          )
          .order('created_at', { ascending: false })
          .range(offset, offset + 999);

        if (targetUserId && targetUserId !== 'ALL') {
          q = q.eq('user_id', targetUserId);
        }
        if (isToday) {
          q = q.or(
            `log_date.eq.${targetDate},and(approval_status.eq.active,created_at.gte.${sixteenHoursAgo})`
          );
        } else {
          q = q.eq('log_date', targetDate);
        }

        const { data, error } = await q;
        if (error || !data || data.length === 0) break;
        rows.push(...data);
        if (data.length < 1000) break;
        offset += 1000;
      }
      return rows;
    };

    const activeWindowIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    const [rawUsers, trips, liveMap, alertsRes] = await Promise.all([
      fetchUsers(),
      fetchTrips(),
      isToday
        ? loadLivePositionsMap({ includeTrails: false, activeSinceIso: activeWindowIso })
        : Promise.resolve({} as Record<string, any>),
      isToday
        ? supabaseAdmin.storage
            .from('fuel-receipts')
            .download('alerts/agent_alerts.json')
            .catch(() => ({ data: null }))
        : Promise.resolve({ data: null }),
    ]);

    const latestAlertByUser = new Map<string, { event_type: string; timestamp: string }>();
    if (alertsRes?.data) {
      try {
        const parsed = JSON.parse(await alertsRes.data.text());
        if (Array.isArray(parsed)) {
          for (const a of parsed) {
            if (a.user_id && !latestAlertByUser.has(a.user_id)) {
              latestAlertByUser.set(a.user_id, a);
            }
          }
        }
      } catch (_) {}
    }

    const activeTripByUser = new Map<string, any>();
    const latestTripByUser = new Map<string, any>();
    const routeTripsByUser = new Map<string, any[]>();

    for (const t of trips) {
      if (!t.user_id) continue;
      const isAbandoned = t.approval_status === 'abandoned';
      const movedKm = Math.max(
        Number(t.osrm_distance_km || 0),
        Number(t.osrm_calculated_km || 0),
        Number(t.distance_km || 0)
      );

      // Include non-abandoned trips, plus any same-day restarted shift that recorded real travel (> 0.2 KM)
      if (!isAbandoned || (t.log_date === targetDate && movedKm > 0.2)) {
        const list = routeTripsByUser.get(t.user_id) || [];
        list.push(t);
        routeTripsByUser.set(t.user_id, list);
      }

      if (isAbandoned) continue;
      if (!latestTripByUser.has(t.user_id)) {
        latestTripByUser.set(t.user_id, t);
      }
      if (t.approval_status === 'active' && !activeTripByUser.has(t.user_id)) {
        activeTripByUser.set(t.user_id, t);
      }
    }

    // Apply role & Team Leader scope (many-to-many) + include active app-logged-in users
    const users = rawUsers.filter((u: any) => {
      if (allowedViewerSet && !allowedViewerSet.has(u.id)) return false;
      if (teamLeaderMemberSet && !teamLeaderMemberSet.has(u.id)) return false;
      if (targetUserId && targetUserId !== 'ALL') return true;
      if (u.is_active === false) return false;
      if (u.role === 'field_agent') return true;
      if (activeTripByUser.has(u.id) || latestTripByUser.has(u.id)) return true;
      if (isToday && toIstDateIso(liveMap[u.id]?.timestamp) === targetDate && liveMap[u.id]?.lat && liveMap[u.id]?.lng) {
        return true;
      }
      return false;
    });

    // Fetch detailed route map_history + full live trail ONLY for the focused agent
    // (or specific single user) so 200-employee overview loads in <100 KB without any 40-agent cutoff.
    const effectiveFocusId: string | null =
      targetUserId && targetUserId !== 'ALL'
        ? targetUserId
        : focusUserId && users.some((u: any) => u.id === focusUserId)
        ? focusUserId
        : users.find((u: any) => activeTripByUser.has(u.id))?.id ||
          users.find((u: any) => latestTripByUser.has(u.id))?.id ||
          users.find((u: any) => liveMap[u.id]?.lat && liveMap[u.id]?.lng)?.id ||
          null;

    const activeWaypointsByUser = new Map<string, any[]>();
    if (includeRoutes && effectiveFocusId) {
      const [focusedFullSnap] = await Promise.all([
        isToday ? loadLivePositionForUser(effectiveFocusId) : Promise.resolve(null),
      ]);
      if (focusedFullSnap && isToday) {
        liveMap[effectiveFocusId] = focusedFullSnap;
      }

      const focusTrips = routeTripsByUser.get(effectiveFocusId) || [];
      if (focusTrips.length > 0) {
        const userTrips = [...focusTrips].sort((a, b) =>
          String(a.created_at || '').localeCompare(String(b.created_at || ''))
        );
        let stitched: any[] = [];
        const downloads = await Promise.allSettled(
          userTrips.slice(0, 6).map(async (t) => {
            const { data } = await supabaseAdmin.storage
              .from('fuel-receipts')
              .download(`map_history/${t.id}.json`);
            if (!data) return [];
            const parsed = JSON.parse(await data.text());
            return Array.isArray(parsed?.waypoints) ? parsed.waypoints : [];
          })
        );
        for (const d of downloads) {
          if (d.status === 'fulfilled' && d.value.length > 0) {
            stitched = mergeWaypoints(stitched, d.value);
          }
        }
        if (stitched.length > 0) {
          activeWaypointsByUser.set(effectiveFocusId, stitched);
        } else {
          const { data: byDate } = await supabaseAdmin.storage
            .from('fuel-receipts')
            .download(`map_history/${effectiveFocusId}_${targetDate}.json`);
          if (byDate) {
            const parsed = JSON.parse(await byDate.text());
            if (Array.isArray(parsed?.waypoints) && parsed.waypoints.length > 0) {
              activeWaypointsByUser.set(effectiveFocusId, parsed.waypoints);
            }
          }
        }
      }
    }

    const coordCache = globalGeoStore.__liveMapGeoCache!;
    if (Object.keys(coordCache).length > 1500) {
      globalGeoStore.__liveMapGeoCache = {};
    }
    let liveGeocodeCalls = 0;
    const MAX_LIVE_GEOCODES = targetUserId && targetUserId !== 'ALL' ? 6 : 3;
    const nowMs = Date.now();

    const agents: LiveAgentStatusRecord[] = await Promise.all(
      users.map(async (u: any) => {
        const activeTrip = activeTripByUser.get(u.id);
        const lastTrip = activeTrip || latestTripByUser.get(u.id) || null;
        const rawSnap = isToday ? liveMap[u.id] || null : null;
        const snapIstDate = toIstDateIso(rawSnap?.timestamp);
        const snapMatchesActive = Boolean(activeTrip && rawSnap?.trip_id && rawSnap.trip_id === activeTrip.id);
        const liveSnap =
          rawSnap && (snapIstDate === targetDate || snapMatchesActive) ? rawSnap : null;
        const lastAlert = latestAlertByUser.get(u.id) || null;

        let wps = activeWaypointsByUser.get(u.id) || [];
        const tripEndpoints: any[] = [];
        if (lastTrip) {
          if (lastTrip.start_lat && lastTrip.start_lng) {
            tripEndpoints.push({
              lat: Number(lastTrip.start_lat),
              lng: Number(lastTrip.start_lng),
              mode: 'start',
              timestamp: lastTrip.start_capture_timestamp || lastTrip.created_at,
            });
          }
          if (lastTrip.end_lat && lastTrip.end_lng) {
            tripEndpoints.push({
              lat: Number(lastTrip.end_lat),
              lng: Number(lastTrip.end_lng),
              mode: 'end',
              timestamp: lastTrip.end_capture_timestamp || lastTrip.updated_at,
            });
          }
        }

        if (wps.length === 0 && tripEndpoints.length > 0) {
          wps = tripEndpoints;
        }

        // Merge live breadcrumb trail captured by background pings when available
        if (isToday && liveSnap) {
          const sameTrip = lastTrip
            ? !liveSnap.trip_id || liveSnap.trip_id === lastTrip.id
            : liveSnap.event_type !== 'presence';
          if (u.id === effectiveFocusId && sameTrip && Array.isArray(liveSnap.trail) && liveSnap.trail.length > 0) {
            wps = mergeWaypoints(wps, liveSnap.trail);
          } else if (u.id === effectiveFocusId && liveSnap.lat && liveSnap.lng) {
            wps = mergeWaypoints(wps, [
              {
                lat: Number(liveSnap.lat),
                lng: Number(liveSnap.lng),
                timestamp: liveSnap.timestamp,
                mode: 'transit',
              },
            ]);
          }
        }

        if (u.id === effectiveFocusId && wps.length >= 2) {
          wps = await snapLargeGapsToRoads(wps);
        }

        const latestWp = wps.length > 0 ? wps[wps.length - 1] : null;
        let lat: number | null = null;
        let lng: number | null = null;
        let lastUpdatedAt: string | null = null;
        let speedMps = 0;
        let accuracyMeters: number | null = null;

        const snapMs = liveSnap?.timestamp ? new Date(liveSnap.timestamp).getTime() : 0;
        const wpMs = latestWp?.timestamp ? new Date(latestWp.timestamp).getTime() : 0;
        const tripUpdateStr = lastTrip?.updated_at || lastTrip?.end_capture_timestamp || lastTrip?.created_at || null;
        const tripMs = tripUpdateStr ? new Date(tripUpdateStr).getTime() : 0;

        if (isToday && liveSnap?.lat && liveSnap?.lng && snapMs >= wpMs && snapMs >= tripMs) {
          lat = Number(liveSnap.lat);
          lng = Number(liveSnap.lng);
          lastUpdatedAt = liveSnap.timestamp;
          speedMps = Number(liveSnap.speed || 0);
          accuracyMeters = liveSnap.accuracy !== undefined && liveSnap.accuracy !== null ? Number(liveSnap.accuracy) : null;
        } else if (latestWp?.lat && latestWp?.lng && wpMs >= tripMs) {
          lat = Number(latestWp.lat);
          lng = Number(latestWp.lng);
          lastUpdatedAt = latestWp.timestamp || tripUpdateStr;
          speedMps = Number(latestWp.speed || 0);
          accuracyMeters = latestWp.accuracy !== undefined ? Number(latestWp.accuracy) : null;
        } else if (lastTrip) {
          const fallbackLat = Number(lastTrip.end_lat || lastTrip.start_lat || 0);
          const fallbackLng = Number(lastTrip.end_lng || lastTrip.start_lng || 0);
          if (fallbackLat !== 0 && fallbackLng !== 0) {
            lat = fallbackLat;
            lng = fallbackLng;
          }
          lastUpdatedAt = tripUpdateStr;
        } else if (isToday && liveSnap?.lat && liveSnap?.lng) {
          lat = Number(liveSnap.lat);
          lng = Number(liveSnap.lng);
          lastUpdatedAt = liveSnap.timestamp;
        }

        const lastMs = lastUpdatedAt ? new Date(lastUpdatedAt).getTime() : 0;
        const minutesSinceSignal = lastMs > 0 ? Math.max(0, Math.floor((nowMs - lastMs) / 60000)) : null;

        let status: LiveAgentStatusRecord['status'] = 'idle';
        if (activeTrip && isToday) {
          const alertAfterActive =
            lastAlert && new Date(lastAlert.timestamp).getTime() >= new Date(activeTrip.created_at).getTime();
          if (alertAfterActive && lastAlert?.event_type === 'agent_offline') {
            status = 'offline';
          } else if (minutesSinceSignal !== null && minutesSinceSignal >= 12) {
            status = 'offline';
          } else if (
            alertAfterActive &&
            lastAlert?.event_type === 'app_closed' &&
            snapMs <= new Date(lastAlert.timestamp).getTime()
          ) {
            status = 'app_closed';
          } else {
            status = 'live';
          }
        } else if (lastTrip) {
          status = 'ended';
        }

        let address = (liveSnap?.address || latestWp?.address || '').trim();
        if (!address && lat && lng) {
          const cacheKey = `${lat.toFixed(3)},${lng.toFixed(3)}`;
          if (coordCache[cacheKey]) {
            address = coordCache[cacheKey];
          } else if (liveGeocodeCalls < MAX_LIVE_GEOCODES) {
            liveGeocodeCalls++;
            address = (await reverseGeocodeArea(lat, lng, coordCache)) || `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
          } else {
            address = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
          }
        } else if (!address) {
          address = isToday ? 'No GPS signal recorded today' : `No shift recorded on ${targetDate}`;
        }

        // Calculate polyline distance if live snapshot doesn't have it yet
        let polylineKm = 0;
        for (let i = 1; i < wps.length; i++) {
          polylineKm += haversineKm(wps[i - 1].lat, wps[i - 1].lng, wps[i].lat, wps[i].lng);
        }

        const startR =
          lastTrip?.start_reading !== undefined && lastTrip?.start_reading !== null
            ? Number(lastTrip.start_reading)
            : null;
        const endR =
          lastTrip?.end_reading !== undefined && lastTrip?.end_reading !== null
            ? Number(lastTrip.end_reading)
            : null;
        // Only trust liveSnap.distance_km when tied to an actual trip row OR multi-point trail;
        // prevents idle app-login presence pings from displaying stale distance carried from a prior shift.
        const canTrustLiveSnapDistance =
          Boolean(lastTrip && (!liveSnap?.trip_id || liveSnap.trip_id === lastTrip.id)) ||
          wps.length >= 2;
        const liveSnapDist = canTrustLiveSnapDistance ? Number(liveSnap?.distance_km ?? 0) : 0;

        const gpsDistKm =
          wps.length >= 2
            ? polylineKm
            : Math.max(
                liveSnapDist,
                Number(lastTrip?.osrm_calculated_km ?? lastTrip?.osrm_distance_km ?? 0)
              );
        const claimedKm = Number(
          lastTrip?.distance_km ??
            (startR !== null && endR !== null && endR > startR ? endR - startR : gpsDistKm)
        );

        let visitedLocations = '';
        if (u.id === effectiveFocusId && wps.length > 0) {
          visitedLocations = (await summarizeWaypointsLocations(wps, claimedKm, coordCache)) || address;
        } else if (lastTrip?.misc_particulars && !String(lastTrip.misc_particulars).toLowerCase().includes('ended via app')) {
          visitedLocations = String(lastTrip.misc_particulars);
        } else {
          visitedLocations = address;
        }

        return {
          userId: u.id,
          employeeName: u.full_name || 'Field Agent',
          employeeCode: u.employee_code || u.id.substring(0, 6).toUpperCase(),
          role: u.role || 'field_agent',
          department: u.department || 'Operations',
          vehicleDetails: u.vehicle_details || 'Own Bike',
          status,
          isShiftActive: Boolean(activeTrip),
          tripId: lastTrip?.id || null,
          logDate: lastTrip?.log_date || (wps.length > 0 ? targetDate : null),
          approvalStatus: lastTrip?.approval_status || null,
          lat,
          lng,
          address,
          visitedLocations,
          speedMps,
          accuracyMeters,
          distanceKm: Number(claimedKm.toFixed(2)),
          gpsDistanceKm: Number(gpsDistKm.toFixed(2)),
          startReading: startR,
          endReading: endR,
          fuelAmount: Number(lastTrip?.fuel_amount || 0),
          miscAmount: Number(lastTrip?.misc_amount || 0),
          startTime: resolveShiftTimestamp(lastTrip?.start_capture_timestamp, lastTrip?.created_at),
          lastUpdatedAt,
          minutesSinceSignal,
          waypoints: wps.map((w: any) => ({
            lat: Number(w.lat),
            lng: Number(w.lng),
            timestamp: w.timestamp,
            mode: w.mode,
            address: w.address,
          })),
        };
      })
    );

    const rank: Record<LiveAgentStatusRecord['status'], number> = {
      live: 0,
      app_closed: 1,
      offline: 2,
      ended: 3,
      idle: 4,
    };
    agents.sort((a, b) => {
      if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
      return a.employeeName.localeCompare(b.employeeName);
    });

    return NextResponse.json({
      serverTime: new Date().toISOString(),
      targetDate,
      isToday,
      agents,
    });
  } catch (err: any) {
    console.error('Live tracking GET error:', err);
    return NextResponse.json({ error: err.message || 'Failed to load live tracking' }, { status: 500 });
  }
}
