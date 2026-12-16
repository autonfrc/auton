/** @jest-environment jsdom */
// lib/deviceSignOut.ts against the real supabase auth client (owner, 2026-12-01): a page that
// opened with an expired token and no network, where the client's own start-up takes half a minute.
import { GoTrueClient } from '@supabase/auth-js'
// The test environment's own URL makes the client's start-up fail at once; a browser's doesn't.
const nodeUrl = jest.requireActual('url') as { URL: unknown; URLSearchParams: unknown }
for (const k of ['URL', 'URLSearchParams'] as const) Object.defineProperty(globalThis, k, { value: nodeUrl[k], configurable: true, writable: true })

const mockS: { kv: Map<string, string>; auth: unknown; owed: boolean; wiped: unknown[] } = { kv: new Map(), auth: null, owed: false, wiped: [] }
const SB = 'sb-x-auth-token'
jest.mock('react-native', () => ({ Platform: { OS: 'web' } }))
jest.mock('../kv', () => ({ kv: { get: (k: string) => mockS.kv.get(k) ?? null, set: (k: string, v: string) => { mockS.kv.set(k, v) }, remove: (k: string) => { mockS.kv.delete(k) }, keys: () => [...mockS.kv.keys()] }, sessionKv: {} }))
jest.mock('../authStorage', () => ({ dropSecretsExcept: () => true, keepSecret: () => false, readSecret: () => null, readStoredSessionRaw: () => mockS.kv.get('sb-x-auth-token') ?? null, clearStoredSession: () => { mockS.kv.delete('sb-x-auth-token') } }))
jest.mock('../offline/network', () => ({ isKnownOffline: () => (globalThis as { navigator?: { onLine?: boolean } }).navigator?.onLine === false, whenNetworkKnown: async () => {}, onReconnect: () => () => {}, onForeground: () => () => {} }))
jest.mock('../../shared/offline/hmacSha256', () => ({ canSign: () => false, hmacSha256: async () => new Uint8Array() }))
jest.mock('../offline/deviceDb', () => ({ dbAll: async () => [], dbAllOk: async () => ({ ok: true, value: [] }), dbPut: async () => true, dbDelete: async () => {}, dbKeys: async () => [], dbGet: async () => null }))
jest.mock('../offline/store', () => ({ wipeDevice: async (k: unknown, q: unknown) => { mockS.wiped.push([k, q]); return !mockS.owed }, isNetworkError: () => true, clearOfflineExcept: async () => {}, queueTx: async () => null, recall: async () => null, keep: async () => {}, offlineKey: () => 'k' }))
jest.mock('../supabase', () => ({ SUPABASE_URL: 'https://sb.test', SUPABASE_ANON_KEY: 'anon', supabase: { get auth() { return mockS.auth }, from: () => ({}), rpc: async () => ({}) } }))

import { beginSignIn, deviceSignOut, finishOwedWipe, lateAfterSignOut } from '../deviceSignOut'

const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
const secs = () => Math.floor(Date.now() / 1000)
const jwt = (id: string, sid: string, exp: number) => `${b64({ alg: 'none' })}.${b64({ sub: id, session_id: sid, exp })}.x`
const sess = (id: string, sid: string, expired = false) => {
  const exp = secs() + (expired ? -120 : 3600)
  return { access_token: jwt(id, sid, exp), refresh_token: `rt-${sid}`, token_type: 'bearer', expires_in: 3600, expires_at: exp, user: { id, aud: 'authenticated' } }
}
const calls: { path: string; auth: string | null; at: number }[] = []
let online = false
let logout: 'ok' | 'hang' = 'ok'
function reply(status: number, body: unknown) { return { ok: status < 300, status, json: async () => body, headers: new Headers({ 'content-type': 'application/json' }) } }
const net = async (url: string, init?: { headers?: Record<string, string> | Headers; body?: string }) => {
  const path = String(url).replace('https://sb.test', '').replace('/auth/v1', '')
  const h = init?.headers instanceof Headers ? init.headers.get('Authorization') : (init?.headers as Record<string, string> | undefined)?.Authorization ?? null
  calls.push({ path, auth: h, at: Date.now() })
  if (path.startsWith('/token?grant_type=password')) return reply(200, JSON.parse(init!.body!).email === 'a' ? sess('A', 'a2') : sess('B', 'b1'))
  if (!online) throw new TypeError('Failed to fetch')
  if (path.startsWith('/logout')) { if (logout === 'hang') return new Promise(() => {}); return reply(204, null) }
  if (path.startsWith('/token')) return reply(200, sess('A', 'a1'))
  return reply(404, {})
}
const client = () => {
  const c = new GoTrueClient({ url: 'https://sb.test/auth/v1', storageKey: SB, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false, fetch: net as never,
    storage: { getItem: (k: string) => mockS.kv.get(k) ?? null, setItem: (k: string, v: string) => { mockS.kv.set(k, v) }, removeItem: (k: string) => { mockS.kv.delete(k) } } })
  mockS.auth = c
  return c
}
const stored = () => (mockS.kv.has(SB) ? (JSON.parse(mockS.kv.get(SB)!) as { user: { id: string } }).user.id : null)
beforeEach(() => {
  jest.useFakeTimers()
  mockS.kv.clear(); mockS.wiped = []; mockS.owed = false; calls.length = 0; online = false; logout = 'ok'
  ;(globalThis as { fetch: unknown }).fetch = net
})
afterEach(async () => { await jest.advanceTimersByTimeAsync(15 * 60_000); jest.useRealTimers() })

