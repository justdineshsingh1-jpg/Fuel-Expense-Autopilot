import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { loadLivePositionsMap } from '@/lib/livePositionStore';
import { reverseGeocodeArea, summarizeWaypointsLocations } from '@/lib/routeLocationResolver';

export const dynamic = 'force-dynamic';

export interface LiveAgentStatusRecord {
  userId: string;
  employeeName: string;
  employeeCode: string;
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

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const todayIso = getTodayIstIso();
    const targetDate = searchParams.get('date') || todayIso;
    const targetUserId = searchParams.get('userId') || '';
    const isToday = targetDate === todayIso;
    const includeRoutes = searchParams.get('includeRoutes') !== '0';

    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    let usersQuery = supabaseAdmin
      .from('users')
      .select('id, full_name, employee_code, role, department, vehicle_details, is_active')
      .order('full_name', { ascending: true });
    if (targetUserId && targetUserId !== 'ALL') {
      usersQuery = usersQuery.eq('id', targetUserId);
    }

    let tripsQuery = supabaseAdmin
      .from('trip_logs')
      .select(
        'id, user_id, log_date, start_reading, end_reading, distance_km, osrm_distance_km, osrm_calculated_km, fuel_amount, misc_amount, misc_particulars, approval_status, start_lat, start_lng, end_lat, end_lng, start_capture_timestamp, end_capture_timestamp, created_at, updated_at'
      )
      .neq('approval_status', 'abandoned')
      .order('created_at', { ascending: false });

    if (targetUserId && targetUserId !== 'ALL') {
      tripsQuery = tripsQuery.eq('user_id', targetUserId);
    }

    if (isToday) {
      tripsQuery = tripsQuery.or(
        `approval_status.eq.active,log_date.eq.${targetDate},created_at.gte.${twentyFourHoursAgo}`
      );
    } else {
      tripsQuery = tripsQuery.eq('log_date', targetDate);
    }

    const [usersRes, tripsRes, liveMap, alertsRes] = await Promise.all([
      usersQuery,
      tripsQuery,
      isToday ? loadLivePositionsMap() : Promise.resolve({} as Record<string, any>),
      isToday
        ? supabaseAdmin.storage
            .from('fuel-receipts')
            .download('alerts/agent_alerts.json')
            .catch(() => ({ data: null }))
        : Promise.resolve({ data: null }),
    ]);

    const users = (usersRes.data || []).filter((u: any) =>
      targetUserId && targetUserId !== 'ALL' ? true : u.role === 'field_agent' && u.is_active !== false
    );
    const trips = tripsRes.data || [];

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
    for (const t of trips) {
      if (!t.user_id) continue;
      if (!latestTripByUser.has(t.user_id)) {
        latestTripByUser.set(t.user_id, t);
      }
      if (t.approval_status === 'active' && !activeTripByUser.has(t.user_id)) {
        activeTripByUser.set(t.user_id, t);
      }
    }

    // Fetch route map_history in parallel for matching trips (with userId_date fallback)
    const activeWaypointsByUser = new Map<string, any[]>();
    if (includeRoutes) {
      await Promise.allSettled(
        users.slice(0, 25).map(async (u: any) => {
          const t = activeTripByUser.get(u.id) || latestTripByUser.get(u.id);
          if (t?.id) {
            const { data } = await supabaseAdmin.storage
              .from('fuel-receipts')
              .download(`map_history/${t.id}.json`);
            if (data) {
              const parsed = JSON.parse(await data.text());
              if (Array.isArray(parsed?.waypoints) && parsed.waypoints.length > 0) {
                activeWaypointsByUser.set(u.id, parsed.waypoints);
                return;
              }
            }
          }
          const { data: byDate } = await supabaseAdmin.storage
            .from('fuel-receipts')
            .download(`map_history/${u.id}_${targetDate}.json`);
          if (byDate) {
            const parsed = JSON.parse(await byDate.text());
            if (Array.isArray(parsed?.waypoints) && parsed.waypoints.length > 0) {
              activeWaypointsByUser.set(u.id, parsed.waypoints);
            }
          }
        })
      );
    }

    const coordCache: Record<string, string> = {};
    const nowMs = Date.now();

    const agents: LiveAgentStatusRecord[] = await Promise.all(
      users.map(async (u: any) => {
        const activeTrip = activeTripByUser.get(u.id);
        const lastTrip = activeTrip || latestTripByUser.get(u.id) || null;
        const liveSnap = isToday ? liveMap[u.id] || null : null;
        const lastAlert = latestAlertByUser.get(u.id) || null;

        let wps = activeWaypointsByUser.get(u.id) || [];
        if (wps.length === 0 && lastTrip) {
          const pts: any[] = [];
          if (lastTrip.start_lat && lastTrip.start_lng) {
            pts.push({
              lat: Number(lastTrip.start_lat),
              lng: Number(lastTrip.start_lng),
              mode: 'start',
              timestamp: lastTrip.start_capture_timestamp || lastTrip.created_at,
            });
          }
          if (lastTrip.end_lat && lastTrip.end_lng) {
            pts.push({
              lat: Number(lastTrip.end_lat),
              lng: Number(lastTrip.end_lng),
              mode: 'end',
              timestamp: lastTrip.end_capture_timestamp || lastTrip.updated_at,
            });
          }
          wps = pts;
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
          address = (await reverseGeocodeArea(lat, lng, coordCache)) || `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
        } else if (!address) {
          address = isToday ? 'No GPS signal recorded today' : `No shift recorded on ${targetDate}`;
        }

        const startR =
          lastTrip?.start_reading !== undefined && lastTrip?.start_reading !== null
            ? Number(lastTrip.start_reading)
            : null;
        const endR =
          lastTrip?.end_reading !== undefined && lastTrip?.end_reading !== null
            ? Number(lastTrip.end_reading)
            : null;
        const gpsDistKm = Number(
          liveSnap?.distance_km ??
            lastTrip?.osrm_calculated_km ??
            lastTrip?.osrm_distance_km ??
            0
        );
        const claimedKm = Number(
          lastTrip?.distance_km ??
            (startR !== null && endR !== null && endR >= startR ? endR - startR : gpsDistKm)
        );

        let visitedLocations = '';
        if (targetUserId && targetUserId !== 'ALL' && wps.length > 0) {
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
          startTime: lastTrip?.start_capture_timestamp || lastTrip?.created_at || null,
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
