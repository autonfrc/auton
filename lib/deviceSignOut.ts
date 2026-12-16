import { clearStoredSession, readStoredSessionRaw } from './authStorage'
import { purgeForeignCache } from './cacheHygiene'
import { kv } from './kv'
import { clearOnlineAuthNote } from './offline/session'
import { cancelPrepare } from './offline/prepare'
import { dropBackup } from './offline/queue'
import { queueChanged } from './offline/queueBase'
import { wipeDevice } from './offline/store'
import { sessionKey, storedUserId } from './storedUser'
import { SUPABASE_ANON_KEY, SUPABASE_URL, supabase } from './supabase'

// Signing out of THIS DEVICE (owner, 2026-12-01). supabase.auth.signOut() does nothing
// when the token has expired and there is no network: it needs a refresh first, reports
// an error and leaves the session in place. On a shared or school computer the next person
// could then open Scouting as the previous one. So the device is cleared first, always, with
// no network involved: the stored session, the 72-hour note, the offline data, the
// waiting scouting entries (the sign-out dialog asked about those) and every cache.
// Ending the session on the server comes after. If that fails it is retried for a while
// from this page's memory only: nothing is kept on the device for it.
//
// Every sign-out in the app goes through here, never supabase.auth.signOut() directly.

type Stored = { access_token: string; refresh_token: string; expires_at?: number; user?: { id?: string } }
type Scope = 'global' | 'local'

const TIMEOUT_MS = 8000
const RETRY_MS = 30_000
const RETRY_FOR_MS = 10 * 60_000

export function storedSessionNow(): Stored | null {
  try {
    const s = JSON.parse(readStoredSessionRaw() ?? 'null') as Stored | null
    return s?.refresh_token ? s : null
  } catch { return null }
}

const listeners = new Set<() => void>()
/** AuthContext: the session is gone from this device, whatever supabase-js still does. */
export function onDeviceSignOut(f: () => void): () => void { listeners.add(f); return () => { listeners.delete(f) } }

type Reply = { status: number; body: Record<string, unknown> | null }
async function post(path: string, token: string | null, body?: unknown): Promise<Reply | null> {
  const stop = new AbortController()
  const timer = setTimeout(() => stop.abort(), TIMEOUT_MS)
  try {
    const r = await fetch(`${SUPABASE_URL}${path}`, {
      method: 'POST', signal: stop.signal, keepalive: true,
      headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: r.status, body: await r.json().catch(() => null) as Reply['body'] }
  } catch { return null } finally { clearTimeout(timer) }
}

/** Auth itself turned it down (its errors carry a code), not a filter or a gateway in between. */
const refused = (r: Reply) => [400, 401, 403, 404].includes(r.status) && (r.body?.error_code !== undefined || r.body?.code !== undefined)

/** The session is ended on the server; false when Auth could not be asked. */
export async function revokeOnServer(s: Stored, scope: Scope): Promise<boolean> {
  let fresh = false
  const refresh = async (): Promise<'ok' | 'gone' | 'failed'> => {
    const r = await post('/auth/v1/token?grant_type=refresh_token', null, { refresh_token: s.refresh_token })
    if (!r) return 'failed'
    if (refused(r)) return 'gone' // already ended or never valid
    const j = r.body as unknown as Stored | null
    if (r.status !== 200 || !j?.access_token) return 'failed'
    // Kept for a retry: the old refresh token is used up now.
    s.access_token = j.access_token; s.refresh_token = j.refresh_token; s.expires_at = j.expires_at
    fresh = true
    return 'ok'
  }
  if ((s.expires_at ?? 0) * 1000 < Date.now() + 5000) {
    const r = await refresh()
    if (r !== 'ok') return r === 'gone'
  }
  for (;;) {
    // After a refresh this is late: end only that session, the person may have signed in again.
    const r = await post(`/auth/v1/logout?scope=${fresh ? 'local' : scope}`, s.access_token)
    if (!r) return false
    if (r.status >= 200 && r.status < 300) return true
    if (r.status !== 401 && r.status !== 403 && r.status !== 404) return false
    // The token was turned down: expired after all (a wrong clock), or the session is gone.
    if (fresh || r.status === 404) return refused(r)
    const again = await refresh()
    if (again !== 'ok') return again === 'gone'
  }
}

let firstTry: Promise<unknown> = Promise.resolve()

/** Tries now, then while this page stays open (`retry`). A retry ends only that session
 *  ('local'): by then the person may have signed in again somewhere. */
function revokeSoon(s: Stored, scope: Scope, retry: boolean): void {
  const until = Date.now() + RETRY_FOR_MS
  let busy = false
  let timer: ReturnType<typeof setInterval> | undefined
  const stop = () => { clearInterval(timer); if (typeof window !== 'undefined') window.removeEventListener?.('online', again) }
  const again = () => {
    if (busy) return
    if (Date.now() > until) { stop(); return }
    busy = true
    void revokeOnServer(s, 'local').then((ok) => { busy = false; if (ok) stop() })
  }
  firstTry = revokeOnServer(s, scope).then((ok) => {
    if (ok || !retry) return
    timer = setInterval(again, RETRY_MS)
    if (typeof window !== 'undefined') window.addEventListener?.('online', again)
  })
}

// ── Signing in after it ──────────────────────────────────────────────────────
let clearedHere = false
let clearedSession: string | null = null

/** Every form that signs someone in calls this right before the request. Waits (briefly) for a sign-out still on its way to the server: a 'global'
 *  one arriving late would end the new session too. */
export async function beginSignIn(): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([firstTry, new Promise((r) => { timer = setTimeout(r, TIMEOUT_MS + 1000) })])
  clearTimeout(timer)
  clearedHere = false
  clearedSession = null
}

