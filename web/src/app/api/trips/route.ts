import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { updateCachedTripLocation } from '@/lib/routeLocationResolver';
import { getAllConfiguredDbNodes, getOrderedDbWriteTargets } from '@/lib/failoverManager';
import { upsertLivePosition } from '@/lib/livePositionStore';
import { getAllowedUserIdsForViewer } from '@/lib/teamScope';
import { getTodayIstIso, normalizeCaptureTimestampToUtc, parseIstTimestampToIso } from '@/lib/attendanceStore';

function normalizeAndSortWaypoints(rawWaypoints: any[]): any[] {
  if (!Array.isArray(rawWaypoints)) return [];
  return rawWaypoints
    .filter((w) => w && Number(w.lat) && Number(w.lng))
    .map((w) => ({
      ...w,
      timestamp: w.timestamp ? parseIstTimestampToIso(String(w.timestamp)) || w.timestamp : w.timestamp,
    }))
    .sort((a, b) => {
      const tA = a.timestamp ? new Date(a.timestamp).getTime() : 0;
      const tB = b.timestamp ? new Date(b.timestamp).getTime() : 0;
      if (!Number.isNaN(tA) && !Number.isNaN(tB) && tA !== tB) return tA - tB;
      return String(a.timestamp || '').localeCompare(String(b.timestamp || ''));
    });
}

export const dynamic = 'force-dynamic';

const ALLOWED_COLUMNS = new Set([
  'id',
  'user_id',
  'log_date',
  'start_reading',
  'start_odometer_image_url',
  'start_reading_ocr',
  'start_capture_timestamp',
  'start_lat',
  'start_lng',
  'end_reading',
  'end_odometer_image_url',
  'end_reading_ocr',
  'end_capture_timestamp',
  'end_lat',
  'end_lng',
  'distance_km',
  'fuel_amount',
  'fuel_liters',
  'fuel_bill_url',
  'misc_amount',
  'misc_particulars',
  'misc_bill_url',
  'ocr_data',
  'osrm_distance_km',
  'osrm_calculated_km',
  'transit_km',
  'survey_cluster_km',
  'variance_percent',
  'fraud_flags',
  'approval_status',
  'submitted_at',
  'created_at',
  'updated_at'
]);

function sanitize(data: Record<string, any>) {
  const clean: Record<string, any> = {};
  for (const key of Object.keys(data)) {
    if (ALLOWED_COLUMNS.has(key)) {
      clean[key] = data[key];
    }
  }
  return clean;
}

function normalizeVehicleType(raw: any): string | null {
  if (!raw) return null;
  const s = String(raw).trim();
  const lower = s.toLowerCase();
  if (!s) return null;
  if (lower.includes('4') || lower.includes('car') || lower.includes('four')) return '4 Wheeler';
  if (lower.includes('2') || lower.includes('two') || lower.includes('bike')) return '2 Wheeler';
  return s;
}

function normalizeFuelType(raw: any): string | null {
  if (!raw) return null;
  const s = String(raw).trim();
  const lower = s.toLowerCase();
  if (!s) return null;
  if (lower.includes('diesel')) return 'Diesel';
  if (lower.includes('petrol')) return 'Petrol';
  return s;
}

function mergeTripOcrMetadata(existingOcr: any, body: Record<string, any>): Record<string, any> | undefined {
  const base: Record<string, any> =
    existingOcr && typeof existingOcr === 'object' && !Array.isArray(existingOcr)
      ? { ...existingOcr }
      : {};
  const bodyOcr =
    body.ocr_data && typeof body.ocr_data === 'object' && !Array.isArray(body.ocr_data)
      ? body.ocr_data
      : {};
  const merged: Record<string, any> = { ...base, ...bodyOcr };
  const vType = normalizeVehicleType(body.vehicle_type ?? bodyOcr.vehicle_type);
  const fType = normalizeFuelType(body.fuel_type ?? bodyOcr.fuel_type);
  if (vType) merged.vehicle_type = vType;
  if (fType) merged.fuel_type = fType;
  return Object.keys(merged).length > 0 ? merged : undefined;
}

