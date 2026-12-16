/** @jest-environment jsdom */
// Offline scouting from the sign-in itself (owner, 2026-11-30): the 72-hour note and
// the kept data are there even when the app is closed right after signing in.
import React from 'react'
// @ts-expect-error react-dom ships no types here
import { createRoot } from 'react-dom/client'
import { act } from 'react'

const U = 'user-1'
type Cb = (event: string, s: unknown) => void
const mockS: { cb: Cb | null; kv: Map<string, string>; stored: string | null; kept: Map<string, unknown>; rpcs: number; answers: Record<string, () => Promise<{ data: unknown; error: unknown }>> } =
  { cb: null, kv: new Map(), stored: null, kept: new Map(), rpcs: 0, answers: {} }

jest.mock('react-native', () => ({ Platform: { OS: 'web' } }))
jest.mock('expo-router', () => ({ router: { replace: () => {} }, usePathname: () => '/login' }))
jest.mock('../kv', () => ({ kv: { get: (k: string) => mockS.kv.get(k) ?? null, set: (k: string, v: string) => { mockS.kv.set(k, v) }, remove: (k: string) => { mockS.kv.delete(k) }, keys: () => [...mockS.kv.keys()] }, sessionKv: {} }))
jest.mock('../authStorage', () => ({ dropSecretsExcept: () => true, keepSecret: () => false, readSecret: () => null, readStoredSessionRaw: () => mockS.stored }))
jest.mock('../pageStateStore', () => ({ clearForeignPageState: () => {} }))
jest.mock('../offline/queueBase', () => ({ clearQueueExcept: async () => {} }))
jest.mock('../offline/registerServiceWorker', () => ({ offlineCapable: () => false }))
jest.mock('../offline/hmac', () => ({ hmacHex: async () => '', signedMessage: () => '' }))
jest.mock('../offline/network', () => ({ isKnownOffline: () => (globalThis as { navigator?: { onLine?: boolean } }).navigator?.onLine === false, whenNetworkKnown: async () => {}, onReconnect: () => () => {}, onForeground: () => () => {} }))
jest.mock('../offline/hmacSha256', () => ({ canSign: () => false, hmacSha256: async () => new Uint8Array() }))
// The web keeps the signing key with the offline data (phones: the encrypted session store).
jest.mock('../offline/signingKeyStore', () => jest.requireActual('../offline/signingKeyStore.web'))
jest.mock('../offline/deviceDb', () => ({ dbAll: async () => [], dbAllOk: async () => ({ ok: true, value: [] }), dbPut: async () => true, dbDelete: async () => {}, dbKeys: async () => [], dbGet: async () => null, dbWipe: async () => true }))
jest.mock('../offline/store', () => ({
  wipeDevice: async () => true, QUERY_PATIENCE_MS: 8000, isNetworkError: () => true, queueTx: async () => null,
  offlineKey: (u: string, t: number | null, n: string) => `${u}:${t ?? '-'}:${n}`,
  keep: async (k: string, v: unknown) => { mockS.kept.set(k, v) },
  recall: async (k: string) => (mockS.kept.has(k) ? { v: mockS.kept.get(k), at: 0 } : null),
  clearOfflineExcept: async (u: string | null) => { for (const k of [...mockS.kept.keys()]) if (!u || !k.startsWith(u + ':')) mockS.kept.delete(k) },
}))
jest.mock('../supabase', () => ({
  supabase: {
    rpc: () => { mockS.rpcs++; return (mockS.answers.key ?? (async () => ({ data: 'a'.repeat(64), error: null })))() },
    from: (t: string) => {
      const q: Record<string, unknown> = {}
      for (const m of ['select', 'eq', 'lte', 'not', 'order', 'limit', 'maybeSingle', 'single']) q[m] = () => q
      q.then = (ok: (v: unknown) => unknown, no: (e: unknown) => unknown) => (mockS.answers[t] ?? (async () => ({ data: [], error: null })))().then(ok, no)
      return q
    },
    auth: {
      getSession: async () => ({ data: { session: mockS.stored ? JSON.parse(mockS.stored) : null } }),
      onAuthStateChange: (cb: Cb) => { mockS.cb = cb; return { data: { subscription: { unsubscribe() {} } } } },
    },
  },
}))

