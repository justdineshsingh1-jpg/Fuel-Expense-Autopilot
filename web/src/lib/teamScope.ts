import { supabaseAdmin } from './supabaseAdmin';

const TEAM_ASSIGNMENTS_PATH = 'config/team_assignments.json';
const CACHE_TTL_MS = 10_000;

export type TeamAssignmentMap = Record<string, string[]>;

const globalTeamCache = globalThis as unknown as {
  __teamAssignmentsCache?: { map: TeamAssignmentMap; loadedAt: number };
};

function sanitizeMap(raw: any): TeamAssignmentMap {
  const clean: TeamAssignmentMap = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return clean;
  for (const [leaderId, execs] of Object.entries(raw)) {
    const lid = String(leaderId || '').trim();
    if (!lid || !Array.isArray(execs)) continue;
    const uniqueExecs = Array.from(
      new Set(
        execs
          .map((e) => String(e || '').trim())
          .filter((e) => Boolean(e) && e !== lid)
      )
    );
    if (uniqueExecs.length > 0) {
      clean[lid] = uniqueExecs;
    }
  }
  return clean;
}

export async function loadTeamAssignmentsMap(forceRefresh = false): Promise<TeamAssignmentMap> {
  const cached = globalTeamCache.__teamAssignmentsCache;
  if (!forceRefresh && cached && Date.now() - cached.loadedAt < CACHE_TTL_MS) {
    return cached.map;
  }

  try {
    const { data, error } = await supabaseAdmin.storage
      .from('fuel-receipts')
      .download(TEAM_ASSIGNMENTS_PATH);
    if (!error && data) {
      const parsed = JSON.parse(await data.text());
      const clean = sanitizeMap(parsed);
      globalTeamCache.__teamAssignmentsCache = { map: clean, loadedAt: Date.now() };
      return clean;
    }
  } catch (_) {}

  const empty: TeamAssignmentMap = {};
  globalTeamCache.__teamAssignmentsCache = { map: empty, loadedAt: Date.now() };
  return empty;
}

export async function saveTeamAssignmentsMap(nextMap: TeamAssignmentMap): Promise<void> {
  const clean = sanitizeMap(nextMap);
  const buffer = Buffer.from(JSON.stringify(clean, null, 2));
  const { error } = await supabaseAdmin.storage
    .from('fuel-receipts')
    .upload(TEAM_ASSIGNMENTS_PATH, buffer, {
      contentType: 'application/json',
      upsert: true,
    });
  if (error) throw error;
  globalTeamCache.__teamAssignmentsCache = { map: clean, loadedAt: Date.now() };
}

/**
 * Sets the executives visible to a specific Team Leader / Manager without
 * overwriting assignments belonging to any other Team Leader.
 */
export async function setExecutivesForLeader(
  leaderId: string,
  executiveIds: string[]
): Promise<TeamAssignmentMap> {
  const current = await loadTeamAssignmentsMap(true);
  const cleanExecs = Array.from(
    new Set(executiveIds.map((id) => String(id).trim()).filter((id) => Boolean(id) && id !== leaderId))
  );

  const next: TeamAssignmentMap = { ...current };
  if (cleanExecs.length > 0) {
    next[leaderId] = cleanExecs;
  } else {
    delete next[leaderId];
  }
  await saveTeamAssignmentsMap(next);

  // Clean legacy `reporting_to` ONLY for executives that pointed to this specific leader and were unchecked
  try {
    const { data: legacyRows } = await supabaseAdmin
      .from('users')
      .select('id')
      .eq('reporting_to', leaderId);
    const execSet = new Set(cleanExecs);
    const toClear = (legacyRows || []).map((r: any) => r.id).filter((id: string) => !execSet.has(id));
    if (toClear.length > 0) {
      await supabaseAdmin
        .from('users')
        .update({ reporting_to: null })
        .in('id', toClear)
        .eq('reporting_to', leaderId);
    }
  } catch (_) {}

  return next;
}

/**
 * Sets which Team Leaders / Managers can view a given executive (many-to-many).
 */
export async function setLeadersForExecutive(
  execId: string,
  leaderIds: string[]
): Promise<TeamAssignmentMap> {
  const current = await loadTeamAssignmentsMap(true);
  const targetLeaders = new Set(
    leaderIds.map((id) => String(id).trim()).filter((id) => Boolean(id) && id !== execId)
  );

  const next: TeamAssignmentMap = {};
  const allLeaderKeys = new Set([...Object.keys(current), ...Array.from(targetLeaders)]);

  for (const lid of Array.from(allLeaderKeys)) {
    const existingList = (current[lid] || []).filter((id) => id !== execId);
    if (targetLeaders.has(lid)) {
      existingList.push(execId);
    }
    if (existingList.length > 0) {
      next[lid] = Array.from(new Set(existingList));
    }
  }

  await saveTeamAssignmentsMap(next);

  // Sync legacy reporting_to column to primary (first) selected leader for reference compatibility
  try {
    const primaryLeader = Array.from(targetLeaders)[0] || null;
    await supabaseAdmin
      .from('users')
      .update({ reporting_to: primaryLeader })
      .eq('id', execId);
  } catch (_) {}

  return next;
}

/**
 * Resolves all user IDs visible to a specific Team Leader / Manager:
 * `[leaderId, ...manyToManyExecs, ...legacyReportingToExecs]`.
 */
export async function getTeamMemberIdsForLeader(leaderId: string): Promise<string[]> {
  const cleanId = (leaderId || '').trim();
  if (!cleanId) return [];

  const [teamMap, legacyRes] = await Promise.all([
    loadTeamAssignmentsMap(),
    supabaseAdmin
      .from('users')
      .select('id')
      .or(`id.eq.${cleanId},reporting_to.eq.${cleanId}`),
  ]);

  const ids = new Set<string>([cleanId]);
  for (const execId of teamMap[cleanId] || []) {
    if (execId) ids.add(execId);
  }
  for (const row of legacyRes.data || []) {
    if (row.id) ids.add(row.id);
  }
  return Array.from(ids);
}

/**
 * Returns the list of user IDs visible to a viewer based on their role.
 * - For `team_leader`, returns `[viewerId, ...assigned executives]`.
 * - Returns `null` when the viewer has global scope (MD, Developer, Manager, Accounts).
 */
export async function getAllowedUserIdsForViewer(
  viewerId?: string | null,
  viewerRole?: string | null
): Promise<string[] | null> {
  const role = (viewerRole || '').trim().toLowerCase();
  if (role !== 'team_leader') {
    return null;
  }
  const cleanId = (viewerId || '').trim();
  if (!cleanId) {
    return [];
  }
  return getTeamMemberIdsForLeader(cleanId);
}
