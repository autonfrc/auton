// Admin-only: the monthly AI team overviews (owner's decision 2026-11-11,
// plan B; migration 169). Run daily by .github/workflows/ai-overviews.yml.
// Auth: Authorization: Bearer <SYNC_ADMIN_KEY>, compared to the header only;
// the database client uses the auto-injected SUPABASE_SERVICE_ROLE_KEY (same
// pattern as check-overdue-tasks).
//
// Modes (JSON body { mode }):
//   collect        (default) store the results of any finished batch; delete
//                  on-demand request-log rows older than two days.
//   submit_if_due  submit a new batch when none was submitted in the last 30
//                  days and none is still running. The workflow sends it only
//                  while the repository variable AI_OVERVIEW_BATCH is 'on'.
//   submit         submit now (still refused while one is running). Dry run
//                  unless { dry_run: false }; { teams: [...] } for a few teams.
//   spot_check     { teams: [up to 10] }: write overviews for those teams with
//                  Haiku 4.5 (the previous prompt, as production ran it),
//                  Haiku 4.5 (the new prompt) and Haiku 5.5 (the new prompt),
//                  and return them with the facts used. Stores nothing.
//   summary_spot_check  { cases: [...] }: the scouting-summary prompt on
//                  caller-supplied TEST data (fixture team numbers only), on
//                  Haiku 4.5 and Haiku 5.5. Reads and stores nothing.
//
// Facts: public only (_shared/teamOverview.ts). The batch takes one season's
// EPA and world rank for every team from Statbotics' bulk endpoint, and school
// and full name from the FIRST API's team list, falling back to api_cache.
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { withCors } from '../_shared/cors.ts'
import { statboticsGet } from '../_shared/statbotics.ts'
import {
  ANTHROPIC_API, anthropicHeaders, buildOverviewPrompt, createMessage, customIdFor,
  legacyOverviewPrompt, OVERVIEW_MODEL, overviewParams, overviewRow, overviewText,
  type SeasonStats, statsFromStatbotics, type TeamFacts, teamFromCustomId,
} from '../_shared/teamOverview.ts'
import { buildSummaryPrompt, type StrategicNotes, type SummaryEntry } from '../_shared/aiSummaryPrompt.ts'
import { scheduledCaller } from '../_shared/cronKey.ts'

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const DAY_MS = 24 * 60 * 60 * 1000
const DUE_AFTER_DAYS = 30
const MIN_STATS_COVERAGE = 0.5   // refuse a full batch when Statbotics covers fewer teams
const SPOT_CHECK_MAX = 10
const FIRST_BASE = 'https://frc-api.firstinspires.org/v3.0'
const STATBOTICS_PAGE = 1000

type Admin = SupabaseClient

Deno.serve(withCors(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  // SYNC_ADMIN_KEY: every mode. CRON_KEY (pg_cron, migration 201): collect and
  // submit_if_due only (_shared/cronKey.ts).
  const caller = await scheduledCaller(req, 'team-overview-batch')
  if (!caller) return json({ error: 'Unauthorized' }, 401)

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY') ?? ''
  const body = await req.json().catch(() => ({})) as Record<string, unknown>
  const mode = typeof body.mode === 'string' ? body.mode : 'collect'

  if (mode === 'collect') return json(await collect(admin, apiKey))
  // The monthly batch runs from pg_cron only while the function secret
  // AI_OVERVIEW_BATCH is 'on' (it was the GitHub repository variable until
  // migration 201). SYNC_ADMIN_KEY callers are not gated, as before.
  if (caller === 'cron' && mode === 'submit_if_due' && (Deno.env.get('AI_OVERVIEW_BATCH') ?? '').trim() !== 'on') {
    return json({ skipped: 'AI_OVERVIEW_BATCH is not on' })
  }
  if (mode === 'spot_check') return json(await spotCheck(admin, apiKey, body.teams))
  if (mode === 'summary_spot_check') return json(await summarySpotCheck(apiKey, body.cases))
  if (mode === 'submit' || mode === 'submit_if_due') {
    const running = await admin.from('ai_overview_batches').select('id').eq('status', 'submitted').limit(1)
    if (running.error) return json({ error: 'Could not read batches' }, 500)
    if ((running.data ?? []).length) return json({ skipped: 'a batch is still running' })
    if (mode === 'submit_if_due') {
      const since = new Date(Date.now() - DUE_AFTER_DAYS * DAY_MS).toISOString()
      const recent = await admin.from('ai_overview_batches').select('id')
        .eq('status', 'collected').gte('created_at', since).limit(1)
      if (recent.error) return json({ error: 'Could not read batches' }, 500)
      if ((recent.data ?? []).length) return json({ skipped: 'not due' })
    }
    const dryRun = mode === 'submit' ? body.dry_run !== false : false
    return json(await submit(admin, apiKey, { dryRun, teams: body.teams }))
  }
  return json({ error: 'Unknown mode' }, 400)
}))

