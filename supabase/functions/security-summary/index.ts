// security-summary (owner, 2026-12-10): emails the weekly security check's
// summary (.github/workflows/security-weekly.yml) to support@autonfrc.com.
//
// Auth pattern: ADMIN (deploy WITH --no-verify-jwt). Authorization: Bearer
// <SYNC_ADMIN_KEY>, compared to the header only; no database client at all.
// The recipient is fixed. The body is accepted only when every field is a count
// or a plain finding name (_shared/securitySummary.ts), so nothing else can be
// put into the email. POST only. Logs nothing but the outcome.
import { withCors } from '../_shared/cors.ts'
import { sendEmail } from '../_shared/email.ts'
import { parseSummary, summarySubject, summaryText } from '../_shared/securitySummary.ts'

const SUPPORT = 'support@autonfrc.com'
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

Deno.serve(withCors(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  const auth = (req.headers.get('Authorization') ?? '').trim()
  const key = (Deno.env.get('SYNC_ADMIN_KEY') ?? '').trim()
  if (!key || auth !== `Bearer ${key}`) return json({ error: 'Unauthorized' }, 401)

  const raw = await req.text()
  if (raw.length > 8_000) return json({ error: 'Too large' }, 413)
  let body: unknown
  try { body = JSON.parse(raw) } catch { return json({ error: 'Bad request' }, 400) }
  const summary = parseSummary(body)
  if (!summary) return json({ error: 'Summary must hold counts and finding names only' }, 400)

  const res = await sendEmail(SUPPORT, summarySubject(summary), summaryText(summary))
  if (!res.ok) { console.error('security-summary: email failed'); return json({ error: 'Email failed' }, 502) }
  return json({ sent: true })
}))
