// Offline scouting, phase 1 (owner, 2026-11-24; docs/plans/offline-scouting.md
// section 1): what a scout needs to open the scouting pages with no signal,
// kept on the device in IndexedDB (not the HTTP cache).
//
// rememberQuery() runs the normal RLS-protected query; when it succeeds, the
// result is kept under "<user id>:<team>:<name>"; when the NETWORK fails (not
// when the server refuses), the last kept result is returned instead, marked
// fromDevice. A server answer always wins, and the server still checks every
// write, so a kept copy only ever shows a person what they may see online.
//
// Kept: the person's own membership row, the team's published match form
// versions, the season's sample form, the active event, an event's public match
// schedule, the person's own scout assignments and their own signing key
// (lib/offline/signing.ts). Nothing else, no other
// member's data. Kept at sign-in too (lib/offline/prepare.ts). Cleared for other accounts on every auth event and entirely on
// sign-out (lib/cacheHygiene.ts purgeForeignCache -> clearOfflineExcept).
// Web: IndexedDB; native (since #21, 2026-11-26): MMKV (lib/offline/deviceDb).

import { dbClearSecretsExcept, dbDelete, dbGet, dbKeys, dbPut } from './deviceDb'
import { isKnownOffline } from './network'
import { mayKeepFor } from './owner'
/** Sign Out (lib/deviceSignOut.ts): clears this device's offline data. */
export { dbWipe as wipeDevice } from './deviceDb'

type Kept<T> = { v: T; at: number }

export function offlineKey(userId: string, team: number | null, name: string): string {
  return `${userId}:${team ?? '-'}:${name}`
}

export async function keep<T>(key: string, v: T): Promise<void> {
  // Only for the person signed in here (lib/offline/owner.ts).
  if (!mayKeepFor(key.slice(0, key.indexOf(':')))) return
  await dbPut('kv', key, { v, at: Date.now() } satisfies Kept<T>)
}

export async function recall<T>(key: string): Promise<Kept<T> | null> {
  return dbGet<Kept<T>>('kv', key)
}

/** Deletes every kept entry except the given user's (null: all of them). */
export async function clearOfflineExcept(userId: string | null): Promise<void> {
  const drop = (await dbKeys('kv')).filter((k) => !userId || !k.startsWith(userId + ':'))
  await dbDelete('kv', drop)
  await dbClearSecretsExcept(userId)
}

/** True when a failed request never reached the server (no signal, DNS, offline). */
export function isNetworkError(err: unknown): boolean {
  if (isKnownOffline()) return true
  const m = String((err as { message?: string } | null)?.message ?? err ?? '')
  return /Failed to fetch|NetworkError|Load failed|fetch failed|Network request failed|Failed to send a request|ERR_INTERNET_DISCONNECTED|ERR_NETWORK/i.test(m)
}

export type Remembered<T> = { data: T | null; error: unknown; fromDevice: boolean; savedAt: number | null }

/**
 * Runs `fetcher`; keeps a good result under `key`; on a network failure
 * returns the kept result instead. `key` null (no signed-in user) just runs it.
 */
// A query that hasn't answered by then counts as a network failure (venue
// Wi-Fi with no internet; or an expired token offline, where supabase-js spends
// up to 30 s retrying the refresh before each request). A late answer still
// updates the kept copy.
export const QUERY_PATIENCE_MS = 8000

export async function rememberQuery<T>(key: string | null, fetcher: () => PromiseLike<{ data: T | null; error: unknown }>): Promise<Remembered<T>> {
  // The device knows it is offline: the kept copy at once.
  if (key && isKnownOffline()) {
    const k = await recall<T>(key)
    if (k) return { data: k.v, error: null, fromDevice: true, savedAt: k.at }
  }
  let res: { data: T | null; error: unknown }
  const run = Promise.resolve().then(fetcher).then((r) => r, (e) => ({ data: null, error: e }))
  const timedOut = { data: null, error: new Error('Failed to fetch (no answer in time)') }
  let timer: ReturnType<typeof setTimeout> | null = null
  res = await Promise.race([run, new Promise<typeof timedOut>((r) => { timer = setTimeout(() => r(timedOut), QUERY_PATIENCE_MS) })])
  if (timer) clearTimeout(timer)
  if (res === timedOut && key) void run.then((late) => { if (!late.error && late.data !== null && late.data !== undefined) void keep(key, late.data) })
  if (!res.error) {
    if (key && res.data !== null && res.data !== undefined) void keep(key, res.data)
    return { data: res.data, error: null, fromDevice: false, savedAt: Date.now() }
  }
  if (key && isNetworkError(res.error)) {
    const k = await recall<T>(key)
    if (k) return { data: k.v, error: null, fromDevice: true, savedAt: k.at }
  }
  return { data: null, error: res.error, fromDevice: false, savedAt: null }
}
