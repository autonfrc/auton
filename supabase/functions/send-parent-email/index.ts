// send-parent-email — a holder of message_parents sends a one-off email to
// parent/guardian contacts on their own team.
//
// Auth pattern: user-facing (deploy WITHOUT --no-verify-jwt, so the gateway
// validates the JWT; identity then comes from admin.auth.getUser).
// Caller: must hold message_parents on team_number (migration 148). The team
// admin can grant it to a student.
//
// Addresses are ADULTS-ONLY (parent_contacts RLS is is_team_adult, owner's
// decision 2026-10-14). Sending is not: a student with message_parents can
// email parents without ever seeing an address. So the recipients are chosen
// in one of three ways, and the response is counts only, never an address,
// a child's name or a contact id:
//   { all: true }                  every parent contact on the team
//   { student_user_ids: [...] }    the contacts linked to those students
//   { recipient_ids: [...] }       specific contact ids: ADULTS ONLY, because
//                                  only an adult can list contacts to get ids
// Every address is looked up server-side and re-scoped to the caller's own
// team, so a tampered request cannot mail an arbitrary address or another
// team's parents.
//
// The text goes through the shared keyword filter first: it goes out under
// the team's name to people who are not Auton users.
//
// Resend usage is a plain fetch, identical to send-meeting-reminders — no SDK.
import { createClient } from '@supabase/supabase-js'
import { can, getMembership, isAdult, isModuleOff, isTeamReadOnly, MODULE_OFF_MESSAGE, READ_ONLY_MESSAGE } from '../_shared/access.ts'
import { APP_ORIGIN } from '../_shared/origins.ts'
import { checkAll, detectSafety } from '../_shared/contentFilter.ts'
import { inBackground, raiseFlag, sendFlagAlerts } from '../_shared/safety.ts'
import { withCors } from '../_shared/cors.ts'
import { overBudget, overBudgetMessage, parentEmailAllowance, recordParentEmails } from '../_shared/parentEmailQuota.ts'
import { renderEmail } from '../_shared/emailLayout.ts'
import { parentMessage } from '../_shared/emailTemplates.ts'

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

