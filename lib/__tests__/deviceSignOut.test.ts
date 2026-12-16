/** @jest-environment jsdom */
// Sign Out always clears the device, network or not (owner, 2026-12-01); kiosk start
// signs the starter fully out or does not start. (The "This is a shared computer" choice was
// removed on 2026-12-02: Sign Out is the control on a shared computer.)
import React from 'react'
// @ts-expect-error react-dom ships no types here
import { createRoot } from 'react-dom/client'
import { act } from 'react'

type Reply = { status: number; body?: unknown } | 'network' | 'hang'
const mockS: {
  kv: Map<string, string>; kept: Map<string, unknown>; queue: Map<string, { client_id: string; user_id: string }>
  clientSignOuts: number; rpc: Record<string, unknown>; cb: ((e: string, s: unknown) => void) | null; stuck: boolean; frozenSession: boolean; dbStuck: boolean
} = { kv: new Map(), kept: new Map(), queue: new Map(), clientSignOuts: 0, rpc: {}, cb: null, stuck: false, frozenSession: false, dbStuck: false }
const SB = 'sb-x-auth-token'

jest.mock('react-native', () => ({ Platform: { OS: 'web' } }))
jest.mock('expo-router', () => ({ router: { replace: () => {} }, usePathname: () => '/scout' }))
jest.mock('@react-native-async-storage/async-storage', () => ({}))
jest.mock('../kv', () => ({ kv: { get: (k: string) => mockS.kv.get(k) ?? null, set: (k: string, v: string) => { mockS.kv.set(k, v) }, remove: (k: string) => { mockS.kv.delete(k) }, keys: () => [...mockS.kv.keys()] }, sessionKv: {} }))
jest.mock('../authStorage', () => ({ dropSecretsExcept: () => true, keepSecret: () => false, readSecret: () => null,
  readStoredSessionRaw: () => mockS.kv.get('sb-x-auth-token') ?? null,
  clearStoredSession: () => { if (!mockS.frozenSession) mockS.kv.delete('sb-x-auth-token') },
}))
jest.mock('../offline/registerServiceWorker', () => ({ offlineCapable: () => false }))
jest.mock('../offline/network', () => ({ isKnownOffline: () => (globalThis as { navigator?: { onLine?: boolean } }).navigator?.onLine === false, whenNetworkKnown: async () => {}, onReconnect: () => () => {}, onForeground: () => () => {} }))
jest.mock('../../shared/offline/hmacSha256', () => ({ canSign: () => false, hmacSha256: async () => new Uint8Array() }))
jest.mock('../offline/deviceDb', () => ({
  dbAll: async () => [...mockS.queue.values()], dbAllOk: async () => ({ ok: true, value: [...mockS.queue.values()] }),
  dbPut: async (_s: string, k: string, v: { client_id: string; user_id: string }) => { mockS.queue.set(k, v); return true },
  dbDelete: async (_s: string, ks: string[]) => { for (const k of ks) mockS.queue.delete(k) }, dbKeys: async () => [], dbGet: async () => null,
}))
jest.mock('../offline/store', () => ({
  offlineKey: (u: string, t: number | null, n: string) => `${u}:${t ?? '-'}:${n}`,
  keep: async () => {}, recall: async () => null, isNetworkError: () => true,
  clearOfflineExcept: async (u: string | null) => { for (const k of [...mockS.kept.keys()]) if (!u || !k.startsWith(u + ':')) mockS.kept.delete(k) },
  wipeDevice: async (u: string | null, qs: { userId: string }[]) => {
    if (mockS.dbStuck) return new Promise<boolean>(() => {})
    for (const k of [...mockS.kept.keys()]) if (!u || !k.startsWith(u + ':')) mockS.kept.delete(k)
    for (const [k, e] of [...mockS.queue]) if (qs.some((q) => e.user_id === q.userId)) mockS.queue.delete(k)
    return true
  },
  QUERY_PATIENCE_MS: 8000,
}))
jest.mock('../supabase', () => ({
  SUPABASE_URL: 'https://sb.test', SUPABASE_ANON_KEY: 'anon',
  supabase: {
    from: () => ({ select: () => ({ eq: async () => ({ count: 1 }) }) }),
    rpc: async (n: string) => mockS.rpc[n] ?? { data: null, error: { message: 'x' } },
    auth: {
      initialize: async () => ({ error: null }),
      // Like auth-js offline with an expired token: never answers in time, or answers nobody.
      getSession: () => (mockS.stuck ? new Promise(() => {}) : Promise.resolve({ data: { session: mockS.kv.has('sb-x-auth-token') ? JSON.parse(mockS.kv.get('sb-x-auth-token')!) : null } })),
      signOut: async () => { mockS.clientSignOuts++; if (mockS.stuck) await new Promise(() => {}); return { error: null } },
      onAuthStateChange: (cb: (e: string, s: unknown) => void) => { mockS.cb = cb; return { data: { subscription: { unsubscribe() {} } } } },
    },
  },
}))

