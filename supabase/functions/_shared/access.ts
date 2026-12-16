// Roles and permissions (migration 148). The one place Edge Functions decide
// what a member may do, so every function agrees with the RLS helpers
// is_team_member / is_team_adult / is_team_admin / has_team_perm.
//
//   team_admin      one per team; holds every permission; the only role that
//                   approves mentors, sets permissions, names the backup admin,
//                   transfers the role, runs a season rollover, exports or
//                   wipes team data
//   mentor          an adult approved by the team admin
//   student
//   pending_mentor  waiting for the team admin; not a member yet
//
// Role model (migration 166, owner's decision 2026-11-10):
//   - The team admin and every mentor hold all five permissions BY ROLE. There
//     are no per-mentor toggles; can() never reads an adult's flags.
//   - A student holds a permission only while they carry the student-lead
//     label and the flag is on (any adult sets both through set-role).
//   - Governance stays the team admin's alone (isTeamAdmin): approving mentors,
//     transfer, backup admin, export/wipe, contract date, mentor code and
//     mentor invite links, safety contacts, season rollover, removing a mentor.
//   - Adults-only powers that are not governance are decided by role
//     (isAdult), never by a flag (parent contact addresses, hours decisions).

// deno-lint-ignore no-explicit-any
type Admin = any

// Owner's decision 2026-10-14: manage_schedule is meetings, announcements and
// polls only; projects and scouting are their own permission; message_parents
// sends to parents without access to their addresses, which are adults-only
// (isAdult), never a permission.
export type Permission = 'manage_schedule' | 'manage_projects_scouting' | 'manage_roster' | 'budget' | 'message_parents'

export type Membership = {
  team_number: number
  user_id: string
  role: 'team_admin' | 'mentor' | 'student' | 'pending_mentor'
  perm_manage_schedule: boolean
  perm_manage_projects_scouting: boolean
  perm_manage_roster: boolean
  perm_budget: boolean
  perm_message_parents: boolean
  is_backup_admin: boolean
  is_student_lead: boolean
}

export const MEMBERSHIP_COLUMNS =
  'team_number, user_id, role, perm_manage_schedule, perm_manage_projects_scouting, perm_manage_roster, perm_budget, perm_message_parents, is_backup_admin, is_student_lead'

export const ACTIVE_ROLES = ['team_admin', 'mentor', 'student'] as const
export const ADULT_ROLES = ['team_admin', 'mentor'] as const

/** The caller's membership on one team, pending included; null if none. */
export async function getMembership(admin: Admin, teamNumber: number, userId: string): Promise<Membership | null> {
  const { data } = await admin
    .from('team_members')
    .select(MEMBERSHIP_COLUMNS)
    .eq('team_number', teamNumber)
    .eq('user_id', userId)
    .maybeSingle()
  return (data as Membership | null) ?? null
}

export function isMember(m: Membership | null): boolean {
  return !!m && (ACTIVE_ROLES as readonly string[]).includes(m.role)
}

export function isAdult(m: Membership | null): boolean {
  return !!m && (ADULT_ROLES as readonly string[]).includes(m.role)
}

export function isTeamAdmin(m: Membership | null): boolean {
  return !!m && m.role === 'team_admin'
}

export function can(m: Membership | null, perm: Permission): boolean {
  if (!isMember(m)) return false
  // Adults by role (mirrors has_team_perm, migration 166).
  if (isAdult(m)) return true
  // A student only as a student lead.
  if (!m!.is_student_lead) return false
  switch (perm) {
    case 'manage_schedule': return m!.perm_manage_schedule
    case 'manage_projects_scouting': return m!.perm_manage_projects_scouting
    case 'manage_roster': return m!.perm_manage_roster
    case 'budget': return m!.perm_budget
    case 'message_parents': return m!.perm_message_parents
    default: return false
  }
}

/** Every flag on. Adults hold every permission by role; the database keeps an
 *  adult's flags all on (trigger team_members_role_model_perms), so this only
 *  keeps the row honest when a function writes a mentor. */
export const ALL_PERMISSIONS_ON = {
  perm_manage_schedule: true,
  perm_manage_projects_scouting: true,
  perm_manage_roster: true,
  perm_budget: true,
  perm_message_parents: true,
}

// Orphaned teams (migration 156): a team with no adult is read-only until an
// authorized adult reclaims it. The database refuses signed-in users' writes
// itself (aa_orphan_freeze); server code is not bound by that trigger, so every
// function that writes for a user asks this first.
export const READ_ONLY_MESSAGE = 'This team has no adult, so it is read-only until an authorized adult reclaims it.'

// Per-team modules (migration 198): an area the team admin turned off. The
// database refuses new rows in it from every caller and hides its rows from
// clients; server code that READS an area for a user (exports, emails, AI
// prompts) or changes its rows must ask this too, since the service role
// bypasses row-level security.
// Feature keys (migration 202): a section, or "section.part". Keep in step with
// public.team_feature_keys() and lib/teamModules.ts.
export type TeamModule =
  | 'chat' | 'chat.channels' | 'chat.team_leads' | 'chat.mentors' | 'chat.polls' | 'chat.announcements' | 'chat.announcement_emails'
  | 'scouting' | 'scouting.scout' | 'scouting.pick_board' | 'scouting.match_day' | 'scouting.pit_scout' | 'scouting.pit_data'
  | 'scouting.scouting_data' | 'scouting.team_lookup' | 'scouting.leaderboard' | 'scouting.assignments' | 'scouting.match_form'
  | 'parents' | 'parents.emails'
  | 'hours' | 'build_log' | 'projects' | 'budget' | 'files' | 'inventory' | 'ideas' | 'rsvps'
  | 'notifications.students'

/** A key is off when it or its section (the part before the dot) is in the list. */
export function featureOffIn(off: readonly string[], key: TeamModule): boolean {
  return off.includes(key) || off.includes(key.split('.')[0])
}

/** The key a chat channel belongs to (public.channel_feature). */
export function channelFeature(type: string | null | undefined): TeamModule {
  switch (type) {
    case 'announcements': return 'chat.announcements'
    case 'mentors': return 'chat.mentors'
    case 'team': case 'leads': return 'chat.team_leads'
    default: return 'chat.channels'
  }
}
export const MODULE_OFF_MESSAGE = 'This part of AUTON is turned off for your team. The team admin can turn it on in Settings.'

/** Off when ANY of the given keys is off (or its section is). */
export async function isModuleOff(admin: Admin, teamNumber: number, ...modules: TeamModule[]): Promise<boolean> {
  const { data, error } = await admin.from('team_modules').select('off').eq('team_number', teamNumber).maybeSingle()
  // Before migration 198 the table does not exist: everything is on. Any other
  // error counts as OFF, so a database hiccup never lets an export or an email
  // read an area the team turned off.
  if (error) return !/team_modules|42P01|PGRST205/.test(`${error.code ?? ''} ${error.message ?? ''}`)
  const off = Array.isArray(data?.off) ? (data.off as string[]) : []
  return modules.some((m) => featureOffIn(off, m))
}

export async function isTeamReadOnly(admin: Admin, teamNumber: number): Promise<boolean> {
  const { data } = await admin.from('teams').select('status').eq('team_number', teamNumber).maybeSingle()
  return data?.status === 'orphaned'
}
