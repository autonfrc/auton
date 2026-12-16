// kiosk-exit: leave kiosk mode with the starter's password (migration 160).
//
// Auth pattern: PUBLIC / unauthenticated (deploy WITH --no-verify-jwt). A kiosk
// device holds no Supabase session at all, only its 64-hex kiosk token, so the
// token plus the starter's password are the credentials. Same constraints as
// the other public functions (CLAUDE.md):
//   * the token is regex-validated BEFORE it reaches a query,
//   * every select names its columns, no table name is dynamic,
//   * nothing is echoed back but the outcome (never the starter's email or name),
//   * POST only, GET is 405,
//   * a bounded guess loop: 5 wrong passwords lock exits for 15 minutes
//     (kiosk_exit_failed). Supabase Auth's own sign-in limits apply on top.
//
// The password is checked by Supabase Auth itself (signInWithPassword, with the
// captcha token from the kiosk's exit form, since sign-in requires one). On
// success the kiosk is ended (kiosk_end: audit row with ids only) and the new
// session goes back to the device, so the starter is signed in again where they
// left off. The device never learns the starter's email address.
//
// A kiosk that already ended, or whose starter deleted their account, needs no
// password: the device can only go back to the sign-in screen, which any
// device can reach.
//
// Open kiosks (migration 205, owner's decisions 3 and 5): ANY adult of the team
// (team admin or mentor) ends one with their own email and password, and the
// same check renews its 30-day key (`action: 'renew'`: kiosk_renew_open, then
// the new session is revoked at once and nothing but the new expiry goes back).
// The email is the adult's own, typed on the device; it is never echoed. A
// correct password of someone who is not an adult of that team counts as a
// failed attempt, so the 5-in-15-minutes lockout bounds that too.
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { withCors } from '../_shared/cors.ts'

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const TOKEN_RE = /^[0-9a-f]{64}$/

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('')
}

Deno.serve(withCors(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const body = await req.json().catch(() => null)
  const token = typeof body?.token === 'string' ? body.token : ''
  const password = typeof body?.password === 'string' ? body.password : ''
  const captchaToken = typeof body?.captcha_token === 'string' ? body.captcha_token : undefined
  const typedEmail = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
  const action = body?.action === 'renew' ? 'renew' : 'exit'

  // Regex BEFORE any query.
  if (!TOKEN_RE.test(token)) return json({ error: 'invalid' }, 404)

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

  const { data: kiosk, error: kErr } = await admin
    .from('kiosk_sessions')
    .select('id, team_number, started_by, ended_at, exit_locked_until, mode')
    .eq('token_hash', await sha256Hex(token))
    .maybeSingle()
  if (kErr) return json({ error: 'server' }, 500)
  if (!kiosk) return json({ error: 'invalid' }, 404)

  if (kiosk.ended_at) return json({ ended: true, session: null })
  if (kiosk.exit_locked_until && Date.parse(kiosk.exit_locked_until) > Date.now()) {
    return json({ error: 'locked', locked_until: kiosk.exit_locked_until }, 429)
  }

  if (kiosk.mode === 'open') return openKiosk(admin, kiosk, typedEmail, password, captchaToken, action)
  if (action === 'renew') return json({ error: 'not_open' }, 400)

  // The starter deleted their account: nothing left to sign back in to.
  if (!kiosk.started_by) {
    await admin.rpc('kiosk_end', { p_kiosk: kiosk.id, p_actor: null, p_reason: 'exit' })
    return json({ ended: true, session: null })
  }

  if (!password || password.length > 200) return json({ error: 'wrong_password' }, 401)

  const { data: starter } = await admin.auth.admin.getUserById(kiosk.started_by)
  const email = starter?.user?.email
  if (!email) {
    await admin.rpc('kiosk_end', { p_kiosk: kiosk.id, p_actor: null, p_reason: 'exit' })
    return json({ ended: true, session: null })
  }

  const auth = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  const { data: signIn, error: signInErr } = await auth.auth.signInWithPassword({
    email,
    password,
    options: { captchaToken },
  })

  if (signInErr || !signIn?.session) {
    const code = (signInErr as { code?: string } | null)?.code ?? ''
    const status = (signInErr as { status?: number } | null)?.status ?? 0
    if (code === 'captcha_failed' || /captcha/i.test(signInErr?.message ?? '')) {
      return json({ error: 'captcha' }, 400)
    }
    if (status === 429 || code === 'over_request_rate_limit') {
      return json({ error: 'rate_limited' }, 429)
    }
    if (code === 'invalid_credentials' || /invalid login credentials/i.test(signInErr?.message ?? '')) {
      const { data: fail } = await admin.rpc('kiosk_exit_failed', { p_kiosk: kiosk.id })
      const lockedUntil = (fail as { locked_until?: string | null } | null)?.locked_until ?? null
      return json(lockedUntil ? { error: 'locked', locked_until: lockedUntil } : { error: 'wrong_password' },
                  lockedUntil ? 429 : 401)
    }
    console.error('kiosk-exit sign-in failed:', status, code)
    return json({ error: 'sign_in_failed' }, 502)
  }

  const { error: endErr } = await admin.rpc('kiosk_end', { p_kiosk: kiosk.id, p_actor: kiosk.started_by, p_reason: 'exit' })
  if (endErr) {
    // Signed in but the kiosk is still running: do not hand the session to a
    // device that will stay in kiosk mode, and revoke it (2026-11-11), so a
    // session nobody received never stays live on the starter's account.
    console.error('kiosk_end failed:', endErr.code ?? 'unknown')
    await auth.auth.signOut({ scope: 'local' }).catch(() => {})
    return json({ error: 'server' }, 500)
  }
  return json({
    ended: true,
    session: { access_token: signIn.session.access_token, refresh_token: signIn.session.refresh_token },
  })
}))

