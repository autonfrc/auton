import { createClient } from '@supabase/supabase-js'
import { withCors } from '../_shared/cors.ts'

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const TBA_BASE = 'https://www.thebluealliance.com/api/v3'
// Cache TTL: 1 hour. Cache key is season-wide (not per-team) since the full
// event list is identical for every caller — one cache entry serves everyone.
const CACHE_TTL_MS = 60 * 60 * 1000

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

  // Caller must be a member of SOME team — this endpoint is for scouting-event
  // search, not team-specific data, but stays behind the same membership gate
  // as every other tba-* function rather than being open to any authed user.
  const { data: membership } = await admin
    .from('team_members')
    .select('role')
    .eq('team_number', teamNumber)
    .eq('user_id', user.id)
    .in('role', ['team_admin', 'mentor', 'student'])
    .single()

  if (!membership) return json({ error: 'Not a member of this team' }, 403)

  const cacheKey = `tba:events/${year}/simple`

  const { data: cached } = await admin
    .from('api_cache')
    .select('payload, etag, fetched_at')
    .eq('cache_key', cacheKey)
    .maybeSingle()

  if (cached) {
    const age = Date.now() - new Date(cached.fetched_at).getTime()
    if (age < CACHE_TTL_MS) {
      return json({ events: cached.payload, source: 'cache' })
    }
  }

  const tbaKey = Deno.env.get('TBA_API_KEY')
  if (!tbaKey) return json({ error: 'TBA_API_KEY not configured' }, 500)

  const headers: Record<string, string> = {
    'X-TBA-Auth-Key': tbaKey,
    'Accept': 'application/json',
  }
  if (cached?.etag) headers['If-None-Match'] = cached.etag

  const tbaRes = await fetch(`${TBA_BASE}/events/${year}/simple`, { headers })

  if (tbaRes.status === 304 && cached) {
    await admin
      .from('api_cache')
      .update({ fetched_at: new Date().toISOString() })
      .eq('cache_key', cacheKey)
    return json({ events: cached.payload, source: 'cache_304' })
  }

  if (!tbaRes.ok) {
    if (cached) return json({ events: cached.payload, source: 'cache_stale' })
    return json({ error: `TBA returned ${tbaRes.status}` }, 502)
  }

  const events = await tbaRes.json()
  const newEtag = tbaRes.headers.get('ETag') ?? null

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
