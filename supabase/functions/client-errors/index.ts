// client-errors (owner, 2026-11-24; migration 181): the app's error reports.
//
// Auth pattern: PUBLIC (deploy WITH --no-verify-jwt). The app sends no session
// and no user identity: a report is anonymous by design. Guards, like the other
// public functions: POST only, browser CORS limited to APP_ORIGIN (withCors),
// a 6 KB body cap, every field validated and scrubbed server-side
// (_shared/clientErrors.ts) before it reaches the database, a per-instance
// rate limit by a hash of the caller's IP that is never stored or logged, and
// caps in record_client_error() (500 new reports a day, 10,000 in all). It answers 204
// with no body and echoes nothing. Logs hold counts only.
import { createClient } from '@supabase/supabase-js'
import { withCors } from '../_shared/cors.ts'
import { cleanReport, fingerprint, type ClientErrorIn } from '../_shared/clientErrors.ts'

const WINDOW_MS = 60_000
const PER_WINDOW = 20
const seen = new Map<string, { start: number; n: number }>()

async function limited(req: Request): Promise<boolean> {
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim()
  if (!ip) return false
  const key = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ip)))].slice(0, 8).join('.')
  const now = Date.now()
  const w = seen.get(key)
  if (!w || now - w.start > WINDOW_MS) { seen.set(key, { start: now, n: 1 }); if (seen.size > 5000) seen.clear(); return false }
  w.n++
  return w.n > PER_WINDOW
}

const empty = (s: number) => new Response(null, { status: s })

Deno.serve(withCors(async (req) => {
  if (req.method !== 'POST') return empty(405)
  const body = await req.text()
  if (body.length > 6_000) return empty(413)
  if (await limited(req)) return empty(429)
  let parsed: unknown
  try { parsed = JSON.parse(body) } catch { return empty(400) }
  if (!parsed || typeof parsed !== 'object') return empty(400)
  const report = cleanReport(parsed as ClientErrorIn)
  if (!report) return empty(400)
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const { error } = await admin.rpc('record_client_error', {
    p_fingerprint: await fingerprint(report), p_type: report.type, p_message: report.message, p_frames: report.frames,
    p_route: report.route, p_build: report.build, p_browser: report.browser, p_os: report.os,
  })
  if (error) console.log('client-errors: store failed')
  return empty(204)
}))