function enrichTripResponse(row: any) {
  if (!row || typeof row !== 'object') return row;
  const ocrVehicle = normalizeVehicleType(row.ocr_data?.vehicle_type);
  const userVehicle = row.users?.vehicle_details || null;
  const resolvedVehicle = ocrVehicle || normalizeVehicleType(userVehicle) || userVehicle || '2 Wheeler';
  const resolvedFuel =
    normalizeFuelType(row.ocr_data?.fuel_type) ||
    (Number(row.fuel_amount) > 0 ? 'Petrol' : null);
  return {
    ...row,
    vehicle_type: row.vehicle_type || resolvedVehicle,
    fuel_type: row.fuel_type || resolvedFuel,
  };
}

async function syncUserVehicleIfProvided(userId: string | undefined, rawVehicle: any) {
  const normalized = normalizeVehicleType(rawVehicle);
  if (!userId || !normalized) return;
  try {
    const targets = await getOrderedDbWriteTargets();
    for (const target of targets) {
      await target.client
        .from('users')
        .update({ vehicle_details: normalized })
        .eq('id', userId);
    }
  } catch (_) {}
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    const userId = searchParams.get('user_id');
    const status = searchParams.get('status');
    const viewerId = searchParams.get('viewerId');
    const viewerRole = searchParams.get('viewerRole');

    const allowedUserIds = await getAllowedUserIdsForViewer(viewerId, viewerRole);
    if (allowedUserIds !== null && allowedUserIds.length === 0) {
      return NextResponse.json(id ? null : []);
    }

    // Auto-expire stale active shifts older than 16 hours so they don't block user on subsequent days
    if (userId) {
      try {
        const sixteenHoursAgo = new Date(Date.now() - 16 * 60 * 60 * 1000).toISOString();
        await supabaseAdmin
          .from('trip_logs')
          .update({ approval_status: 'abandoned', updated_at: new Date().toISOString() })
          .eq('user_id', userId)
          .eq('approval_status', 'active')
          .lt('created_at', sixteenHoursAgo);
      } catch (e) {
        console.warn("Could not auto-expire stale trips:", e);
      }
    }

    const dbNodes = await getAllConfiguredDbNodes();
    const merged: any[] = [];
    const seen = new Set<string>();

    await Promise.allSettled(
      dbNodes.map(async (node) => {
        let offset = 0;
        const PAGE = 1000;
        const MAX_TRIPS = 5000;
        while (offset < MAX_TRIPS) {
          let query = node.client
            .from('trip_logs')
            .select('*, users (full_name, employee_code, department, vehicle_details)')
            .order('created_at', { ascending: false })
            .range(offset, offset + PAGE - 1);

          if (id) {
            query = query.eq('id', id);
          }
          if (userId) {
            query = query.eq('user_id', userId);
          }
          if (allowedUserIds !== null && allowedUserIds.length > 0) {
            query = query.in('user_id', allowedUserIds);
          }
          if (status && status !== 'all') {
            if (status.includes(',')) {
              query = query.in('approval_status', status.split(',').map((s: string) => s.trim()));
            } else {
              query = query.eq('approval_status', status);
            }
          }

          const { data, error } = await query;
          if (error) {
            if (node.id === 'primary' && dbNodes.length === 1) throw error;
            break;
          }
          if (!data || data.length === 0) break;
          for (const row of data) {
            if (!seen.has(row.id)) {
              seen.add(row.id);
              merged.push(row);
            }
          }
          if (data.length < PAGE || id) break;
          offset += PAGE;
        }
      })
    );

    merged.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    const enriched = merged.map(enrichTripResponse);
    return NextResponse.json(id ? (enriched[0] || null) : enriched);
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const tripTargetId = body.trip_id || body.id;
    
    // ----------------------------------------------------
    // 0A. UPDATE BILL / EXPENSE RE-UPLOAD
    // ----------------------------------------------------
    if (body.action === 'update_bill' && tripTargetId) {
      const { data: existingRow } = await supabaseAdmin
        .from('trip_logs')
        .select('ocr_data')
        .eq('id', tripTargetId)
        .maybeSingle();

      const updateData: Record<string, any> = {
        updated_at: new Date().toISOString()
      };
      if (body.fuel_amount !== undefined) updateData.fuel_amount = body.fuel_amount;
      if (body.fuel_liters !== undefined) updateData.fuel_liters = body.fuel_liters;
      if (body.fuel_bill_url !== undefined) updateData.fuel_bill_url = body.fuel_bill_url;
      if (body.misc_amount !== undefined) updateData.misc_amount = body.misc_amount;
      if (body.misc_bill_url !== undefined) updateData.misc_bill_url = body.misc_bill_url;
      if (body.misc_particulars !== undefined) updateData.misc_particulars = body.misc_particulars;
      const mergedOcr = mergeTripOcrMetadata(existingRow?.ocr_data, body);
      if (mergedOcr) updateData.ocr_data = mergedOcr;

      const { data, error } = await supabaseAdmin
        .from('trip_logs')
        .update(sanitize(updateData))
        .eq('id', tripTargetId)
        .select();
      if (error) throw error;
      return NextResponse.json(data?.[0] ? enrichTripResponse(data[0]) : { success: true });
    }
    
    // ----------------------------------------------------
    // 0. ABANDON / RESET SHIFT LOGIC
    // ----------------------------------------------------
    if (body.approval_status === 'abandoned') {
      let targetId = tripTargetId;
      const isUuid = targetId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetId);
      if (!isUuid) targetId = null;

      if (!targetId && body.user_id) {
        const { data: activeTrips } = await supabaseAdmin
          .from('trip_logs')
          .select('id')
          .eq('user_id', body.user_id)
          .eq('approval_status', 'active')
          .order('created_at', { ascending: false })
          .limit(1);
        if (activeTrips && activeTrips.length > 0) {
          targetId = activeTrips[0].id;
        }
      }

      if (targetId) {
        const { data, error } = await supabaseAdmin
          .from('trip_logs')
          .update({ approval_status: 'abandoned', updated_at: new Date().toISOString() })
          .eq('id', targetId)
          .select();
        if (error) throw error;
        return NextResponse.json(data?.[0] || { status: 'abandoned' });
      }
      return NextResponse.json({ status: 'abandoned' });
    }

    // ----------------------------------------------------
    // 1. ACTIVE SHIFT LOGIC (Start Shift or Live Expense)
    // ----------------------------------------------------
    if (body.approval_status === 'active') {
      
      // A. EXPENSE SUBMISSION during active shift
      if (!body.start_reading && (body.fuel_amount !== undefined || body.misc_amount !== undefined)) {
        let targetId = tripTargetId;
        const isUuid = targetId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetId);
        if (!isUuid) {
          targetId = null;
        }
        
        if (!targetId) {
          const { data: activeTrips } = await supabaseAdmin
            .from('trip_logs')
            .select('id')
            .eq('user_id', body.user_id)
            .eq('approval_status', 'active')
            .order('created_at', { ascending: false })
            .limit(1);
            
          if (activeTrips && activeTrips.length > 0) {
            targetId = activeTrips[0].id;
          }
        }
        
        // Fallback to most recent trip if none marked active
        if (!targetId) {
          const { data: recentTrips } = await supabaseAdmin
            .from('trip_logs')
            .select('id')
            .eq('user_id', body.user_id)
            .order('created_at', { ascending: false })
            .limit(1);
          if (recentTrips && recentTrips.length > 0) {
            targetId = recentTrips[0].id;
          }
        }

        if (targetId) {
          const { data: existingRow } = await supabaseAdmin
            .from('trip_logs')
            .select('ocr_data')
            .eq('id', targetId)
            .maybeSingle();

          const updateExpenseData: Record<string, any> = {
            updated_at: new Date().toISOString()
          };
          if (body.fuel_amount !== undefined) updateExpenseData.fuel_amount = body.fuel_amount;
          if (body.fuel_liters !== undefined) updateExpenseData.fuel_liters = body.fuel_liters;
          if (body.fuel_bill_url !== undefined && body.fuel_bill_url !== null) updateExpenseData.fuel_bill_url = body.fuel_bill_url;
          if (body.misc_amount !== undefined) updateExpenseData.misc_amount = body.misc_amount;
          if (body.misc_particulars !== undefined) updateExpenseData.misc_particulars = body.misc_particulars;
          if (body.misc_bill_url !== undefined && body.misc_bill_url !== null) updateExpenseData.misc_bill_url = body.misc_bill_url;
          const mergedOcr = mergeTripOcrMetadata(existingRow?.ocr_data, body);
          if (mergedOcr) updateExpenseData.ocr_data = mergedOcr;

          const { data, error } = await supabaseAdmin
            .from('trip_logs')
            .update(sanitize(updateExpenseData))
            .eq('id', targetId)
            .select();
          if (error) throw error;
          return NextResponse.json(enrichTripResponse(data[0]));
        }

        // Return gracefully without altering active trips
        return NextResponse.json({ message: "Expense noted", ...body });
      }

      // A2. LIVE ACTIVE WAYPOINT SYNC (supports full waypoints or bandwidth-saving delta_waypoints)
      if (!body.start_reading && (Array.isArray(body.waypoints) || Array.isArray(body.delta_waypoints))) {
        let targetId = tripTargetId;
        const isUuid = targetId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetId);
        if (!isUuid) targetId = null;

        if (!targetId && body.user_id) {
          const { data: activeTrips } = await supabaseAdmin
            .from('trip_logs')
            .select('id')
            .eq('user_id', body.user_id)
            .eq('approval_status', 'active')
            .order('created_at', { ascending: false })
            .limit(1);
          if (activeTrips && activeTrips.length > 0) {
            targetId = activeTrips[0].id;
          }
        }

        let wps: any[] = Array.isArray(body.waypoints) ? body.waypoints : [];
        let needsFullSync = false;

        if (Array.isArray(body.delta_waypoints)) {
          const delta: any[] = body.delta_waypoints;
          let existingWps: any[] = [];
          if (targetId) {
            try {
              const { data: existingBlob, error: dlErr } = await supabaseAdmin.storage
                .from('fuel-receipts')
                .download(`map_history/${targetId}.json`);
              if (!dlErr && existingBlob) {
                const parsed = JSON.parse(await existingBlob.text());
                if (Array.isArray(parsed?.waypoints)) {
                  existingWps = parsed.waypoints;
                }
              }
            } catch (_) {}
          }

          const seen = new Set<string>(
            existingWps.map((w: any) => `${w.timestamp || ''}|${Number(w.lat || 0).toFixed(6)}|${Number(w.lng || 0).toFixed(6)}`)
          );
          const merged = [...existingWps];
          for (const w of delta) {
            const lat = Number(w?.lat || 0);
            const lng = Number(w?.lng || 0);
            if (!lat || !lng) continue;
            const key = `${w?.timestamp || ''}|${lat.toFixed(6)}|${lng.toFixed(6)}`;
            if (!seen.has(key)) {
              seen.add(key);
              merged.push(w);
            }
          }
          wps = merged;
          const expectedTotal = Number(body.total_waypoints_count || 0);
          if (expectedTotal > 0 && merged.length < expectedTotal) {
            needsFullSync = true;
          }
        }

        wps = normalizeAndSortWaypoints(wps);
        const lastWp = wps.length > 0 ? wps[wps.length - 1] : null;
        if (targetId && wps.length > 0) {
          try {
            const mapBuffer = Buffer.from(JSON.stringify({ waypoints: wps }));
            await supabaseAdmin.storage
              .from('fuel-receipts')
              .upload(`map_history/${targetId}.json`, mapBuffer, { contentType: 'application/json', upsert: true });
          } catch (_) {}

          const livePatch: Record<string, any> = {
            updated_at: new Date().toISOString(),
          };
          if (body.distance_km !== undefined) livePatch.osrm_distance_km = Number(body.distance_km);
          if (lastWp?.lat && lastWp?.lng) {
            livePatch.end_lat = Number(lastWp.lat);
            livePatch.end_lng = Number(lastWp.lng);
          }
          await supabaseAdmin
            .from('trip_logs')
            .update(sanitize(livePatch))
            .eq('id', targetId);
        }

        if (body.user_id && lastWp?.lat && lastWp?.lng) {
          await upsertLivePosition({
            user_id: body.user_id,
            trip_id: targetId,
            lat: Number(lastWp.lat),
            lng: Number(lastWp.lng),
            accuracy: lastWp.accuracy !== undefined ? Number(lastWp.accuracy) : null,
            speed: lastWp.speed !== undefined ? Number(lastWp.speed) : null,
            distance_km: body.distance_km !== undefined ? Number(body.distance_km) : null,
            event_type: 'live_sync',
            timestamp: lastWp.timestamp?.toString() || new Date().toISOString(),
            address: lastWp.address?.toString() || null,
          });
        }

        return NextResponse.json({
          id: targetId,
          synced: wps.length,
          needs_full_sync: needsFullSync,
          approval_status: 'active',
        });
      }

      // B. START SHIFT: Close previous orphaned active trips to prevent clutter
      try {
        await supabaseAdmin
          .from('trip_logs')
          .update({ approval_status: 'abandoned', updated_at: new Date().toISOString() })
          .eq('user_id', body.user_id)
          .eq('approval_status', 'active');
      } catch (cleanErr) {
        console.warn("Could not clean old active trips:", cleanErr);
      }

      // Satisfy NOT NULL constraints on start check-in
      const startMergedOcr = mergeTripOcrMetadata(undefined, body);
      const startCapIso = normalizeCaptureTimestampToUtc(body.start_capture_timestamp);
      const startData: Record<string, any> = {
        ...body,
        ...(startMergedOcr ? { ocr_data: startMergedOcr } : {}),
        log_date: body.log_date || getTodayIstIso(),
        start_capture_timestamp: startCapIso,
        end_reading: body.start_reading,
        end_odometer_image_url: body.start_odometer_image_url,
        end_capture_timestamp: startCapIso,
        approval_status: 'active',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      };
      await syncUserVehicleIfProvided(body.user_id, body.vehicle_type);
      
      const writeTargets = await getOrderedDbWriteTargets();
      let insertedRow: any = null;
      let insertErr: any = null;
      for (const target of writeTargets) {
        const { data, error } = await target.client
          .from('trip_logs')
          .insert([sanitize(startData)])
          .select();
        if (!error && data?.[0]) {
          insertedRow = data[0];
          break;
        }
        insertErr = error;
      }
      if (insertErr && !insertedRow) throw insertErr;
      if (insertedRow && body.user_id && body.start_lat && body.start_lng) {
        await upsertLivePosition({
          user_id: body.user_id,
          trip_id: insertedRow.id,
          lat: Number(body.start_lat),
          lng: Number(body.start_lng),
          distance_km: 0,
          event_type: 'shift_start',
          timestamp: startCapIso,
        });
      }
      return NextResponse.json(enrichTripResponse(insertedRow));
      
    // ----------------------------------------------------
    // 2. CHECK-OUT LOGIC (END SHIFT)
    // ----------------------------------------------------
    } else if (body.approval_status === 'completed' || body.approval_status === 'pending') {
      
      let existingTrip: any = null;
      const isUuid = tripTargetId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tripTargetId);
      const readNodes = await getAllConfiguredDbNodes();

      if (isUuid) {
        for (const node of readNodes) {
          const { data: found } = await node.client
            .from('trip_logs')
            .select('*')
            .eq('id', tripTargetId)
            .maybeSingle();
          if (found) {
            existingTrip = found;
            break;
          }
        }
      }

      if (!existingTrip) {
        for (const node of readNodes) {
          const { data: activeTrips } = await node.client
            .from('trip_logs')
            .select('*')
            .eq('user_id', body.user_id)
            .eq('approval_status', 'active')
            .order('created_at', { ascending: false })
            .limit(1);
          if (activeTrips && activeTrips.length > 0) {
            existingTrip = activeTrips[0];
            break;
          }
        }
      }

      // Fallback: get most recent trip for user
      if (!existingTrip) {
        for (const node of readNodes) {
          const { data: recentTrips } = await node.client
            .from('trip_logs')
            .select('*')
            .eq('user_id', body.user_id)
            .order('created_at', { ascending: false })
            .limit(1);
          if (recentTrips && recentTrips.length > 0) {
            existingTrip = recentTrips[0];
            break;
          }
        }
      }

      const startReading = Number(existingTrip?.start_reading || body.start_reading || 0);
      const endReading = Number(body.end_reading || startReading);
      const claimedDistance = endReading >= startReading ? Number((endReading - startReading).toFixed(1)) : 0;
      
      let osrmDistanceKm = 0;
      let variancePercent = 0;
      const fraudFlags: any[] = [];
      let transitKm = 0;
      let surveyKm = 0;

      // GPS WAYPOINTS & ROUTE VALIDATION
      const cleanEndWaypoints = Array.isArray(body.waypoints) ? normalizeAndSortWaypoints(body.waypoints) : [];
      if (cleanEndWaypoints.length >= 2) {
        const transitPoints = cleanEndWaypoints.filter((w: any) => w.mode === 'transit' || !w.mode);
        const surveyPoints = cleanEndWaypoints.filter((w: any) => w.mode === 'survey');

        // A. TRANSIT LEG -> OSRM Mapping with Haversine Fallback
        if (transitPoints.length >= 2) {
          const sparseTransit = transitPoints.filter((_: any, i: number) => i % Math.ceil(transitPoints.length / 150) === 0);
          const coordsString = sparseTransit.map((pt: any) => `${pt.lng},${pt.lat}`).join(';');
          
          try {
            const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${coordsString}?overview=false`;
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 3500);
            const osrmRes = await fetch(osrmUrl, { signal: controller.signal });
            clearTimeout(timeoutId);
            const osrmData = await osrmRes.json();
            if (osrmData.code === 'Ok' && osrmData.routes?.length > 0) {
              transitKm = Number((osrmData.routes[0].distance / 1000).toFixed(2));
            }
          } catch (e) {
            console.warn("OSRM Transit Error, using Haversine fallback:", e);
          }

          // If OSRM timed out, failed, or was blocked, calculate Haversine with 1.15 road curvature factor
          if (transitKm === 0 && transitPoints.length >= 2) {
            const R = 6371;
            let rawTransit = 0;
            for (let i = 1; i < transitPoints.length; i++) {
              const p1 = transitPoints[i - 1];
              const p2 = transitPoints[i];
              const dLat = ((p2.lat - p1.lat) * Math.PI) / 180;
              const dLon = ((p2.lng - p1.lng) * Math.PI) / 180;
              const a =
                Math.sin(dLat / 2) * Math.sin(dLat / 2) +
                Math.cos((p1.lat * Math.PI) / 180) *
                  Math.cos((p2.lat * Math.PI) / 180) *
                  Math.sin(dLon / 2) *
                  Math.sin(dLon / 2);
              const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
              rawTransit += R * c;
            }
            transitKm = Number((rawTransit * 1.15).toFixed(2));
          }
        }

        // B. SURVEY CLUSTER -> Haversine Accumulation
        if (surveyPoints.length >= 2) {
          const R = 6371; // km
          let rawDistance = 0;
          for (let i = 1; i < surveyPoints.length; i++) {
            const p1 = surveyPoints[i-1];
            const p2 = surveyPoints[i];
            const dLat = (p2.lat - p1.lat) * Math.PI / 180;
            const dLon = (p2.lng - p1.lng) * Math.PI / 180;
            const a = 
              Math.sin(dLat/2) * Math.sin(dLat/2) +
              Math.cos(p1.lat * Math.PI / 180) * Math.cos(p2.lat * Math.PI / 180) * 
              Math.sin(dLon/2) * Math.sin(dLon/2);
            const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
            rawDistance += R * c;
          }
          surveyKm = Number(rawDistance.toFixed(2));
        }

        osrmDistanceKm = Number((transitKm + surveyKm).toFixed(2));

        if (osrmDistanceKm > 0 && claimedDistance > 0) {
          variancePercent = Number(
            (((claimedDistance - osrmDistanceKm) / osrmDistanceKm) * 100).toFixed(2)
          );
        }

        if (variancePercent > 18) {
          fraudFlags.push({
            id: Date.now().toString(),
            type: 'HIGH_ROUTE_VARIANCE',
            severity: variancePercent > 30 ? 'CRITICAL' : 'HIGH',
            description: `Claimed (${claimedDistance} KM) exceeds map route (${osrmDistanceKm} KM) by ${variancePercent}%. [Transit: ${transitKm} KM, Survey: ${surveyKm} KM]`
          });
        }

        // Save waypoints to Storage bucket for RouteMap rendering (by tripId and by userId_date)
        try {
          const tripIdKey = existingTrip?.id || tripTargetId;
          const logDate = existingTrip?.log_date || getTodayIstIso();
          const mapBuffer = Buffer.from(JSON.stringify({ waypoints: cleanEndWaypoints }));

          if (tripIdKey) {
            await supabaseAdmin.storage
              .from('fuel-receipts')
              .upload(`map_history/${tripIdKey}.json`, mapBuffer, { contentType: 'application/json', upsert: true });
          }
          await supabaseAdmin.storage
            .from('fuel-receipts')
            .upload(`map_history/${body.user_id}_${logDate}.json`, mapBuffer, { contentType: 'application/json', upsert: true });

          if (tripIdKey) {
            await updateCachedTripLocation(tripIdKey, cleanEndWaypoints, claimedDistance);
          }
        } catch (storageErr) {
          console.error("Storage upload error for map_history:", storageErr);
        }
      }

      // Check Fuel Bill OCR
      if (body.fuel_amount > 0 && body.ocr_data?.detected_amount) {
        const amountDiff = Math.abs(Number(body.fuel_amount) - Number(body.ocr_data.detected_amount));
        if (amountDiff > 5) {
          fraudFlags.push({
            id: Date.now().toString() + '1',
            type: 'OCR_AMOUNT_MISMATCH',
            severity: 'HIGH',
            description: `Claimed ₹${body.fuel_amount}, but slip OCR scanned ₹${body.ocr_data.detected_amount}.`
          });
        }
      }

      const calculatedFinalDistance = claimedDistance > 0 
        ? claimedDistance 
        : (osrmDistanceKm > 0 ? osrmDistanceKm : 0);

      const endMergedOcr = mergeTripOcrMetadata(existingTrip?.ocr_data, body);
      const updateData: Record<string, any> = {
        end_reading: endReading,
        end_odometer_image_url: body.end_odometer_image_url || existingTrip?.end_odometer_image_url,
        end_capture_timestamp: normalizeCaptureTimestampToUtc(body.end_capture_timestamp),
        start_lat: body.start_lat || existingTrip?.start_lat,
        start_lng: body.start_lng || existingTrip?.start_lng,
        end_lat: body.end_lat || existingTrip?.end_lat,
        end_lng: body.end_lng || existingTrip?.end_lng,
        distance_km: calculatedFinalDistance,
        osrm_calculated_km: osrmDistanceKm,
        osrm_distance_km: osrmDistanceKm,
        transit_km: transitKm,
        survey_cluster_km: surveyKm,
        variance_percent: variancePercent,
        fraud_flags: fraudFlags,
        has_anomalies: fraudFlags.length > 0,
        ...(endMergedOcr ? { ocr_data: endMergedOcr } : {}),
        approval_status: 'pending',
        submitted_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      };
      await syncUserVehicleIfProvided(body.user_id, body.vehicle_type ?? endMergedOcr?.vehicle_type);

      // Preserve existing expenses or update if provided
      if (body.fuel_amount !== undefined && body.fuel_amount > 0) updateData.fuel_amount = body.fuel_amount;
      if (body.fuel_liters !== undefined && body.fuel_liters > 0) updateData.fuel_liters = body.fuel_liters;
      if (body.fuel_bill_url !== undefined && body.fuel_bill_url !== null) updateData.fuel_bill_url = body.fuel_bill_url;
      if (body.misc_amount !== undefined && body.misc_amount > 0) updateData.misc_amount = body.misc_amount;
      if (body.misc_bill_url !== undefined && body.misc_bill_url !== null) updateData.misc_bill_url = body.misc_bill_url;
      if (body.misc_particulars !== undefined && body.misc_particulars !== '') updateData.misc_particulars = body.misc_particulars;

      if (existingTrip) {
        // Update whichever DB shard currently owns existingTrip.id
        const allNodes = await getAllConfiguredDbNodes();
        for (const node of allNodes) {
          const { data, error } = await node.client
            .from('trip_logs')
            .update(sanitize(updateData))
            .eq('id', existingTrip.id)
            .select();
          if (!error && data && data.length > 0) {
            return NextResponse.json(enrichTripResponse(data[0]));
          }
        }
        const { data, error } = await supabaseAdmin
          .from('trip_logs')
          .update(sanitize(updateData))
          .eq('id', existingTrip.id)
          .select();
        if (error) throw error;
        return NextResponse.json(enrichTripResponse(data[0]));
      } else {
        updateData.user_id = body.user_id;
        updateData.log_date = body.log_date || getTodayIstIso();
        updateData.start_reading = body.start_reading || endReading;
        updateData.start_odometer_image_url = body.start_odometer_image_url || body.end_odometer_image_url;
        updateData.start_capture_timestamp = normalizeCaptureTimestampToUtc(body.start_capture_timestamp);

        const writeTargets = await getOrderedDbWriteTargets();
        let inserted: any = null;
        let lastErr: any = null;
        for (const target of writeTargets) {
          const { data, error } = await target.client
            .from('trip_logs')
            .insert([sanitize(updateData)])
            .select();
          if (!error && data?.[0]) {
            inserted = data[0];
            break;
          }
          lastErr = error;
        }
        if (!inserted && lastErr) throw lastErr;
        return NextResponse.json(enrichTripResponse(inserted));
      }
    }
    
    // Default insert fallback
    const { data, error } = await supabaseAdmin
      .from('trip_logs')
      .insert([sanitize(body)])
      .select();
    if (error) throw error;
    return NextResponse.json(data[0]);
  } catch (err: any) {
    console.error("Trip API Error:", err.message);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
