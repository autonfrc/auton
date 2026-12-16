// Every request to Statbotics goes through here (owner, 2026-12-08).
//
// Statbotics is run by one person for free, so we identify ourselves, keep
// requests few (the daily bulk pull and the hourly per-event pull in
// stats-refresh fill the cache; screens read the cache first) and BACK OFF:
// after two failed or slow answers in a row, nobody asks Statbotics again
// until the back-off ends (2 minutes, doubling to at most 6 hours). The
// back-off is shared by every function through one api_cache row. While it
// lasts, screens get the last good values with their date ("as of").

// deno-lint-ignore no-explicit-any
type Admin = any

export const STATBOTICS_API = 'https://api.statbotics.io/v3'
export const AUTON_USER_AGENT = 'AUTON/1.0 (+https://autonfrc.com; support@autonfrc.com)'
export const BACKOFF_KEY = 'statbotics:backoff'

// An answer slower than this counts against Statbotics like a failure.
export const SLOW_MS = 3000
const BACKOFF_FIRST_MS = 2 * 60 * 1000
const BACKOFF_MAX_MS = 6 * 60 * 60 * 1000

export type Backoff = { failures: number; until: string | null }
export const NO_BACKOFF: Backoff = { failures: 0, until: null }

// How long to stay away after this many failures in a row (one is forgiven).
export function backoffDelayMs(failures: number): number {
  if (failures < 2) return 0
  return Math.min(BACKOFF_FIRST_MS * 2 ** (failures - 2), BACKOFF_MAX_MS)
}

export function isBackedOff(b: Backoff, now = Date.now()): boolean {
  return !!b.until && new Date(b.until).getTime() > now
}

export function nextBackoff(prev: Backoff, now = Date.now()): Backoff {
  const failures = prev.failures + 1
  const delay = backoffDelayMs(failures)
  return { failures, until: delay > 0 ? new Date(now + delay).toISOString() : null }
}

export async function readBackoff(admin: Admin): Promise<Backoff> {
  const { data } = await admin.from('api_cache').select('payload').eq('cache_key', BACKOFF_KEY).maybeSingle()
  const p = data?.payload as Partial<Backoff> | undefined
  return { failures: typeof p?.failures === 'number' ? p.failures : 0, until: typeof p?.until === 'string' ? p.until : null }
}

async function recordFailure(admin: Admin, prev: Backoff): Promise<void> {
  const next = nextBackoff(prev)
  if (next.until) console.error(`statbotics: backing off for ${Math.round(backoffDelayMs(next.failures) / 60000)} min after ${next.failures} failures`)
  await admin.from('api_cache').upsert(
    { cache_key: BACKOFF_KEY, payload: next, etag: null, fetched_at: new Date().toISOString() },
    { onConflict: 'cache_key' })
}

async function recordSuccess(admin: Admin, prev: Backoff): Promise<void> {
  if (prev.failures > 0) await admin.from('api_cache').delete().eq('cache_key', BACKOFF_KEY)
}

// Statbotics answers a missing team-event (a team that was not at the event)
// with a quick 500 and the body "{}" rather than a 404 (seen 2026-12-08), so
// exactly that counts as "no data", not as a failure. Any other 5xx, an error
// page or a timeout is a failure.
export function isNotFoundAnswer(status: number, body: string | null): boolean {
  if (status === 404) return true
  return status === 500 && (body ?? '').trim() === '{}'
}

export type StatboticsResult =
  | { ok: true; data: unknown }
  | { ok: false; reason: 'backoff' | 'not_found' | 'error' }

// One GET of a Statbotics path ("/team_year/254/2026"). No retry: a failure is
// recorded and the caller uses its cached copy.
export async function statboticsGet(
  admin: Admin, path: string, opts: { timeoutMs?: number; slowMs?: number } = {},
): Promise<StatboticsResult> {
  const timeoutMs = opts.timeoutMs ?? 4000
  const slowMs = opts.slowMs ?? SLOW_MS
  const backoff = await readBackoff(admin)
  if (isBackedOff(backoff)) return { ok: false, reason: 'backoff' }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const started = Date.now()
  let res: Response | null = null
  try {
    res = await fetch(`${STATBOTICS_API}${path}`, {
      headers: { 'Accept': 'application/json', 'User-Agent': AUTON_USER_AGENT },
      signal: controller.signal,
    })
  } catch {
    res = null
  } finally {
    clearTimeout(timer)
  }
  const elapsed = Date.now() - started

  const text = res ? await res.text().catch(() => null) : null
  // "No such team/event" is an answer, not a failure.
  if (res && isNotFoundAnswer(res.status, text)) {
    await recordSuccess(admin, backoff)
    return { ok: false, reason: 'not_found' }
  }
  let data: unknown = null
  if (res && res.ok && text !== null) { try { data = JSON.parse(text) } catch { data = null } }
  if (!res || !res.ok || data === null) {
    await recordFailure(admin, backoff)
    return { ok: false, reason: 'error' }
  }
  // A good but slow answer is used, and still counts against Statbotics.
  if (elapsed > slowMs) await recordFailure(admin, backoff)
  else await recordSuccess(admin, backoff)
  return { ok: true, data }
}
