import { createClient } from '@supabase/supabase-js'
import { withCors } from '../_shared/cors.ts'
import { statboticsGet } from '../_shared/statbotics.ts'
import { EVENT_KEY_RE, type EventOprResult, getEventOpr, teamSeasonOpr } from '../_shared/eventOpr.ts'

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

// A cached value newer than this is served without asking Statbotics. Older
// cached values are the fallback when Statbotics fails, shown "as of" their
// date. stats-refresh refreshes every team's season row daily and every team
// at an active event hourly, so a fallback exists even for a team nobody
// looked up before.
const CACHE_TTL_MS        = 30 * 60 * 1000        // 30 min for current-season team_year
const CAREER_CACHE_TTL_MS = 24 * 60 * 60 * 1000   // 24h for all-time team_years (historical)

// deno-lint-ignore no-explicit-any
type Admin = any

// What the screens get (lib/teamRating.ts reads it):
//   stats   the Statbotics payload shown, or null
//   source  statbotics | cache | cache_stale | year_fallback | career_fallback
//           | opr | none (no data anywhere) | unavailable (Statbotics down, nothing else)
//   as_of   when the values shown were fetched
//   stale   true when they are a stored copy because Statbotics failed
//   down    true when Statbotics failed or we are backing off
//   opr     our OPR from TBA results (source opr only)
type Resolved = { stats: unknown; as_of: string; stale: boolean; fresh: boolean }
type Lookup = { found: Resolved | null; down: boolean }

async function cachedRow(admin: Admin, key: string): Promise<{ payload: unknown; fetched_at: string } | null> {
  const { data } = await admin.from('api_cache').select('payload, fetched_at').eq('cache_key', key).maybeSingle()
  return data ?? null
}

// The cache first while it is fresh, then Statbotics, then the stored copy.
async function resolve(admin: Admin, cacheKey: string, path: string, ttlMs: number): Promise<Lookup> {
  const cached = await cachedRow(admin, cacheKey)
  if (cached && Date.now() - new Date(cached.fetched_at).getTime() < ttlMs) {
    return { found: { stats: cached.payload, as_of: cached.fetched_at, stale: false, fresh: true }, down: false }
  }
  const r = await statboticsGet(admin, path)
  if (r.ok) {
    const now = new Date().toISOString()
    await admin.from('api_cache').upsert(
      { cache_key: cacheKey, payload: r.data, etag: null, fetched_at: now }, { onConflict: 'cache_key' })
    return { found: { stats: r.data, as_of: now, stale: false, fresh: false }, down: false }
  }
  if (r.reason === 'not_found') return { found: null, down: false }
  return { found: cached ? { stats: cached.payload, as_of: cached.fetched_at, stale: true, fresh: false } : null, down: true }
}

// Last season's EPA from the cache only (the season row, else the career list).
async function lastSeason(admin: Admin, team: number, year: number): Promise<Resolved | null> {
  const row = await cachedRow(admin, `statbotics:team_year/${team}/${year - 1}`)
  if (row) return { stats: row.payload, as_of: row.fetched_at, stale: false, fresh: false }
  const career = await cachedRow(admin, `statbotics:team_years/${team}`)
  const list = career?.payload as Array<{ year?: number }> | undefined
  if (!list || list.length === 0) return null
  const latest = [...list].filter((y) => (y.year ?? 0) < year).sort((a, b) => (b.year ?? 0) - (a.year ?? 0))[0]
  return latest ? { stats: latest, as_of: career!.fetched_at, stale: false, fresh: false } : null
}

function oprBody(team: number, r: EventOprResult, down: boolean) {
  const t = r.result.teams[String(team)]
  return json({
    stats: null, source: 'opr', as_of: r.as_of, stale: false, down,
    opr: {
      event_key: r.result.event_key, event_name: r.result.event_name,
      opr: t.opr, components: t.components, matches: t.matches, record: t.record, as_of: r.as_of,
    },
  })
}