// ── Facts ────────────────────────────────────────────────────────────────────

type TeamRow = { team_number: number; name: string; city: string | null; state_prov: string | null; country: string | null; rookie_year: number | null }

async function loadTeams(admin: Admin, only?: number[]): Promise<TeamRow[]> {
  const out: TeamRow[] = []
  for (let from = 0; ; from += 1000) {
    let q = admin.from('teams')
      .select('team_number, name, city, state_prov, country, rookie_year')
      .eq('internal', false).lt('team_number', 900000).not('tba_synced_at', 'is', null)
      .order('team_number').range(from, from + 999)
    if (only) q = q.in('team_number', only)
    const { data, error } = await q
    if (error) throw new Error('teams query failed')
    out.push(...(data ?? []) as TeamRow[])
    if (!data || data.length < 1000) break
  }
  return out
}

async function fetchJson(url: string, headers: Record<string, string>, timeoutMs: number): Promise<unknown | null> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json', ...headers }, signal: ctrl.signal })
    if (!res.ok) { await res.body?.cancel(); return null }
    return await res.json()
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

// Every team's EPA and world rank for one season, from four or five bulk
// pages, fetched one at a time through the shared Statbotics client (User-
// Agent, back-off; owner, 2026-12-08). Null when a page fails.
async function statboticsSeason(admin: Admin, season: number): Promise<Map<number, SeasonStats> | null> {
  const out = new Map<number, SeasonStats>()
  for (let page = 0; page < 20; page++) {
    const r = await statboticsGet(admin, `/team_years?year=${season}&limit=${STATBOTICS_PAGE}&offset=${page * STATBOTICS_PAGE}`,
      { timeoutMs: 60000, slowMs: 30000 })
    if (!r.ok || !Array.isArray(r.data)) return null
    for (const ty of r.data) {
      const team = Number((ty as Record<string, unknown>)?.team)
      const stats = statsFromStatbotics(ty)
      if (Number.isInteger(team) && stats) out.set(team, stats)
    }
    if (r.data.length < STATBOTICS_PAGE) break
  }
  return out
}

// School and full registered name for every team in one season's FIRST list.
async function firstSeason(season: number): Promise<{ map: Map<number, { school: string | null; full: string | null }>; complete: boolean }> {
  const map = new Map<number, { school: string | null; full: string | null }>()
  const user = Deno.env.get('FIRST_API_USERNAME'), token = Deno.env.get('FIRST_API_TOKEN')
  if (!user || !token) return { map, complete: false }
  const headers = { Authorization: `Basic ${btoa(`${user}:${token}`)}` }
  const take = (page: unknown) => {
    const teams = (page as Record<string, unknown> | null)?.teams
    if (!Array.isArray(teams)) return false
    for (const t of teams as Record<string, unknown>[]) {
      const n = Number(t.teamNumber)
      if (Number.isInteger(n)) {
        map.set(n, {
          school: typeof t.schoolName === 'string' && t.schoolName ? t.schoolName : null,
          full: typeof t.nameFull === 'string' && t.nameFull ? t.nameFull : null,
        })
      }
    }
    return true
  }
  const first = await fetchJson(`${FIRST_BASE}/${season}/teams?page=1`, headers, 30000)
  if (!take(first)) return { map, complete: false }
  const pageTotal = Math.min(Number((first as Record<string, unknown>).pageTotal) || 1, 200)
  let complete = true
  for (let p = 2; p <= pageTotal; p += 6) {
    const batch = await Promise.all(Array.from({ length: Math.min(6, pageTotal - p + 1) }, (_, i) =>
      fetchJson(`${FIRST_BASE}/${season}/teams?page=${p + i}`, headers, 30000)))
    for (const page of batch) if (!take(page)) complete = false
  }
  return { map, complete }
}

type Gathered = { facts: TeamFacts[]; season: number | null; statsCoverage: number; firstCoverage: number; firstComplete: boolean }

