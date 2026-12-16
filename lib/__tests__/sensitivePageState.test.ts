/** @jest-environment jsdom */
// Parent contacts and safety contacts (owner, 2026-11-27): purged on a role change,
// a removal or a failed live check, never rendered once a check has failed, and not
// put back by a request that was already in flight.
import React from 'react'
// @ts-expect-error react-dom ships no types here
import { createRoot } from 'react-dom/client'
import { act } from 'react'

type Answer = { data: unknown; error: unknown }
const mockDb: { next: () => Promise<Answer>; user: string | null; live: boolean; fromDevice: boolean } =
  { next: async () => ({ data: [], error: null }), user: 'user-1', live: true, fromDevice: false }
jest.mock('../supabase', () => ({
  supabase: {
    from: () => ({ select: () => ({ eq: () => mockDb.next() }) }),
    auth: { getSession: async () => ({ data: { session: mockDb.live ? { user: { id: mockDb.user } } : null } }) },
  },
}))
jest.mock('../offline/session', () => ({ deviceUserId: async () => { if (mockDb.user === 'throws') throw new Error('x'); return mockDb.user } }))
jest.mock('../offline/store', () => ({
  offlineKey: () => 'k',
  rememberQuery: async (_k: string, q: () => Promise<object>) => ({ ...(await q()), fromDevice: mockDb.fromDevice }),
}))
jest.mock('../afterPaint', () => ({ afterFirstPaint: (f: () => void) => { f(); return () => {} } }))
const mockSession = { session: { user: { id: 'user-1' } } }
jest.mock('../AuthContext', () => ({ useAuth: () => mockSession }))
jest.mock('../localScope', () => ({ useIsoLayoutEffect: require('react').useLayoutEffect }))
jest.mock('expo-router', () => ({ useFocusEffect: (f: () => void) => require('react').useEffect(f, [f]) }))
// The web branch of useTeam (visibilitychange).
jest.mock('react-native', () => ({ Platform: { OS: 'web' }, AppState: { addEventListener: () => ({ remove() {} }) } }))
jest.mock('../authStorage', () => ({ dropSecretsExcept: () => true, keepSecret: () => false, readSecret: () => null, readStoredSessionRaw: () => JSON.stringify({ user: { id: 'user-1' } }) }))
jest.mock('../kv', () => ({ kv: { get: () => null, set: () => {}, remove: () => {}, keys: () => [] }, sessionKv: {} }))

import { clearForeignPageState, clearTeamPageState, fullKey, mem, noteLiveCheckFailed, noteLiveMemberships, readSensitive, writeSensitive } from '../pageStateStore'
import { TeamProvider, useTeam } from '../useTeam'
import { RECHECK_MS, useMembershipWatch, useSensitiveState } from '../sensitiveState'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const U = 'user-1'
const T = 900040
const admin = { team: T, sig: 'team_admin|0', member: true, adult: true, admin: true }
const mentor = { team: T, sig: 'mentor|0', member: true, adult: true, admin: false }
const student = { team: T, sig: 'student|0', member: true, adult: false, admin: false }
const pending = { team: T, sig: 'pending_mentor|0', member: false, adult: false, admin: false }
const NONE: unknown[] = []
const CONTACTS = 'parents:contacts'
const OUTSIDE = 'settings:safety:outside'
const read = (name: string, team = T) => readSensitive(U, team, name, NONE)
const put = () => { writeSensitive(U, T, CONTACTS, ['c']); writeSensitive(U, T, OUTSIDE, ['o']) }

beforeEach(() => {
  clearForeignPageState(null); clearForeignPageState(U)
  mockDb.user = U; mockDb.live = true; mockDb.fromDevice = false
})

