// signup-email (owner, 2026-11-19): keeps a sign-up from being stranded on the
// code screen by a bad or filtered address. For an UNCONFIRMED account only:
//   status  -> what Resend reported for the current address: sent | delivered |
//              delayed | bounced (resend-webhook writes it; _shared/signupDelivery.ts)
//   change  -> move the account to a corrected address and email a fresh code
//              there (the old, possibly suppressed address is never used again)
//   restart -> delete the unconfirmed account so the person can sign up again
//              (frees the username; any pending team claim goes with it)
//
// Auth pattern: PUBLIC (deploy WITH --no-verify-jwt): the caller has no session.
// The credential is the account's own email AND password, checked by Supabase
// Auth itself (signInWithPassword with the form's captcha token): only the
// "email not confirmed" answer, which Auth gives after the password matched,
// lets an action through. So nobody can read another sign-up's status, redirect
// someone else's pending sign-up (a team claim!) to their own address, or
// delete it. Wrong passwords fall under Auth's own sign-in limits and captcha.
// Inputs are validated before any lookup; answers echo nothing the caller did
// not send. A confirmed account gets { confirmed: true } and its fresh session
// is signed out at once. POST only.
import { createClient } from '@supabase/supabase-js'
import { withCors } from '../_shared/cors.ts'
import { sendEmail } from '../_shared/email.ts'
import { signupCode } from '../_shared/emailTemplates.ts'
import { hashAddress, normEmail, statusFor, userByEmail, type DeliveryRecord } from '../_shared/signupDelivery.ts'

const corsHeaders = { 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
const RESEND_GAP_MS = 60_000

Deno.serve(withCors(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const body = await req.json().catch(() => null)
  const action = body?.action
  if (action !== 'status' && action !== 'change' && action !== 'restart') return json({ error: 'invalid' }, 400)
  const email = normEmail(body?.email)
  const password = typeof body?.password === 'string' ? body.password : ''
  const captchaToken = typeof body?.captcha_token === 'string' && body.captcha_token.length <= 4096 ? body.captcha_token : undefined
  const newEmail = action === 'change' ? normEmail(body?.new_email) : null
  if (!email || password.length < 6 || password.length > 200) return json({ error: 'wrong_credentials' }, 401)
  if (action === 'change' && (!newEmail || newEmail === email)) return json({ error: 'invalid_new_email' }, 400)

  // Ownership: Auth checks the password, then refuses an unconfirmed address.
  const auth = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  const { data: signIn, error: signInErr } = await auth.auth.signInWithPassword({ email, password, options: { captchaToken } })
  if (signIn?.session) {
    await auth.auth.signOut({ scope: 'local' }).catch(() => {})
    return json({ confirmed: true })
  }
  const code = (signInErr as { code?: string } | null)?.code ?? ''
  if (code === 'captcha_failed') return json({ error: 'captcha' }, 400)
  if (code !== 'email_not_confirmed') return json({ error: 'wrong_credentials' }, 401)

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const user = await userByEmail(admin, email).catch(() => null)
  if (!user || user.email_confirmed_at) return json({ error: 'wrong_credentials' }, 401)
  const meta = (user.app_metadata ?? {}) as Record<string, unknown>

  if (action === 'status') {
    const rec = (meta.email_delivery ?? null) as DeliveryRecord | null
    return json({ status: statusFor(rec, await hashAddress(email)) })
  }

  if (action === 'restart') {
    const { error } = await admin.auth.admin.deleteUser(user.id)
    if (error) return json({ error: 'server' }, 500)
    console.log('signup-email restart: unconfirmed account removed')
    return json({ ok: true })
  }

  // change
  const last = typeof meta.code_sent_at === 'string' ? Date.parse(meta.code_sent_at) : 0
  if (last && Date.now() - last < RESEND_GAP_MS) return json({ error: 'too_soon', retry_after: Math.ceil((RESEND_GAP_MS - (Date.now() - last)) / 1000) }, 429)
  const taken = await userByEmail(admin, newEmail!).catch(() => null)
  if (taken) return json({ error: 'email_in_use' }, 409)
  const { error: upErr } = await admin.auth.admin.updateUserById(user.id, {
    email: newEmail!,
    app_metadata: { ...meta, email_delivery: { status: 'sent', at: new Date().toISOString(), to_hash: await hashAddress(newEmail!) }, code_sent_at: new Date().toISOString() },
  })
  if (upErr) return json({ error: 'server' }, 500)
  // A fresh sign-up code for the new address (Auth stores it; no Auth email is
  // sent), delivered with our own template.
  const { data: link, error: linkErr } = await admin.auth.admin.generateLink({ type: 'signup', email: newEmail!, password })
  const otp = link?.properties?.email_otp
  if (linkErr || !otp) return json({ error: 'server' }, 500)
  const sent = await sendEmail(newEmail!, `${otp} is your AUTON sign-up code`, signupCode({ code: otp }))
  if (!sent.ok) { console.error('signup-email: code email failed', sent.error); return json({ error: 'email_failed' }, 502) }
  console.log('signup-email change: code sent to the corrected address')
  return json({ ok: true })
}))