// deno-lint-ignore no-explicit-any
type Admin = SupabaseClient<any, any, any>
type KioskRow = { id: string; team_number: number; started_by: string | null }

// Exit or renew an open kiosk with any adult's own email and password.
async function openKiosk(admin: Admin, kiosk: KioskRow, email: string, password: string,
                         captchaToken: string | undefined, action: 'exit' | 'renew') {
  if (!email || email.length > 320 || !email.includes('@') || !password || password.length > 200) {
    return json({ error: 'wrong_password' }, 401)
  }
  const auth = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  const { data: signIn, error: signInErr } = await auth.auth.signInWithPassword({ email, password, options: { captchaToken } })
  const failed = async () => {
    const { data: fail } = await admin.rpc('kiosk_exit_failed', { p_kiosk: kiosk.id })
    const lockedUntil = (fail as { locked_until?: string | null } | null)?.locked_until ?? null
    return json(lockedUntil ? { error: 'locked', locked_until: lockedUntil } : { error: 'wrong_password' }, lockedUntil ? 429 : 401)
  }
  if (signInErr || !signIn?.session || !signIn.user) {
    const code = (signInErr as { code?: string } | null)?.code ?? ''
    const status = (signInErr as { status?: number } | null)?.status ?? 0
    if (code === 'captcha_failed' || /captcha/i.test(signInErr?.message ?? '')) return json({ error: 'captcha' }, 400)
    if (status === 429 || code === 'over_request_rate_limit') return json({ error: 'rate_limited' }, 429)
    // An unconfirmed account answers like a wrong password: the typed email is
    // anyone's, so the answer must never tell whether an account exists.
    if (code === 'invalid_credentials' || code === 'email_not_confirmed'
        || /invalid login credentials|email not confirmed/i.test(signInErr?.message ?? '')) return await failed()
    console.error('kiosk-exit sign-in failed:', status, code)
    return json({ error: 'sign_in_failed' }, 502)
  }
  const userId = signIn.user.id
  const revoke = () => auth.auth.signOut({ scope: 'local' }).catch(() => {})
  const { data: member } = await admin.from('team_members').select('role')
    .eq('team_number', kiosk.team_number).eq('user_id', userId).maybeSingle()
  const role = (member as { role?: string } | null)?.role
  if (role !== 'team_admin' && role !== 'mentor') {
    await revoke()
    return await failed()
  }
  if (action === 'renew') {
    const { data: renewed, error: renewErr } = await admin.rpc('kiosk_renew_open', { p_kiosk: kiosk.id, p_actor: userId })
    await revoke()
    const out = renewed as { ok?: boolean; expires_at?: string; error?: string } | null
    if (renewErr || !out?.ok) return json({ error: out?.error === 'not_open' ? 'ended' : 'server' }, renewErr ? 500 : 409)
    return json({ renewed: true, expires_at: out.expires_at })
  }
  const { error: endErr } = await admin.rpc('kiosk_end', { p_kiosk: kiosk.id, p_actor: userId, p_reason: 'exit' })
  if (endErr) {
    console.error('kiosk_end failed:', endErr.code ?? 'unknown')
    await revoke()
    return json({ error: 'server' }, 500)
  }
  return json({
    ended: true,
    session: { access_token: signIn.session.access_token, refresh_token: signIn.session.refresh_token },
  })
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
