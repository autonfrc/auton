// Admin-only, invoked periodically (no scheduler wired up yet — the maintainer calls
// this manually or via an external cron until that's decided).
// Auth: Authorization: Bearer <SYNC_ADMIN_KEY>
// SYNC_ADMIN_KEY is an independent shared secret (a random value, NOT the
// service_role key). It is only ever compared to the Authorization header; the
// database client below is built from the auto-injected SUPABASE_SERVICE_ROLE_KEY.
// The header is not compared against that injected key because its Deno runtime
// encoding differs from the dashboard/CLI value in this project.
//
// Finds meetings starting in the next 23-25 hours (a 2-hour window so an
// hourly invocation never misses the 24h mark), emails everyone on that
// team with notification_prefs.prefs.email_meeting_reminders === true who
// hasn't already been reminded, then records the meeting in
// meeting_reminders_sent so a later call in the same window doesn't
// double-send.
import { createClient } from '@supabase/supabase-js'
import { APP_ORIGIN } from '../_shared/origins.ts'
import { withCors } from '../_shared/cors.ts'
import { isModuleOff } from '../_shared/access.ts'
import { renderEmail } from '../_shared/emailLayout.ts'
import { meetingReminderMember, meetingReminderParent } from '../_shared/emailTemplates.ts'
import { scheduledCaller } from '../_shared/cronKey.ts'

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

