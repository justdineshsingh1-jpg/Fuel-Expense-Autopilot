import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import { getAllConfiguredDbNodes } from '@/lib/failoverManager';
import {
  buildBillingFilename,
  computeBillingSummary,
  generateBillingExcelBuffer,
  RawTripRow,
} from '@/lib/billingExcel';
import { resolveMissingTripLocations } from '@/lib/routeLocationResolver';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 1000;
const MAX_ROWS = 50000;

function getLastDayOfMonth(yearMonth: string): string {
  const [yStr, mStr] = yearMonth.split('-');
  const y = parseInt(yStr, 10);
  const m = parseInt(mStr, 10);
  const lastDay = new Date(y, m, 0).getDate();
  return `${yearMonth}-${String(lastDay).padStart(2, '0')}`;
}

function getPreviousMonthKey(yearMonth: string): string {
  const [yStr, mStr] = yearMonth.split('-');
  let y = parseInt(yStr, 10);
  let m = parseInt(mStr, 10) - 1;
  if (m === 0) {
    m = 12;
    y -= 1;
  }
  return `${y}-${String(m).padStart(2, '0')}`;
}

async function fetchAllTripsInRange(
  fromDate: string,
  toDate: string,
  userId?: string | null
): Promise<RawTripRow[]> {
  const nodes = await getAllConfiguredDbNodes();
  const seenIds = new Set<string>();
  const allRows: RawTripRow[] = [];

  await Promise.allSettled(
    nodes.map(async (node) => {
      let offset = 0;
      while (offset < MAX_ROWS) {
        let query = node.client
          .from('trip_logs')
          .select(
            'id, user_id, log_date, start_reading, end_reading, distance_km, osrm_distance_km, osrm_calculated_km, fuel_amount, fuel_liters, fuel_bill_url, misc_amount, misc_particulars, misc_bill_url, ocr_data, approval_status, start_lat, start_lng, end_lat, end_lng, users (full_name, employee_code, department, vehicle_details)'
          )
          .gte('log_date', fromDate)
          .lte('log_date', toDate)
          .neq('approval_status', 'abandoned')
          .order('log_date', { ascending: true })
          .range(offset, offset + PAGE_SIZE - 1);

        if (userId && userId !== 'ALL') {
          query = query.eq('user_id', userId);
        }

        const { data, error } = await query;
        if (error) {
          if (node.id === 'primary') throw error;
          break;
        }
        if (!data || data.length === 0) break;

        for (const row of data) {
          if (seenIds.has((row as any).id)) continue;
          seenIds.add((row as any).id);
          const normalizedUser = Array.isArray((row as any).users)
            ? (row as any).users[0]
            : (row as any).users;
          allRows.push({
            ...(row as any),
            users: normalizedUser || null,
          });
        }

        if (data.length < PAGE_SIZE) break;
        offset += PAGE_SIZE;
      }
    })
  );

  allRows.sort((a, b) => (a.log_date || '').localeCompare(b.log_date || ''));
  return allRows;
}

