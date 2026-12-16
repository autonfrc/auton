// CORS for every Edge Function (security audit L3, 2026-11-08).
//
// Browsers may call these functions only from the app's own origin
// (APP_ORIGIN, https://app.autonfrc.com). The landing site (autonfrc.com) calls
// no function, so it is not allowed. CORS_DEV_ORIGINS is an optional function
// secret, comma-separated, for a local dev server (for example
// http://localhost:8081); it is never set in production.
//
// Requests without an Origin header (GitHub Actions, pg_net, curl) are not
// affected: CORS is enforced by browsers only.
import { APP_ORIGIN } from './origins.ts'

const ALLOWED = new Set<string>([
  APP_ORIGIN,
  ...(Deno.env.get('CORS_DEV_ORIGINS') ?? '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean),
])

const ALLOW_HEADERS = 'authorization, x-client-info, apikey, content-type'
const ALLOW_METHODS = 'POST, GET, OPTIONS'

export function isAllowedOrigin(origin: string | null): origin is string {
  return origin !== null && ALLOWED.has(origin)
}

// Wraps a Deno.serve handler: answers the preflight, and sets
// Access-Control-Allow-Origin on every response for an allowed origin only
// (replacing anything the handler set).
export function withCors(handler: (req: Request) => Response | Promise<Response>) {
  return async (req: Request): Promise<Response> => {
    const origin = req.headers.get('Origin')
    const allowed = isAllowedOrigin(origin)
    if (req.method === 'OPTIONS') {
      const headers: Record<string, string> = { Vary: 'Origin' }
      if (allowed) {
        headers['Access-Control-Allow-Origin'] = origin
        headers['Access-Control-Allow-Headers'] = ALLOW_HEADERS
        headers['Access-Control-Allow-Methods'] = ALLOW_METHODS
      }
      return new Response('ok', { headers })
    }
    const res = await handler(req)
    const headers = new Headers(res.headers)
    headers.delete('Access-Control-Allow-Origin')
    headers.set('Vary', 'Origin')
    if (allowed) {
      headers.set('Access-Control-Allow-Origin', origin)
      headers.set('Access-Control-Allow-Headers', ALLOW_HEADERS)
    }
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
  }
}
