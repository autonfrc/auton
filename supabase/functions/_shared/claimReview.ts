// The team-claim review email to the support inbox, and the review link in it.
// One place mints a claim's review token and sends it, for these callers:
//   account-lifecycle  mode claim_new: the first review email for a claim made
//                      at sign-up, as soon as the claimer's email is confirmed
//                      (the database asks for it then, migration 160; the
//                      hourly and daily runs send anything it missed)
//   claim-team-start   the first review email for a claim made on the claim
//                      screen, and a no-op fallback when a claimer signs in
//   process-claim      `resend`: support asked for a fresh link from the review
//                      page of an expired one
//   account-lifecycle  daily: every pending claim whose link has expired gets a
//                      fresh link (resendExpiredClaimReviews)
// The token is the review page's only credential (128 bits, 7 days, cleared by
// the decision). It only ever goes to the support inbox, never to the claimer or
// to whoever asked for the resend.
import { APP_ORIGIN } from './origins.ts'
import { renderEmail, type EmailSpec } from './emailLayout.ts'
import { claimReview } from './emailTemplates.ts'

export const SUPPORT_INBOX = 'support@autonfrc.com'
export const REVIEW_TOKEN_DAYS = 7
// Each resend is one email out of Resend Free's 100 a day (shared with auth mail).
export const MAX_CLAIM_RESENDS_PER_RUN = 10
// "Email a new link" works once per claim per hour (process-claim `resend`).
export const RESEND_MIN_INTERVAL_MS = 60 * 60 * 1000
const FROM_ADDRESS = 'Auton <support@autonfrc.com>'

type Details = {
  name?: string; organization?: string; title?: string; school_email?: string | null
  contact_email?: string; verification_link?: string; note?: string; review_email_sent_at?: string
  replaced_review_token_sha256?: string
}

// SHA-256 of a token, hex. The claim keeps the hash of the link it replaced (never
// the token itself) so a second press from that old link, in another tab or from
// the same email, is told a new link was just sent rather than "not valid".
export async function tokenHash(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

// True when a review email went out for this claim within the last hour.
export function sentRecently(details: { review_email_sent_at?: string } | null | undefined, now = Date.now()): boolean {
  const at = details?.review_email_sent_at ? new Date(details.review_email_sent_at).getTime() : NaN
  return Number.isFinite(at) && now - at < RESEND_MIN_INTERVAL_MS
}

// 16 random bytes -> 32 lowercase hex characters.
function generateReviewToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('')
}

export type ReviewResult = { ok: true } | { ok: false; reason: 'not_pending' | 'replaced' | 'email_failed' }

// Mints a fresh review token for a pending claim and emails the support inbox.
// `replaceToken`: null for a claim that has no token yet (its first email); the
// current token when it is being replaced. The update is guarded on that value,
// so two callers never both send, and an old link can replace the token once.
// If the email fails the new token is marked expired at once, so the daily run
// sends it again; a mail failure never strands a claim with a link nobody has.
// deno-lint-ignore no-explicit-any
export async function sendClaimReview(admin: any, claimId: string, replaceToken: string | null): Promise<ReviewResult> {
  const { data: claim } = await admin
    .from('team_claims')
    .select('id, team_number, claimer_id, status, details')
    .eq('id', claimId)
    .maybeSingle()
  if (!claim || claim.status !== 'pending') return { ok: false, reason: 'not_pending' }
  const details = (claim.details ?? {}) as Details

  const token = generateReviewToken()
  const expires = new Date(Date.now() + REVIEW_TOKEN_DAYS * 86_400_000).toISOString()
  let update = admin
    .from('team_claims')
    .update({
      review_token: token,
      review_token_expires_at: expires,
      details: {
        ...details,
        review_email_sent_at: new Date().toISOString(),
        replaced_review_token_sha256: replaceToken === null ? undefined : await tokenHash(replaceToken),
      },
    })
    .eq('id', claimId)
    .eq('status', 'pending')
  update = replaceToken === null ? update.is('review_token', null) : update.eq('review_token', replaceToken)
  const { data: updated } = await update.select('id')
  if (!updated || updated.length === 0) return { ok: false, reason: 'replaced' }

  const [{ data: team }, { data: claimerAuth }] = await Promise.all([
    admin.from('teams').select('name').eq('team_number', claim.team_number).maybeSingle(),
    admin.auth.admin.getUserById(claim.claimer_id),
  ])
  const teamNumber: number = claim.team_number
  const fresh = replaceToken !== null

  const text = claimReview({
    fresh, teamNumber, teamName: team?.name ?? '(unknown)', name: details.name ?? '',
    organization: details.organization ?? '', title: details.title ?? '',
    schoolEmail: details.school_email || '(same as account)', verificationLink: details.verification_link ?? '',
    note: details.note ?? '', claimId, claimerId: claim.claimer_id,
    accountEmail: claimerAuth?.user?.email ?? '(none on file)',
    // Both open the same review page (process-claim). Opening a link does
    // nothing: the claim is decided only when a button on the page is pressed,
    // so a mail scanner that fetches the link changes nothing.
    approveUrl: `${APP_ORIGIN}/admin/claim/${claimId}/approve?token=${token}`,
    declineUrl: `${APP_ORIGIN}/admin/claim/${claimId}/decline?token=${token}`,
    days: REVIEW_TOKEN_DAYS,
  })

  const sent = await sendToSupport(fresh ? `New review link - Team ${teamNumber} claim` : `New Auton Team Claim - Team ${teamNumber}`, text)
  if (!sent) {
    await admin.from('team_claims').update({ review_token_expires_at: new Date().toISOString() })
      .eq('id', claimId).eq('review_token', token)
    return { ok: false, reason: 'email_failed' }
  }
  return { ok: true }
}