async function fetchPrevMonthTotals(
  prevStart: string,
  prevEnd: string,
  userId?: string | null
): Promise<Map<string, { odoKm: number; fuelAmount: number; liters: number }>> {
  const nodes = await getAllConfiguredDbNodes();
  const seenIds = new Set<string>();
  const totals = new Map<string, { odoKm: number; fuelAmount: number; liters: number }>();

  await Promise.allSettled(
    nodes.map(async (node) => {
      let offset = 0;
      while (offset < MAX_ROWS) {
        let q = node.client
          .from('trip_logs')
          .select('id, user_id, distance_km, start_reading, end_reading, fuel_amount, fuel_liters')
          .gte('log_date', prevStart)
          .lte('log_date', prevEnd)
          .neq('approval_status', 'abandoned')
          .range(offset, offset + PAGE_SIZE - 1);

        if (userId && userId !== 'ALL') {
          q = q.eq('user_id', userId);
        }

        const { data, error } = await q;
        if (error || !data || data.length === 0) break;

        for (const r of data) {
          if (r.id && seenIds.has(r.id)) continue;
          if (r.id) seenIds.add(r.id);
          const uid = r.user_id || '';
          if (!uid) continue;
          const cur = totals.get(uid) || { odoKm: 0, fuelAmount: 0, liters: 0 };
          const sR = Number(r.start_reading || 0);
          const eR = Number(r.end_reading || sR);
          const km =
            r.distance_km !== null && r.distance_km !== undefined
              ? Math.max(0, Number(r.distance_km))
              : Math.max(0, eR - sR);
          cur.odoKm += km;
          cur.fuelAmount += Number(r.fuel_amount || 0);
          cur.liters += Number(r.fuel_liters || 0);
          totals.set(uid, cur);
        }

        if (data.length < PAGE_SIZE) break;
        offset += PAGE_SIZE;
      }
    })
  );

  return totals;
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const scopeParam = (searchParams.get('scope') || 'all').toLowerCase() === 'agent' ? 'agent' : 'all';
    const modeParam = (searchParams.get('mode') || 'month').toLowerCase() === 'range' ? 'range' : 'month';
    const userId = searchParams.get('userId');
    const monthParam = searchParams.get('month') || new Date().toISOString().substring(0, 7);
    const fromDateParam = searchParams.get('fromDate');
    const toDateParam = searchParams.get('toDate');
    const previewOnly = searchParams.get('preview') === '1';
    const includeMobileParam = searchParams.get('includeMobile');

    if (scopeParam === 'agent' && (!userId || userId === 'ALL')) {
      return NextResponse.json({ error: 'Please select a specific agent for agent-wise export.' }, { status: 400 });
    }

    const fromDate = modeParam === 'month' ? `${monthParam}-01` : fromDateParam || `${monthParam}-01`;
    const toDate = modeParam === 'month' ? getLastDayOfMonth(monthParam) : toDateParam || getLastDayOfMonth(monthParam);

    if (fromDate > toDate) {
      return NextResponse.json({ error: 'From Date cannot be after To Date.' }, { status: 400 });
    }

    const includeMobileRecharge =
      includeMobileParam !== null ? includeMobileParam === '1' || includeMobileParam === 'true' : modeParam === 'month';

    // Fetch fuel benchmark setting, agent metadata (when single agent), trips & prev month in parallel
    const prevMonthKey = modeParam === 'month' ? getPreviousMonthKey(monthParam) : null;

    const [fuelConfigRes, singleAgentRes, trips, prevTotals] = await Promise.all([
      supabaseAdmin.storage.from('fuel-receipts').download('config/fuel_settings.json').catch(() => ({ data: null })),
      scopeParam === 'agent' && userId
        ? supabaseAdmin
            .from('users')
            .select('id, full_name, employee_code, department, vehicle_details')
            .eq('id', userId)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      fetchAllTripsInRange(fromDate, toDate, scopeParam === 'agent' ? userId : 'ALL'),
      prevMonthKey
        ? fetchPrevMonthTotals(
            `${prevMonthKey}-01`,
            getLastDayOfMonth(prevMonthKey),
            scopeParam === 'agent' ? userId : 'ALL'
          )
        : Promise.resolve(new Map()),
    ]);

    let fuelPrice = 106;
    if (fuelConfigRes?.data) {
      try {
        const conf = JSON.parse(await fuelConfigRes.data.text());
        if (conf.fuel_price && !isNaN(Number(conf.fuel_price))) {
          fuelPrice = Number(conf.fuel_price);
        }
      } catch (_) {}
    }

    const agentMetaObj = (singleAgentRes as any)?.data;
    const resolvedAgentName =
      agentMetaObj?.full_name || trips[0]?.users?.full_name || 'Field_Agent';

    const refDate = new Date(`${fromDate}T00:00:00Z`);
    const curMonthShortLabel = refDate.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
    const periodDisplayLabel =
      modeParam === 'month'
        ? refDate.toLocaleString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' })
        : `${fromDate.split('-').reverse().join('-')} to ${toDate.split('-').reverse().join('-')}`;

    let prevMonthShortLabel: string | undefined;
    if (prevMonthKey) {
      const prevD = new Date(`${prevMonthKey}-01T00:00:00Z`);
      prevMonthShortLabel = prevD.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
    }

    const filename = buildBillingFilename({
      scope: scopeParam,
      mode: modeParam,
      agentName: resolvedAgentName,
      month: monthParam,
      fromDate,
      toDate,
    });

    if (previewOnly) {
      // Zero-allocation preview math (no XLSX encoding overhead until download clicked)
      const { summary } = computeBillingSummary({
        trips,
        scope: scopeParam,
        mode: modeParam,
        fromDate,
        toDate,
        month: monthParam,
        fuelPrice,
        includeMobileRecharge,
        prevTotalsByUser: prevTotals,
        prevMonthShortLabel,
        curMonthShortLabel,
        periodDisplayLabel,
        singleAgentMeta:
          scopeParam === 'agent' && userId
            ? {
                userId,
                fullName: resolvedAgentName,
                employeeCode: agentMetaObj?.employee_code || userId.substring(0, 6).toUpperCase(),
                department: agentMetaObj?.department || 'Field Ops',
                vehicleDetails: agentMetaObj?.vehicle_details || 'Own Bike',
              }
            : undefined,
      });
      return NextResponse.json({
        filename,
        totalRecords: trips.length,
        fromDate,
        toDate,
        fuelPrice,
        summary,
      });
    }

    // Populate 3-to-5 distance-sampled location names before building Excel (skipped on preview for 0ms lag)
    if (!previewOnly && trips.length > 0) {
      const locationMap = await resolveMissingTripLocations(trips, scopeParam === 'agent' ? 40 : 25);
      for (const t of trips) {
        const resolvedLoc = locationMap.get(t.id);
        if (resolvedLoc) {
          t.locationText = resolvedLoc;
        }
      }
    }

    const { buffer } = await generateBillingExcelBuffer({
      trips,
      scope: scopeParam,
      mode: modeParam,
      fromDate,
      toDate,
      month: monthParam,
      fuelPrice,
      includeMobileRecharge,
      prevTotalsByUser: prevTotals,
      prevMonthShortLabel,
      curMonthShortLabel,
      periodDisplayLabel,
      singleAgentMeta:
        scopeParam === 'agent' && userId
          ? {
              userId,
              fullName: resolvedAgentName,
              employeeCode: agentMetaObj?.employee_code || userId.substring(0, 6).toUpperCase(),
              department: agentMetaObj?.department || 'Field Ops',
              vehicleDetails: agentMetaObj?.vehicle_details || 'Own Bike',
            }
          : undefined,
    });

    return new Response(Buffer.from(buffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
        'X-Suggested-Filename': filename,
      },
    });
  } catch (err: any) {
    console.error('Billing Excel export error:', err);
    return NextResponse.json({ error: err.message || 'Failed to generate Excel export' }, { status: 500 });
  }
}
