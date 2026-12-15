import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabaseAdmin';
import bcrypt from 'bcryptjs';
import {
  getAllowedUserIdsForViewer,
  getTeamMemberIdsForLeader,
  loadTeamAssignmentsMap,
  setExecutivesForLeader,
  setLeadersForExecutive,
} from '@/lib/teamScope';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const viewerId = searchParams.get('viewerId');
    const viewerRole = searchParams.get('viewerRole');
    const teamLeaderId = searchParams.get('teamLeaderId');

    const [usersRes, teamMap, allowedIds, tlScopeIds] = await Promise.all([
      supabaseAdmin.from('users').select('*').order('created_at', { ascending: false }),
      loadTeamAssignmentsMap(),
      getAllowedUserIdsForViewer(viewerId, viewerRole),
      teamLeaderId && teamLeaderId !== 'ALL'
        ? getTeamMemberIdsForLeader(teamLeaderId)
        : Promise.resolve(null as string[] | null),
    ]);

    if (usersRes.error) throw usersRes.error;
    const allUsers = usersRes.data || [];

    // Build bidirectional M:N lookup combining team_assignments.json + legacy users.reporting_to
    const execsByLeader = new Map<string, Set<string>>();
    const leadersByExec = new Map<string, Set<string>>();

    for (const [lid, execList] of Object.entries(teamMap)) {
      if (!execsByLeader.has(lid)) execsByLeader.set(lid, new Set());
      for (const eid of execList) {
        execsByLeader.get(lid)!.add(eid);
        if (!leadersByExec.has(eid)) leadersByExec.set(eid, new Set());
        leadersByExec.get(eid)!.add(lid);
      }
    }
    for (const u of allUsers) {
      if (u.reporting_to) {
        if (!execsByLeader.has(u.reporting_to)) execsByLeader.set(u.reporting_to, new Set());
        execsByLeader.get(u.reporting_to)!.add(u.id);
        if (!leadersByExec.has(u.id)) leadersByExec.set(u.id, new Set());
        leadersByExec.get(u.id)!.add(u.reporting_to);
      }
    }

    const allowedSet = allowedIds ? new Set(allowedIds) : null;
    const tlScopeSet = tlScopeIds ? new Set(tlScopeIds) : null;

    const filtered = allUsers
      .filter((u: any) => {
        if (allowedSet && !allowedSet.has(u.id)) return false;
        if (tlScopeSet && !tlScopeSet.has(u.id)) return false;
        return true;
      })
      .map((u: any) => ({
        ...u,
        assigned_team_leader_ids: Array.from(leadersByExec.get(u.id) || []),
        assigned_executive_ids: Array.from(execsByLeader.get(u.id) || []),
      }));

    return NextResponse.json(filtered);
  } catch (err: any) {
    return NextResponse.json({ detail: err.message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const {
      full_name,
      email,
      employee_code,
      role,
      department,
      password,
      vehicle_details,
      reporting_to,
      assigned_team_leader_ids,
    } = body;

    const leaderList: string[] = Array.isArray(assigned_team_leader_ids)
      ? assigned_team_leader_ids.filter(Boolean)
      : reporting_to
        ? [reporting_to]
        : [];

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
          reporting_to: leaderList[0] || null,
          password_hash,
          is_active: true
        }
      ])
      .select();

    if (error) throw error;
    if (data?.[0]?.id && leaderList.length > 0) {
      await setLeadersForExecutive(data[0].id, leaderList);
    }
    return NextResponse.json(data[0]);
  } catch (err: any) {
    return NextResponse.json({ detail: err.message }, { status: 500 });
  }
}


export async function PUT(request: Request) {
  try {
    const body = await request.json();
    const {
      id,
      full_name,
      email,
      employee_code,
      role,
      department,
      vehicle_details,
      reporting_to,
      assigned_executive_ids,
      assigned_team_leader_ids,
    } = body;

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

    // Many-to-many Team Leader -> Executive assignment (independent per Team Leader)
    if (Array.isArray(assigned_executive_ids)) {
      await setExecutivesForLeader(id, assigned_executive_ids);
    }

    // Many-to-many Executive -> Team Leader(s) assignment
    if (Array.isArray(assigned_team_leader_ids)) {
      await setLeadersForExecutive(id, assigned_team_leader_ids);
    }

    return NextResponse.json(data[0] || { success: true });
  } catch (err: any) {
    return NextResponse.json({ detail: err.message }, { status: 500 });
  }
}