describe('the guarded store', () => {
  it('shows and stores nothing before a live check passes', () => {
    put()
    mem.set(fullKey(U, T, CONTACTS), ['c'])
    expect([read(CONTACTS), read(OUTSIDE)]).toEqual([NONE, NONE])
  })
  it('keeps the lists while nothing changed', () => {
    noteLiveMemberships(U, [admin]); put(); noteLiveMemberships(U, [admin])
    expect([read(CONTACTS), read(OUTSIDE)]).toEqual([['c'], ['o']])
  })
  it.each([
    ['a role change', () => noteLiveMemberships(U, [student])],
    ['a backup-admin change', () => noteLiveMemberships(U, [{ ...admin, sig: 'team_admin|1' }])],
    ['a removal', () => noteLiveMemberships(U, [])],
    ['a failed check', () => noteLiveCheckFailed(U)],
  ])('deletes both lists on %s', (_n, event) => {
    noteLiveMemberships(U, [admin]); put(); mem.set(fullKey(U, T, 'roster:members'), ['r'])
    event()
    expect([mem.has(fullKey(U, T, CONTACTS)), mem.has(fullKey(U, T, OUTSIDE))]).toEqual([false, false])
    expect([read(CONTACTS), read(OUTSIDE)]).toEqual([NONE, NONE])
    expect(mem.has(fullKey(U, T, 'roster:members'))).toBe(true)
  })
  it('a request in flight cannot put a list back after access is lost', () => {
    noteLiveMemberships(U, [admin]); noteLiveMemberships(U, [student]); put()
    noteLiveCheckFailed(U); put()
    expect(mem.size).toBe(0)
  })
  it('opens again only after a live check passes, and empty', () => {
    noteLiveMemberships(U, [admin]); put(); noteLiveCheckFailed(U); noteLiveMemberships(U, [admin])
    expect(read(CONTACTS)).toBe(NONE)
    put()
    expect(read(CONTACTS)).toEqual(['c'])
  })
  it('outside addresses need the team admin, parent contacts an adult, the roster a member', () => {
    noteLiveMemberships(U, [mentor]); put()
    expect([read(CONTACTS), read(OUTSIDE)]).toEqual([['c'], NONE])
    noteLiveMemberships(U, [student]); put(); writeSensitive(U, T, 'parents:roster', ['s'])
    expect([read(CONTACTS), read('parents:roster')]).toEqual([NONE, ['s']])
    noteLiveMemberships(U, [pending]); writeSensitive(U, T, 'parents:roster', ['s'])
    expect(read('parents:roster')).toBe(NONE)
  })
  it('is bound to the account and the team, and leaving the team clears it', () => {
    noteLiveMemberships(U, [admin]); put()
    expect(read(CONTACTS, 900041)).toBe(NONE)
    expect(readSensitive('user-2', T, CONTACTS, NONE)).toBe(NONE)
    clearTeamPageState(U, T)
    expect(read(CONTACTS)).toBe(NONE)
  })
  it('a check that answers after sign-out, or for another account, opens nothing', () => {
    clearForeignPageState('user-2')
    noteLiveMemberships(U, [admin]); put()
    expect(read(CONTACTS)).toBe(NONE)
    expect(mem.size).toBe(0)
  })
})

// Mounted: the real TeamProvider and the real hooks.
const row = (role: string) => ({ user_id: U, team_number: T, role, is_backup_admin: false, teams: null })
const ok = (...rows: unknown[]) => async (): Promise<Answer> => ({ data: rows, error: null })
const failed = async (): Promise<Answer> => ({ data: null, error: { message: 'x' } })
const ADDRESS = ['parent@example.test']
const EMPTY: string[] = []
let team: ReturnType<typeof useTeam>
let shown: string[] = []
let setList: (v: string[]) => void
let frames: string[][] = []
function Screen() {
  team = useTeam()
  useMembershipWatch()
  const [list, set] = useSensitiveState<string[]>(CONTACTS, EMPTY)
  shown = list; setList = set; frames.push(list)
  return null
}
let root: { render: (e: unknown) => void; unmount: () => void } | null = null
const flush = () => act(async () => { for (let i = 0; i < 30; i++) await Promise.resolve() })
async function open() {
  mockDb.next = ok(row('mentor'))
  root = createRoot(document.createElement('div'))
  await act(async () => { root!.render(React.createElement(TeamProvider, null, React.createElement(Screen))) })
  await flush()
  await act(async () => { setList(ADDRESS) })
  expect(shown).toEqual(ADDRESS)
  frames = []
}

