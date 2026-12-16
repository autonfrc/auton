// Offline scouting phase 1 (lib/offline/store.ts): only a NETWORK failure falls
// back to what the device kept; a server refusal never does.
let mockUser = 'u1' // who is signed in on this device
jest.mock('../authStorage', () => ({ dropSecretsExcept: () => true, keepSecret: () => false, readSecret: () => null, readStoredSessionRaw: () => JSON.stringify({ user: { id: mockUser } }) }))
import { isNetworkError, offlineKey, rememberQuery } from '../offline/store'

describe('offline store', () => {
  it('recognizes network failures from fetch, Safari and supabase-js', () => {
    expect(isNetworkError(new TypeError('Failed to fetch'))).toBe(true)
    expect(isNetworkError({ message: 'TypeError: Load failed' })).toBe(true)
    expect(isNetworkError({ message: 'Failed to send a request to the Edge Function' })).toBe(true)
    expect(isNetworkError('NetworkError when attempting to fetch resource.')).toBe(true)
  })
  it('does not treat a server refusal as a network failure', () => {
    expect(isNetworkError({ message: 'new row violates row-level security policy' })).toBe(false)
    expect(isNetworkError({ message: 'JWT expired' })).toBe(false)
  })
  it('keys by user, team and name', () => {
    expect(offlineKey('u1', 4456, 'form_versions')).toBe('u1:4456:form_versions')
    expect(offlineKey('u1', null, 'memberships')).toBe('u1:-:memberships')
  })
  it('passes a good answer through, marked as from the server', async () => {
    const r = await rememberQuery('u1:1:x', async () => ({ data: [1, 2], error: null }))
    expect(r).toMatchObject({ data: [1, 2], error: null, fromDevice: false })
  })
  it('returns a server refusal as an error, never a kept copy', async () => {
    const r = await rememberQuery('u1:1:x', async () => ({ data: null, error: { message: 'permission denied' } }))
    expect(r.error).toBeTruthy()
    expect(r.fromDevice).toBe(false)
  })
  it('a network failure returns the copy kept on the device (native: MMKV, #21)', async () => {
    const r = await rememberQuery('u1:1:x', async () => { throw new TypeError('Failed to fetch') })
    expect(r).toMatchObject({ data: [1, 2], fromDevice: true, error: null })
  })
  it('with nothing kept, a network failure is just an error', async () => {
    const r = await rememberQuery('u1:1:never-kept', async () => { throw new TypeError('Failed to fetch') })
    expect(r).toMatchObject({ data: null, fromDevice: false })
    expect(r.error).toBeTruthy()
  })
  it('known offline (NetInfo): answers from the device without trying the network', async () => {
    const { __setNetInfo } = require('@react-native-community/netinfo') as { __setNetInfo: (s: object) => void }
    await rememberQuery('u1:1:offline-case', async () => ({ data: [1, 2], error: null }))
    __setNetInfo({ isConnected: false })
    const { isKnownOffline } = require('../offline/network') as typeof import('../offline/network')
    expect(isKnownOffline()).toBe(true)
    const fetcher = jest.fn(async () => ({ data: [9], error: null }))
    const r = await rememberQuery('u1:1:offline-case', fetcher)
    __setNetInfo({ isConnected: true })
    expect(fetcher).not.toHaveBeenCalled()
    expect(r).toMatchObject({ data: [1, 2], fromDevice: true })
  })
  it('a screen hears about each loss and return of the connection, until it stops listening', () => {
    const { __setNetInfo } = require('@react-native-community/netinfo') as { __setNetInfo: (s: object) => void }
    const { onOfflineChange } = require('../offline/network') as typeof import('../offline/network')
    const seen: boolean[] = []
    const stop = onOfflineChange((o) => seen.push(o))
    __setNetInfo({ isConnected: false }); __setNetInfo({ isConnected: false }); __setNetInfo({ isConnected: true })
    stop()
    __setNetInfo({ isConnected: false }); __setNetInfo({ isConnected: true })
    expect(seen).toEqual([true, false])
  })
})

describe('offline queue on the device (native, #21)', () => {
  jest.mock('../supabase', () => ({ supabase: { auth: { getSession: async () => ({ data: { session: null } }) } } }))
  const entry = (id: string, user = 'u1') => ({
    client_id: id, user_id: user, kind: 'own' as const, team_number: 900040, season: 2026, event_key: 'e', match_key: 'm',
    target_team: 254, scout_id: user, data: {}, scout_mode: 'free', form_version_id: null, saved_at: Date.now(), status: 'waiting' as const,
  })
  it('keeps entries until removed, per person, and clears other accounts', async () => {
    const q = require('../offline/queue') as typeof import('../offline/queue')
    const base = require('../offline/queueBase') as typeof import('../offline/queueBase')
    await q.enqueue(entry('a'))
    await q.enqueue(entry('b'))
    mockUser = 'u2'
    await q.enqueue(entry('c', 'u2'))
    expect(await q.enqueue(entry('d', 'u1'))).toBe(false) // not the one signed in
    mockUser = 'u1'
    expect((await q.queuedFor('u1')).map((e) => e.client_id)).toEqual(['a', 'b'])
    await q.removeQueued('u1', ['a'])
    expect((await q.queuedFor('u1')).map((e) => e.client_id)).toEqual(['b'])
    await base.clearQueueExcept('u1')
    expect(await q.queuedFor('u2')).toEqual([])
    expect((await q.queuedFor('u1')).length).toBe(1)
  })
  it('uploads nothing without a live session (the offline sign-in never uploads)', async () => {
    const q = require('../offline/queue') as typeof import('../offline/queue')
    expect(await q.uploadQueue()).toMatchObject({ uploaded: 0, offline: true })
  })
})