async function gatherFacts(admin: Admin, only?: number[]): Promise<Gathered> {
  const teams = await loadTeams(admin, only)
  const year = new Date().getUTCFullYear()

  // The newest season Statbotics has data for (before a season starts, last year's).
  let season: number | null = null
  let stats: Map<number, SeasonStats> | null = null
  for (const y of [year, year - 1]) {
    const s = await statboticsSeason(admin, y)
    if (s && s.size >= 500) { season = y; stats = s; break }
  }
  const first = await firstSeason(season ?? year)

  // Fall back to api_cache for teams the bulk sources missed (small runs only).
  const cache = new Map<string, unknown>()
  if (teams.length <= 50) {
    const keys = teams.flatMap((t) => [year, year - 1].flatMap((y) => [
      `statbotics:team_year/${t.team_number}/${y}`, `first:team/${t.team_number}/${y}`]))
    const { data } = await admin.from('api_cache').select('cache_key, payload').in('cache_key', keys)
    for (const r of data ?? []) cache.set(r.cache_key as string, r.payload)
  }

  let withStats = 0, withFirst = 0
  const facts = teams.map((t) => {
    const f: TeamFacts = { ...t }
    let s = stats?.get(t.team_number) ?? null
    let sSeason = s ? season : null
    if (!s) {
      for (const y of [year, year - 1]) {
        const c = statsFromStatbotics(cache.get(`statbotics:team_year/${t.team_number}/${y}`))
        if (c) { s = c; sSeason = y; break }
      }
    }
    if (s) { Object.assign(f, { season: sSeason, ...s }); withStats++ }
    let fr = first.map.get(t.team_number) ?? null
    if (!fr) {
      for (const y of [year, year - 1]) {
        const c = cache.get(`first:team/${t.team_number}/${y}`) as Record<string, unknown> | undefined
        if (c) { fr = { school: (c.schoolName as string) ?? null, full: (c.nameFull as string) ?? null }; break }
      }
    }
    if (fr) { f.school_name = fr.school; f.name_full = fr.full; withFirst++ }
    return f
  })
  const n = Math.max(teams.length, 1)
  return { facts, season, statsCoverage: withStats / n, firstCoverage: withFirst / n, firstComplete: first.complete }
}

// ── Submit ───────────────────────────────────────────────────────────────────

async function submit(admin: Admin, apiKey: string, opts: { dryRun: boolean; teams: unknown }) {
  const started = Date.now()
  let only: number[] | undefined
  if (opts.teams !== undefined) {
    if (!Array.isArray(opts.teams) || opts.teams.length === 0 || opts.teams.length > 50
        || !opts.teams.every((n) => Number.isInteger(n) && n > 0 && n < 900000)) {
      return { error: 'teams must be 1-50 team numbers' }
    }
    only = opts.teams as number[]
  }
  const g = await gatherFacts(admin, only)
  const summary = {
    teams: g.facts.length,
    season: g.season,
    stats_coverage: Math.round(g.statsCoverage * 1000) / 10,
    first_coverage: Math.round(g.firstCoverage * 1000) / 10,
    first_complete: g.firstComplete,
    gather_ms: Date.now() - started,
  }
  if (!only && g.statsCoverage < MIN_STATS_COVERAGE) {
    console.error('team-overview-batch: Statbotics coverage too low, not submitting', summary.stats_coverage)
    return { skipped: 'stats_unavailable', ...summary }
  }
  if (opts.dryRun) {
    return { dry_run: true, ...summary, sample_prompt: g.facts.length ? buildOverviewPrompt(g.facts[0]) : null }
  }
  if (!apiKey) return { error: 'ANTHROPIC_API_KEY not configured' }
  if (!g.facts.length) return { skipped: 'no teams' }

  const requests = g.facts.map((f) => ({ custom_id: customIdFor(f.team_number), params: overviewParams(buildOverviewPrompt(f)) }))
  const res = await fetch(`${ANTHROPIC_API}/messages/batches`, {
    method: 'POST', headers: anthropicHeaders(apiKey), body: JSON.stringify({ requests }),
  }).catch(() => null)
  if (!res || !res.ok) {
    console.error('team-overview-batch: batch create failed, status', res?.status ?? 0)
    await res?.body?.cancel()
    return { error: 'batch create failed', status: res?.status ?? 0, ...summary }
  }
  const batch = await res.json() as { id?: string }
  if (!batch.id) return { error: 'batch create returned no id', ...summary }
  const { error } = await admin.from('ai_overview_batches').insert({
    anthropic_batch_id: batch.id, model: OVERVIEW_MODEL, season: g.season, request_count: requests.length,
  })
  if (error) console.error('team-overview-batch: could not record batch', error.code ?? 'unknown')
  return { submitted: batch.id, requests: requests.length, ...summary }
}

