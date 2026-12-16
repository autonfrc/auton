import { supabase } from '../supabase'

// The queries whose answers are kept for offline scouting (lib/offline/store.ts), in
// one place so a page and the sign-in preparation (lib/offline/prepare.ts) ask for
// exactly the same thing. All of them run under RLS.

export const MEMBERSHIP_SELECT = 'user_id, team_number, role, joined_at, perm_manage_schedule, perm_manage_projects_scouting, perm_manage_roster, perm_budget, perm_message_parents, is_backup_admin, teams(team_number, name, city, state_prov, country, status, orphaned_at)'

export const fetchOwnMemberships = (userId: string) =>
  supabase.from('team_members').select(MEMBERSHIP_SELECT).eq('user_id', userId)

export const fetchFormVersions = (team: number) =>
  supabase.from('match_form_versions').select('id, version, season, fields').eq('team_number', team).eq('status', 'published')

export const fetchMyAssignments = (team: number, userId: string) =>
  supabase.from('scouting_assignments')
    .select('id, team_number, event_key, match_key, scout_id, target_team, status, profiles(display_name)')
    .eq('team_number', team).eq('scout_id', userId).eq('status', 'active')

/** One season's config, or (no season) the latest PUBLISHED one up to this year. An
 *  unpublished row (the 2027 placeholder, migration 183) only exists so entries saved
 *  on a team's own 2027 match form satisfy the season foreign key. */
export function fetchSeasonConfig(season?: number) {
  const q = supabase.from('season_configs').select('season, config, published_at')
  if (season) return q.eq('season', season).single()
  return q.lte('season', new Date().getFullYear()).not('published_at', 'is', null).order('season', { ascending: false }).limit(1).maybeSingle()
}
