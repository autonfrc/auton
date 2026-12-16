// Who is calling an admin Edge Function, and what a database trigger may ask.
//
// Migration 178 (owner, 2026-11-19): the two database triggers that call Edge
// Functions through pg_net (safety_alert_now -> safety-alerts,
// claim_review_on_confirm -> account-lifecycle) send DB_TRIGGER_KEY, a narrow
// key of their own, and never SYNC_ADMIN_KEY. pg_net's request queue is
// readable by every database login (PUBLIC grants we cannot revoke), so the key
// a trigger sends must be worth as little as possible: with DB_TRIGGER_KEY a
// caller can make exactly the two calls below and nothing else. Both calls are
// ones the hourly and daily runs make anyway (email a self-harm flag nobody was
// emailed about yet; send the first review email of a pending claim).

export type AdminCaller = 'admin' | 'trigger' | null

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

function sameText(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a)
  const y = new TextEncoder().encode(b)
  let diff = x.length ^ y.length
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0)
  return diff === 0
}

/** 'admin' for SYNC_ADMIN_KEY, 'trigger' for DB_TRIGGER_KEY, else null. An
 *  unset or empty key never matches, and the two keys must differ. */
export function adminCaller(authHeader: string | null, syncKey: string | undefined, triggerKey: string | undefined): AdminCaller {
  const header = (authHeader ?? '').trim()
  const sync = (syncKey ?? '').trim()
  const trig = (triggerKey ?? '').trim()
  if (sync && sameText(header, `Bearer ${sync}`)) return 'admin'
  if (trig && trig !== sync && sameText(header, `Bearer ${trig}`)) return 'trigger'
  return null
}

function onlyKeys(body: Record<string, unknown>, keys: string[]): boolean {
  return Object.keys(body).every((k) => keys.includes(k))
}

/** The only bodies DB_TRIGGER_KEY may send. */
export function triggerCallAllowed(fn: 'safety-alerts' | 'account-lifecycle', body: unknown): boolean {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false
  const b = body as Record<string, unknown>
  if (fn === 'safety-alerts') {
    const ids = b.flag_ids
    return b.mode === 'alerts' && onlyKeys(b, ['mode', 'flag_ids']) && Array.isArray(ids) &&
      ids.length >= 1 && ids.length <= 50 && ids.every((x) => typeof x === 'string' && UUID_RE.test(x))
  }
  return b.mode === 'claim_new' && onlyKeys(b, ['mode', 'user_id']) &&
    typeof b.user_id === 'string' && UUID_RE.test(b.user_id)
}
