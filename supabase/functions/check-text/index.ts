// check-text (owner, 2026-12-10): the app's keyword pre-check, run on the server
// so the word lists never ship in the app (lib/contentGuard.ts guardContent /
// checkTexts). It replaces the app-side matcher; the database triggers
// (migrations 117 and 153) and submit-content / submit-message still enforce
// every write, so this is a UX check, not the control.
//
// Auth pattern: PUBLIC (deploy WITH --no-verify-jwt): the sign-up form calls it
// before an account exists, and this project's anon key is a publishable key,
// not a JWT, so the gateway's JWT check would refuse it. A signed-in caller is
// identified from their own access token (admin.auth.getUser) and nothing else.
// Guards, like the other public functions: POST only, browser CORS limited to
// APP_ORIGIN (withCors), a 120 KB body cap, at most 200 texts and 100,000
// characters, a per-instance rate limit (by user, else by a hash of the IP that
// is never stored or logged). It answers { category } with one of profanity,
// slur, harassment, self_harm or null, and echoes nothing the caller did not send.
//
// Harassment from a signed-in member (and flag !== false) raises the safety flag
// here, as flag-blocked-text did: detection happens on the server, always as the
// caller, on the caller's own team, at most 10 flags per user per hour, so a
// caller can only ever flag their own words. flag-blocked-text stays deployed for
// app versions still open in a browser.
import { createClient } from '@supabase/supabase-js'
import { checkAll, detectSafety } from '../_shared/contentFilter.ts'
import { inBackground, raiseFlag, sendFlagAlerts } from '../_shared/safety.ts'
import { withCors } from '../_shared/cors.ts'

const WINDOW_MS = 60_000
const PER_WINDOW = 60
const HOURLY_FLAG_LIMIT = 10
const MAX_TEXTS = 200
const MAX_CHARS = 100_000
const seen = new Map<string, { start: number; n: number }>()

async function limited(key: string): Promise<boolean> {
  const now = Date.now()
  const w = seen.get(key)
  if (!w || now - w.start > WINDOW_MS) { seen.set(key, { start: now, n: 1 }); if (seen.size > 5000) seen.clear(); return false }
  w.n++
  return w.n > PER_WINDOW
}

async function ipKey(req: Request): Promise<string> {
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'none'
  return 'ip:' + [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ip)))].slice(0, 8).join('.')
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

Deno.serve(withCors(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  const raw = await req.text()
  if (raw.length > 120_000) return json({ error: 'Too large' }, 413)
  let body: { texts?: unknown; path?: unknown; flag?: unknown }
  try { body = JSON.parse(raw) } catch { return json({ error: 'Bad request' }, 400) }
  const texts = body?.texts
  if (!Array.isArray(texts) || texts.length === 0 || texts.length > MAX_TEXTS || !texts.every((t) => typeof t === 'string')) {
    return json({ error: 'texts must be a list of strings' }, 400)
  }
  if ((texts as string[]).reduce((n, t) => n + t.length, 0) > MAX_CHARS) return json({ error: 'Too large' }, 413)

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  // Signed in or not: only a valid access token names a user.
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  let userId: string | null = null
  if (token.startsWith('eyJ')) {
    const { data } = await admin.auth.getUser(token).catch(() => ({ data: { user: null } }))
    userId = data.user?.id ?? null
  }
  if (await limited(userId ? 'u:' + userId : await ipKey(req))) return json({ error: 'Too many requests' }, 429)

  const result = checkAll(texts as string[])
  const category = result.category ?? null

  if (category === 'harassment' && userId && body.flag !== false) {
    const text = (texts as string[]).find((t) => detectSafety(t)?.category === 'harassment')
    const hit = text ? detectSafety(text) : null
    if (text && hit) {
      try {
        const { data: member } = await admin.from('team_members').select('team_number')
          .eq('user_id', userId).in('role', ['team_admin', 'mentor', 'student']).maybeSingle()
        const since = new Date(Date.now() - 3600_000).toISOString()
        const { count } = member
          ? await admin.from('safety_flags').select('id', { count: 'exact', head: true }).eq('user_id', userId).gte('created_at', since)
          : { count: HOURLY_FLAG_LIMIT }
        if (member && (count ?? 0) < HOURLY_FLAG_LIMIT) {
          const path = body.path
          const safePath = typeof path === 'string' && /^\/[A-Za-z0-9/_\-[\]?=&.%]{0,200}$/.test(path) ? path : null
          const flagId = await raiseFlag(admin, {
            team: member.team_number, user: userId, category: 'harassment', phrase: hit.phrase, text,
            context: safePath ? { path: safePath } : {}, blocked: true,
          })
          if (flagId) await inBackground(sendFlagAlerts(admin, [flagId]))
        }
      } catch (e) {
        // The notice still shows; the flag is best-effort here (a hand-made write
        // that skips the app still reaches the database trigger, which flags it).
        console.error('check-text flag failed:', e instanceof Error ? e.message : String(e))
      }
    }
  }
  return json({ category })
}))
