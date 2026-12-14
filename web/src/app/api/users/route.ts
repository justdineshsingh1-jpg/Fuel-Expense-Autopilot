import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import bcrypt from 'bcryptjs';

export const dynamic = 'force-dynamic';


export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const viewerId = searchParams.get('viewerId');
    const viewerRole = searchParams.get('viewerRole');
    const teamLeaderId = searchParams.get('teamLeaderId');

    let query = supabaseAdmin
      .from('users')
      .select('*')
      .order('created_at', { ascending: false });

    if (viewerRole === 'team_leader' && viewerId) {
      query = query.or(`id.eq.${viewerId},reporting_to.eq.${viewerId}`);
    } else if (teamLeaderId && teamLeaderId !== 'ALL') {
      query = query.or(`id.eq.${teamLeaderId},reporting_to.eq.${teamLeaderId}`);
    }

    const { data: users, error } = await query;

    if (error) throw error;
    return NextResponse.json(users);
  } catch (err: any) {
    return NextResponse.json({ detail: err.message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { full_name, email, employee_code, role, department, password, vehicle_details, reporting_to } = body;

    const salt = await bcrypt.genSalt(10);
    const password_hash = await bcrypt.hash(password, salt);

    const { data, error } = await supabaseAdmin
      .from('users')
      .insert([
        {
          full_name,
          email,
          employee_code,
          role,
          department,
          ...(vehicle_details ? { vehicle_details } : {}),
          reporting_to: reporting_to || null,
          password_hash,
          is_active: true
        }
      ])
      .select();

    if (error) throw error;
    return NextResponse.json(data[0]);
  } catch (err: any) {
    return NextResponse.json({ detail: err.message }, { status: 500 });
  }
}


export async function PUT(request: Request) {
  try {
    const body = await request.json();
    const { id, full_name, email, employee_code, role, department, vehicle_details, reporting_to, assigned_executive_ids } = body;

    if (!id) {
      return NextResponse.json({ error: 'Missing user ID' }, { status: 400 });
    }

    const { data, error } = await supabaseAdmin
      .from('users')
      .update({
        full_name,
        email,
        employee_code,
        role,
        department,
        ...(vehicle_details !== undefined ? { vehicle_details } : {}),
        ...(reporting_to !== undefined ? { reporting_to: reporting_to || null } : {}),
      })
      .eq('id', id)
      .select();

    if (error) throw error;

    // Optional Team Leader / Manager executive roster assignment
    if (Array.isArray(assigned_executive_ids)) {
      await supabaseAdmin
        .from('users')
        .update({ reporting_to: null })
        .eq('reporting_to', id);

      if (assigned_executive_ids.length > 0) {
        await supabaseAdmin
          .from('users')
          .update({ reporting_to: id })
          .in('id', assigned_executive_ids);
      }
    }

    return NextResponse.json(data[0] || { success: true });
  } catch (err: any) {
    return NextResponse.json({ detail: err.message }, { status: 500 });
  }
}
