// flag-blocked-text — the app blocked a harassment attempt before saving it
// (lib/contentGuard.ts guardContent), so nothing reached the database trigger
// that would otherwise raise the safety flag. The app sends the text here and
// this function raises the flag (CTO feedback Phase 5, migration 153).
//
// Auth pattern: user-facing (verify_jwt: true).
// POST { text, path }  path: the screen it was typed on, for "open in context".
//
// Detection happens HERE, on the server, with the shared detector: a flag is
// raised only when the text really is harassment, and always as the caller,
// on the caller's own team (one team per account). A caller can therefore only
// ever flag their own words. At most 10 flags per user per hour.
// A hand-made request that skips the app still reaches the database trigger,
// which drops the write and raises the flag there.
import { createClient } from '@supabase/supabase-js'
import { detectSafety } from '../_shared/contentFilter.ts'
import { inBackground, raiseFlag, sendFlagAlerts } from '../_shared/safety.ts'
import { withCors } from '../_shared/cors.ts'

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const HOURLY_LIMIT = 10

Deno.serve(withCors(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const authHeader = req.headers.get('Authorization')
  if (!authHeader) return json({ error: 'No authorization header' }, 401)

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  )
  const { data: { user }, error: authError } = await admin.auth.getUser(authHeader.replace('Bearer ', ''))
  if (authError || !user) return json({ error: 'Invalid token' }, 401)

  const body = await req.json().catch(() => null)
  const text: unknown = body?.text
  const path: unknown = body?.path
  if (typeof text !== 'string' || !text.trim() || text.length > 10_000) return json({ error: 'text is required' }, 400)

  const hit = detectSafety(text)
  if (hit?.category !== 'harassment') return json({ error: 'Nothing to flag.' }, 400)

  const { data: member } = await admin.from('team_members').select('team_number')
    .eq('user_id', user.id).in('role', ['team_admin', 'mentor', 'student']).maybeSingle()
  if (!member) return json({ flagged: false })

  const since = new Date(Date.now() - 3600_000).toISOString()
  const { count } = await admin.from('safety_flags').select('id', { count: 'exact', head: true })
    .eq('user_id', user.id).gte('created_at', since)
  if ((count ?? 0) >= HOURLY_LIMIT) return json({ flagged: false })

  const safePath = typeof path === 'string' && /^\/[A-Za-z0-9/_\-[\]?=&.%]{0,200}$/.test(path) ? path : null
  try {
    const flagId = await raiseFlag(admin, {
      team: member.team_number, user: user.id, category: 'harassment', phrase: hit.phrase, text,
      context: safePath ? { path: safePath } : {}, blocked: true,
    })
    if (flagId) await inBackground(sendFlagAlerts(admin, [flagId]))
    return json({ flagged: !!flagId })
  } catch (e) {
    console.error('flag-blocked-text failed:', e instanceof Error ? e.message : String(e))
    return json({ error: 'Could not record the flag.' }, 500)
  }
}))

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