// ── Collect ──────────────────────────────────────────────────────────────────

async function collect(admin: Admin, apiKey: string) {
  // Housekeeping: the on-demand cap only looks back 24 hours.
  await admin.from('ai_overview_requests').delete().lt('created_at', new Date(Date.now() - 2 * DAY_MS).toISOString())
  await admin.from('ai_overview_batches').delete().lt('created_at', new Date(Date.now() - 400 * DAY_MS).toISOString())

  const { data: pending, error } = await admin.from('ai_overview_batches')
    .select('id, anthropic_batch_id, season, model, created_at').eq('status', 'submitted')
  if (error) return { error: 'Could not read batches' }
  if (!pending?.length) return { collected: 0 }
  if (!apiKey) return { error: 'ANTHROPIC_API_KEY not configured' }

  const report: Record<string, unknown>[] = []
  for (const b of pending) {
    const st = await fetch(`${ANTHROPIC_API}/messages/batches/${encodeURIComponent(b.anthropic_batch_id)}`,
      { headers: anthropicHeaders(apiKey) }).catch(() => null)
    if (!st) { report.push({ batch: b.anthropic_batch_id, status: 'unreachable' }); continue }
    if (st.status === 404) {
      await st.body?.cancel()
      await admin.from('ai_overview_batches').update({ status: 'failed', collected_at: new Date().toISOString() }).eq('id', b.id)
      report.push({ batch: b.anthropic_batch_id, status: 'not found' }); continue
    }
    if (!st.ok) { await st.body?.cancel(); report.push({ batch: b.anthropic_batch_id, status: `http ${st.status}` }); continue }
    const info = await st.json() as { processing_status?: string; results_url?: string | null; request_counts?: Record<string, number> }
    if (info.processing_status !== 'ended' || !info.results_url) {
      report.push({ batch: b.anthropic_batch_id, status: info.processing_status ?? 'unknown', counts: info.request_counts })
      continue
    }
    // results_url must be Anthropic's; never send the key anywhere else.
    if (!info.results_url.startsWith(`${ANTHROPIC_API}/`)) {
      report.push({ batch: b.anthropic_batch_id, status: 'unexpected results url' }); continue
    }
    const rr = await fetch(info.results_url, { headers: anthropicHeaders(apiKey) }).catch(() => null)
    if (!rr || !rr.ok) { await rr?.body?.cancel(); report.push({ batch: b.anthropic_batch_id, status: 'results unavailable' }); continue }
    const text = await rr.text()

    const now = new Date()
    const rows: ReturnType<typeof overviewRow>[] = []
    let succeeded = 0, errored = 0, unusable = 0
    for (const line of text.split('\n')) {
      if (!line.trim()) continue
      let r: { custom_id?: string; result?: { type?: string; message?: unknown } }
      try { r = JSON.parse(line) } catch { errored++; continue }
      const team = teamFromCustomId(r.custom_id)
      if (team === null) { errored++; continue }
      if (r.result?.type !== 'succeeded') { errored++; continue }
      succeeded++
      const content = overviewText(r.result.message as Parameters<typeof overviewText>[0])
      if (!content) { unusable++; continue }
      rows.push(overviewRow(team, content, b.season, b.model, now))
    }
    const stored = await storeRows(admin, rows)
    await admin.from('ai_overview_batches').update({
      status: 'collected', collected_at: now.toISOString(), succeeded, errored, stored,
    }).eq('id', b.id)
    report.push({ batch: b.anthropic_batch_id, status: 'collected', succeeded, errored, unusable, stored })
  }
  return { collected: report.filter((r) => r.status === 'collected').length, batches: report }
}

async function storeRows(admin: Admin, rows: ReturnType<typeof overviewRow>[]): Promise<number> {
  let stored = 0
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500)
    const { error } = await admin.from('ai_team_overviews').upsert(chunk, { onConflict: 'team_number' })
    if (!error) { stored += chunk.length; continue }
    // One bad row (a team removed since submit) must not lose the rest.
    for (const row of chunk) {
      const { error: e } = await admin.from('ai_team_overviews').upsert(row, { onConflict: 'team_number' })
      if (!e) stored++
    }
  }
  return stored
}

