// What the signed-in member may do on their team (migration 148). Screens ask
// these questions instead of comparing role names, so the app always agrees
// with the database's RLS helpers (is_team_member, is_team_adult,
// is_team_admin, has_team_perm) and the Edge Functions' _shared/access.ts.
//
// Role model (migration 166, owner's decision 2026-11-10):
//   PERMISSIONS run the team. The team admin and every mentor hold all five
//   BY ROLE (no per-mentor toggles). A student holds one only as a student
//   lead, when an adult turns it on (the database clears a plain student's
//   flags, so a student's flags can be read as they are).
//     manageSchedule          meetings, announcements, polls
//     manageProjectsScouting  projects and tasks, build log, scouting
//                             assignments and forms, pick board, strategy
//                             notes, pit and robot pages, part requests, AI
//                             summaries
//     manageRoster            the student code, removing students, sub-teams,
//                             channels
//     budget                  the budget
//     messageParents          send announcements and emails to parents, with
//                             no access to their addresses
//   ADULT-ONLY powers follow the role, never a permission:
//     isTeamAdmin     governance: approve mentors, remove a mentor, name the
//                     backup admin, transfer the role, the mentor code and
//                     mentor invite links, offer a student the mentor role,
//                     start a new season, export, wipe, contract date, safety
//                     contacts
//     isAdult         set student permissions and the student-lead label,
//                     parent contact addresses (parentContacts), approve and
//                     adjust hours, meeting notes (also a student lead with
//                     manageSchedule, migration 167), team profile, hours export,
//                     the #mentors channel
// (Owner's decision 2026-10-14: manage_schedule and the old parent_comms were
// each split in two.)
import { useTeam, type TeamMembership, type TeamRole } from './useTeam'
import { kv } from './kv'

export type Permission = 'manage_schedule' | 'manage_projects_scouting' | 'manage_roster' | 'budget' | 'message_parents'

export type Access = {
  role: TeamRole | null
  /** An approved member (team admin, mentor or student). */
  isMember: boolean
  isTeamAdmin: boolean
  isBackupAdmin: boolean
  /** Team admin or mentor. Adults do not clock in and have no personal hours. */
  isAdult: boolean
  isStudent: boolean
  isPending: boolean
  manageSchedule: boolean
  manageProjectsScouting: boolean
  manageRoster: boolean
  budget: boolean
  messageParents: boolean
  /** Parent contact ADDRESSES (view, add, edit, delete): adults only, by role. */
  parentContacts: boolean
}

export const ADULT_ROLES: readonly TeamRole[] = ['team_admin', 'mentor']
export const ACTIVE_ROLES: readonly TeamRole[] = ['team_admin', 'mentor', 'student']

export function isAdultRole(role: string | null | undefined): boolean {
  return role === 'team_admin' || role === 'mentor'
}

type PermFields = Pick<TeamMembership, 'role' | 'perm_manage_schedule' | 'perm_manage_projects_scouting' | 'perm_manage_roster' | 'perm_budget' | 'perm_message_parents' | 'is_backup_admin'>

export function accessOf(m: PermFields | null | undefined): Access {
  const role = (m?.role ?? null) as TeamRole | null
  const isTeamAdmin = role === 'team_admin'
  const isMember = role === 'team_admin' || role === 'mentor' || role === 'student'
  const adult = isAdultRole(role)
  const flag = (v: boolean | undefined) => adult || (role === 'student' && v === true)
  return {
    role,
    isMember,
    isTeamAdmin,
    isBackupAdmin: role === 'mentor' && m?.is_backup_admin === true,
    isAdult: isAdultRole(role),
    isStudent: role === 'student',
    isPending: role === 'pending_mentor',
    manageSchedule: flag(m?.perm_manage_schedule),
    manageProjectsScouting: flag(m?.perm_manage_projects_scouting),
    manageRoster: flag(m?.perm_manage_roster),
    budget: flag(m?.perm_budget),
    messageParents: flag(m?.perm_message_parents),
    parentContacts: isAdultRole(role),
  }
}

/** True until the first membership load finishes: every access flag reads
 *  false then, which means "not known yet", not "no access". A later reload
 *  (useTeam's reload) keeps the current membership, so it does not count. */
