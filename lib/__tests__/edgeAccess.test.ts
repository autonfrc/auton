// supabase/functions/_shared/access.ts: the Edge Functions' role model
// (migration 166). Pure TypeScript, so Jest can run it without Deno.
import { can, isAdult, isTeamAdmin, type Membership } from '../../supabase/functions/_shared/access'

const off = {
  perm_manage_schedule: false, perm_manage_projects_scouting: false, perm_manage_roster: false,
  perm_budget: false, perm_message_parents: false, is_backup_admin: false, is_student_lead: false,
}
const m = (role: Membership['role'], extra: Partial<Membership> = {}): Membership =>
  ({ team_number: 1, user_id: 'u', role, ...off, ...extra })
const PERMS = ['manage_schedule', 'manage_projects_scouting', 'manage_roster', 'budget', 'message_parents'] as const

describe('Edge can() (migration 166)', () => {
  it('the team admin and every mentor hold all five by role, flags ignored', () => {
    for (const role of ['team_admin', 'mentor'] as const) {
      for (const p of PERMS) expect(can(m(role), p)).toBe(true)
    }
    for (const p of PERMS) expect(can(m('mentor', { is_backup_admin: true }), p)).toBe(true)
  })
  it('a student holds a permission only as a student lead with the flag on', () => {
    expect(can(m('student', { perm_budget: true }), 'budget')).toBe(false)
    expect(can(m('student', { is_student_lead: true }), 'budget')).toBe(false)
    expect(can(m('student', { is_student_lead: true, perm_budget: true }), 'budget')).toBe(true)
    expect(can(m('student', { is_student_lead: true, perm_budget: true }), 'manage_roster')).toBe(false)
  })
  it('a pending mentor and no membership hold nothing', () => {
    for (const p of PERMS) {
      expect(can(m('pending_mentor', { perm_budget: true, is_student_lead: true }), p)).toBe(false)
      expect(can(null, p)).toBe(false)
    }
  })
  it('governance stays with the team admin; adults-only stays with adults', () => {
    expect(isTeamAdmin(m('team_admin'))).toBe(true)
    expect(isTeamAdmin(m('mentor', { is_backup_admin: true }))).toBe(false)
    expect(isAdult(m('mentor'))).toBe(true)
    expect(isAdult(m('student', { is_student_lead: true, perm_message_parents: true }))).toBe(false)
    expect(isAdult(m('pending_mentor'))).toBe(false)
  })
})