// The first review email for every pending claim that has none yet, once the
// claimer's email address is confirmed (no sign-in needed). `userId` narrows it
// to one claimer (the confirmation trigger). An unconfirmed claimer's claim
// waits: support could not approve it anyway (account_unconfirmed).
// deno-lint-ignore no-explicit-any
export async function sendNewClaimReviews(admin: any, userId?: string | null): Promise<{ sent: number; failed: number; waiting: number; deferred: number }> {
  let q = admin
    .from('team_claims')
    .select('id, claimer_id')
    .eq('status', 'pending')
    .is('review_token', null)
    .order('created_at')
    .limit(100)
  if (userId) q = q.eq('claimer_id', userId)
  const { data: rows, error } = await q
  if (error) throw new Error(`pending claims read failed: ${error.message}`)
  const out = { sent: 0, failed: 0, waiting: 0, deferred: 0 }
  for (const row of (rows ?? []) as { id: string; claimer_id: string }[]) {
    const { data: u } = await admin.auth.admin.getUserById(row.claimer_id)
    if (!u?.user?.email_confirmed_at) { out.waiting++; continue }
    if (out.sent + out.failed >= MAX_CLAIM_RESENDS_PER_RUN) { out.deferred++; continue }
    const r = await sendClaimReview(admin, row.id, null)
    if (r.ok) out.sent++
    else if (r.reason === 'email_failed') out.failed++
  }
  return out
}

// Daily (account-lifecycle): a fresh link for every pending claim whose link
// has expired. Claims with no token yet are sendNewClaimReviews' job.
// deno-lint-ignore no-explicit-any
export async function resendExpiredClaimReviews(admin: any): Promise<{ resent: number; failed: number; deferred: number }> {
  const { data: rows } = await admin
    .from('team_claims')
    .select('id, review_token')
    .eq('status', 'pending')
    .not('review_token', 'is', null)
    .lte('review_token_expires_at', new Date().toISOString())
    .order('review_token_expires_at')
    .limit(100)
  const out = { resent: 0, failed: 0, deferred: 0 }
  for (const [i, row] of ((rows ?? []) as { id: string; review_token: string }[]).entries()) {
    if (i >= MAX_CLAIM_RESENDS_PER_RUN) { out.deferred++; continue }
    const r = await sendClaimReview(admin, row.id, row.review_token)
    if (r.ok) out.resent++
    else if (r.reason === 'email_failed') out.failed++
  }
  return out
}

async function sendToSupport(subject: string, spec: EmailSpec): Promise<boolean> {
  const key = Deno.env.get('RESEND_API_KEY')
  if (!key) { console.error('Resend error: RESEND_API_KEY is not set'); return false }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: Deno.env.get('CLAIM_EMAIL_FROM') ?? FROM_ADDRESS, to: SUPPORT_INBOX, subject, ...renderEmail(spec) }),
    })
    if (!res.ok) console.error('Resend status:', res.status)
    return res.ok
  } catch (e) {
    console.error('Resend error:', e instanceof Error ? e.name : 'error')
    return false
  }
}

// Daily (account-lifecycle), owner 2026-11-19: a claim whose claimer has not
// confirmed their email within 7 days expires. The unconfirmed account is
// removed (it never got past sign-up), which removes its pending claim with it,
// so a stale claim never sits in the queue and the username is free again. A
// confirmed claimer's claim is never touched here (support decides those).
export const UNCONFIRMED_CLAIM_DAYS = 7
// deno-lint-ignore no-explicit-any
export async function expireUnconfirmedClaims(admin: any, now = Date.now()): Promise<{ expired: number; checked: number }> {
  const cutoff = new Date(now - UNCONFIRMED_CLAIM_DAYS * 86_400_000).toISOString()
  const { data: rows, error } = await admin
    .from('team_claims')
    .select('id, claimer_id')
    .eq('status', 'pending')
    .lt('created_at', cutoff)
    .limit(50)
  if (error) throw new Error(`stale claims read failed: ${error.message}`)
  const out = { expired: 0, checked: 0 }
  for (const row of (rows ?? []) as { id: string; claimer_id: string }[]) {
    out.checked++
    const { data: u } = await admin.auth.admin.getUserById(row.claimer_id)
    if (!u?.user || !isStaleUnconfirmed(u.user.email_confirmed_at ?? null, u.user.created_at, now)) continue
    const { error: delErr } = await admin.auth.admin.deleteUser(row.claimer_id)
    if (delErr) continue
    // Ids only: never an address or a name.
    await admin.from('audit_log').insert({ actor_id: null, action: 'claim_expired_unconfirmed', subject_type: 'team_claim', subject_id: row.id, detail: {} })
    out.expired++
  }
  return out
}

/** True for an account that never confirmed and is over UNCONFIRMED_CLAIM_DAYS old. */
export function isStaleUnconfirmed(confirmedAt: string | null, createdAt: string, now = Date.now()): boolean {
  return !confirmedAt && Date.parse(createdAt) < now - UNCONFIRMED_CLAIM_DAYS * 86_400_000
}
