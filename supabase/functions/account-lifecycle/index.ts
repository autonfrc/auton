// Admin-only, invoked daily by .github/workflows/daily-lifecycle.yml.
// Auth: Authorization: Bearer <SYNC_ADMIN_KEY> (every mode), or Bearer
// <DB_TRIGGER_KEY> from the database trigger for { mode: 'claim_new', user_id }
// only (migration 178, _shared/triggerKey.ts). The same pattern as
// check-overdue-tasks. SYNC_ADMIN_KEY is an independent shared secret (NOT the
// service_role key) that is only compared to the header; the database client
// is built from the auto-injected SUPABASE_SERVICE_ROLE_KEY.
//
// Accounts on no team (CTO feedback Phase 4, migration 151). An account is a
// login; everything else belongs to a team. When someone is on no team (removed,
// left, their team's data wiped, their claim declined) a trigger schedules the
// account's deletion 30 days later; joining a team cancels it. This run:
//   1. emails the day-0 notice and the 7-days-before reminder (at most
//      MAX_LIFECYCLE_EMAILS_PER_RUN a day: Resend Free's 100/day is shared with
//      auth emails), moving the date when an email goes out late
//   2. deletes accounts whose date has passed, once both emails went out
//      (_shared/accountDeletion.ts: content stays with the team as "Former member")
//   3. skips anyone with a pending team claim (they are waiting for review),
//      and drops schedules that no longer apply (back on a team; support account)
//   4. retries Storage removals left over from a team wipe, and deletes
//      stored team exports past their expiry
//   5. deletes uploads nothing points at, 24 hours after upload
//      (unattached_uploads(), migration 152): a photo or file that was never
//      attached to a post, a file row, or a pit/robot page
//   6. removes IP addresses from audit rows older than 90 days
//      (redact_old_audit_ips(), migration 152; owner's decision 2026-10-20)
//   7. emails the support inbox a fresh review link for every pending team
//      claim whose link expired before support acted (at most
//      MAX_CLAIM_RESENDS_PER_RUN a run; _shared/claimReview.ts, 2026-10-26)
//   8. emails the support inbox the first review of every pending claim made
//      at sign-up whose claimer has confirmed their email (migration 160)
//
// Body {"mode":"claim_reviews"} runs step 7 only (support, tests).
// Body {"mode":"claim_new"} runs step 8 only: the database sends it when a
// claimer confirms their email (with "user_id"), and the hourly workflow sends
// it without one to catch anything missed. The daily workflow sends no body and
// gets every step.
//
// Answers 500 when anything failed, after doing everything it could, so
// `curl --fail` turns the workflow run red.
import { createClient } from '@supabase/supabase-js'
import { deleteAccount } from '../_shared/accountDeletion.ts'
import { longDate, sendEmail } from '../_shared/email.ts'
import { APP_ORIGIN } from '../_shared/origins.ts'
import { accountStep, deleteAfterOnSend, MAX_LIFECYCLE_EMAILS_PER_RUN, type ScheduleRow } from '../_shared/lifecycleRules.ts'
import { deleteExpiredExports } from '../_shared/teamExport.ts'
import { drainStorageDeletions } from '../_shared/teamWipe.ts'
import { expireUnconfirmedClaims, resendExpiredClaimReviews, sendNewClaimReviews } from '../_shared/claimReview.ts'
import { deleteUnconfirmedSignups } from '../_shared/unconfirmedSignups.ts'
import { withCors } from '../_shared/cors.ts'
import { adminCaller, triggerCallAllowed } from '../_shared/triggerKey.ts'
import { scheduledCaller } from '../_shared/cronKey.ts'
import { reportScheduledFailures } from '../_shared/scheduledCalls.ts'
import { accountDeletion } from '../_shared/emailTemplates.ts'
import type { EmailSpec } from '../_shared/emailLayout.ts'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const WHY: Record<string, string> = {
  removed: 'You were removed from your team.',
  left: 'You left your team.',
  team_wiped: "Your team's data was deleted from AUTON.",
  claim_declined: 'Your request to set up a team was not approved.',
}

