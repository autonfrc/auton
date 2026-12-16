// Where the sign-in session lives, web version (native: lib/authStorage.ts).
// Supabase Auth keeps it in localStorage under sb-<project>-auth-token.
import { kv } from './kv'

const SESSION_KEY_RE = /^sb-.*-auth-token$/

/** Supabase Auth's default (localStorage) on the web. */
export const authStorage = undefined

/** The stored session's raw JSON, read synchronously (null when nobody is signed in). */
export function readStoredSessionRaw(): string | null {
  const k = kv.keys().find((x) => SESSION_KEY_RE.test(x))
  return k ? kv.get(k) : null
}

/** Removes the session from this device, whatever supabase-js thinks of it (lib/deviceSignOut.ts). */
export function clearStoredSession(): void {
  for (const k of kv.keys()) if (/^sb-.*-auth-token(-user|-code-verifier)?$/.test(k)) kv.remove(k)
}

// Phones keep small secrets with the session (lib/authStorage.ts); the web keeps none here.
export function keepSecret(_userId: string, _name: string, _value: string): boolean { return false }
export function readSecret(_userId: string, _name: string): string | null { return null }
export function dropSecretsExcept(_userId: string | null): boolean { return true }
