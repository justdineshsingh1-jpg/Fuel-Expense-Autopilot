import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import bcrypt from 'bcryptjs';

export const dynamic = 'force-dynamic';


export async function GET() {
  try {
    const { data: users, error } = await supabaseAdmin
      .from('users')
      .select('*')
      .order('created_at', { ascending: false });

    if (error) throw error;
    return NextResponse.json(users);
  } catch (err: any) {
    return NextResponse.json({ detail: err.message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { full_name, email, employee_code, role, department, password, vehicle_details } = body;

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
    const { id, full_name, email, employee_code, role, department, vehicle_details } = body;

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
      })
      .eq('id', id)
      .select();

    if (error) throw error;
    return NextResponse.json(data[0] || { success: true });
  } catch (err: any) {
    return NextResponse.json({ detail: err.message }, { status: 500 });
  }
}
