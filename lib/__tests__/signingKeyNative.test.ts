// Phones (owner, 2026-12-01): the scout's signing key is kept in the session's encrypted
// store (lib/authStorage.ts), never in the plain offline store, and goes with the offline
// data on sign-out or when another account signs in. Entry ids come from a secure random
// generator, never Math.random.
const mockSecure = new Map<string, string>()
const mockUuid = jest.fn(() => '1b4e28ba-2fa1-41d2-883f-0016d3cca427')
jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'afterFirstUnlockThisDeviceOnly',
  getItem: (k: string) => mockSecure.get(k) ?? null,
  setItem: (k: string, v: string) => { mockSecure.set(k, v) },
}))
jest.mock('expo-crypto', () => ({
  getRandomBytes: (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 37 + 11) % 256),
  randomUUID: () => mockUuid(),
}))
let mockSignedIn = 'u1'
jest.mock('../offline/owner', () => ({ mayKeepFor: (u: string) => u === mockSignedIn, storedUserId: () => mockSignedIn }))
jest.mock('../offline/network', () => ({ isKnownOffline: () => false, whenNetworkKnown: async () => {}, onReconnect: () => () => {}, onForeground: () => () => {} }))
jest.mock('../supabase', () => ({ supabase: {} }))

import { createMMKV } from 'react-native-mmkv'
import { keepSigningKey, readSigningKey } from '../offline/signingKeyStore'
import { clearOfflineExcept, wipeDevice } from '../offline/store'
import { newClientId } from '../offline/queue'

const session = () => createMMKV({ id: 'auton-session' })
const offline = () => createMMKV({ id: 'auton-offline' })
const K = 'a'.repeat(64)
beforeEach(() => {
  mockSignedIn = 'u1'
  for (const s of [session(), offline()]) s.clearAll()
})

it('is kept in the encrypted session store, not the plain offline store', async () => {
  expect(await keepSigningKey('u1', K)).toBe(true)
  expect(await readSigningKey('u1')).toBe(K)
  expect(session().getAllKeys()).toEqual(['secret/u1/signing_key'])
  expect(offline().getAllKeys().filter((k) => k.includes('signing'))).toEqual([])
})

it('an older build’s plain copy is removed when the key is kept', async () => {
  offline().set('kv/u1:-:signing_key', JSON.stringify({ v: K, at: 1 }))
  await keepSigningKey('u1', K)
  expect(offline().getAllKeys()).toEqual([])
})

it('an older build’s plain copy goes at the next clean-up (app start, any sign-in), before any refresh', async () => {
  offline().set('kv/u1:-:signing_key', JSON.stringify({ v: K, at: 1 }))
  offline().set('kv/u1:-:memberships', JSON.stringify({ v: [], at: 1 }))
  await clearOfflineExcept('u1')
  expect(offline().getAllKeys()).toEqual(['kv/u1:-:memberships'])
})

it('is never kept for someone who is not the person signed in here', async () => {
  expect(await keepSigningKey('u2', K)).toBe(false)
  expect(session().getAllKeys()).toEqual([])
})

it('another account signing in: the previous account’s key goes, the current one stays', async () => {
  await keepSigningKey('u1', K)
  mockSignedIn = 'u2'
  await keepSigningKey('u2', 'b'.repeat(64))
  await clearOfflineExcept('u2')
  expect([await readSigningKey('u1'), await readSigningKey('u2')]).toEqual([null, 'b'.repeat(64)])
})

it('sign-out (device wipe): every key goes, the session store’s own entries are left to sign-out', async () => {
  await keepSigningKey('u1', K)
  session().set('sb-x-auth-token', '{}')
  expect(await wipeDevice(null, [])).toBe(true)
  expect(session().getAllKeys()).toEqual(['sb-x-auth-token'])
})

it('entry ids: the secure generator, never Math.random', () => {
  const g = globalThis as { crypto?: unknown }
  const saved = g.crypto
  const rnd = jest.spyOn(Math, 'random')
  try {
    Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true }) // Hermes: no Web Crypto
    expect(newClientId()).toBe('1b4e28ba-2fa1-41d2-883f-0016d3cca427')
    expect(mockUuid).toHaveBeenCalled()
    expect(rnd).not.toHaveBeenCalled()
  } finally {
    Object.defineProperty(globalThis, 'crypto', { value: saved, configurable: true })
    rnd.mockRestore()
  }
})
