// Shared computers (owner, 2026-11-11: "Schools share computers"). Every time
// the auth state is known (app start, sign-in, sign-out, a refresh that
// fails), this browser keeps only the cached entries that belong to the
// current valid session:
//   - nobody signed in: every AUTON cache entry goes, except the kiosk token
//     (a kiosk device runs with no session by design);
//   - signed in: entries keyed by another user's id go (auton:dc:<user>:...,
//     auton:lr:<user>:...), and if this browser's cache was last owned by a
//     different user, the entries not keyed by a user (team number, cached
//     access and role, skeleton sizes, selected event, UI flags) go too.
// The same rule covers lib/pageState.ts's memory and sessionStorage entries.
// lib/localScope.ts separately refuses to show cached data for a stored
// session whose access token has expired, so a lapsed session's data is never
// painted while supabase-js is still checking it.
import { clearOfflineExcept } from './offline/store'
import { clearQueueExcept } from './offline/queueBase'
import { kv } from './kv'
import { clearForeignPageState } from './pageStateStore'

const PREFIX = 'auton:'
const OWNER_KEY = 'auton:cacheOwner'
const KEEP = /^auton:kiosk/                  // the kiosk device's token
const USER_KEYED = /^auton:(dc|lr|oq):([^:]+):/ // entries carrying a user id (oq: offline scouting queue backup)
// The offline scouting queue's backup copy survives a sign-out nobody chose (a
// session the server ended): those entries can still go to a lead by QR. Sign
// Out asks first (lib/offline/queue.ts), and another account signing in removes it.
const KEEP_SIGNED_OUT = /^auton:oq:/

export function cacheKeysToRemove(keys: string[], currentUserId: string | null, owner: string | null): string[] {
  const out: string[] = []
  for (const k of keys) {
    if (!k.startsWith(PREFIX) || KEEP.test(k) || k === OWNER_KEY) continue
    if (!currentUserId) { if (!KEEP_SIGNED_OUT.test(k)) out.push(k); continue }
    const m = USER_KEYED.exec(k)
    if (m) { if (m[2] !== currentUserId) out.push(k); continue }
    if (owner !== currentUserId) out.push(k)
  }
  return out
}

export function purgeForeignCache(currentUserId: string | null): void {
  // In-memory page state and this tab's sessionStorage copies (lib/pageState.ts).
  clearForeignPageState(currentUserId)
  // Offline scouting data (IndexedDB, lib/offline/store.ts): this account's only.
  void clearOfflineExcept(currentUserId)
  // Waiting entries go only when a DIFFERENT account signs in (see KEEP_SIGNED_OUT).
  if (currentUserId) void clearQueueExcept(currentUserId)
  // localStorage on the web, MMKV on native (lib/kv). The session itself is
  // not here on native (lib/authStorage.ts) and is never removed by this.
  for (const k of cacheKeysToRemove(kv.keys(), currentUserId, kv.get(OWNER_KEY))) kv.remove(k)
  if (currentUserId) kv.set(OWNER_KEY, currentUserId)
  else kv.remove(OWNER_KEY)
}
