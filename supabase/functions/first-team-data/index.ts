import { createClient } from '@supabase/supabase-js'
import { withCors } from '../_shared/cors.ts'

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const FIRST_BASE = 'https://frc-api.firstinspires.org/v3.0'
const CACHE_TTL_MS = 6 * 60 * 60 * 1000  // 6 hours — team data rarely changes

// NOTE: FIRST API uses Basic auth. The header name 'Authorization' and format
// 'Basic base64(username:token)' are per their v3.0 docs. Verify at integration
// time — if FIRST rejects, update the two header lines below (search: FIRST_AUTH).
function firstAuthHeader(username: string, token: string): string {
  return `Basic ${btoa(`${username}:${token}`)}` // FIRST_AUTH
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
  const teamNumber = Number(body.team_number)
  const targetTeam = Number(body.target_team)
  const year = Number(body.year) || new Date().getFullYear()

  if (!teamNumber) return json({ error: 'team_number is required' }, 400)
  if (!targetTeam) return json({ error: 'target_team is required' }, 400)

  const { data: membership } = await admin
    .from('team_members')
    .select('role')
    .eq('team_number', teamNumber)
    .eq('user_id', user.id)
    .in('role', ['team_admin', 'mentor', 'student'])
    .single()

  if (!membership) return json({ error: 'Not a member of this team' }, 403)

  const cacheKey = `first:team/${targetTeam}/${year}`

  const { data: cached } = await admin
    .from('api_cache')
    .select('payload, etag, fetched_at')
    .eq('cache_key', cacheKey)
    .maybeSingle()

  if (cached) {
    const age = Date.now() - new Date(cached.fetched_at).getTime()
    if (age < CACHE_TTL_MS) {
      return json({ team: cached.payload, source: 'cache' })
    }
  }

  const firstUsername = Deno.env.get('FIRST_API_USERNAME')
  const firstToken = Deno.env.get('FIRST_API_TOKEN')
  if (!firstUsername || !firstToken) {
    if (cached) return json({ team: cached.payload, source: 'cache_stale' })
    return json({ team: null, source: 'unconfigured' })
  }

  const reqHeaders: Record<string, string> = {
    'Authorization': firstAuthHeader(firstUsername, firstToken), // FIRST_AUTH
    'Accept': 'application/json',
  }
  if (cached?.etag) reqHeaders['If-None-Match'] = cached.etag

  const firstRes = await fetch(
    `${FIRST_BASE}/${year}/teams?teamNumber=${targetTeam}`,
    { headers: reqHeaders },
  ).catch(() => null)

  if (!firstRes) {
    if (cached) return json({ team: cached.payload, source: 'cache_stale' })
    return json({ team: null, source: 'network_error' })
  }

  if (firstRes.status === 304 && cached) {
    await admin.from('api_cache')
      .update({ fetched_at: new Date().toISOString() })
      .eq('cache_key', cacheKey)
    return json({ team: cached.payload, source: 'cache_304' })
  }

  if (!firstRes.ok) {
    if (cached) return json({ team: cached.payload, source: 'cache_stale' })
    return json({ team: null, source: 'first_error' })
  }

  const data = await firstRes.json()
  const raw = data?.teams?.[0] ?? null
  const newEtag = firstRes.headers.get('ETag') ?? null

  // Explicit field selection — only public-safe fields from the FIRST team object
  const payload = raw ? {
    nameFull:   raw.nameFull   ?? null,
    nameShort:  raw.nameShort  ?? null,
    schoolName: raw.schoolName ?? null,
    city:       raw.city       ?? null,
    stateProv:  raw.stateProv  ?? null,
    country:    raw.countryCode ?? null,
    website:    raw.website    ?? null,
    rookieYear: raw.rookieYear ?? null,
  } : null

  await admin.from('api_cache').upsert({
    cache_key: cacheKey,
    payload,
    etag: newEtag,
    fetched_at: new Date().toISOString(),
  }, { onConflict: 'cache_key' })

  return json({ team: payload, source: 'first' })
}))

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