export function accessPending(m: unknown, teamLoading: boolean): boolean {
  return teamLoading && !m
}

/** Whether the Team tab shows PARENTS: adults (see and edit contacts) and
 *  holders of message_parents (send only). False while access is pending,
 *  so the tab never shows on a guess. */
export function showsParentsTab(m: PermFields | null | undefined, teamLoading: boolean): boolean {
  if (accessPending(m, teamLoading)) return false
  const a = accessOf(m)
  return a.parentContacts || a.messageParents
}

/** The signed-in member's access on their (one) team. */
export function useAccess(): Access {
  const { currentMembership } = useTeam()
  return accessOf(currentMembership)
}

/** Short role label for badges and the nav. studentLead: the "Student lead"
 *  label (migration 163), shown on a student only. Since migration 166 a student
 *  holds a permission only while they carry it. */
export function roleLabel(role: string | null | undefined, opts?: { backup?: boolean; studentLead?: boolean }): string {
  switch (role) {
    case 'team_admin': return 'TEAM ADMIN'
    case 'mentor': return opts?.backup ? 'MENTOR · BACKUP ADMIN' : 'MENTOR'
    case 'student': return opts?.studentLead ? 'STUDENT LEAD' : 'STUDENT'
    case 'pending_mentor': return 'PENDING MENTOR'
    default: return ''
  }
}

/** Title-case role name for prose and section headers. */
export function roleName(role: string | null | undefined, opts?: { studentLead?: boolean }): string {
  switch (role) {
    case 'team_admin': return 'Team Admin'
    case 'mentor': return 'Mentor'
    case 'student': return opts?.studentLead ? 'Student Lead' : 'Student'
    case 'pending_mentor': return 'Pending Mentor'
    default: return ''
  }
}

/** Labels and help text for the five permissions, in display order. */
export const PERMISSIONS: { key: Permission; column: keyof PermFields; label: string; help: string }[] = [
  {
    key: 'manage_schedule', column: 'perm_manage_schedule', label: 'Schedule',
    help: 'Meetings and their notes, the sign-in kiosk, announcements and polls.',
  },
  {
    key: 'manage_projects_scouting', column: 'perm_manage_projects_scouting', label: 'Projects & Scouting',
    help: 'Projects and tasks, the build log, scouting assignments and forms, the pick board, strategy notes, pit and robot pages, part requests, AI summaries.',
  },
  {
    key: 'manage_roster', column: 'perm_manage_roster', label: 'Roster',
    help: 'The student code, sub-teams and channels; removing students.',
  },
  { key: 'budget', column: 'perm_budget', label: 'Budget', help: 'See and edit the team budget.' },
  {
    key: 'message_parents', column: 'perm_message_parents', label: 'Message Parents',
    help: 'Send announcements and emails to parents. Never shows their addresses, which only adults can see.',
  },
]

// ── Synchronous first-paint cache ────────────────────────────────────────────
// Screens that pick a layout before the team has loaded (to avoid a flash)
// read the last-known access synchronously. BottomNav writes it after every
// load. Web and native (lib/kv, synchronous on both). Never use this
// for an authorization decision: the server checks every request.
const accessKey = (teamNumber: number | string) => `auton:access:${teamNumber}`

export function writeCachedAccess(teamNumber: number | null | undefined, m: PermFields | null | undefined) {
  if (!teamNumber || !m) return
  kv.set(accessKey(teamNumber), JSON.stringify(accessOf(m)))
}

export function readCachedAccess(): Access | null {
  try {
    const tn = kv.get('auton:currentTeamNumber')
    if (!tn) return null
    const raw = kv.get(accessKey(tn))
    return raw ? (JSON.parse(raw) as Access) : null
  } catch {
    return null
  }
}

export function clearCachedAccess(teamNumber: number | null | undefined) {
  if (!teamNumber) return
  kv.remove(accessKey(teamNumber))
}

/** Remove every team's cached access and role (sign-out). The keys are per
 *  team, not per user, so the next person on this browser must not inherit
 *  them even for the first render. */
export function clearAllCachedAccess() {
  for (const k of kv.keys()) {
    if (k.startsWith('auton:access:') || k.startsWith('auton:role:')) kv.remove(k)
  }
}
