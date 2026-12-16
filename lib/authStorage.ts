// Where the sign-in session lives, native version (web: lib/authStorage.web.ts).
//
// The Supabase session (access and refresh token) is kept in its own MMKV file,
// encrypted with AES-256. The 32-character key is random per install and kept in
// the device's secure storage (iOS Keychain, Android Keystore), readable only by
// this app on this device after the first unlock, and never backed up. MMKV
// rather than SecureStore itself because a session is larger than SecureStore is
// meant to hold. Synchronous, so the app can tell who is signed in before the
// first frame, as the web does from localStorage.
import * as Crypto from 'expo-crypto'
import * as SecureStore from 'expo-secure-store'
import { createMMKV, type MMKV } from 'react-native-mmkv'

const KEY_NAME = 'auton.session-key'
const KEY_OPTS = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY }
const SESSION_KEY_RE = /^sb-.*-auth-token$/

function sessionKey(): string {
  let key = SecureStore.getItem(KEY_NAME, KEY_OPTS)
  if (!key || key.length !== 32) {
    const bytes = Crypto.getRandomBytes(24)
    key = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_') // 32 characters
    SecureStore.setItem(KEY_NAME, key, KEY_OPTS)
  }
  return key
}

let store: MMKV | null = null
function open(): MMKV | null {
  if (store) return store
  try {
    store = createMMKV({ id: 'auton-session', encryptionKey: sessionKey(), encryptionType: 'AES-256' })
  } catch {
    store = null // secure storage unavailable: nothing is kept, the person signs in again
  }
  return store
}

/** The storage adapter Supabase Auth uses on native. */
export const authStorage = {
  getItem: (key: string): string | null => { try { return open()?.getString(key) ?? null } catch { return null } },
  setItem: (key: string, value: string): void => { try { open()?.set(key, value) } catch { /* not kept */ } },
  removeItem: (key: string): void => { try { open()?.remove(key) } catch { /* nothing kept */ } },
}

/** The stored session's raw JSON, read synchronously (null when nobody is signed in). */
export function readStoredSessionRaw(): string | null {
  try {
    const s = open()
    const k = s?.getAllKeys().find((x) => SESSION_KEY_RE.test(x))
    return k ? s!.getString(k) ?? null : null
  } catch { return null }
}

// Small secrets kept with the session, encrypted the same way (owner, 2026-12-01): today only
// the scout's signing key (lib/offline/signingKeyStore.ts). Keys "secret/<user id>/<name>".
const SECRET = 'secret/'

/** true when it was stored. */
export function keepSecret(userId: string, name: string, value: string): boolean {
  try { const s = open(); if (!s) return false; s.set(`${SECRET}${userId}/${name}`, value); return s.getString(`${SECRET}${userId}/${name}`) === value } catch { return false }
}

export function readSecret(userId: string, name: string): string | null {
  try { return open()?.getString(`${SECRET}${userId}/${name}`) ?? null } catch { return null }
}

/** Every kept secret goes except `userId`'s (null: all of them). true when none of the others is left. */
export function dropSecretsExcept(userId: string | null): boolean {
  try {
    const s = open(); if (!s) return true
    const other = (k: string) => k.startsWith(SECRET) && (!userId || !k.startsWith(`${SECRET}${userId}/`))
    for (const k of s.getAllKeys()) if (other(k)) s.remove(k)
    return !s.getAllKeys().some(other)
  } catch { return false }
}

/** Removes the session from this device, whatever supabase-js thinks of it (lib/deviceSignOut.ts). */
export function clearStoredSession(): void {
  try { const s = open(); for (const k of s?.getAllKeys() ?? []) if (k.startsWith('sb-')) s!.remove(k) } catch { /* nothing kept */ }
}
