// send-announcement-emails — emails a freshly-posted announcement to the
// team's parent/guardian contacts who opted into announcement notifications.
//
// Auth pattern: user-facing (deploy WITHOUT --no-verify-jwt).
// Caller: must be the announcement's own author, AND hold message_parents on
// its team (migration 148). Anyone with manage_schedule may post announcements;
// only message_parents holders' posts are emailed to parents. The response is
// counts only: a student with message_parents never sees an address.
//
// WHY A FUNCTION AND NOT A TRIGGER: announcements are inserted directly by
// the client (lib/useAnnouncements.ts), so there is no server-side send path
// to hook. A Postgres trigger cannot help either — this project has no pg_net
// installed (checked against the remote: pg_stat_statements, pgcrypto,
// plpgsql, supabase_vault, uuid-ossp), so no trigger can make an HTTP call to
// Resend. The client therefore invokes this with the announcement's ID only.
//
// The ID, not the text. The body that reaches parents is re-read from the row
// server-side, so a tampered request cannot mail arbitrary content to a
// team's parents under the team's name.
//
// Best-effort by design: the announcement is already committed by the time
// this runs and cannot be rolled back, so the caller fires and forgets and
// nothing is surfaced to the author. Failures are visible in function logs.
import { createClient } from '@supabase/supabase-js'
import { can, getMembership, isModuleOff, isTeamReadOnly, READ_ONLY_MESSAGE } from '../_shared/access.ts'
import { APP_ORIGIN } from '../_shared/origins.ts'
import { withCors } from '../_shared/cors.ts'
import { overBudget, parentEmailAllowance, recordParentEmails } from '../_shared/parentEmailQuota.ts'
import { renderEmail } from '../_shared/emailLayout.ts'
import { announcementParent } from '../_shared/emailTemplates.ts'

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

// Replay bound. There is no announcement_emails_sent table (that would be a
// migration for a case the insert itself already dedupes: one invoke per
// successful post). This window instead makes the endpoint useless for
// re-mailing an older announcement over and over — the worst an authenticated
// sender can do is re-send their own post for a few minutes after making it.
const MAX_AGE_MS = 10 * 60 * 1000

// message_parents only (the team admin always has it; mentors by default; a
// student only if the team admin turns it on). parent_contacts holds addresses
// of people who are not Auton users and never accepted its terms; the basis for
// emailing them is consent collected off-platform by the team's adults
// (CLAUDE.md non-negotiable #2). The addresses themselves stay adults-only.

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

  const resendKey = Deno.env.get('RESEND_API_KEY')
  if (!resendKey) return json({ error: 'RESEND_API_KEY not configured' }, 500)

  const reqBody = await req.json().catch(() => null)
  const announcementId: unknown = reqBody?.announcement_id
  if (typeof announcementId !== 'string' || !announcementId)
    return json({ error: 'announcement_id is required' }, 400)

  // ── 1. Read the announcement server-side ─────────────────────────────────
  const { data: ann } = await admin
    .from('announcements')
    .select('id, team_number, author_id, body, created_at')
    .eq('id', announcementId)
    .maybeSingle()

  if (!ann) return json({ error: 'Announcement not found' }, 404)
  if (ann.author_id !== user.id)
    return json({ error: 'Only the author can send this announcement' }, 403)
  if (Date.now() - new Date(ann.created_at).getTime() > MAX_AGE_MS)
    return json({ error: 'Announcement is too old to notify on' }, 400)

  // ── 2. Caller must still hold message_parents on that team ───────────────
  if (!can(await getMembership(admin, ann.team_number, user.id), 'message_parents'))
    return json({ error: 'Not permitted for this team' }, 403)
  if (await isTeamReadOnly(admin, ann.team_number)) return json({ error: READ_ONLY_MESSAGE, code: 'team_read_only' }, 403)
  // Parents, parent emails or announcement emails turned off (migrations 198,
  // 202): nothing goes to parents.
  if (await isModuleOff(admin, ann.team_number, 'parents.emails', 'chat.announcement_emails')) return json({ sent: 0, failed: 0 })

  // ── 3. Opted-in parents ──────────────────────────────────────────────────
  const { data: contacts } = await admin
    .from('parent_contacts')
    .select('parent_email, child_name, unsubscribe_token')
    .eq('team_number', ann.team_number)
    .eq('notify_announcements', true)

  if (!contacts?.length) return json({ sent: 0, failed: 0 })

  // M1 (2026-11-08): parent emails share one daily budget (team and all teams).
  const allowance = await parentEmailAllowance(admin, ann.team_number, null)
  if (!allowance.ok) return json({ error: allowance.error, code: allowance.code }, allowance.status)
  if (contacts.length > allowance.remaining) {
    const over = overBudget(allowance.remaining, contacts.length, allowance.teamLimit)
    return json({ error: over.error, code: over.code }, over.status)
  }

  const { data: team } = await admin
    .from('teams')
    .select('name')
    .eq('team_number', ann.team_number)
    .single()
  const teamName = team?.name ?? `Team ${ann.team_number}`

  const fromAddress = Deno.env.get('REMINDER_EMAIL_FROM') ?? 'Auton <support@autonfrc.com>'
  const origin = APP_ORIGIN

  let sent = 0
  let failed = 0

  for (const c of contacts) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${resendKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: fromAddress,
          to: c.parent_email,
          subject: `Announcement from ${teamName}`,
          ...renderEmail(announcementParent({
            teamName, childName: c.child_name, body: ann.body,
            unsubscribeUrl: `${origin}/unsubscribe/${c.unsubscribe_token}`,
          })),
        }),
      })
      if (res.ok) {
        sent++
      } else {
        console.error('Resend send failed:', res.status)
        failed++
      }
    } catch (e) {
      console.error('Resend send failed:', e instanceof Error ? e.name : 'error')
      failed++
    }
  }

  await recordParentEmails(admin, ann.team_number, user.id, 'announcement', sent, failed)
  return json({ sent, failed })
}))


function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