import { AuthProvider } from '../AuthContext'
import { offlineScoutUserId, OFFLINE_WINDOW_MS } from '../offline/session'
import { cancelPrepare, offlineReadyAfterSignIn, prepareOffline, SIGN_IN_PATIENCE_MS } from '../offline/prepare'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const NOTE = 'auton:offlineAuth'
const store = (id: string) => { mockS.stored = JSON.stringify({ user: { id }, expires_at: Math.floor(Date.now() / 1000) + 3600 }) }
const session = (id = U) => ({ user: { id }, expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600 })
const good = () => {
  mockS.answers = {
    team_members: async () => ({ data: [{ team_number: 900040, role: 'student' }], error: null }),
    season_configs: async () => ({ data: { season: 2026 }, error: null }),
  }
}
const WANTED = ['-:memberships', '-:prepared_at', '-:season_config:latest', '-:signing_key', '900040:form_versions', '900040:my_assignments', '900040:ready_at']
const names = () => [...mockS.kept.keys()].map((k) => k.slice(U.length + 1)).sort()

beforeEach(() => { cancelPrepare(); mockS.rpcs = 0; mockS.kv.clear(); mockS.kept.clear(); mockS.stored = null; good() })

async function mounted(f: () => void | Promise<void>) {
  const root = createRoot(document.createElement('div'))
  await act(async () => { root.render(React.createElement(AuthProvider, null, null)) })
  await act(async () => { await f() })
  await act(async () => { root.unmount() })
}

describe('the 72-hour note', () => {
  it('is on the device the moment a fresh sign-in arrives', async () => {
    await mounted(() => {
      store(U); mockS.cb!('SIGNED_IN', session())
      expect(JSON.parse(mockS.kv.get(NOTE)!).userId).toBe(U) // synchronously: nothing later is needed
      expect(offlineScoutUserId()).toBe(U)
      expect(offlineScoutUserId(Date.now() + OFFLINE_WINDOW_MS + 60_000)).toBeNull()
    })
  })
  it('also when the device was last used by someone else, whose note goes', async () => {
    mockS.kv.set('auton:cacheOwner', 'user-2'); mockS.kv.set(NOTE, JSON.stringify({ userId: 'user-2', at: Date.now() })); mockS.kv.set('auton:role:4456', 'student')
    await mounted(() => { store(U); mockS.cb!('SIGNED_IN', session()) })
    expect(JSON.parse(mockS.kv.get(NOTE)!).userId).toBe(U)
    expect(mockS.kv.has('auton:role:4456')).toBe(false)
  })
  it('goes on sign-out', async () => {
    await mounted(() => { store(U); mockS.cb!('SIGNED_IN', session()); mockS.stored = null; mockS.cb!('SIGNED_OUT', null) })
    expect(mockS.kv.has(NOTE)).toBe(false)
  })
  it('a sign-in keeps the scouting data with no page visited', async () => {
    await mounted(async () => { store(U); mockS.cb!('SIGNED_IN', session()); await new Promise((r) => setTimeout(r, 50)) })
    expect(names()).toEqual(WANTED)
  })
})

