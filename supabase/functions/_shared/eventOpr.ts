// An event's OPR from TBA's match results, cached in api_cache
// (`opr:event/<key>`, the TBA ETag in the row's etag column, so an unchanged
// event costs TBA a 304). Used by statbotics-team when Statbotics has no data
// and kept fresh for active events by stats-refresh.

import { eventOpr, type EventOpr, type OprComponents, type TbaMatch } from './opr.ts'
import { AUTON_USER_AGENT } from './statbotics.ts'

// deno-lint-ignore no-explicit-any
type Admin = any

const TBA_BASE = 'https://www.thebluealliance.com/api/v3'
export const EVENT_KEY_RE = /^\d{4}[a-z0-9]{1,16}$/
// During an event results change every few minutes; afterwards never.
export const OPR_TTL_MS = 15 * 60 * 1000

export type CachedEventOpr = EventOpr & { event_key: string; event_name: string | null }
export type EventOprResult = { result: CachedEventOpr; as_of: string }

const FIELD_RE = /^-?[A-Za-z0-9_]{1,60}$/

// The season config's `opr_components` ({ auto: [fields], ... }), checked.
export function parseComponents(raw: unknown): OprComponents | null {
  if (!raw || typeof raw !== 'object') return null
  const out: OprComponents = {}
  for (const k of ['auto', 'teleop', 'endgame'] as const) {
    const v = (raw as Record<string, unknown>)[k]
    if (Array.isArray(v) && v.length > 0 && v.length <= 8 && v.every((f) => typeof f === 'string' && FIELD_RE.test(f))) {
      out[k] = v as string[]
    }
  }
  return Object.keys(out).length ? out : null
}

async function seasonComponents(admin: Admin, year: number): Promise<OprComponents | null> {
  const { data } = await admin.from('season_configs').select('config').eq('season', year).maybeSingle()
  return parseComponents((data?.config as Record<string, unknown> | undefined)?.opr_components)
}

