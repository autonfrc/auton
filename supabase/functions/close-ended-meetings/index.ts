// Admin-only, invoked periodically by the same hourly cron as
// send-meeting-reminders (.github/workflows/meeting-reminders.yml).
// Auth: Authorization: Bearer <SYNC_ADMIN_KEY>
// SYNC_ADMIN_KEY is an independent shared secret (a random value, NOT the
// service_role key). It is only ever compared to the Authorization header; the
// database client below is built from the auto-injected SUPABASE_SERVICE_ROLE_KEY.
// The header is not compared against that injected key because its Deno runtime
// encoding differs from the dashboard/CLI value in this project.
//
// Closes every open meeting at its scheduled end, or 6 hours after it started
// when it has no end time (close_due_meetings(), migration 191; owner,
// 2026-12-10). closed_at is set to that time, not now(), so a late run still
// records the right clock-out. Closing fires the meeting_auto_close trigger,
// which clocks out anyone still signed in at that time and writes one
// meeting_close audit row per meeting (counts only).
//
// It also ends every kiosk that can no longer be used (its window passed, its
// meeting ended, or its team is read-only), so each one gets its kiosk_stop
// audit row (expire_kiosk_sessions(), migration 160). The kiosk stops working at
// the end of its window either way; this only records it.
import { createClient } from '@supabase/supabase-js'
import { withCors } from '../_shared/cors.ts'
import { scheduledCaller } from '../_shared/cronKey.ts'

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

Deno.serve(withCors(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  // SYNC_ADMIN_KEY, or CRON_KEY from pg_cron (migration 201, _shared/cronKey.ts).
  if (!(await scheduledCaller(req, 'close-ended-meetings'))) {
    return json({ error: 'Unauthorized' }, 401)
  }

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  )

  // Meetings first, so a kiosk whose meeting closes in this run ends in it too.
  const { data: closedCount, error: closeErr } = await admin.rpc('close_due_meetings')
  if (closeErr) {
    console.error('close_due_meetings failed:', closeErr.message)
    return json({ error: 'close_due_meetings failed' }, 500)
  }
  const closed = (closedCount as number | null) ?? 0

  const { data: kiosksEnded, error: kioskErr } = await admin.rpc('expire_kiosk_sessions')
  if (kioskErr) {
    console.error('expire_kiosk_sessions failed:', kioskErr.message)
    return json({ meetings_closed: closed, error: kioskErr.message }, 500)
  }
  return json({ meetings_closed: closed, kiosks_ended: kiosksEnded ?? 0 })
}))

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