Deno.serve(withCors(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  // SYNC_ADMIN_KEY: every mode. DB_TRIGGER_KEY (the database trigger, migration
  // 178): only { mode: 'claim_new', user_id } (_shared/triggerKey.ts).
  // CRON_KEY (pg_cron, migration 201): the scheduled modes only (_shared/cronKey.ts).
  const caller = adminCaller(req.headers.get('Authorization'), Deno.env.get('SYNC_ADMIN_KEY'), Deno.env.get('DB_TRIGGER_KEY'))
    ?? (await scheduledCaller(req, 'account-lifecycle'))
  if (!caller) return json({ error: 'Unauthorized' }, 401)
  const body = await req.json().catch(() => ({})) ?? {}
  if (caller === 'trigger' && !triggerCallAllowed('account-lifecycle', body)) {
    return json({ error: 'Unauthorized' }, 401)
  }

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  )
  const now = new Date()
  const errors: string[] = []

  // Step 8 first: a claim waiting for its first review email is the most
  // time-sensitive thing here.
  const claimNew = { claim_reviews_sent: 0, claim_reviews_waiting: 0, claim_reviews_new_deferred: 0 }
  if (body?.mode === 'claim_new' || !body?.mode) {
    const userId = typeof body?.user_id === 'string' && UUID_RE.test(body.user_id) ? body.user_id : null
    if (body?.mode === 'claim_new' && body?.user_id !== undefined && !userId) {
      return json({ error: 'user_id must be a UUID' }, 400)
    }
    try {
      const r = await sendNewClaimReviews(admin, userId)
      claimNew.claim_reviews_sent = r.sent
      claimNew.claim_reviews_waiting = r.waiting
      claimNew.claim_reviews_new_deferred = r.deferred
      if (r.failed) errors.push(`${r.failed} new claim review email(s) could not be sent`)
    } catch (e) { errors.push(msg(e)) }
    if (body?.mode === 'claim_new') return json({ ...claimNew, errors }, errors.length ? 500 : 200)
  }

  const claimReviews = { claim_reviews_resent: 0, claim_reviews_deferred: 0 }
  try {
    const r = await resendExpiredClaimReviews(admin)
    claimReviews.claim_reviews_resent = r.resent
    claimReviews.claim_reviews_deferred = r.deferred
    if (r.failed) errors.push(`${r.failed} claim review email(s) could not be sent`)
  } catch (e) { errors.push(msg(e)) }
  if (body?.mode === 'claim_reviews') return json({ ...claimReviews, errors }, errors.length ? 500 : 200)

  // Scheduled calls that failed in the last 24 hours (migration 201): support is told.
  let scheduledCallFailures = 0
  try {
    const r = await reportScheduledFailures(admin, now)
    scheduledCallFailures = r.failed
    if (r.error) errors.push(r.error)
  } catch (e) { errors.push(msg(e)) }

  // Claims whose claimer never confirmed within 7 days expire (owner, 2026-11-19).
  const staleClaims = { claims_expired_unconfirmed: 0 }
  try { staleClaims.claims_expired_unconfirmed = (await expireUnconfirmedClaims(admin)).expired } catch (e) { errors.push(msg(e)) }

  // Sign-ups that never confirmed their email, 30 days on, with no team and no data (owner, 2026-12-07).
  // Dry (counts only) until the function secret UNCONFIRMED_SIGNUP_DELETE is 'on'.
  const unconfirmed = { unconfirmed_signups_apply: false, unconfirmed_signups_due: 0, unconfirmed_signups_teams: [] as number[], unconfirmed_signups_deleted: 0 }
  try {
    const r = await deleteUnconfirmedSignups(admin, new Date(), Deno.env.get('UNCONFIRMED_SIGNUP_DELETE') === 'on')
    unconfirmed.unconfirmed_signups_apply = r.apply
    unconfirmed.unconfirmed_signups_due = r.due
    unconfirmed.unconfirmed_signups_teams = r.teams
    unconfirmed.unconfirmed_signups_deleted = r.deleted
    if (r.failed) errors.push(`${r.failed} unconfirmed sign-up(s) could not be deleted`)
  } catch (e) { errors.push(msg(e)) }

  // Error reports last seen more than 30 days ago are deleted (owner, 2026-11-24; migration 181).
  const clientErrors = { client_errors_purged: 0 }
  try {
    const { data: n, error: pErr } = await admin.rpc('purge_client_errors')
    if (pErr) throw new Error(`purge_client_errors failed: ${pErr.message}`)
    clientErrors.client_errors_purged = (n as number) ?? 0
  } catch (e) { errors.push(msg(e)) }

  // Unsent chat messages are kept one year, then deleted (migration 192).
  const archive = { archive_purged: 0 }
  try {
    const { data: n, error: aErr } = await admin.rpc('purge_message_archive')
    if (aErr) throw new Error(`purge_message_archive failed: ${aErr.message}`)
    archive.archive_purged = (n as number) ?? 0
  } catch (e) { errors.push(msg(e)) }

  const done = { notices: 0, reminders: 0, deleted: 0, dropped: 0, waiting_on_claim: 0, deferred_emails: 0,
                 files_removed: 0, exports_expired: 0, unattached_queued: 0, audit_ips_removed: 0, ...claimReviews, ...claimNew, ...staleClaims, ...unconfirmed, ...clientErrors, ...archive }

  // Unattached uploads go into the same queue as a wipe's files, drained next.
  try {
    const { data: loose, error: looseErr } = await admin.rpc('unattached_uploads', { p_min_age: '24 hours' })
    if (looseErr) throw new Error(`unattached_uploads failed: ${looseErr.message}`)
    const rows = ((loose ?? []) as { bucket_id: string; object_name: string; team_number: number | null }[])
      .slice(0, 1000).map((o) => ({ bucket_id: o.bucket_id, object_name: o.object_name, for_team: o.team_number }))
    if (rows.length) {
      const { error: qErr } = await admin.from('pending_storage_deletions')
        .upsert(rows, { onConflict: 'bucket_id,object_name', ignoreDuplicates: true })
      if (qErr) throw new Error(`queueing unattached uploads failed: ${qErr.message}`)
    }
    done.unattached_queued = rows.length
  } catch (e) { errors.push(msg(e)) }
  try {
    const { data: n, error: rErr } = await admin.rpc('redact_old_audit_ips')
    if (rErr) throw new Error(`redact_old_audit_ips failed: ${rErr.message}`)
    done.audit_ips_removed = Number(n ?? 0)
  } catch (e) { errors.push(msg(e)) }

  try {
    const storage = await drainStorageDeletions(admin, null)
    done.files_removed = storage.removed
    if (storage.failed) errors.push(`${storage.failed} queued file(s) could not be removed`)
  } catch (e) { errors.push(msg(e)) }
  try { done.exports_expired = await deleteExpiredExports(admin) } catch (e) { errors.push(msg(e)) }

  const { data: rows, error } = await admin.from('account_deletion_schedule')
    .select('user_id, reason, delete_after, notice_sent_at, reminder_sent_at')
    .order('delete_after').limit(1000)
  if (error) return json({ error: `schedule read failed: ${error.message}` }, 500)

  let emails = 0
  for (const row of (rows ?? []) as (ScheduleRow & { reason: string })[]) {
    // Still applies? (Joining cancels through a trigger; this is the safety net.)
    const [{ data: member }, { data: profile }, { data: claim }] = await Promise.all([
      admin.from('team_members').select('team_number').eq('user_id', row.user_id).limit(1),
      admin.from('profiles').select('is_admin').eq('id', row.user_id).maybeSingle(),
      admin.from('team_claims').select('id').eq('claimer_id', row.user_id).eq('status', 'pending').limit(1),
    ])
    if (member?.length || !profile || profile.is_admin) {
      await admin.from('account_deletion_schedule').delete().eq('user_id', row.user_id)
      done.dropped++
      continue
    }
    if (claim?.length) { done.waiting_on_claim++; continue }

    const step = accountStep(row, now)
    if (step === 'wait') continue

    if (step === 'delete') {
      const outcome = await deleteAccount(admin, row.user_id, 'no_team_30_days')
      if (outcome.ok) done.deleted++
      else errors.push(`account deletion failed: ${outcome.error}`)
      continue
    }

    if (emails >= MAX_LIFECYCLE_EMAILS_PER_RUN) { done.deferred_emails++; continue }
    const { data: u } = await admin.auth.admin.getUserById(row.user_id)
    const email = u?.user?.email
    if (!email) { errors.push('a scheduled account has no email address'); continue }
    const deleteOn = deleteAfterOnSend(step, row, now)
    const sent = await sendEmail(email, subject(step, deleteOn), body(step, row.reason, deleteOn))
    emails++
    if (!sent.ok) { errors.push(`email failed: ${sent.error}`); continue }
    const stamp = step === 'notice' ? { notice_sent_at: now.toISOString() } : { reminder_sent_at: now.toISOString() }
    await admin.from('account_deletion_schedule')
      .update({ ...stamp, delete_after: deleteOn.toISOString() }).eq('user_id', row.user_id)
    if (step === 'notice') done.notices++
    else done.reminders++
  }

  return json({ ...done, scheduled_call_failures: scheduledCallFailures, errors }, errors.length ? 500 : 200)
}))

function subject(step: 'notice' | 'reminder', deleteOn: Date): string {
  return step === 'notice'
    ? `Your AUTON account will be deleted on ${longDate(deleteOn)}`
    : `Reminder: your AUTON account will be deleted on ${longDate(deleteOn)}`
}

function body(step: 'notice' | 'reminder', reason: string, deleteOn: Date): EmailSpec {
  return accountDeletion({
    step, why: WHY[reason] ?? 'Your account is not on a team.', deleteOn: longDate(deleteOn),
    keepsTeamContent: reason !== 'team_wiped', entryUrl: `${APP_ORIGIN}/entry`,
  })
}

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
