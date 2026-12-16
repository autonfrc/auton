jest.mock('../supabase', () => ({ supabase: {} }))
jest.mock('../useTeam', () => ({ useTeam: () => ({ currentTeamNumber: null }) }))
declare const require: (m: string) => unknown
declare const process: { cwd(): string }
const { readFileSync, readdirSync } = require('fs') as { readFileSync(f: string, e: string): string; readdirSync(d: string): string[] }
const { join } = require('path') as { join(...p: string[]): string }
import {
  ACCOUNT_NOTICE_KINDS, ALL_FEATURE_KEYS, CHAT_KEYS, COMPETITION_KEYS, FEATURE_TREE, STUDENT_COMMS_PRESET, presetStaysOn,
  channelFeature, featureOff, featuresForPath, labelOf, parseOff, pathAllowed,
} from '../teamModules'
import { featureOfKind } from '../usePersonalNotifications'

// The array a function returns, from the newest migration that defines it.
// Case-insensitive, so it also reads a pg_dump baseline ("CREATE FUNCTION"),
// as in the public repository.
const MIGRATIONS = join(process.cwd(), 'supabase/migrations')
const definedArray = (fn: string): string[] | null => {
  const re = new RegExp(`create (?:or replace )?function public\\.${fn}\\(\\)[\\s\\S]*?array\\[([^\\]]*)\\]`, 'i')
  const m = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()
    .map((f) => readFileSync(join(MIGRATIONS, f), 'utf8').match(re)).filter(Boolean).pop()
  return m ? [...m[1].matchAll(/'([a-z_.]+)'/g)].map((q) => q[1]).sort() : null
}
const ACCESS = readFileSync(join(process.cwd(), 'supabase/functions/_shared/access.ts'), 'utf8')

