import { createClient } from '@supabase/supabase-js'
import { withCors } from '../_shared/cors.ts'
import { isModuleOff, MODULE_OFF_MESSAGE } from '../_shared/access.ts'

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const NEXUS_BASE = 'https://frc.nexus/api/v1'
const CACHE_TTL_MS = 60 * 1000  // 60 seconds — live queue changes every few minutes

// NOTE: Nexus API key header. Verify the exact header name against Nexus API docs
// at integration time — if Nexus rejects, update the line tagged NEXUS_KEY_HEADER.
const NEXUS_KEY_HEADER = 'Nexus-Api-Key' // NEXUS_KEY_HEADER — change if Nexus uses a different name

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
  const eventKey: string | undefined = body.event_key

  if (!teamNumber) return json({ error: 'team_number is required' }, 400)
  if (!eventKey) return json({ error: 'event_key is required' }, 400)

  const { data: membership } = await admin
    .from('team_members')
    .select('role')
    .eq('team_number', teamNumber)
    .eq('user_id', user.id)
    .in('role', ['team_admin', 'mentor', 'student'])
    .single()

  if (!membership) return json({ error: 'Not a member of this team' }, 403)
  // Feature controls (202): the live queue is Match Day's.
  if (await isModuleOff(admin, teamNumber, 'scouting.match_day')) return json({ error: MODULE_OFF_MESSAGE, code: 'module_off' }, 403)

  const cacheKey = `nexus:event/${eventKey}/queue`

  const { data: cached } = await admin
    .from('api_cache')
    .select('payload, fetched_at')
    .eq('cache_key', cacheKey)
    .maybeSingle()

  if (cached) {
    const age = Date.now() - new Date(cached.fetched_at).getTime()
    if (age < CACHE_TTL_MS) {
      return json({ queue: cached.payload, source: 'cache' })
    }
  }

  const nexusKey = Deno.env.get('NEXUS_API_KEY')
  if (!nexusKey) {
    // Return empty queue (non-fatal) rather than error — Nexus is optional enrichment
    return json({ queue: [], source: 'unconfigured' })
  }

  // Nexus uses TBA event key format but uppercased: '2026cabl' → '2026CABL'
  const nexusEventKey = eventKey.toUpperCase()

  const nexusRes = await fetch(
    `${NEXUS_BASE}/event/${nexusEventKey}/queue`,
    { headers: { [NEXUS_KEY_HEADER]: nexusKey, 'Accept': 'application/json' } },
  ).catch(() => null)

  if (!nexusRes || !nexusRes.ok) {
    // Non-fatal — return stale cache or empty queue
    if (cached) return json({ queue: cached.payload, source: 'cache_stale' })
    return json({ queue: [], source: 'unavailable' })
  }

  const data = await nexusRes.json()

  // Normalize: extract array of team keys currently in queue
  // Nexus returns an object with queue entries; extract team identifiers as frcNNNN strings.
  // Shape may vary — guard defensively.
  const rawQueue: unknown[] = Array.isArray(data) ? data
    : Array.isArray(data?.queue) ? data.queue
    : Array.isArray(data?.teams) ? data.teams
    : []

  const queue: string[] = rawQueue
    .map((entry: unknown) => {
      if (typeof entry === 'string') return entry
      if (typeof entry === 'object' && entry !== null) {
        const e = entry as Record<string, unknown>
        const num = e.teamNumber ?? e.team_number ?? e.number
        if (typeof num === 'number') return `frc${num}`
        if (typeof e.teamKey === 'string') return e.teamKey
        if (typeof e.team_key === 'string') return e.team_key
      }
      return null
    })
    .filter((k): k is string => k !== null)

  await admin.from('api_cache').upsert({
    cache_key: cacheKey,
    payload: queue,
    etag: null,  // Nexus does not support ETag
    fetched_at: new Date().toISOString(),
  }, { onConflict: 'cache_key' })

  return json({ queue, source: 'nexus' })
}))

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
