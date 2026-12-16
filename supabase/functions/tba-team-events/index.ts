import { createClient } from '@supabase/supabase-js'
import { withCors } from '../_shared/cors.ts'

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const TBA_BASE = 'https://www.thebluealliance.com/api/v3'
// Cache TTL: 1 hour for event lists (they rarely change mid-season)
const CACHE_TTL_MS = 60 * 60 * 1000
// TBA answers 404 for a team number it does not know (a test fixture team, or a team
// newer than TBA's data). That is "no events", not an outage. The empty answer is
// cached under this marker in the etag column, for a shorter time than it would take
// a newly registered team to matter, so a known-missing team does not hit TBA on
// every page load. The marker is never sent to TBA as If-None-Match.
const NOT_FOUND_MARKER = 'auton:tba-not-found'
const NOT_FOUND_TTL_MS = 3 * 60 * 60 * 1000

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
  const teamNumber = Number(body.team_number)
  const year = Number(body.year) || new Date().getFullYear()

  if (!teamNumber) return json({ error: 'team_number is required' }, 400)

  // Caller must be a team member
  const { data: membership } = await admin
    .from('team_members')
    .select('role')
    .eq('team_number', teamNumber)
    .eq('user_id', user.id)
    .in('role', ['team_admin', 'mentor', 'student'])
    .single()

  if (!membership) return json({ error: 'Not a member of this team' }, 403)

  const cacheKey = `tba:team/frc${teamNumber}/events/${year}`

  // Check cache
  const { data: cached } = await admin
    .from('api_cache')
    .select('payload, etag, fetched_at')
    .eq('cache_key', cacheKey)
    .maybeSingle()

  const cachedNotFound = cached?.etag === NOT_FOUND_MARKER
  if (cached) {
    const age = Date.now() - new Date(cached.fetched_at).getTime()
    if (cachedNotFound) {
      if (age < NOT_FOUND_TTL_MS) return json({ events: [], source: 'cache_not_found' })
    } else if (age < CACHE_TTL_MS) {
      return json({ events: cached.payload, source: 'cache' })
    }
  }
  // A real copy of this team's events, usable if TBA cannot be reached now.
  const stale = cached && !cachedNotFound ? cached : null

  // Fetch from TBA
  const tbaKey = Deno.env.get('TBA_API_KEY')
  if (!tbaKey) return json({ error: 'TBA_API_KEY not configured' }, 500)

  const headers: Record<string, string> = {
    'X-TBA-Auth-Key': tbaKey,
    'Accept': 'application/json',
  }
  if (stale?.etag) headers['If-None-Match'] = stale.etag

  // TBA down, rate-limiting (429) or unreachable, and nothing real cached: answer 200
  // with `unavailable: true` so the app can say "temporarily unavailable" instead of
  // either a raw gateway error or a false "no events". Not cached, so the next
  // request tries TBA again.
  const unavailable = (reason: string) => {
    console.error(`tba-team-events: ${cacheKey} unavailable (${reason})`)
    return json({ events: [], unavailable: true, source: 'unavailable' })
  }

  let tbaRes: Response
  try {
    tbaRes = await fetch(
      `${TBA_BASE}/team/frc${teamNumber}/events/${year}`,
      { headers },
    )
  } catch (e) {
    if (stale) return json({ events: stale.payload, source: 'cache_stale' })
    return unavailable(`fetch failed: ${e instanceof Error ? e.message : 'unknown'}`)
  }

  // 304 Not Modified — cached data is still fresh
  if (tbaRes.status === 304 && stale) {
    await admin
      .from('api_cache')
      .update({ fetched_at: new Date().toISOString() })
      .eq('cache_key', cacheKey)
    return json({ events: stale.payload, source: 'cache_304' })
  }

  if (tbaRes.status === 404) {
    // A team that had real events keeps them: one stray 404 must not blank a
    // working team's schedule for hours.
    if (stale) return json({ events: stale.payload, source: 'cache_stale' })
    await admin
      .from('api_cache')
      .upsert({
        cache_key: cacheKey,
        payload: [],
        etag: NOT_FOUND_MARKER,
        fetched_at: new Date().toISOString(),
      }, { onConflict: 'cache_key' })
    return json({ events: [], source: 'tba_not_found' })
  }

  if (!tbaRes.ok) {
    // Return stale cache rather than error if available
    if (stale) return json({ events: stale.payload, source: 'cache_stale' })
    return unavailable(`TBA returned ${tbaRes.status}`)
  }

  const events = await tbaRes.json()
  const newEtag = tbaRes.headers.get('ETag') ?? null

  // Upsert cache
  await admin
    .from('api_cache')
    .upsert({
      cache_key: cacheKey,
      payload: events,
      etag: newEtag,
      fetched_at: new Date().toISOString(),
    }, { onConflict: 'cache_key' })

  return json({ events, source: 'tba' })
}))

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