// Bounds a single request. A team with more parents than this must send in
// batches; the point is that one call can never fan out unboundedly.
const MAX_RECIPIENTS = 200
const MAX_SUBJECT = 200
const MAX_BODY = 10_000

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

  const body = await req.json().catch(() => null)
  const teamNumber: unknown = body?.team_number
  const all = body?.all === true
  const recipientIds: unknown = body?.recipient_ids
  const studentIds: unknown = body?.student_user_ids
  const subject: unknown = body?.subject
  const message: unknown = body?.body
  // check: true asks "how many parents would this reach, and is that within
  // today's limit?" without sending, flagging or recording anything. The app
  // asks first so a sender sees the limit before pressing Send. A check
  // carries no subject or body.
  const checkOnly = body?.check === true

  if (typeof teamNumber !== 'number' || !teamNumber)
    return json({ error: 'team_number is required' }, 400)
  const modes = [all, recipientIds !== undefined, studentIds !== undefined].filter(Boolean).length
  if (modes !== 1)
    return json({ error: 'Choose the recipients: all, student_user_ids or recipient_ids' }, 400)
  for (const list of [recipientIds, studentIds]) {
    if (list === undefined) continue
    if (!Array.isArray(list) || list.length === 0)
      return json({ error: 'Choose at least one recipient' }, 400)
    if (list.length > MAX_RECIPIENTS)
      return json({ error: `At most ${MAX_RECIPIENTS} recipients per send` }, 400)
    if (!list.every((id) => typeof id === 'string'))
      return json({ error: 'Recipient ids must be strings' }, 400)
  }
  if (!checkOnly) {
    if (typeof subject !== 'string' || subject.trim() === '')
      return json({ error: 'subject is required' }, 400)
    if (subject.length > MAX_SUBJECT)
      return json({ error: 'subject is too long' }, 400)
    if (typeof message !== 'string' || message.trim() === '')
      return json({ error: 'body is required' }, 400)
    if (message.length > MAX_BODY)
      return json({ error: 'body is too long' }, 400)
  }

  // ── 1. Caller must hold message_parents on this team ─────────────────────
  const membership = await getMembership(admin, teamNumber, user.id)
  if (!can(membership, 'message_parents'))
    return json({ error: 'You do not have permission to email parents.' }, 403)
  if (await isTeamReadOnly(admin, teamNumber)) return json({ error: READ_ONLY_MESSAGE, code: 'team_read_only' }, 403)
  if (await isModuleOff(admin, teamNumber, 'parents.emails')) return json({ error: MODULE_OFF_MESSAGE, code: 'module_off' }, 403)
  if (recipientIds !== undefined && !isAdult(membership))
    return json({ error: 'Choose all parents, or the parents of particular students.' }, 403)

  // CTO feedback Phase 5: harassment is not sent and raises a safety flag;
  // self-harm wording is sent (as with any other message) and raises a flag,
  // and the answer carries support: true for the sender's support card.
  // A check sends nothing, so it is neither filtered nor flagged.
  // (Outside a check, subject and body were validated as strings above.)
  const filtered = checkOnly
    ? { blocked: false } as ReturnType<typeof checkAll>
    : checkAll([subject as string, message as string])
  const hit = checkOnly ? null : detectSafety(`${subject ?? ''}\n${message ?? ''}`)
  if (hit) {
    try {
      const flagId = await raiseFlag(admin, {
        team: teamNumber, user: user.id, category: hit.category, phrase: hit.phrase,
        text: `${subject ?? ''}\n${message ?? ''}`, sourceTable: 'parent_email',
        context: { path: '/parents' }, blocked: hit.category === 'harassment',
      })
      if (flagId) await inBackground(sendFlagAlerts(admin, [flagId]))
    } catch (e) {
      console.error('send-parent-email: flag failed:', e instanceof Error ? e.message : String(e))
    }
  }
  if (filtered.blocked)
    return json({ error: filtered.reason ?? 'That message is not allowed.', category: filtered.category }, 400)

  // ── 2. Resolve recipients server-side, scoped to that team ───────────────
  // Explicit column list, and the team filter is applied here rather than
  // trusted from the request — an id belonging to another team simply drops
  // out of the result instead of being mailed.
  let query = admin
    .from('parent_contacts')
    .select('id, parent_email, unsubscribe_token')
    .eq('team_number', teamNumber)
  if (recipientIds !== undefined) query = query.in('id', recipientIds as string[])
  if (studentIds !== undefined) query = query.in('student_user_id', studentIds as string[])
  const { data: contacts, error: contactsErr } = await query.limit(MAX_RECIPIENTS + 1)

  if (contactsErr) return json({ error: 'Could not send the email. Try again.' }, 500)
  if (contacts && contacts.length > MAX_RECIPIENTS)
    return json({ error: `At most ${MAX_RECIPIENTS} recipients per send` }, 400)

  // M1 (2026-11-08): daily budget per team and for all teams, and a cooldown per
  // sender. The caps come from function secrets (see _shared/parentEmailQuota.ts).
  const allowance = await parentEmailAllowance(admin, teamNumber, user.id)
  if (checkOnly) {
    const recipients = contacts?.length ?? 0
    if (!allowance.ok) {
      return json({ check: true, recipients, ok: false, code: allowance.code, message: allowance.error })
    }
    const fits = recipients <= allowance.remaining
    return json({
      check: true, recipients, ok: fits, remaining: allowance.remaining, team_limit: allowance.teamLimit,
      ...(fits ? {} : { code: 'parent_email_daily_limit',
                        message: overBudgetMessage(recipients, allowance.remaining, allowance.teamLimit) }),
    })
  }
  // A real send from here on: the subject and body were validated above.
  if (typeof subject !== 'string' || typeof message !== 'string')
    return json({ error: 'subject and body are required' }, 400)
  if (!contacts?.length) return json({ sent: 0, failed: 0, support: hit?.category === 'self_harm' })
  if (!allowance.ok) return json({ error: allowance.error, code: allowance.code }, allowance.status)
  if (contacts.length > allowance.remaining) {
    const over = overBudget(allowance.remaining, contacts.length, allowance.teamLimit)
    return json({ error: over.error, code: over.code }, over.status)
  }

  const { data: sender } = await admin.from('profiles').select('display_name').eq('id', user.id).maybeSingle()

  const { data: team } = await admin
    .from('teams')
    .select('name')
    .eq('team_number', teamNumber)
    .single()
  const teamName = team?.name ?? `Team ${teamNumber}`

  // ── 3. Send ──────────────────────────────────────────────────────────────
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
          subject: subject.trim(),
          ...renderEmail(parentMessage({
            teamName, subject: subject.trim(), message: message.trim(),
            senderName: sender?.display_name ?? 'a member',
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

  await recordParentEmails(admin, teamNumber, user.id, 'parent_email', sent, failed)
  return json({ sent, failed, support: hit?.category === 'self_harm' })
}))


function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