describe('feature controls (migration 202)', () => {
  it('lists exactly the keys the database knows', () => {
    const sqlKeys = definedArray('team_feature_keys') as string[]
    expect([...ALL_FEATURE_KEYS].sort()).toEqual(sqlKeys)
    expect(sqlKeys).toHaveLength(29)
  })
  it('lists the same keys as the Edge Functions', () => {
    const block = ACCESS.slice(ACCESS.indexOf('export type TeamModule'), ACCESS.indexOf('\n\n', ACCESS.indexOf('export type TeamModule')))
    const fnKeys = [...block.matchAll(/'([a-z_.]+)'/g)].map((m) => m[1]).sort()
    expect(fnKeys).toEqual([...ALL_FEATURE_KEYS].sort())
  })
  it('turns a key off with its section, like team_module_on_raw', () => {
    expect(featureOff(['chat'], 'chat.polls')).toBe(true)
    expect(featureOff(['chat.polls'], 'chat.polls')).toBe(true)
    expect(featureOff(['chat.polls'], 'chat.mentors')).toBe(false)
    expect(featureOff(['scouting'], 'chat.polls')).toBe(false)
    expect(featureOff([], 'hours')).toBe(false)
  })
  it('maps channel types like public.channel_feature', () => {
    expect(channelFeature('announcements')).toBe('chat.announcements')
    expect(channelFeature('mentors')).toBe('chat.mentors')
    expect(channelFeature('team')).toBe('chat.team_leads')
    expect(channelFeature('leads')).toBe('chat.team_leads')
    expect(channelFeature('standard')).toBe('chat.channels')
    expect(channelFeature(null)).toBe('chat.channels')
  })
  it('maps each page to its features, and only those', () => {
    expect(featuresForPath('/hours')).toEqual(['hours'])
    expect(featuresForPath('/clock-in')).toEqual(['hours'])
    expect(featuresForPath('/chat')).toEqual(CHAT_KEYS)
    expect(featuresForPath('/project/abc')).toEqual(['projects'])
    expect(featuresForPath('/projects')).toBeNull()          // the tab stays (sub-teams, tools)
    expect(featuresForPath('/build-log/new')).toEqual(['build_log'])
    expect(featuresForPath('/competition')).toEqual(COMPETITION_KEYS)
    expect(featuresForPath('/scout/2026x_qm1')).toEqual(['scouting.scout'])
    expect(featuresForPath('/scouting-data')).toEqual(['scouting.scouting_data'])
    expect(featuresForPath('/scouting-leaderboard')).toEqual(['scouting.leaderboard'])
    expect(featuresForPath('/profile/254')).toEqual(['scouting.team_lookup'])
    expect(featuresForPath('/files')).toEqual(['files'])
    expect(featuresForPath('/inventory')).toEqual(['inventory'])
    expect(featuresForPath('/ideas/1')).toEqual(['ideas'])
  })
  it('leaves always-on pages alone', () => {
    for (const p of ['/home', '/schedule', '/meeting/1', '/roster', '/settings', '/settings/features', '/sub-team/1', '/channel/1', '/safety', '/projects'])
      expect(featuresForPath(p)).toBeNull()
  })
  it('does not match a longer name with the same start', () => {
    expect(featuresForPath('/hoursx')).toBeNull()
    expect(featuresForPath('/parents-guide')).toBeNull()
    expect(featuresForPath('/scouting')).toBeNull()
  })
  it('keeps a shared page while any of its features is on', () => {
    expect(pathAllowed('/chat', ['chat.channels', 'chat.team_leads', 'chat.polls', 'chat.announcements', 'chat.announcement_emails'])).toBe(true) // mentors left
    expect(pathAllowed('/chat', ['chat'])).toBe(false)
    expect(pathAllowed('/competition', ['scouting.scout'])).toBe(true)
    expect(pathAllowed('/scout', ['scouting.scout'])).toBe(false)
    expect(pathAllowed('/home', ['chat', 'scouting', 'hours'])).toBe(true)
  })
  it('keeps only known keys from the server', () => {
    expect(parseOff(['chat', 'nope', 3, 'chat.polls', 'scouting.nope'])).toEqual(['chat', 'chat.polls'])
    expect(parseOff(null)).toEqual([])
  })
  it('the student preset is the seven communication keys and keeps the mentors channel', () => {
    expect([...STUDENT_COMMS_PRESET].sort()).toEqual(['chat.announcement_emails', 'chat.announcements', 'chat.channels', 'chat.polls', 'chat.team_leads', 'notifications.students', 'parents.emails'])
    expect(STUDENT_COMMS_PRESET).not.toContain('chat.mentors')
    expect(STUDENT_COMMS_PRESET).not.toContain('chat')
  })
  it('labels the four pages whose data stays (owner decision 3)', () => {
    const marked = FEATURE_TREE.flatMap((g) => g.items).filter((i) => i.hidesPageOnly).map((i) => i.key).sort()
    expect(marked).toEqual(['scouting.leaderboard', 'scouting.pit_data', 'scouting.scouting_data', 'scouting.team_lookup'])
  })
  it('says what stays on after the preset, from the real switches', () => {
    const after = [...STUDENT_COMMS_PRESET]
    const stays = presetStaysOn(after)
    expect(stays[0]).toBe('The mentors channel')
    expect(stays.join(' ')).toMatch(/team admin and mentors/)
    expect(stays.join(' ')).toMatch(/Account emails/)
    expect(stays.join(' ')).toMatch(/Notices about your own account and role/)
    expect(stays.join(' ')).toMatch(/Parent contacts/)
    expect(stays[stays.length - 1]).toBe('What students can still use in AUTON: Meetings, Hours, Projects, Build Log, Competition, Ideas, Files, Inventory, RSVPs')
    // Never claims something is on that the team had already turned off.
    const more = presetStaysOn([...after, 'chat.mentors', 'parents', 'hours', 'scouting'])
    expect(more.join(' ')).not.toMatch(/mentors channel|Parent contacts|Hours|Competition/)
    // Competition counts as usable while any of its tools is on.
    expect(presetStaysOn([...after, 'scouting.scout']).pop()).toMatch(/Competition/)
  })
  it('exempts the same account notice kinds as the database (203)', () => {
    const sqlKinds = definedArray('account_notice_kinds')
    expect(sqlKinds).not.toBeNull()
    expect([...ACCOUNT_NOTICE_KINDS].sort()).toEqual(sqlKinds)
    expect(ACCOUNT_NOTICE_KINDS).toEqual(expect.arrayContaining(['mentor_offer', 'role_changed', 'permissions_changed']))
  })
  it('names every key', () => {
    for (const k of ALL_FEATURE_KEYS) expect(labelOf(k)).not.toBe(k)
    expect(labelOf('chat.polls')).toBe('Chat: Polls')
    expect(labelOf('hours')).toBe('Hours')
  })
  it('hides notifications that belong to a feature', () => {
    expect(featureOfKind('scout_assigned')).toBe('scouting.assignments')
    expect(featureOfKind('announcement')).toBe('chat.announcements')
    expect(featureOfKind('task_added')).toBe('projects')
    expect(featureOfKind('hours_decided')).toBe('hours')
    expect(featureOfKind('role_changed')).toBeNull()
  })
})
