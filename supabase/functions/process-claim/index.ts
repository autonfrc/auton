// PUBLIC / unauthenticated (deploy with --no-verify-jwt, no bearer check).
// Backs the team-claim review page (app/admin/claim/[id]/approve|decline),
// which the links in the support email open. The review_token in the URL IS
// the credential: 32 hex characters (128 bits), single-use (cleared by the
// decision), and it expires 7 days after the review email (claim-team-start).
// Same constraints as the other public functions: explicit column lists on
// every select, no dynamic table names, the token regex-validated before it
// touches a query.
//
// Unlike redeem-invite-link there is no attempt-lockout table. That function
// gates on a 4-digit team number, which is brute-forceable; this one gates on
// 128 bits of entropy, which is not.
//
// POST only, and nothing happens until a person presses a button. A mail
// scanner or link prefetcher that opens a review link gets the page, and the
// page only ever asks for `view`, which changes nothing. Three actions:
//   view      the claim's details for the reviewer. They are the same details
//             the support email already holds, shown only to the token holder;
//             this is the one public response that returns data the caller did
//             not send, and only while the claim is pending.
//   approve   approve_team_claim() (migration 158): in one transaction the
//             claimer becomes the team admin, the team becomes active, its first
//             codes are made and the claim is approved; or nothing changes and
//             the reviewer is told why. The claimer is emailed a plain sign-in
//             link (no token). Support's approval is the final step: there is
//             no set-up link any more.
//   rejected  declines the claim and sends the decline notice. ('rejected' is
//             the claim_status enum value; the button says Decline.)
//   resend    a fresh review link for a pending claim, emailed to the SUPPORT
//             INBOX only (_shared/claimReview.ts); the link it was asked from
//             stops working. Accepted from an expired link too: that is the way
//             forward when a link expires before support acts (the daily
//             account-lifecycle run also re-sends expired links by itself).
//             Whoever holds an old link gains nothing: the new one goes to
//             support, and each link can be replaced once.
import { createClient } from '@supabase/supabase-js'
import { APP_ORIGIN } from '../_shared/origins.ts'
import { sendClaimReview, sentRecently, tokenHash } from '../_shared/claimReview.ts'
import { withCors } from '../_shared/cors.ts'
import { renderEmail, type EmailSpec } from '../_shared/emailLayout.ts'
import { claimApproved, claimDeclined } from '../_shared/emailTemplates.ts'

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const FROM_ADDRESS = 'Auton <support@autonfrc.com>'

// What the reviewer sees when approve_team_claim refuses. Each refusal changes
// nothing, and the link keeps working unless it was invalid or expired.
const REFUSALS: Record<string, { status: number; error: string }> = {
  invalid_link: { status: 403, error: 'This review link is not valid any more: the claim was decided, or a newer link was emailed to support.' },
  expired: { status: 403, error: 'This review link has expired. Nothing was changed. Email a new link to support to review the claim.' },
  not_found: { status: 404, error: 'This claim no longer exists. The claimer may have deleted their account.' },
  already_processed: { status: 409, error: 'This claim has already been decided.' },
  resend_too_soon: { status: 429, error: 'A new link was sent recently. Check the support inbox.' },
  account_missing: { status: 409, error: "The claimer's account no longer exists. Nothing was changed." },
  account_unconfirmed: {
    status: 409,
    error: "The claimer hasn't confirmed their email address yet. Nothing was changed: ask them to confirm it, then approve again with this link.",
  },
  already_on_team: { status: 409, error: 'The claimer is already on a team. Nothing was changed.' },
  team_active: { status: 409, error: 'This team is already set up on Auton. Nothing was changed.' },
  team_missing: { status: 404, error: 'That team number does not exist. Nothing was changed.' },
}

function clientIp(req: Request): string | null {
  const fwd = req.headers.get('x-forwarded-for')
  if (fwd) return fwd.split(',')[0].trim().slice(0, 64)
  return req.headers.get('x-real-ip')?.slice(0, 64) ?? null
}

// Never throws: a mail failure must not undo a decision already committed.
async function sendEmail(to: string[], subject: string, spec: EmailSpec): Promise<boolean> {
  const key = Deno.env.get('RESEND_API_KEY')
  if (!key) { console.error('Resend error: RESEND_API_KEY is not set'); return false }
  if (to.length === 0) return false
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: Deno.env.get('CLAIM_EMAIL_FROM') ?? FROM_ADDRESS, to, subject, ...renderEmail(spec) }),
    })
    if (!res.ok) console.error('Resend status:', res.status)
    return res.ok
  } catch (e) {
    console.error('Resend error:', e instanceof Error ? e.name : 'error')
    return false
  }
}

type Details = {
  name?: string; organization?: string; title?: string; school_email?: string | null
  contact_email?: string; verification_link?: string; note?: string
}

