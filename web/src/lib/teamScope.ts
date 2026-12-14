import { supabaseAdmin } from './supabaseAdmin';

/**
 * Returns the list of user IDs visible to a viewer based on their role.
 * - For `team_leader`, returns `[viewerId, ...executives reporting_to viewerId]`.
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

  try {
    const { data, error } = await supabaseAdmin
      .from('users')
      .select('id, reporting_to')
      .or(`id.eq.${cleanId},reporting_to.eq.${cleanId}`);

    if (error || !data) {
      return [cleanId];
    }

    const ids = new Set<string>([cleanId]);
    for (const row of data) {
      if (row.id) ids.add(row.id);
    }
    return Array.from(ids);
  } catch {
    return [cleanId];
  }
}
