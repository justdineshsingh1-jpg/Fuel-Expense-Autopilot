import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import JSZip from 'jszip';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const month = searchParams.get('month') || new Date().toISOString().substring(0, 7); // Format: YYYY-MM
  const fuelPriceParam = searchParams.get('fuelPrice') || '106';

  try {
    const startDate = `${month}-01`;
    const parts = month.split('-');
    const lastDay = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10), 0).getDate();
    const endDate = `${month}-${String(lastDay).padStart(2, '0')}`;

    // 1. Find all distinct users who have trips in this month (paginated past 1,000-row Supabase cap)
    const userTrips: Array<{ user_id: string }> = [];
    let offset = 0;
    while (offset < 25000) {
      const { data, error: tripsErr } = await supabaseAdmin
        .from('trip_logs')
        .select('user_id')
        .gte('log_date', startDate)
        .lte('log_date', endDate)
        .order('log_date', { ascending: true })
        .range(offset, offset + 999);

      if (tripsErr) throw tripsErr;
      if (!data || data.length === 0) break;
      userTrips.push(...data);
      if (data.length < 1000) break;
      offset += 1000;
    }

    const uniqueUserIds = Array.from(new Set(userTrips.map(t => t.user_id).filter(Boolean)));

    if (uniqueUserIds.length === 0) {
      return NextResponse.json({ error: `No employee trip records found for month ${month}` }, { status: 404 });
    }

    const zip = new JSZip();
    const folderName = `Conveyance_Reports_${month.replace('-', '_')}`;
    const reportFolder = zip.folder(folderName);

    // Protocol & Host to fetch HTML reports
    const urlObj = new URL(request.url);
    const origin = urlObj.origin;

    // Fetch and package each user's report
    for (const uId of uniqueUserIds) {
      try {
        const reportUrl = `${origin}/api/reports/monthly-conveyance?userId=${uId}&month=${month}&fuelPrice=${fuelPriceParam}`;
        const res = await fetch(reportUrl);
        if (res.ok) {
          const html = await res.text();
          
          // Get user metadata for filename
          const { data: userObj } = await supabaseAdmin
            .from('users')
            .select('employee_code, full_name')
            .eq('id', uId)
            .single();

          const code = userObj?.employee_code || uId.substring(0, 6).toUpperCase();
          const name = (userObj?.full_name || 'Agent').replace(/[^a-zA-Z0-9_-]/g, '_');
          const fileName = `${code}_${name}_${month}.html`;

          reportFolder?.file(fileName, html);
        }
      } catch (userErr) {
        console.error(`Error generating report for user ${uId}:`, userErr);
      }
    }

    const zipArrayBuffer = await zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });

    return new Response(zipArrayBuffer, {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="Conveyance_Reports_${month}.zip"`,
      }
    });

  } catch (err: any) {
    console.error("Monthwise ZIP error:", err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