import { AuthProvider, useAuth } from '../AuthContext'
import { deviceSignOut, revokeOnServer, storedSessionNow } from '../deviceSignOut'
import { startKiosk } from '../kiosk'
import { mayKeepFor } from '../offline/owner'
import { enqueue, type QueuedEntry } from '../offline/queue'
import { noteOnlineAuth, offlineScoutUserId } from '../offline/session'
import { remember, PAGE_STATE_PREFIX } from '../pageStateStore'
import { writeDC } from '../dataCache'
import { cacheKeysToRemove } from '../cacheHygiene'
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const U = 'user-1'
const now = () => Math.floor(Date.now() / 1000)
const calls: { path: string; auth?: string; body?: string }[] = []
let replies: ((path: string) => Reply)
const ok: Reply = { status: 204 }
beforeEach(() => {
  jest.useRealTimers()
  mockS.kv.clear(); mockS.kept.clear(); mockS.queue.clear(); mockS.clientSignOuts = 0; mockS.stuck = false; mockS.frozenSession = false; mockS.dbStuck = false; mockS.rpc = {}; sessionStorage.clear()
  localStorage.clear()
  calls.length = 0; replies = () => ok
  ;(globalThis as { fetch: unknown }).fetch = async (url: string, init: { headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => {
    const path = String(url).replace('https://sb.test', '')
    calls.push({ path, auth: init?.headers?.Authorization, body: init?.body })
    const r = replies(path)
    if (r === 'network') throw new TypeError('Failed to fetch')
    if (r === 'hang') return new Promise((_ok, no) => init.signal?.addEventListener('abort', () => no(new Error('aborted'))))
    return { ok: r.status < 300, status: r.status, json: async () => r.body }
  }
})
function signedIn(expired = false, id = U) {
  mockS.kv.set(SB, JSON.stringify({ access_token: 'at1', refresh_token: 'rt1', expires_at: now() + (expired ? -120 : 3600), user: { id } }))
  mockS.kv.set('auton:offlineAuth', JSON.stringify({ userId: id, at: Date.now() }))
  mockS.kv.set('auton:cacheOwner', id); mockS.kv.set(`auton:dc:${id}:4456:meetings`, 'x'); mockS.kv.set('auton:role:4456', 'student')
  mockS.kept.set(`${id}:-:memberships`, [1]); mockS.kept.set(`${id}:-:signing_key`, 'k')
  mockS.queue.set('c1', { client_id: 'c1', user_id: id }); localStorage.setItem(`auton:oq:${id}:queue`, JSON.stringify([{ client_id: 'c1', user_id: id, saved_at: 1 }]))
}
const left = () => [...mockS.kv.keys(), ...mockS.kept.keys(), ...mockS.queue.keys(), ...Object.keys(localStorage)]

describe('Sign Out', () => {
  it.each([['online', false, ok], ['expired token and no network', true, 'network' as Reply], ['expired token and a dead network', true, 'hang' as Reply]])('%s: nothing is left on the device', async (_n, expired, reply) => {
    signedIn(expired); replies = () => reply; mockS.stuck = expired
    expect(await deviceSignOut()).toBe(true)
    expect(left()).toEqual([])
    expect(offlineScoutUserId()).toBeNull()
  })
  it('the session is off the device before anything is awaited', () => {
    signedIn(true); mockS.stuck = true; replies = () => 'hang'
    void deviceSignOut()
    expect([mockS.kv.has(SB), mockS.kv.has('auton:offlineAuth')]).toEqual([false, false])
  })
  it('the screen is signed out at once, and another tab that removed the session counts', async () => {
    let seen: { session: unknown; offlineUserId: string | null } | null = null
    const Probe = () => { seen = useAuth(); return null }
    signedIn()
    const root = createRoot(document.createElement('div'))
    await act(async () => { root.render(React.createElement(AuthProvider, null, React.createElement(Probe))) })
    await act(async () => { mockS.cb!('SIGNED_IN', { user: { id: U }, expires_in: 3600, expires_at: now() + 3600 }) })
    expect(seen!.session).toBeTruthy()
    await act(async () => { mockS.stuck = true; await deviceSignOut() })
    expect(seen!.session).toBeNull()
    await act(async () => { mockS.cb!('SIGNED_IN', { user: { id: U } }) })
    await act(async () => { window.dispatchEvent(new StorageEvent('storage', { key: SB, newValue: null })) })
    expect(seen!.session).toBeNull()
    await act(async () => { root.unmount() })
  })
  it('the server session is ended, with a fresh token when the old one expired', async () => {
    signedIn(true)
    replies = (p) => (p.includes('/token') ? { status: 200, body: { access_token: 'at2', refresh_token: 'rt2', expires_at: now() + 3600 } } : ok)
    await deviceSignOut(); await new Promise((r) => setTimeout(r, 20))
    expect(calls.map((c) => c.path)).toEqual(['/auth/v1/token?grant_type=refresh_token', '/auth/v1/logout?scope=local'])
    expect(calls[1].auth).toBe('Bearer at2')
  })
  it('a failed server sign-out is retried from memory only, and then ends only that session', async () => {
    jest.useFakeTimers()
    signedIn(); replies = () => 'network'
    await deviceSignOut(); await jest.advanceTimersByTimeAsync(100)
    expect([left(), calls.length]).toEqual([[], 1])
    replies = () => ok
    await jest.advanceTimersByTimeAsync(30_000)
    expect(calls[1].path).toBe('/auth/v1/logout?scope=local')
    await jest.advanceTimersByTimeAsync(120_000)
    expect([calls.length, left()]).toEqual([2, []])
  })
  it('gives up after ten minutes', async () => {
    jest.useFakeTimers()
    signedIn(); replies = () => 'network'
    await deviceSignOut(); await jest.advanceTimersByTimeAsync(11 * 60_000)
    const n = calls.length
    await jest.advanceTimersByTimeAsync(10 * 60_000)
    expect(calls.length).toBe(n)
  })
  it('a token the server turns down is refreshed once before the session counts as ended', async () => {
    signedIn(); const s = storedSessionNow()!
    let first = true
    replies = (p) => (p.includes('/token') ? { status: 200, body: { access_token: 'at2', refresh_token: 'rt2', expires_at: now() + 3600 } } : first ? (first = false, { status: 401 }) : ok)
    expect(await revokeOnServer(s, 'local')).toBe(true)
    expect(calls.map((c) => c.auth)).toEqual(['Bearer at1', undefined, 'Bearer at2'])
  })
  it('a page or filter in between is not an answer from Auth', async () => {
    for (const status of [401, 403, 404]) {
      signedIn(); replies = () => ({ status, body: { message: 'blocked by the filter' } })
      expect(await revokeOnServer(storedSessionNow()!, 'local')).toBe(false)
    }
    signedIn(true); replies = () => ({ status: 400, body: { error_code: 'refresh_token_not_found' } })
    expect(await revokeOnServer(storedSessionNow()!, 'local')).toBe(true)
  })
  it('a database that never answers does not hold up the session, the backup or the server', async () => {
    signedIn(); mockS.dbStuck = true
    void deviceSignOut(); await new Promise((r) => setTimeout(r, 20))
    expect([mockS.kv.has(SB), Object.keys(localStorage), calls.map((c) => c.path), mockS.kv.has('autonWipeOwed')]).toEqual([false, [], ['/auth/v1/logout?scope=global'], true])
  })
  it('says so when the session could not be removed', async () => {
    signedIn(); mockS.frozenSession = true
    expect(await deviceSignOut()).toBe(false)
  })
  it('late answers are not kept after it', async () => {
    signedIn(); await deviceSignOut()
    await writeDC(U, 4456, 'meetings', [1])
    remember(`${U}:4456:roster:members`, U, [1], true)
    expect(Object.keys(sessionStorage).filter((k) => k.startsWith(PAGE_STATE_PREFIX))).toEqual([])
    expect(await enqueue({ client_id: 'c9', user_id: U } as QueuedEntry)).toBe(false)
    expect([mayKeepFor(U), left()]).toEqual([false, []])
    signedIn(false, 'user-2')
    expect([mayKeepFor(U), mayKeepFor('user-2')]).toEqual([false, true])
  })
})

describe('starting a kiosk', () => {
  const T = 'a'.repeat(64)
  beforeEach(() => { mockS.rpc.kiosk_start = { data: { ok: true, token: T, kiosk_id: 'k1' }, error: null } })
  const ready = () => { signedIn(); mockS.queue.clear(); localStorage.clear() }
  it('signs the starter out on the server and on the device, then keeps only the kiosk key', async () => {
    ready()
    expect(await startKiosk('m1')).toEqual({ ok: true })
    expect(calls.map((c) => c.path)).toEqual(['/auth/v1/logout?scope=local'])
    expect([localStorage.getItem('auton:kiosk'), left()]).toEqual([T, ['auton:kiosk']])
  })
  it.each([['no network', 'network' as Reply], ['a server error', { status: 503 } as Reply]])('%s: refuses, stops the kiosk and changes nothing', async (_n, reply) => {
    ready(); replies = (p) => (p.includes('/logout') ? reply : ok)
    const r = await startKiosk('m1')
    expect(r.ok).toBe(false)
    expect(calls.map((c) => c.path)).toContain('/rest/v1/rpc/kiosk_stop')
    expect([mockS.kv.has(SB), localStorage.getItem('auton:kiosk'), mockS.kept.size]).toEqual([true, null, 2])
  })
  it('a session that cannot be removed: refuses and stops the kiosk', async () => {
    ready(); mockS.frozenSession = true
    expect((await startKiosk('m1')).ok).toBe(false)
    expect([calls.some((c) => c.path.includes('kiosk_stop')), localStorage.getItem('auton:kiosk')]).toEqual([true, null])
  })
  it('refuses while scouting entries wait, before anything is started', async () => {
    signedIn()
    expect((await startKiosk('m1')).ok).toBe(false)
    expect([calls.length, mockS.queue.size]).toEqual([0, 1])
  })
})

describe('offline data for the person signed in', () => {
  const s = () => ({ user: { id: U }, expires_in: 3600, expires_at: now() + 3600 }) as never
  it('the retired shared-computer key is removed when the app starts', async () => {
    signedIn(); mockS.kv.set('autonSharedComputer', U)
    const root = createRoot(document.createElement('div'))
    await act(async () => { root.render(React.createElement(AuthProvider, null, null)) })
    await act(async () => { await new Promise((r) => setTimeout(r, 20)) })
    expect(mockS.kv.has('autonSharedComputer')).toBe(false)
    await act(async () => { root.unmount() })
  })
  it('the person signed in keeps offline data, and an entry is saved on the device', async () => {
    signedIn(); noteOnlineAuth(s())
    expect([offlineScoutUserId(), mayKeepFor(U), await enqueue({ client_id: 'c9', user_id: U } as QueuedEntry)]).toEqual([U, true, true])
  })
})
