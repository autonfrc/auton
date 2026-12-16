// User-facing (verify_jwt: true).
//
// Team admin claims (CTO Phase 3). A team is set up by an authorized adult
// representative of its school or organization, with the administration's
// knowledge. Every claim is `manual_review` + `pending` and a person reviews it
// through the approve/decline links emailed to the support inbox.
//
// Two calls:
//   {}                 The caller signed up as a team admin (handle_new_user,
//                      migration 149, created their pending claim). Since
//                      migration 160 the review email goes to support as soon
//                      as the email address is confirmed, with no sign-in
//                      (account-lifecycle, mode claim_new). /entry still calls
//                      this on sign-in as a fallback; it does nothing if the
//                      email already went out.
//   { team_number, organization, title, school_email?, verification_link,
//     note, adult_confirmed: true, administration_aware: true }
//                      An existing account with no team files a claim.
//
// The claimer's own school address is evidence for the reviewer, never an OTP
// destination. The only outbound mail here goes to the support inbox, through
// _shared/claimReview.ts (which also re-sends expired review links).
import { createClient } from '@supabase/supabase-js'
import { sendClaimReview } from '../_shared/claimReview.ts'
import { withCors } from '../_shared/cors.ts'

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const MAX_NOTE = 500

// Re-derived server-side (the link goes into a plain-text email and must be
// clickable there). Accepts a bare domain and adds https://.
const DOMAIN_LIKE_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,24}(\/\S*)?$/i

function normalizeVerificationLink(raw: string): string | null {
  const stripped = raw.trim().replace(/^https?:\/\//i, '')
  if (!stripped || /\s/.test(stripped) || !DOMAIN_LIKE_RE.test(stripped)) return null
  return `https://${stripped}`
}

type Details = {
  name?: string
  organization?: string
  title?: string
  school_email?: string | null
  contact_email?: string
  verification_link?: string
  note?: string
  review_email_sent_at?: string
}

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

  const body = await req.json().catch(() => ({})) ?? {}

  // ── Mode 1: send the review for a claim made at sign-up ────────────────────
  if (body.team_number === undefined) {
    const { data: claim } = await admin
      .from('team_claims')
      .select('id, team_number, status, review_token, details')
      .eq('claimer_id', user.id)
      .eq('status', 'pending')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (!claim) return json({ status: 'none' })
    const details = (claim.details ?? {}) as Details
    if (claim.review_token || details.review_email_sent_at) {
      return json({ status: 'pending', claim_id: claim.id, team_number: claim.team_number, email_sent: true })
    }
    const sent = (await sendClaimReview(admin, claim.id, null)).ok
    return json({ status: 'pending', claim_id: claim.id, team_number: claim.team_number, email_sent: sent })
  }

  // ── Mode 2: an existing account with no team files a claim ────────────────
  const teamNumber = Number(body.team_number)
  const organization = typeof body.organization === 'string' ? body.organization.trim() : ''
  const title = typeof body.title === 'string' ? body.title.trim() : ''
  const schoolEmail = typeof body.school_email === 'string' ? body.school_email.trim().toLowerCase() : ''
  const note = typeof body.note === 'string' ? body.note.trim() : ''
  const link = typeof body.verification_link === 'string' ? normalizeVerificationLink(body.verification_link) : null

  if (!Number.isInteger(teamNumber) || teamNumber <= 0) return json({ error: 'Enter your team number.' }, 400)
  if (body.adult_confirmed !== true || body.administration_aware !== true) {
    return json({ error: 'Both confirmations are required to set up a team.' }, 400)
  }
  if (!organization || organization.length > 120) return json({ error: 'Enter your school or organization name.' }, 400)
  if (!title || title.length > 80) return json({ error: 'Enter your title or role there.' }, 400)
  if (schoolEmail && (schoolEmail.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(schoolEmail))) {
    return json({ error: 'Enter a valid school email address, or leave it empty.' }, 400)
  }
  if (!link) return json({ error: 'Enter a link that includes a domain, like yourteam.org or instagram.com/yourteam.' }, 400)
  if (!note) return json({ error: 'A brief note is required.' }, 400)
  if (note.length > MAX_NOTE) return json({ error: `Note must be ${MAX_NOTE} characters or fewer.` }, 400)

  // One team per account (migration 144): someone on a team cannot claim another.
  const { data: memberships } = await admin
    .from('team_members')
    .select('team_number')
    .eq('user_id', user.id)
    .limit(1)
  if (memberships && memberships.length > 0) {
    return json({ error: "You're already on a team. Leave your current team first." }, 409)
  }

  // Unclaimed and orphaned teams can be claimed; an active one cannot.
  const { data: team } = await admin
    .from('teams')
    .select('team_number, name, status, internal')
    .eq('team_number', teamNumber)
    .maybeSingle()
  // An internal team (migration 160) is answered exactly like a missing one.
  if (!team || team.internal) return json({ error: 'Team not found' }, 404)
  if (team.status === 'active') {
    return json({ error: 'Team has already been claimed', status: 'already_claimed' }, 409)
  }

  const { data: existingClaim } = await admin
    .from('team_claims')
    .select('id, status')
    .eq('team_number', teamNumber)
    .eq('claimer_id', user.id)
    .in('status', ['pending', 'approved'])
    .maybeSingle()
  if (existingClaim) {
    return json({ error: 'You already have an active claim for this team', status: existingClaim.status, claim_id: existingClaim.id }, 409)
  }

  const { data: profile } = await admin.from('profiles').select('display_name').eq('id', user.id).maybeSingle()
  const contact = schoolEmail || (user.email ?? '').toLowerCase()
  const details: Details = {
    name: profile?.display_name ?? '',
    organization,
    title,
    school_email: schoolEmail || null,
    contact_email: contact,
    verification_link: link,
    note,
  }
  const now = new Date().toISOString()

  const { data: claim, error: claimError } = await admin
    .from('team_claims')
    .insert({
      team_number: teamNumber,
      claimer_id: user.id,
      tier: 'manual_review',
      hint_email: contact,
      status: 'pending',
      details: { ...details, via: 'claim_screen', adult_confirmed_at: now, administration_aware_at: now },
    })
    .select('id')
    .single()
  if (claimError || !claim) return json({ error: 'Could not submit the claim. Try again.' }, 500)

  await admin.from('audit_log').insert({
    actor_id: user.id,
    action: 'claim_submitted',
    subject_type: 'team',
    subject_id: String(teamNumber),
    // Only the domain lands in audit_log; the submission lives on the claim row.
    detail: { tier: 'manual_review', claim_id: claim.id, via: 'claim_screen', contact_domain: contact.split('@')[1] ?? null },
  })

  const sent = (await sendClaimReview(admin, claim.id, null)).ok
  return json({
    status: 'pending',
    claim_id: claim.id,
    team_number: teamNumber,
    team_name: team.name,
    email_sent: sent,
  })
}))

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
