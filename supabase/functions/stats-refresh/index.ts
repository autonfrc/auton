// stats-refresh (admin; owner, 2026-12-08). Keeps a last good Statbotics value
// for every team, so screens can show "as of" values when Statbotics is down
// instead of nothing, and keeps our TBA-based OPR fresh during events.
//
//   {"mode":"daily"}   daily-lifecycle.yml: every team's season EPA in about
//                      five bulk requests, one at a time, stopping at the first
//                      failure (statbotics.ts then backs off).
//   {"mode":"events"}  meeting-reminders.yml, hourly: for each ACTIVE event (a
//                      Pick Board changed in the last 14 days, and today is
//                      within a day of the event's dates), one bulk Statbotics
//                      request for its teams and our OPR from TBA's results.
//
// Auth: Authorization: Bearer <SYNC_ADMIN_KEY> (deployed --no-verify-jwt).
// Only public data is fetched and stored (api_cache, no client grant).

import { createClient } from '@supabase/supabase-js'
import { withCors } from '../_shared/cors.ts'
import { statboticsGet } from '../_shared/statbotics.ts'
import { EVENT_KEY_RE, eventSimple, getEventOpr } from '../_shared/eventOpr.ts'
import { scheduledCaller } from '../_shared/cronKey.ts'

const corsHeaders = { 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const PAGE = 1000
const MAX_PAGES = 12
const PAUSE_MS = 1500
const MAX_EVENTS = 8
const UPSERT_CHUNK = 500

// deno-lint-ignore no-explicit-any
type Admin = any
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function store(admin: Admin, rows: { cache_key: string; payload: unknown }[]): Promise<number> {
  const now = new Date().toISOString()
  let stored = 0
  for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
    const chunk = rows.slice(i, i + UPSERT_CHUNK).map((r) => ({ ...r, etag: null, fetched_at: now }))
    const { error } = await admin.from('api_cache').upsert(chunk, { onConflict: 'cache_key' })
    if (error) console.error('stats-refresh: cache write failed', error.code ?? 'unknown')
    else stored += chunk.length
  }
  return stored
}

async function daily(admin: Admin) {
  const thisYear = new Date().getUTCFullYear()
  // Before a season has data, the latest season that does.
  for (const year of [thisYear, thisYear - 1]) {
    const rows: { cache_key: string; payload: unknown }[] = []
    let failed = false
    for (let page = 0; page < MAX_PAGES; page++) {
      if (page > 0) await sleep(PAUSE_MS)
      const r = await statboticsGet(admin, `/team_years?year=${year}&limit=${PAGE}&offset=${page * PAGE}`,
        { timeoutMs: 60000, slowMs: 30000 })
      if (!r.ok) { failed = r.reason !== 'not_found'; break }
      const list = Array.isArray(r.data) ? r.data as { team?: unknown }[] : []
      for (const ty of list) {
        const team = Number(ty.team)
        if (Number.isInteger(team) && team > 0) rows.push({ cache_key: `statbotics:team_year/${team}/${year}`, payload: ty })
      }
      if (list.length < PAGE) break
    }
    // A partial pull is still stored: every row written is a good value.
    const stored = await store(admin, rows)
    if (failed || rows.length > 0) return { year, teams: stored, complete: !failed }
  }
  return { year: null, teams: 0, complete: true }
}

async function events(admin: Admin) {
  const tbaKey = Deno.env.get('TBA_API_KEY') ?? ''
  const since = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString()
  const { data } = await admin.from('picklists').select('event_key').gte('updated_at', since)
  const keys = [...new Set(((data ?? []) as { event_key: string }[]).map((r) => r.event_key))]
    .filter((k) => EVENT_KEY_RE.test(k))
  const today = new Date()
  const day = (d: string, shift: number) => new Date(new Date(`${d}T00:00:00Z`).getTime() + shift * 86400000)
  const out: { event: string; statbotics: number; opr_teams: number | null }[] = []
  for (const key of keys) {
    if (out.length >= MAX_EVENTS || !tbaKey) break
    const ev = await eventSimple(admin, tbaKey, key)
    if (!ev?.start_date || !ev.end_date) continue
    if (today < day(ev.start_date, -1) || today > day(ev.end_date, 2)) continue

    let statbotics = 0
    const r = await statboticsGet(admin, `/team_events?event=${key}&limit=100`, { timeoutMs: 20000, slowMs: 10000 })
    if (r.ok && Array.isArray(r.data)) {
      statbotics = await store(admin, (r.data as { team?: unknown }[])
        .filter((te) => Number.isInteger(Number(te.team)) && Number(te.team) > 0)
        .map((te) => ({ cache_key: `statbotics:team_event/${Number(te.team)}/${key}`, payload: te })))
    }
    const opr = await getEventOpr(admin, tbaKey, key, 0)
    out.push({ event: key, statbotics, opr_teams: opr ? Object.keys(opr.result.teams).length : null })
    await sleep(PAUSE_MS)
  }
  return { active: out }
}

Deno.serve(withCors(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  // SYNC_ADMIN_KEY, or CRON_KEY from pg_cron (migration 201, _shared/cronKey.ts).
  if (!(await scheduledCaller(req, 'stats-refresh'))) return json({ error: 'Unauthorized' }, 401)

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const body = await req.json().catch(() => ({}))
  if (body.mode === 'daily') return json(await daily(admin))
  if (body.mode === 'events') return json(await events(admin))
  return json({ error: 'mode must be daily or events' }, 400)
}))

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
}