describe('keeping the scouting data', () => {
  it('a failed query: not marked done, and the next start tries again', async () => {
    store(U)
    mockS.answers.season_configs = async () => ({ data: null, error: { message: 'Failed to fetch' } })
    await prepareOffline(U)
    expect(names()).not.toContain('-:prepared_at')
    good(); await prepareOffline(U)
    expect(names()).toEqual(WANTED)
  })
  it('done within the hour for this team is not repeated; an older one or another team is', async () => {
    store(U); await prepareOffline(U)
    const rpcs = () => { const n = mockS.rpcs; mockS.rpcs = 0; return n }
    rpcs(); await prepareOffline(U); expect(rpcs()).toBe(0)
    mockS.kept.set(`${U}:-:prepared_at`, { at: Date.now() - 2 * 3600 * 1000, team: 900040 })
    await prepareOffline(U); expect(rpcs()).toBe(1)
    mockS.kept.set(`${U}:-:memberships`, [{ team_number: 900041, role: 'student' }])
    await prepareOffline(U); expect(rpcs()).toBe(1)
  })
  it.each([['a pending mentor', [{ team_number: 900040, role: 'pending_mentor' }]], ['an account with no team', []]])('%s: only the membership, and no key is made', async (_n, rows) => {
    store(U); mockS.answers.team_members = async () => ({ data: rows, error: null })
    await prepareOffline(U)
    expect([names(), mockS.rpcs]).toEqual([['-:memberships'], 0])
  })
  it('without the signing key it is not marked done', async () => {
    store(U); mockS.answers.key = async () => ({ data: null, error: { message: 'Failed to fetch' } })
    await prepareOffline(U)
    expect(names()).not.toContain('-:prepared_at')
    good(); await prepareOffline(U)
    expect(names()).toEqual(WANTED)
  })
  it('a key that arrives after sign-out is not kept, even while another query hangs', async () => {
    store(U); mockS.answers.season_configs = () => new Promise(() => {})
    let release: () => void = () => {}
    mockS.answers.key = () => new Promise((r) => { release = () => r({ data: 'a'.repeat(64), error: null }) })
    void prepareOffline(U)
    await new Promise((r) => setTimeout(r, 20))
    mockS.stored = null; cancelPrepare(); mockS.kept.clear()
    release(); await new Promise((r) => setTimeout(r, 20))
    expect(names()).toEqual([])
  })
  it('signed out and in again as the same person while it runs: the second run keeps everything', async () => {
    store(U)
    let release: () => void = () => {}
    mockS.answers.match_form_versions = () => new Promise((r) => { release = () => r({ data: ['old'], error: null }) })
    const first = prepareOffline(U)
    await new Promise((r) => setTimeout(r, 20))
    mockS.stored = null; cancelPrepare(); mockS.kept.clear()
    store(U); good()
    const second = prepareOffline(U)
    expect(second).not.toBe(first)
    await second; release(); await first
    expect(names()).toEqual(WANTED)
    expect(mockS.kept.get(`${U}:900040:form_versions`)).toEqual([])
  })
  it.each([['signed out', null], ['someone else signed in', 'user-2']])('%s while it runs: nothing of this person stays', async (_n, next) => {
    store(U)
    let release: () => void = () => {}
    mockS.answers.match_form_versions = () => new Promise((r) => { release = () => r({ data: [], error: null }) })
    const p = prepareOffline(U)
    await new Promise((r) => setTimeout(r, 20))
    expect(names()).toContain('-:memberships')
    if (next) store(next); else mockS.stored = null
    release(); await p
    expect(names()).toEqual([])
  })
  it('a late call for the previous person leaves the current run alone', async () => {
    store(U)
    let release: () => void = () => {}
    mockS.answers.match_form_versions = () => new Promise((r) => { release = () => r({ data: [], error: null }) })
    const p = prepareOffline(U)
    await new Promise((r) => setTimeout(r, 20))
    await prepareOffline('user-0')
    release(); await p
    expect(names()).toEqual(WANTED)
  })
  it('never holds sign-in up longer than its limit', async () => {
    store(U); mockS.answers.season_configs = () => new Promise(() => {})
    const t0 = Date.now()
    await offlineReadyAfterSignIn(U)
    expect(Date.now() - t0).toBeLessThan(SIGN_IN_PATIENCE_MS + 1000)
  })
})
