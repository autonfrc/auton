// lib/kiosk.ts: what the app does around the kiosk database functions
// (migration 160). The functions themselves are proven on a restored copy.
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'))

const mockRpc = jest.fn()
const mockInvoke = jest.fn()
const mockSignOut = jest.fn(async () => ({ error: null }))
const mockSetSession = jest.fn(async () => ({ data: {}, error: null }))
const mockGetSession = jest.fn(async () => ({ data: { session: { user: { id: 'starter-id' } } } }))
let mockStored: string | null = null
const mockSession = JSON.stringify({ access_token: 'at', refresh_token: 'rt', expires_at: 4e9, user: { id: 'starter-id' } })
jest.mock('../authStorage', () => ({ dropSecretsExcept: () => true, keepSecret: () => false, readSecret: () => null, readStoredSessionRaw: () => mockStored, clearStoredSession: () => { mockStored = null } }))
jest.mock('../supabase', () => ({
  SUPABASE_URL: 'https://sb.test', SUPABASE_ANON_KEY: 'anon',
  supabase: {
    rpc: (...a: unknown[]) => mockRpc(...a),
    functions: { invoke: (...a: unknown[]) => mockInvoke(...a) },
    auth: {
      initialize: async () => ({ error: null }),
      signOut: (...a: unknown[]) => mockSignOut(...(a as [])),
      setSession: (...a: unknown[]) => mockSetSession(...(a as [])),
      getSession: () => mockGetSession(),
    },
  },
}))

import AsyncStorage from '@react-native-async-storage/async-storage'
import { kv } from '../kv'
import { clearKioskToken, exitKiosk, kioskSearch, kioskSign, loadKioskToken, startKiosk, startOpenKiosk } from '../kiosk'

const TOKEN = 'a'.repeat(64)

beforeEach(async () => {
  jest.clearAllMocks()
  mockStored = mockSession
  ;(globalThis as { fetch: unknown }).fetch = jest.fn(async () => ({ ok: true, status: 204, json: async () => null }))
  await AsyncStorage.clear()
  for (const k of kv.keys()) kv.remove(k)
})

describe('startKiosk', () => {
  it('stores the token, clears every cached entry and signs this device out', async () => {
    kv.set('auton:dc:starter-id:900040:meetings', '[]')
    kv.set('auton:dc:someone-else:1:meetings', '[]')
    mockRpc.mockResolvedValueOnce({ data: { ok: true, token: TOKEN, kiosk_id: 'k1' }, error: null })
    await expect(startKiosk('m1')).resolves.toEqual({ ok: true })
    expect(mockRpc).toHaveBeenCalledWith('kiosk_start', { p_meeting: 'm1', p_location: null })
    expect(await loadKioskToken()).toBe(TOKEN)
    expect(kv.get('auton:dc:starter-id:900040:meetings')).toBeNull()
    expect(kv.get('auton:dc:someone-else:1:meetings')).toBeNull()
    expect(mockStored).toBeNull()
    await new Promise((r) => setTimeout(r, 0))
    expect(mockSignOut).toHaveBeenCalledWith({ scope: 'local' })
  })

  it.each([
    ['forbidden', 'schedule permission'],
    ['too_late', 'kiosk window'],
    ['meeting_ended', 'has ended'],
    ['too_many', '5 kiosks'],
  ])('maps %s to a readable message and stays signed in', async (code, text) => {
    mockRpc.mockResolvedValueOnce({ data: { ok: false, error: code }, error: null })
    const r = await startKiosk('m1')
    expect(r.ok).toBe(false)
    expect((r as { error: string }).error).toContain(text)
    expect(mockSignOut).not.toHaveBeenCalled()
    expect(await loadKioskToken()).toBeNull()
  })

  it('refuses a malformed token from the server', async () => {
    mockRpc.mockResolvedValueOnce({ data: { ok: true, token: 'not-hex' }, error: null })
    expect((await startKiosk('m1')).ok).toBe(false)
    expect(mockSignOut).not.toHaveBeenCalled()
  })
})

describe('loadKioskToken', () => {
  it('ignores anything that is not a 64-hex token', async () => {
    await AsyncStorage.setItem('auton:kiosk', 'x'.repeat(64))
    expect(await loadKioskToken()).toBeNull()
    await AsyncStorage.setItem('auton:kiosk', TOKEN)
    expect(await loadKioskToken()).toBe(TOKEN)
    await clearKioskToken()
    expect(await loadKioskToken()).toBeNull()
  })
})

describe('startOpenKiosk (migration 205)', () => {
  it('starts an open kiosk for the team at a location and signs this device out', async () => {
    mockRpc.mockResolvedValueOnce({ data: { ok: true, token: TOKEN, kiosk_id: 'k1' }, error: null })
    await expect(startOpenKiosk(900040, 'loc1')).resolves.toEqual({ ok: true })
    expect(mockRpc).toHaveBeenCalledWith('kiosk_start_open', { p_team: 900040, p_location: 'loc1' })
    expect(await loadKioskToken()).toBe(TOKEN)
    expect(mockStored).toBeNull()
  })

  it.each([
    ['forbidden', 'team admin and mentors'],
    ['too_many', '5 open kiosks'],
    ['hours_off', 'Hours is turned off'],
  ])('%s is explained', async (code, text) => {
    mockRpc.mockResolvedValueOnce({ data: { ok: false, error: code }, error: null })
    const r = await startOpenKiosk(900040, null)
    expect(r.ok).toBe(false)
    expect((r as { error: string }).error).toContain(text)
    expect(await loadKioskToken()).toBeNull()
  })
})