// ── Spot-check ───────────────────────────────────────────────────────────────

async function spotCheck(admin: Admin, apiKey: string, teams: unknown) {
  if (!Array.isArray(teams) || teams.length === 0 || teams.length > SPOT_CHECK_MAX
      || !teams.every((n) => Number.isInteger(n) && n > 0 && n < 900000)) {
    return { error: `teams must be 1-${SPOT_CHECK_MAX} team numbers` }
  }
  if (!apiKey) return { error: 'ANTHROPIC_API_KEY not configured' }
  const g = await gatherFacts(admin, teams as number[])
  const arms = [
    { arm: 'haiku-4-5 previous prompt', model: 'claude-haiku-4-5-20251001', prompt: legacyOverviewPrompt },
    { arm: 'haiku-4-5 new prompt', model: 'claude-haiku-4-5-20251001', prompt: buildOverviewPrompt },
    { arm: 'haiku-5-5 new prompt', model: OVERVIEW_MODEL, prompt: buildOverviewPrompt },
  ]
  const results = await Promise.all(g.facts.map(async (f) => ({
    facts: f,
    outputs: await Promise.all(arms.map(async (a) => {
      const t0 = Date.now()
      const r = await createMessage(apiKey, overviewParams(a.prompt(f), a.model))
      return r.ok
        ? { arm: a.arm, text: overviewText(r.message), stop_reason: r.message.stop_reason ?? null, usage: r.message.usage ?? null, ms: Date.now() - t0 }
        : { arm: a.arm, text: null, http_status: r.status, ms: Date.now() - t0 }
    })),
  })))
  return { season: g.season, stats_coverage: g.statsCoverage, first_coverage: g.firstCoverage, results }
}

// ── Scouting-summary spot-check (owner, 2026-11-11) ──────────────────────────
// Sends the exact production scouting-summary prompt (_shared/aiSummaryPrompt.ts)
// to Haiku 4.5 (as generate-ai-summary calls it today) and to Haiku 5.5, for
// TEST data the caller supplies: fixture team numbers only (900000-919999),
// never read from the database, nothing stored.
async function summarySpotCheck(apiKey: string, cases: unknown) {
  if (!apiKey) return { error: 'ANTHROPIC_API_KEY not configured' }
  if (!Array.isArray(cases) || cases.length === 0 || cases.length > 5) return { error: 'cases must be 1-5 test cases' }
  for (const c of cases as Record<string, unknown>[]) {
    const t = c?.target_team
    if (!Number.isInteger(t) || (t as number) < 900000 || (t as number) > 919999) return { error: 'test team numbers only (900000-919999)' }
    if (!Array.isArray(c.entries) || c.entries.length === 0 || c.entries.length > 20) return { error: 'entries must be 1-20 per case' }
    if (JSON.stringify(c).length > 40000) return { error: 'case too large' }
  }
  const arms = [
    { arm: 'haiku-4-5 (production today)', params: (p: string) => ({ model: 'claude-haiku-4-5-20251001', max_tokens: 400, messages: [{ role: 'user', content: p }] }) },
    { arm: 'haiku-5-5 effort low', params: (p: string) => ({ model: 'claude-haiku-5-5', max_tokens: 2048, output_config: { effort: 'low' }, messages: [{ role: 'user', content: p }] }) },
    { arm: 'haiku-5-5 effort medium', params: (p: string) => ({ model: 'claude-haiku-5-5', max_tokens: 4096, output_config: { effort: 'medium' }, messages: [{ role: 'user', content: p }] }) },
  ]
  const results = await Promise.all((cases as Record<string, unknown>[]).map(async (c) => {
    const prompt = buildSummaryPrompt(c.target_team as number, c.entries as SummaryEntry[], null, (c.strategic ?? null) as StrategicNotes)
    return {
      target_team: c.target_team,
      outputs: await Promise.all(arms.map(async (a) => {
        const t0 = Date.now()
        const r = await createMessage(apiKey, a.params(prompt), 90000)
        if (!r.ok) return { arm: a.arm, text: null, http_status: r.status }
        const text = (r.message.content ?? []).filter((b) => b?.type === 'text').map((b) => b.text).join('\n').trim()
        return { arm: a.arm, text, stop_reason: r.message.stop_reason ?? null, usage: r.message.usage ?? null, ms: Date.now() - t0 }
      })),
    }
  }))
  return { results }
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