Deno.serve(withCors(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  // SYNC_ADMIN_KEY, or CRON_KEY from pg_cron (migration 201, _shared/cronKey.ts).
  if (!(await scheduledCaller(req, 'send-meeting-reminders'))) {
    return json({ error: 'Unauthorized' }, 401)
  }

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  )

  const resendKey = Deno.env.get('RESEND_API_KEY')
  if (!resendKey) return json({ error: 'RESEND_API_KEY not configured' }, 500)

  const now = Date.now()
  const windowStart = new Date(now + 23 * 60 * 60 * 1000).toISOString()
  const windowEnd = new Date(now + 25 * 60 * 60 * 1000).toISOString()

  const { data: meetings, error: meetingsErr } = await admin
    .from('meetings')
    .select('id, team_number, title, starts_at')
    .eq('kind', 'meeting')
    .gte('starts_at', windowStart)
    .lte('starts_at', windowEnd)

  if (meetingsErr) return json({ error: meetingsErr.message }, 500)
  if (!meetings?.length) return json({ meetings_processed: 0, emails_sent: 0 })

  const { data: alreadySent } = await admin
    .from('meeting_reminders_sent')
    .select('meeting_id')
    .in('meeting_id', meetings.map((m) => m.id))
  const sentIds = new Set((alreadySent ?? []).map((r) => r.meeting_id))

  const pending = meetings.filter((m) => !sentIds.has(m.id))

  let emailsSent = 0
  let parentEmailsSent = 0
  // Per-recipient send failures are still never rethrown — one bad address
  // or a transient Resend error must not abort the loop or block
  // meeting_reminders_sent for everyone else. They used to be visible only
  // via console.error (Edge Function logs), so the function always returned
  // 200 with emails_sent: 0 even when every single send failed — a caller
  // checking HTTP status/exit code alone (e.g. the GitHub Actions step) saw
  // green with nothing actually sent. Collecting them here surfaces that
  // state in the response itself.
  const errors: string[] = []
  const fromAddress = Deno.env.get('REMINDER_EMAIL_FROM') ?? 'Auton <support@autonfrc.com>'
  const origin = APP_ORIGIN

  for (const meeting of pending) {
    const { data: team } = await admin
      .from('teams')
      .select('name, timezone')
      .eq('team_number', meeting.team_number)
      .single()
    const teamName = team?.name ?? `Team ${meeting.team_number}`

    // Date/time labels are shared by the member loop and the parent loop
    // below, so they are computed once per meeting rather than inside the
    // `if (members?.length)` branch — a team with no members can still have
    // parent contacts, and the parent loop must not depend on that branch.
    const startDate = new Date(meeting.starts_at)
    const tz = team?.timezone || 'UTC'
    const dateLabel = startDate.toLocaleDateString('en-US', { timeZone: tz, weekday: 'long', month: 'long', day: 'numeric' })
    const timeLabel = startDate.toLocaleTimeString('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' })

    // Automated notices to students turned off (migration 203): only the
    // team admin and mentors get the reminder.
    const studentsOff = await isModuleOff(admin, meeting.team_number, 'notifications.students')
    const { data: allMembers } = await admin
      .from('team_members')
      .select('user_id, role')
      .eq('team_number', meeting.team_number)
    const members = (allMembers ?? []).filter((m) => !(studentsOff && m.role === 'student'))

    if (members?.length) {
      const { data: prefsRows } = await admin
        .from('notification_prefs')
        .select('user_id, prefs')
        .in('user_id', members.map((m) => m.user_id))

      const optedIn = (prefsRows ?? []).filter((p) => p.prefs?.email_meeting_reminders === true)

      for (const p of optedIn) {
        const { data: userData } = await admin.auth.admin.getUserById(p.user_id)
        const email = userData?.user?.email
        if (!email) continue
        try {
          const res = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              from: fromAddress,
              to: email,
              subject: `Reminder: ${meeting.title} tomorrow at ${timeLabel}`,
              ...renderEmail(meetingReminderMember({ teamName, title: meeting.title, dateLabel, timeLabel, appUrl: APP_ORIGIN })),
            }),
          })
          if (res.ok) {
            emailsSent++
          } else {
            // L5 (2026-11-08): status only; never an address or Resend's body.
            console.error('Resend send failed:', res.status)
            errors.push(`member email (meeting ${meeting.id}): ${res.status}`)
          }
        } catch (e) {
          console.error('Resend send failed:', e instanceof Error ? e.name : 'error')
          errors.push(`member email (meeting ${meeting.id}): network error`)
        }
      }
    }

    // ── Parent/guardian contacts (migration 090) ─────────────────────────
    // A second, independent loop rather than an addition to the one above:
    // parents are not users, have no notification_prefs row and no auth
    // record, and opt in through parent_contacts.notify_meetings instead.
    // Same meeting details, addressed to the guardian and carrying the
    // one-click unsubscribe footer every parent email must have.
    // Parents or parent emails turned off (migrations 198, 202): no parent reminders.
    const parentsOff = await isModuleOff(admin, meeting.team_number, 'parents.emails')
    const { data: parents } = parentsOff ? { data: [] } : await admin
      .from('parent_contacts')
      .select('parent_email, child_name, unsubscribe_token')
      .eq('team_number', meeting.team_number)
      .eq('notify_meetings', true)

    for (const p of parents ?? []) {
      try {
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            from: fromAddress,
            to: p.parent_email,
            subject: `Reminder: ${teamName} meeting tomorrow`,
            ...renderEmail(meetingReminderParent({
              teamName, childName: p.child_name, title: meeting.title, dateLabel, timeLabel,
              unsubscribeUrl: `${origin}/unsubscribe/${p.unsubscribe_token}`,
            })),
          }),
        })
        if (res.ok) {
          parentEmailsSent++
        } else {
          console.error('Resend send failed:', res.status)
          errors.push(`parent email (meeting ${meeting.id}): ${res.status}`)
        }
      } catch (e) {
        console.error('Resend send failed:', e instanceof Error ? e.name : 'error')
        errors.push(`parent email (meeting ${meeting.id}): network error`)
      }
    }

    // Mark sent regardless of per-recipient outcomes above — a partial send
    // (e.g. one bad address) shouldn't cause a re-send storm to everyone
    // else on the next hourly call. This covers the parent loop too: both
    // audiences are reminded once per meeting or not at all.
    await admin.from('meeting_reminders_sent').insert({ meeting_id: meeting.id }).select('meeting_id')
  }

  return json({
    meetings_processed: pending.length,
    emails_sent: emailsSent,
    parent_emails_sent: parentEmailsSent,
    errors,
  })
}))


function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