it('the next person, signed in while the client is still starting up, stays signed in', async () => {
  mockS.kv.set(SB, JSON.stringify(sess('A', 'a1', true)))
  const c = client()
  let started = false
  void c.initialize().then(() => { started = true })
  await jest.advanceTimersByTimeAsync(50)
  await deviceSignOut()
  expect([stored(), started]).toEqual([null, false]) // still starting up: the race this test is about
  await c.signInWithPassword({ email: 'b', password: 'x' })
  expect(stored()).toBe('B')
  await jest.advanceTimersByTimeAsync(90_000)
  expect(stored()).toBe('B')
  expect(calls.filter((x) => x.path.startsWith('/logout') && x.auth?.includes(b64({ sub: 'B', session_id: 'b1', exp: secs() }).slice(0, 12)))).toEqual([])
  expect(calls.some((x) => x.path.startsWith('/logout'))).toBe(false)
})
it('with nobody after them, the client and the other tabs are told', async () => {
  mockS.kv.set(SB, JSON.stringify(sess('A', 'a1', true)))
  const c = client()
  const seen: string[] = []
  c.onAuthStateChange((e) => { seen.push(e) })
  await deviceSignOut()
  await jest.advanceTimersByTimeAsync(90_000)
  expect([stored(), seen.includes('SIGNED_OUT')]).toEqual([null, true])
})
it('a refresh already on its way does not bring the session back', async () => {
  mockS.kv.set(SB, JSON.stringify(sess('A', 'a1', true)))
  online = true
  client()
  await deviceSignOut()
  await jest.advanceTimersByTimeAsync(90_000)
  expect(stored()).toBeNull()
})
it('a session another tab wrote back afterwards is cleared too', async () => {
  mockS.kv.set(SB, JSON.stringify(sess('A', 'a1', true)))
  client()
  await jest.advanceTimersByTimeAsync(50)
  await deviceSignOut()
  mockS.kv.set(SB, JSON.stringify(sess('A', 'a1')))
  await jest.advanceTimersByTimeAsync(90_000)
  expect(stored()).toBeNull()
})
it('a sign-in waits for the sign-out on its way to the server, and not for ever', async () => {
  mockS.kv.set(SB, JSON.stringify(sess('A', 'a1')))
  online = true; logout = 'hang'
  client()
  await deviceSignOut()
  let began = false
  void beginSignIn().then(() => { began = true })
  await jest.advanceTimersByTimeAsync(3000)
  expect(began).toBe(false)
  await jest.advanceTimersByTimeAsync(7000)
  expect(began).toBe(true)

})
it('a session event that was already on its way is recognized until a new sign-in begins', async () => {
  mockS.kv.set(SB, JSON.stringify(sess('A', 'a1')))
  online = true
  client()
  await deviceSignOut()
  expect(lateAfterSignOut(sess('A', 'a1'))).toBe(true)
  mockS.kv.set(SB, JSON.stringify(sess('A', 'a1'))) // a password change that was still running stored it again
  expect([lateAfterSignOut(sess('A', 'a1')), stored()]).toEqual([true, null])
  mockS.kv.set(SB, JSON.stringify(sess('B', 'b1')))
  expect([lateAfterSignOut(sess('B', 'b1')), stored()]).toEqual([false, 'B'])
  mockS.kv.delete(SB)
  await jest.advanceTimersByTimeAsync(100)
  void beginSignIn()
  await jest.advanceTimersByTimeAsync(100)
  expect(lateAfterSignOut(sess('A', 'a1'))).toBe(false)

})
it('a wipe that did not finish is finished by the next start, for entries saved before it only', async () => {
  mockS.kv.set(SB, JSON.stringify(sess('A', 'a1')))
  online = true; mockS.owed = true
  client()
  const at = Date.now()
  await deviceSignOut()
  expect(mockS.kv.has('autonWipeOwed')).toBe(true)
  mockS.owed = false; mockS.wiped = []
  mockS.kv.set(SB, JSON.stringify(sess('B', 'b1')))
  await finishOwedWipe()
  expect(mockS.wiped).toEqual([['B', [{ userId: 'A', upTo: at }]]])
  expect(mockS.kv.has('autonWipeOwed')).toBe(false)
  await finishOwedWipe()
  expect(mockS.wiped.length).toBe(1)
})
it('a later sign-out that keeps its own entries does not forget what an earlier one owes', async () => {
  mockS.kv.set(SB, JSON.stringify(sess('A', 'a1')))
  online = true; mockS.owed = true
  client()
  const at = Date.now()
  await deviceSignOut()
  mockS.kv.set(SB, JSON.stringify(sess('B', 'b1')))
  mockS.owed = false; mockS.wiped = []
  await deviceSignOut({ scope: 'local', keepWaiting: true })
  expect(mockS.wiped).toEqual([[null, [{ userId: 'A', upTo: at }]]])
  expect(mockS.kv.has('autonWipeOwed')).toBe(false)
})
it('the next person signing in while the same session is being cleared again stays signed in', async () => {
  mockS.kv.set(SB, JSON.stringify(sess('A', 'a1')))
  online = true; logout = 'hang'
  const c = client()
  await jest.advanceTimersByTimeAsync(10)
  await deviceSignOut({ revoked: true })
  mockS.kv.set(SB, JSON.stringify(sess('A', 'a1'))) // another tab wrote it back
  await deviceSignOut({ revoked: true })
  await c.signInWithPassword({ email: 'b', password: 'x' })
  await jest.advanceTimersByTimeAsync(60_000)
  expect(stored()).toBe('B')
})
