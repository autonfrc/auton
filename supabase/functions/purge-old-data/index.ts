// Admin-only, invoked monthly by .github/workflows/purge-old-data.yml.
// Auth: Authorization: Bearer <SYNC_ADMIN_KEY>
// SYNC_ADMIN_KEY is an independent shared secret (a random value, NOT the
// service_role key). It is only ever compared to the Authorization header; the
// database client below is built from the auto-injected SUPABASE_SERVICE_ROLE_KEY.
// The header is not compared against that injected key because its Deno runtime
// encoding differs from the dashboard/CLI value in this project.
//
// Deletes invite_link_attempts rows older than 90 days. Those rows hold an IP
// address per wrong team-number guess, which is a persistent identifier under
// the COPPA 2025 amendments. They exist only to bound brute force on a live
// link (6 strikes destroys it) and a link expires after 7 days, so nothing
// older than that has operational value; 90 days leaves an abuse-tracing
// window and then drops the identifier. See compliance matrix row 2.
//
// This restores the purge that used to live inside upgrade-age-bands, which
// was deleted with the age_band removal (migration 123).
//
// Idempotent: a re-run in the same month simply matches nothing new.
// .select('id') rather than a count: the client returns null for count when
// it cannot parse Content-Range, which would read as zero purged.
import { createClient } from '@supabase/supabase-js'
import { withCors } from '../_shared/cors.ts'
import { scheduledCaller } from '../_shared/cronKey.ts'

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

Deno.serve(withCors(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  // SYNC_ADMIN_KEY, or CRON_KEY from pg_cron (migration 201, _shared/cronKey.ts).
  if (!(await scheduledCaller(req, 'purge-old-data'))) {
    return json({ error: 'Unauthorized' }, 401)
  }

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  )

  const purgeBefore = new Date(Date.now() - 90 * 86_400_000).toISOString()
  const { data, error } = await admin
    .from('invite_link_attempts')
    .delete()
    .lt('attempted_at', purgeBefore)
    .select('id')

  if (error) {
    console.error('invite_link_attempts purge failed:', error.message)
    return json({ error: 'Purge failed' }, 500)
  }

  return json({ purged_invite_link_attempts: data?.length ?? 0, purged_before: purgeBefore })
}))

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