async function tbaGet(tbaKey: string, path: string, etag: string | null): Promise<Response | null> {
  const headers: Record<string, string> = {
    'X-TBA-Auth-Key': tbaKey, 'Accept': 'application/json', 'User-Agent': AUTON_USER_AGENT,
  }
  if (etag) headers['If-None-Match'] = etag
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8000)
  try {
    return await fetch(`${TBA_BASE}${path}`, { headers, signal: controller.signal })
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

// Requests already running in this instance, so a Pick Board asking for many
// teams at once costs TBA one request per event.
const inflight = new Map<string, Promise<EventOprResult | null>>()

export function getEventOpr(admin: Admin, tbaKey: string, eventKey: string, maxAgeMs = OPR_TTL_MS): Promise<EventOprResult | null> {
  if (!EVENT_KEY_RE.test(eventKey)) return Promise.resolve(null)
  const running = inflight.get(eventKey)
  if (running) return running
  const p = loadEventOpr(admin, tbaKey, eventKey, maxAgeMs).finally(() => inflight.delete(eventKey))
  inflight.set(eventKey, p)
  return p
}

async function loadEventOpr(admin: Admin, tbaKey: string, eventKey: string, maxAgeMs: number): Promise<EventOprResult | null> {
  const cacheKey = `opr:event/${eventKey}`
  const { data: cached } = await admin.from('api_cache')
    .select('payload, etag, fetched_at').eq('cache_key', cacheKey).maybeSingle()
  const cachedResult = cached ? { result: cached.payload as CachedEventOpr, as_of: cached.fetched_at as string } : null
  if (cachedResult && Date.now() - new Date(cachedResult.as_of).getTime() < maxAgeMs) return cachedResult

  const res = await tbaGet(tbaKey, `/event/${eventKey}/matches`, cached?.etag ?? null)
  if (res && res.status === 304 && cachedResult) {
    const now = new Date().toISOString()
    await admin.from('api_cache').update({ fetched_at: now }).eq('cache_key', cacheKey)
    return { result: cachedResult.result, as_of: now }
  }
  if (!res || !res.ok) {
    await res?.body?.cancel().catch(() => {})
    return cachedResult
  }
  const matches = await res.json().catch(() => null) as TbaMatch[] | null
  if (!Array.isArray(matches)) return cachedResult

  const components = await seasonComponents(admin, Number(eventKey.slice(0, 4)))
  const name = cachedResult?.result.event_name ?? await eventName(admin, tbaKey, eventKey)
  const result: CachedEventOpr = { ...eventOpr(matches, components), event_key: eventKey, event_name: name }
  const now = new Date().toISOString()
  await admin.from('api_cache').upsert(
    { cache_key: cacheKey, payload: result, etag: res.headers.get('ETag'), fetched_at: now },
    { onConflict: 'cache_key' })
  return { result, as_of: now }
}

// The event's short name (`tba:event_simple/<key>`, kept a day).
export async function eventSimple(admin: Admin, tbaKey: string, eventKey: string):
  Promise<{ name?: string; short_name?: string | null; start_date?: string; end_date?: string } | null> {
  const cacheKey = `tba:event_simple/${eventKey}`
  const { data: cached } = await admin.from('api_cache').select('payload, fetched_at').eq('cache_key', cacheKey).maybeSingle()
  if (cached && Date.now() - new Date(cached.fetched_at).getTime() < 24 * 60 * 60 * 1000) return cached.payload
  const res = await tbaGet(tbaKey, `/event/${eventKey}/simple`, null)
  const ev = res && res.ok ? await res.json().catch(() => null) : null
  if (!ev) { await res?.body?.cancel().catch(() => {}); return cached?.payload ?? null }
  const payload = { name: ev.name, short_name: ev.short_name ?? null, start_date: ev.start_date, end_date: ev.end_date }
  await admin.from('api_cache').upsert(
    { cache_key: cacheKey, payload, etag: null, fetched_at: new Date().toISOString() }, { onConflict: 'cache_key' })
  return payload
}

async function eventName(admin: Admin, tbaKey: string, eventKey: string): Promise<string | null> {
  const ev = await eventSimple(admin, tbaKey, eventKey)
  return (ev?.short_name || ev?.name) ?? null
}

// A team's OPR at its most recent event of the season that has one: the
// team's TBA event list (`tba:team/frc<n>/events/<year>`, shared with
// tba-team-events), newest started event first, at most three tried.
export async function teamSeasonOpr(admin: Admin, tbaKey: string, team: number, year: number):
  Promise<{ event: EventOprResult; team: string } | null> {
  const cacheKey = `tba:team/frc${team}/events/${year}`
  const { data: cached } = await admin.from('api_cache').select('payload, etag, fetched_at').eq('cache_key', cacheKey).maybeSingle()
  let events = Array.isArray(cached?.payload) ? cached!.payload as { key: string; start_date?: string }[] : null
  const fresh = cached && Date.now() - new Date(cached.fetched_at).getTime() < 6 * 60 * 60 * 1000
  if (!fresh) {
    const res = await tbaGet(tbaKey, `/team/frc${team}/events/${year}`, cached?.etag && cached.etag !== 'auton:tba-not-found' ? cached.etag : null)
    if (res && res.ok) {
      const list = await res.json().catch(() => null)
      if (Array.isArray(list)) {
        events = list
        await admin.from('api_cache').upsert(
          { cache_key: cacheKey, payload: list, etag: res.headers.get('ETag'), fetched_at: new Date().toISOString() },
          { onConflict: 'cache_key' })
      }
    } else {
      await res?.body?.cancel().catch(() => {})
    }
  }
  if (!events) return null
  const today = new Date().toISOString().slice(0, 10)
  const started = events
    .filter((e) => typeof e.key === 'string' && EVENT_KEY_RE.test(e.key) && (e.start_date ?? '9999') <= today)
    .sort((a, b) => (b.start_date ?? '').localeCompare(a.start_date ?? ''))
    .slice(0, 3)
  for (const e of started) {
    const r = await getEventOpr(admin, tbaKey, e.key)
    if (r?.result.teams[String(team)]) return { event: r, team: String(team) }
  }
  return null
}
