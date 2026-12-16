// lib/access.ts: the Parents-tab rule and the sign-out cache clear.
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'))
jest.mock('../supabase', () => ({ supabase: {} }))
import { accessOf, accessPending, clearAllCachedAccess, roleLabel, roleName, showsParentsTab } from '../access'
import { kv } from '../kv'

const base = {
  perm_manage_schedule: false, perm_manage_projects_scouting: false, perm_manage_roster: false,
  perm_budget: false, perm_message_parents: false, is_backup_admin: false,
}

describe('showsParentsTab', () => {
  it('is hidden until the first membership load finishes', () => {
    expect(showsParentsTab(null, true)).toBe(false)
  })
  it('keeps showing during a later reload that still has the membership', () => {
    expect(showsParentsTab({ ...base, role: 'team_admin' }, true)).toBe(true)
  })
  it('shows for adults once loaded', () => {
    expect(showsParentsTab({ ...base, role: 'team_admin' }, false)).toBe(true)
    expect(showsParentsTab({ ...base, role: 'mentor' }, false)).toBe(true)
  })
  it('shows for a student only with message_parents', () => {
    expect(showsParentsTab({ ...base, role: 'student', perm_message_parents: true }, false)).toBe(true)
    expect(showsParentsTab({ ...base, role: 'student' }, false)).toBe(false)
  })
  it('stays hidden for a pending mentor (even with the flag) and for no team', () => {
    expect(showsParentsTab({ ...base, role: 'pending_mentor', perm_message_parents: true }, false)).toBe(false)
    expect(showsParentsTab(null, false)).toBe(false)
  })
})

describe('accessPending', () => {
  it('is pending only while loading with no membership yet', () => {
    expect(accessPending(null, true)).toBe(true)
    expect(accessPending({ role: 'student' }, true)).toBe(false)
    expect(accessPending(null, false)).toBe(false)
  })
})

describe('clearAllCachedAccess', () => {
  it('removes every team access and role key and nothing else', () => {
    for (const k of kv.keys()) kv.remove(k)
    for (const [k, v] of [
      ['auton:access:4456', '{}'], ['auton:access:999999', '{}'],
      ['auton:role:4456', 'mentor'], ['auton:currentTeamNumber', '4456'], ['other', 'x'],
    ]) kv.set(k, v)
    clearAllCachedAccess()
    expect(kv.keys().sort()).toEqual(['auton:currentTeamNumber', 'other'])
  })
})

describe('Student lead label (migration 163)', () => {
  it('reads STUDENT LEAD only on a student', () => {
    expect(roleLabel('student', { studentLead: true })).toBe('STUDENT LEAD')
    expect(roleLabel('student')).toBe('STUDENT')
    expect(roleLabel('mentor', { studentLead: true })).toBe('MENTOR')
    expect(roleLabel('team_admin', { studentLead: true })).toBe('TEAM ADMIN')
    expect(roleName('student', { studentLead: true })).toBe('Student Lead')
  })
  it('grants nothing: a labelled student has exactly a student\'s access', () => {
    const lead = { ...base, role: 'student' as const, is_student_lead: true }
    expect(accessOf(lead)).toEqual(accessOf({ ...base, role: 'student' }))
    expect(accessOf(lead).isAdult).toBe(false)
    expect(accessOf(lead).parentContacts).toBe(false)
  })
})

describe('Role model (migration 166)', () => {
  const five = (a: ReturnType<typeof accessOf>) =>
    [a.manageSchedule, a.manageProjectsScouting, a.manageRoster, a.budget, a.messageParents]
  it('a mentor holds all five by role, even with every flag off', () => {
    expect(five(accessOf({ ...base, role: 'mentor' }))).toEqual([true, true, true, true, true])
    expect(accessOf({ ...base, role: 'mentor' }).isTeamAdmin).toBe(false)
  })
  it('the team admin holds all five', () => {
    expect(five(accessOf({ ...base, role: 'team_admin' }))).toEqual([true, true, true, true, true])
  })
  it('a student holds exactly the flags that are on', () => {
    expect(five(accessOf({ ...base, role: 'student' }))).toEqual([false, false, false, false, false])
    expect(five(accessOf({ ...base, role: 'student', perm_budget: true }))).toEqual([false, false, false, true, false])
  })
  it('a pending mentor holds nothing and sees no parent contacts', () => {
    const a = accessOf({ ...base, role: 'pending_mentor', perm_budget: true })
    expect(five(a)).toEqual([false, false, false, false, false])
    expect(a.parentContacts).toBe(false)
    expect(a.isMember).toBe(false)
  })
  it('parent contact addresses stay adults-only', () => {
    expect(accessOf({ ...base, role: 'student', perm_message_parents: true }).parentContacts).toBe(false)
    expect(accessOf({ ...base, role: 'mentor' }).parentContacts).toBe(true)
  })
})