Deno.serve(withCors(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  )

  const body = await req.json().catch(() => null)
  const claimId: string | undefined = body?.claim_id
  const action: string | undefined = body?.action
  const token: string | undefined = body?.token

  // (a) Shape checks before any query touches the database.
  if (!token || typeof token !== 'string' || !/^[0-9a-f]{32}$/.test(token)) {
    return refuse('invalid_link')
  }
  if (!claimId || typeof claimId !== 'string' || !/^[0-9a-f-]{36}$/.test(claimId)) {
    return refuse('invalid_link')
  }
  if (action !== 'view' && action !== 'approve' && action !== 'rejected' && action !== 'resend') {
    return json({ error: 'Unknown action.' }, 400)
  }

  // (b) Explicit column list, never select *.
  const { data: claim } = await admin
    .from('team_claims')
    .select('id, team_number, claimer_id, status, review_token, review_token_expires_at, details, created_at')
    .eq('id', claimId)
    .maybeSingle()
  if (!claim) return refuse('not_found')

  // (c) Token before status, so a stranger guessing a claim id learns nothing.
  if (!claim.review_token || claim.review_token !== token) {
    // The link this one replaced (same email, another tab), pressing "Email a
    // new link" again within the hour: say a link was just sent. Only a real
    // former link matches the stored hash, so a guess still learns nothing.
    const d = (claim.details ?? {}) as { replaced_review_token_sha256?: string; review_email_sent_at?: string }
    if (action === 'resend' && claim.status === 'pending' && d.replaced_review_token_sha256 &&
        d.replaced_review_token_sha256 === await tokenHash(token) && sentRecently(d)) {
      return refuse('resend_too_soon')
    }
    return refuse('invalid_link')
  }
  if (claim.status !== 'pending') return refuse('already_processed')

  // A fresh link, to the support inbox only. Works from an expired link.
  if (action === 'resend') {
    // Once per claim per hour, counting the first review email.
    if (sentRecently(claim.details as { review_email_sent_at?: string })) return refuse('resend_too_soon')
    const r = await sendClaimReview(admin, claimId, token)
    if (r.ok) return json({ status: 'resent' })
    if (r.reason === 'not_pending') return refuse('already_processed')
    if (r.reason === 'replaced') return refuse('invalid_link')
    return json({
      error: 'The new link could not be emailed. A new one is emailed to support automatically within a day.',
      code: 'email_failed',
    }, 502)
  }

  if (!claim.review_token_expires_at || new Date(claim.review_token_expires_at).getTime() <= Date.now()) {
    return refuse('expired')
  }

  const details = (claim.details ?? {}) as Details
  const teamNumber: number = claim.team_number
  const claimerName = details.name || 'The claimer'
  const { data: claimerAuth } = await admin.auth.admin.getUserById(claim.claimer_id)
  const accountEmail = claimerAuth?.user?.email ?? ''

  if (action === 'view') {
    const { data: team } = await admin.from('teams').select('name').eq('team_number', teamNumber).maybeSingle()
    return json({
      status: 'pending',
      claim: {
        team_number: teamNumber,
        team_name: team?.name ?? null,
        name: details.name ?? '',
        organization: details.organization ?? '',
        title: details.title ?? '',
        contact_email: details.contact_email ?? '',
        school_email: details.school_email ?? null,
        account_email: accountEmail,
        verification_link: details.verification_link ?? '',
        note: details.note ?? '',
        submitted_at: claim.created_at,
        expires_at: claim.review_token_expires_at,
      },
    })
  }

  // The decision goes to the claimer's account address, and to the school
  // address they gave when it is different.
  const recipients = [accountEmail, details.school_email ?? details.contact_email ?? '']
    .map((e) => (e ?? '').trim().toLowerCase())
    .filter((e, i, all) => e && all.indexOf(e) === i)

  if (action === 'approve') {
    const { data: result, error } = await admin.rpc('approve_team_claim', {
      p_claim: claimId, p_token: token, p_ip: clientIp(req),
    })
    if (error) {
      console.error('process-claim: approve_team_claim failed', error.message)
      return json({ error: 'The claim could not be approved. Nothing was changed. Try again.' }, 500)
    }
    if (!result?.ok) {
      if (REFUSALS[result?.code as string]) return refuse(result.code)
      return json({ error: 'The claim could not be approved. Nothing was changed.', code: result?.code }, 409)
    }
    const emailed = await sendEmail(
      recipients,
      'Your Auton team claim was approved',
      claimApproved({ teamNumber, appUrl: APP_ORIGIN }),
    )
    return json({ status: 'approved', team_number: teamNumber, claimer_name: claimerName, emailed })
  }

  // Decline: one guarded update. The token and status conditions mean two
  // presses (or Approve and Decline at once) produce exactly one winner.
  const { data: updated } = await admin
    .from('team_claims')
    .update({ status: 'rejected', review_token: null, decided_at: new Date().toISOString() })
    .eq('id', claimId)
    .eq('review_token', token)
    .eq('status', 'pending')
    .select('id')
  if (!updated || updated.length === 0) return refuse('already_processed')

  await admin.from('audit_log').insert({
    actor_id: null, // reviewed via the emailed link; no signed-in actor exists
    action: 'claim_decision',
    subject_type: 'team_claim',
    subject_id: claimId,
    detail: { status: 'rejected', team_number: teamNumber, tier: 'manual_review', reviewer_ip: clientIp(req) },
  })

  const emailed = await sendEmail(
    recipients,
    'Your Auton team claim was not approved',
    claimDeclined({ teamNumber }),
  )
  return json({ status: 'rejected', team_number: teamNumber, claimer_name: claimerName, emailed })
}))

function refuse(code: string) {
  const r = REFUSALS[code]
  return json({ error: r.error, code }, r.status)
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