describe('exitKiosk', () => {
  beforeEach(async () => { await AsyncStorage.setItem('auton:kiosk', TOKEN) })

  it('an open kiosk: an adult\'s email goes with it; renewing keeps the kiosk', async () => {
    mockInvoke.mockResolvedValueOnce({ data: { renewed: true, expires_at: '2027-01-15T00:00:00Z' }, error: null })
    await expect(exitKiosk(TOKEN, 'pw', 'cap', { email: 'a@b.c', action: 'renew' }))
      .resolves.toEqual({ ok: true, renewedUntil: '2027-01-15T00:00:00Z' })
    expect(mockInvoke).toHaveBeenCalledWith('kiosk-exit', { body: { token: TOKEN, password: 'pw', captcha_token: 'cap', email: 'a@b.c', action: 'renew' } })
    expect(mockSetSession).not.toHaveBeenCalled()
    expect(await loadKioskToken()).toBe(TOKEN)
  })

  it('an open kiosk: a wrong adult password says so', async () => {
    mockInvoke.mockResolvedValueOnce({ data: { error: 'wrong_password' }, error: null })
    const r = await exitKiosk(TOKEN, 'pw', 'cap', { email: 'a@b.c' })
    expect((r as { error: string }).error).toContain('an adult on this team')
  })

  it('signs the starter back in and forgets the kiosk', async () => {
    mockInvoke.mockResolvedValueOnce({ data: { ended: true, session: { access_token: 'at', refresh_token: 'rt' } }, error: null })
    await expect(exitKiosk(TOKEN, 'pw', 'cap')).resolves.toEqual({ ok: true })
    expect(mockInvoke).toHaveBeenCalledWith('kiosk-exit', { body: { token: TOKEN, password: 'pw', captcha_token: 'cap', email: undefined, action: 'exit' } })
    expect(mockSetSession).toHaveBeenCalledWith({ access_token: 'at', refresh_token: 'rt' })
    expect(await loadKioskToken()).toBeNull()
  })

  it('a kiosk that already ended leaves without a session', async () => {
    mockInvoke.mockResolvedValueOnce({ data: { ended: true, session: null }, error: null })
    await expect(exitKiosk(TOKEN, '', null)).resolves.toEqual({ ok: true })
    expect(mockSetSession).not.toHaveBeenCalled()
    expect(await loadKioskToken()).toBeNull()
  })

  it.each([
    [{ error: 'wrong_password' }, "isn't the password"],
    [{ error: 'locked', locked_until: '2026-10-28T22:00:00Z' }, 'Too many wrong passwords'],
    [{ error: 'captcha' }, 'captcha'],
  ])('keeps the kiosk on %j', async (body, text) => {
    // A non-2xx response: the body sits on error.context (see lib/fnError.ts).
    mockInvoke.mockResolvedValueOnce({ data: null, error: { context: { json: async () => body } } })
    const r = await exitKiosk(TOKEN, 'bad', 'cap')
    expect(r.ok).toBe(false)
    expect((r as { error: string }).error).toContain(text)
    expect(await loadKioskToken()).toBe(TOKEN)
    expect(mockSetSession).not.toHaveBeenCalled()
  })
})

describe('kioskSearch', () => {
  it('passes results through with their user ids', async () => {
    mockRpc.mockResolvedValueOnce({ data: { ok: true, results: [{ user_id: 'u1', label: 'Alex Jo.', signed_in: false }] }, error: null })
    await expect(kioskSearch(TOKEN, 'al')).resolves.toEqual({ results: [{ user_id: 'u1', label: 'Alex Jo.', signed_in: false }] })
  })

  it('turns the rate limit into a wait, not an ended kiosk', async () => {
    mockRpc.mockResolvedValueOnce({ data: { ok: false, error: 'slow_down', retry_after: 12 }, error: null })
    await expect(kioskSearch(TOKEN, 'al')).resolves.toEqual({ slowDown: 12 })
    mockRpc.mockResolvedValueOnce({ data: { ok: false, error: 'slow_down', retry_after: 900 }, error: null })
    await expect(kioskSearch(TOKEN, 'al')).resolves.toEqual({ slowDown: 60 })
  })

  it('reports an ended kiosk as its state', async () => {
    mockRpc.mockResolvedValueOnce({ data: { ok: false, state: 'expired' }, error: null })
    await expect(kioskSearch(TOKEN, 'al')).resolves.toEqual({ state: 'expired' })
  })
})

describe('kioskSign (migration 206)', () => {
  it('sends the student\'s location pick, and none by default', async () => {
    mockRpc.mockResolvedValueOnce({ data: { ok: true, action: 'signed_in', first_name: 'Al' }, error: null })
    await kioskSign(TOKEN, 'u1', 'in', '1234', 'loc-1')
    expect(mockRpc).toHaveBeenLastCalledWith('kiosk_sign', { p_token: TOKEN, p_user: 'u1', p_action: 'in', p_pin: '1234', p_location: 'loc-1' })
    mockRpc.mockResolvedValueOnce({ data: { ok: false, error: 'location_required', locations: [{ id: 'loc-1', name: 'Shop' }] }, error: null })
    const r = await kioskSign(TOKEN, 'u1', 'in', '1234')
    expect(mockRpc).toHaveBeenLastCalledWith('kiosk_sign', { p_token: TOKEN, p_user: 'u1', p_action: 'in', p_pin: '1234', p_location: null })
    expect(r).toEqual({ ok: false, error: 'location_required', locations: [{ id: 'loc-1', name: 'Shop' }] })
  })
})
