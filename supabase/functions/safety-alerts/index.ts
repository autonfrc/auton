// Admin-only. Auth: Authorization: Bearer <SYNC_ADMIN_KEY> (every mode), or
// Bearer <DB_TRIGGER_KEY> from the database trigger for { mode: 'alerts', flag_ids }
// only (migration 178, _shared/triggerKey.ts). The same pattern as
// check-overdue-tasks (header comparison only; the database client is built
// from the auto-injected SUPABASE_SERVICE_ROLE_KEY).
//
// Safety flags (CTO feedback Phase 5, migration 153).
// POST { mode: 'alerts', flag_ids?: [...] }
//                          sent by the database the moment a self-harm flag is
//                          raised (migration 154, pg_net, with flag_ids), and
//                          hourly (meeting-reminders.yml): email every flag not
//                          emailed yet. Flags raised by submit-message,
//                          submit-content, send-parent-email and
//                          flag-blocked-text are emailed at once; this catches
//                          the ones raised by the database trigger on a direct
//                          write (a task title, a meeting note...) and retries
//                          any email that failed.
// POST { mode: 'daily' }   daily (daily-lifecycle.yml): the above, plus one
//                          reminder a day to each safety contact while the team
//                          has any open flag, plus deleting flags marked false
//                          alarm more than 7 days ago (purge_false_alarm_flags).
// Every email is content-free (see _shared/safety.ts). Answers 500 when
// anything failed, after doing everything it could, so the run turns red.
import { createClient } from '@supabase/supabase-js'
import { sendDailyReminders, sendFlagAlerts } from '../_shared/safety.ts'
import { withCors } from '../_shared/cors.ts'
import { adminCaller, triggerCallAllowed } from '../_shared/triggerKey.ts'
import { scheduledCaller } from '../_shared/cronKey.ts'

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

Deno.serve(withCors(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  // SYNC_ADMIN_KEY: every mode. DB_TRIGGER_KEY (the database trigger, migration
  // 178): only { mode: 'alerts', flag_ids: [...] } (_shared/triggerKey.ts).
  // CRON_KEY (pg_cron, migration 201): the scheduled modes only (_shared/cronKey.ts).
  const caller = adminCaller(req.headers.get('Authorization'), Deno.env.get('SYNC_ADMIN_KEY'), Deno.env.get('DB_TRIGGER_KEY'))
    ?? (await scheduledCaller(req, 'safety-alerts'))
  if (!caller) return json({ error: 'Unauthorized' }, 401)
  const body = await req.json().catch(() => ({}))
  if (caller === 'trigger' && !triggerCallAllowed('safety-alerts', body)) {
    return json({ error: 'Unauthorized' }, 401)
  }

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  )
  const mode = body?.mode === 'daily' ? 'daily' : 'alerts'
  const errors: string[] = []

  // flag_ids: from the database trigger (migration 154). Only well-formed ids;
  // anything else means "every flag not emailed yet".
  const flagIds = Array.isArray(body?.flag_ids)
    ? (body.flag_ids as unknown[]).filter((x): x is string => typeof x === 'string' && /^[0-9a-f-]{36}$/.test(x)).slice(0, 50)
    : undefined
  const alerts = await sendFlagAlerts(admin, flagIds?.length ? flagIds : undefined)
  errors.push(...alerts.errors)
  const out: Record<string, unknown> = { mode, alert_teams: alerts.teams, alert_emails: alerts.emails }

  if (mode === 'daily') {
    const reminders = await sendDailyReminders(admin)
    errors.push(...reminders.errors)
    out.reminder_teams = reminders.teams
    out.reminder_emails = reminders.emails
    const { data: purged, error } = await admin.rpc('purge_false_alarm_flags')
    if (error) errors.push(`purge_false_alarm_flags failed: ${error.message}`)
    out.false_alarms_deleted = Number(purged ?? 0)
  }

  return json({ ...out, errors }, errors.length ? 500 : 200)
}))

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