Deno.serve(withCors(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const authHeader = req.headers.get('Authorization')
  if (!authHeader) return json({ error: 'No authorization header' }, 401)

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  )

  const { data: { user }, error: authError } = await admin.auth.getUser(
    authHeader.replace('Bearer ', ''),
  )
  if (authError || !user) return json({ error: 'Invalid token' }, 401)

  const body = await req.json().catch(() => ({}))
  const teamNumber = Number(body.team_number)  // the querying team (for membership check)
  const targetTeam = Number(body.target_team)  // the team to look up
  const thisYear = new Date().getUTCFullYear()
  const year = Number.isInteger(Number(body.year)) && body.year >= 1992 && body.year <= thisYear + 1 ? Number(body.year) : thisYear
  const eventKey: string | undefined = typeof body.event_key === 'string' && EVENT_KEY_RE.test(body.event_key) ? body.event_key : undefined

  if (!teamNumber) return json({ error: 'team_number is required' }, 400)
  if (!Number.isInteger(targetTeam) || targetTeam < 1 || targetTeam > 999999) return json({ error: 'target_team is required' }, 400)

  const { data: membership } = await admin
    .from('team_members')
    .select('role')
    .eq('team_number', teamNumber)
    .eq('user_id', user.id)
    .in('role', ['team_admin', 'mentor', 'student'])
    .single()

  if (!membership) return json({ error: 'Not a member of this team' }, 403)

  // Career mode: all-time team_years for the historical EPA trend.
  if (body.mode === 'career') {
    const r = await resolve(admin, `statbotics:team_years/${targetTeam}`,
      `/team_years?team=${targetTeam}&limit=30`, CAREER_CACHE_TTL_MS)
    if (r.found) return json({ stats: r.found.stats, source: sourceOf(r.found), as_of: r.found.as_of, stale: r.found.stale, down: r.down })
    return json({ stats: null, source: r.down ? 'unavailable' : 'none', as_of: null, stale: false, down: r.down })
  }

  const tbaKey = Deno.env.get('TBA_API_KEY') ?? ''
  let down = false

  // 1. The event's own EPA (Pick Board at an event).
  if (eventKey) {
    const ev = await resolve(admin, `statbotics:team_event/${targetTeam}/${eventKey}`,
      `/team_event/${targetTeam}/${eventKey}`, CACHE_TTL_MS)
    down ||= ev.down
    if (ev.found) return json({ stats: ev.found.stats, source: sourceOf(ev.found), as_of: ev.found.as_of, stale: ev.found.stale, down })
  }

  // 2. The season EPA. Asked live even after step 1 failed: Statbotics can
  // fail one team-event (it answers 500 for some) while the season row works;
  // a real outage is caught by the shared back-off, which answers at once.
  const season = await resolve(admin, `statbotics:team_year/${targetTeam}/${year}`,
    `/team_year/${targetTeam}/${year}`, CACHE_TTL_MS)
  down ||= season.down
  if (season.found) {
    return json({
      stats: season.found.stats, source: eventKey ? 'year_fallback' : sourceOf(season.found),
      as_of: season.found.as_of, stale: season.found.stale, down,
    })
  }

  // 3. Our OPR from TBA results: at this event, else the team's latest event.
  if (tbaKey) {
    if (eventKey) {
      const r = await getEventOpr(admin, tbaKey, eventKey)
      if (r?.result.teams[String(targetTeam)]) return oprBody(targetTeam, r, down)
    }
    const s = await teamSeasonOpr(admin, tbaKey, targetTeam, year)
    if (s) return oprBody(targetTeam, s.event, down)
  }

  // 4. Last season's EPA, from the cache.
  const last = await lastSeason(admin, targetTeam, year)
  if (last) return json({ stats: last.stats, source: 'career_fallback', as_of: last.as_of, stale: false, down })

  return json({ stats: null, source: down ? 'unavailable' : 'none', as_of: null, stale: false, down })
}))

function sourceOf(r: Resolved): string {
  return r.stale ? 'cache_stale' : r.fresh ? 'cache' : 'statbotics'
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