describe('a mounted screen', () => {
  beforeEach(() => { jest.useFakeTimers() })
  afterEach(async () => { await act(async () => { root?.unmount() }); root = null; jest.useRealTimers() })

  it.each([
    ['the role changed', ok(row('student'))],
    ['the membership is gone', ok()],
    ['the check failed', failed],
  ])('empties on the minute check when %s', async (_n, answer) => {
    await open()
    mockDb.next = answer
    await act(async () => { jest.advanceTimersByTime(RECHECK_MS) })
    await flush()
    expect(shown).toEqual([])
    expect(mem.has(fullKey(U, T, CONTACTS))).toBe(false)
  })
  it('empties when the app comes back to the front and the role changed', async () => {
    await open()
    mockDb.next = ok(row('student'))
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await flush()
    expect(shown).toEqual([])
  })
  it('a check with no answer in 8 seconds counts as failed', async () => {
    await open()
    mockDb.next = () => new Promise(() => {})
    let result: boolean | null = null
    await act(async () => { void team.recheck().then((r) => { result = r }) })
    await flush()
    await act(async () => { jest.advanceTimersByTime(8000) })
    await flush()
    expect([result, shown]).toEqual([false, []])
  })
  it('a retry still running never shows the list again, in any frame', async () => {
    await open()
    mockDb.next = failed
    await act(async () => { await team.recheck() })
    frames = []
    let answer: (v: Answer) => void = () => {}
    mockDb.next = () => new Promise((r) => { answer = r })
    await act(async () => { void team.reload() })
    await act(async () => { setList(ADDRESS) })
    await flush()
    await act(async () => { answer({ data: [row('mentor')], error: null }) })
    await flush()
    expect(frames.length).toBeGreaterThan(0)
    expect(frames.every((f) => f.length === 0)).toBe(true)
  })
  it('the copy kept on the device is not a live check', async () => {
    await open()
    mockDb.fromDevice = true
    await act(async () => { await team.reload() })
    expect(shown).toEqual([])
  })
  it('an older check that answers late does not reopen the list', async () => {
    await open()
    const answers: ((v: Answer) => void)[] = []
    mockDb.next = () => new Promise((r) => { answers.push(r) })
    await act(async () => { void team.recheck() })
    await flush()
    await act(async () => { void team.reload() })
    await flush()
    await act(async () => { answers[1]({ data: [row('student')], error: null }) })
    await flush()
    await act(async () => { answers[0]({ data: [row('mentor')], error: null }) })
    await flush()
    expect([shown, team.currentMembership?.role]).toEqual([[], 'student'])
  })
  it.each([['no signed-in user can be read', null], ['reading the user fails', 'throws'], ['it is another account', 'user-2']])('empties on the minute check when %s', async (_n, user) => {
    await open()
    mockDb.user = user
    await act(async () => { jest.advanceTimersByTime(RECHECK_MS) })
    await flush()
    expect([shown, mem.has(fullKey(U, T, CONTACTS))]).toEqual([[], false])
  })
  it('the list comes back only after a check passes', async () => {
    await open()
    mockDb.next = failed
    await act(async () => { await team.recheck() })
    mockDb.next = ok(row('mentor'))
    await act(async () => { await team.recheck() })
    expect(shown).toEqual([])
    await act(async () => { setList(ADDRESS) })
    expect(shown).toEqual(ADDRESS)
  })
  it('an older load that answers after a newer failed one still gives the memberships', async () => {
    const answers: ((v: Answer) => void)[] = []
    mockDb.next = () => new Promise((r) => { answers.push(r) })
    root = createRoot(document.createElement('div'))
    await act(async () => { root!.render(React.createElement(TeamProvider, null, React.createElement(Screen))) })
    await flush()
    await act(async () => { void team.reload() })
    await flush()
    await act(async () => { answers[1]({ data: null, error: { message: 'x' } }) })
    await flush()
    await act(async () => { answers[0]({ data: [row('mentor')], error: null }) })
    await flush()
    expect([team.memberships.length, team.loadFailed]).toEqual([1, false])
    await act(async () => { setList(ADDRESS) })
    expect(shown).toEqual([])
  })
  it('no memberships from a lapsed session is a failed check, not a removal', async () => {
    await open()
    mockDb.live = false
    mockDb.next = ok()
    let r: boolean | undefined
    await act(async () => { r = await team.recheck() })
    expect([r, shown, team.memberships.length]).toEqual([false, [], 1])
  })
})
