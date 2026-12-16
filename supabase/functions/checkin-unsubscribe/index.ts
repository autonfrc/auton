// checkin-unsubscribe — turns off the weekly check-in email from the link in
// its footer (owner, 2026-12-08). The page /checkin-off/<token> calls this
// when the person presses TURN OFF (never on load: school mail filters open
// every link in an email, and must not unsubscribe anyone).
//
// PUBLIC pattern (deploy with --no-verify-jwt), the same constraints as
// parent-unsubscribe: the 64-hex token (256 bits, from checkin_tokens) is the
// only credential and is regex-checked before any query; POST only (GET 405);
// no attempt lockout (a successful guess only turns an email off); the reply
// echoes nothing ({ success } only, never whose token it was). The change is
// one SQL function, checkin_unsubscribe(), service role only, which sets
// notification_prefs.prefs.weekly_checkin = false and keeps every other setting.
// The person turns it back on in Settings › Notifications.
import { createClient } from '@supabase/supabase-js'
import { withCors } from '../_shared/cors.ts'

const TOKEN_RE = /^[0-9a-f]{64}$/

Deno.serve(withCors(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  const body = await req.json().catch(() => null)
  const token = typeof body?.token === 'string' ? body.token : ''
  if (!TOKEN_RE.test(token)) return json({ success: false })

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const { data, error } = await admin.rpc('checkin_unsubscribe', { p_token: token })
  return json({ success: !error && data === true })
}))

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}
