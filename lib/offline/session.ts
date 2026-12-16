import type { Session } from '@supabase/supabase-js'
import { supabase } from '../supabase'
import { kv } from '../kv'
import { readStoredSessionRaw } from '../authStorage'
import { isKnownOffline } from './network'

// Offline sign-in for scouting only (owner, 2026-11-25; docs/plans/offline-scouting.md
// section 5). The access token lasts an hour and refreshing it needs the
// network. With no network, supabase-js keeps the stored session but reports
// none. Then, for up to 72 hours after the last time the server confirmed this
// person's session, the app treats them as signed in FOR SCOUTING ONLY: the
// scouting pages open with what the device kept, and entries wait in the queue.
// Nothing is sent to the server on this basis; every upload needs a real,
// refreshed session first. A real sign-out, or a session the server revoked,
// removes the stored session (supabase-js), which ends this too.

export const OFFLINE_WINDOW_MS = 72 * 60 * 60 * 1000
const NOTE = 'auton:offlineAuth'


/** The server confirmed this session (its token was issued then). */
export function noteOnlineAuth(s: Session | null): void {
  if (!s?.user?.id) return
  try {
    const issued = s.expires_at && s.expires_in ? (s.expires_at - s.expires_in) * 1000 : Date.now()
    kv.set(NOTE, JSON.stringify({ userId: s.user.id, at: Math.min(issued, Date.now()) }))
  } catch { /* storage unavailable */ }
}

export function clearOnlineAuthNote(): void {
  kv.remove(NOTE)
}

/** The user id in supabase-js's stored session, expired or not. */
export function storedSessionUserId(): string | null {
  return storedSession()?.userId ?? null
}

/**
 * The person signed in for offline scouting, or null: a stored session exists,
 * belongs to the person the server last confirmed, and that was within 72 hours.
 */
export function offlineScoutUserId(now = Date.now()): string | null {
  const id = storedSessionUserId()
  if (!id) return null
  try {
    const note = JSON.parse(kv.get(NOTE) ?? 'null') as { userId?: string; at?: number } | null
    if (!note || note.userId !== id || typeof note.at !== 'number') return null
    return now - note.at <= OFFLINE_WINDOW_MS ? id : null
  } catch { return null }
}

let offlineUser: string | null = null
export function setOfflineUser(id: string | null): void { offlineUser = id }
export function getOfflineUser(): string | null { return offlineUser }

/**
 * The signed-in person's id: a live session, else the offline scouting sign-in
 * (worked out here from storage, so a hook that asks before AuthContext has
 * settled gets the same answer).
 */
export async function deviceUserId(): Promise<string | null> {
  {
    // Read from storage, never the network: with an expired token and no
    // signal, supabase-js keeps retrying the refresh and getSession() waits.
    const stored = storedSession()
    if (!stored) return null
    if (stored.expiresAt * 1000 > Date.now()) return stored.userId
    if (isKnownOffline()) return offlineUser ?? offlineScoutUserId()
  }
  const s = (await supabase.auth.getSession()).data.session
  return s?.user.id ?? offlineUser ?? offlineScoutUserId()
}

function storedSession(): { userId: string; expiresAt: number } | null {
  try {
    const v = JSON.parse(readStoredSessionRaw() ?? 'null')
    const id = v?.user?.id
    return typeof id === 'string' && id ? { userId: id, expiresAt: Number(v?.expires_at) || 0 } : null
  } catch { /* bad JSON */ }
  return null
}

/** The stored session's token has expired and the browser says it is offline. */
export function expiredWhileOffline(): boolean {
  if (!isKnownOffline()) return false
  const s = storedSession()
  return !!s && s.expiresAt * 1000 <= Date.now()
}

/** Paths an offline sign-in may use (scouting only). */
export function offlineAllowedPath(pathname: string): boolean {
  return pathname === '/scout' || pathname.startsWith('/scout/') || pathname === '/competition'
}