/** A session event that was already on its way when this page signed out. A request that
 *  was still running (a password change) may even have stored that session again. */
export function lateAfterSignOut(s: Stored): boolean {
  if (!clearedHere) return false
  if (readStoredSessionRaw() === null) return true
  if (sessionKey(s) !== clearedSession) return false
  const now = storedSessionNow()
  if (now && sessionKey(now) === clearedSession) clearStoredSession()
  return true
}

// ── Signing out ──────────────────────────────────────────────────────────────
/** Tells supabase-js and the other tabs, and clears a session another tab's refresh wrote
 *  back. Its own start-up (up to 30 s offline) must be over first, and by then someone
 *  else may have signed in: their session is never touched. */
async function settleClient(s: Stored | null): Promise<void> {
  try {
    await supabase.auth.initialize()
    const now = storedSessionNow()
    if (now && (!s || sessionKey(now) !== sessionKey(s))) return
    // Cleared here, so the client below finds no session: with one it would ask the server
    // first and then remove whatever is stored by that time.
    if (now) clearStoredSession()
    await supabase.auth.signOut({ scope: 'local' })
  } catch { /* the device is clear already */ }
}

/** The session of a browser that blocks storage: supabase-js holds it in memory only. */
function inMemory(a: { storage?: { getItem(k: string): unknown }; storageKey?: string }): Stored | null {
  try {
    const v = a.storageKey ? a.storage?.getItem(a.storageKey) : null
    const s = typeof v === 'string' ? (JSON.parse(v) as Stored | null) : null
    return s?.refresh_token ? s : null
  } catch { return null }
}

type Options = {
  scope?: Scope
  /** Waiting scouting entries stay (the person wasn't asked about them). */
  keepWaiting?: boolean
  /** The caller already ended the session on the server. */
  revoked?: boolean
}

// A wipe that did not finish (the page was closed, or the database did not answer) is
// finished by the next start of the app.
const OWED = 'autonWipeOwed'

type Queue = { userId: string; upTo: number }
function owed(): Queue[] | null {
  const raw = kv.get(OWED)
  if (!raw) return null
  try {
    const v = JSON.parse(raw)
    return Array.isArray(v) ? v.filter((q) => typeof q?.userId === 'string' && typeof q?.upTo === 'number') : []
  } catch { return [] }
}

export async function finishOwedWipe(): Promise<void> {
  const queues = owed()
  if (queues && await wipeDevice(storedUserId(), queues)) kv.remove(OWED)
}

/** Clears this device. true when no session is left on it. */
export async function deviceSignOut({ scope = 'global', keepWaiting = false, revoked = false }: Options = {}): Promise<boolean> {
  const client = supabase.auth as unknown as { storage?: { getItem(k: string): unknown; removeItem(k: string): unknown }; storageKey?: string }
  const s = storedSessionNow() ?? inMemory(client)
  const uid = s?.user?.id
  const queue = uid && !keepWaiting ? { userId: uid, upTo: Date.now() } : null
  // With what an earlier sign-out still owes.
  const queues = [...(owed() ?? []).filter((q) => q.userId !== queue?.userId), ...(queue ? [queue] : [])]
  // First, and with no await before it: from here on nothing on the device is signed in.
  // A refresh in flight finds the storage changed and drops its new tokens (auth-js).
  kv.set(OWED, JSON.stringify(queues))
  clearStoredSession()
  // A browser that blocks storage: supabase-js keeps the session in its own memory.
  try { if (client.storageKey) void client.storage?.removeItem(client.storageKey) } catch { /* none */ }
  clearedHere = true
  clearedSession = s ? sessionKey(s) : null
  cancelPrepare()
  clearOnlineAuthNote()
  if (queue) dropBackup(queue.userId)
  for (const f of listeners) f()
  purgeForeignCache(null)
  if (s && !revoked) revokeSoon(s, scope, true)
  void settleClient(s)
  if (await wipeDevice(storedUserId(), queues)) kv.remove(OWED)
  queueChanged()
  return readStoredSessionRaw() === null
}
