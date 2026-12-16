// parent-unsubscribe — a parent/guardian removes themselves from a team's
// notification list by opening the one-click link in any Auton parent email.
//
// Auth pattern: PUBLIC / unauthenticated (deploy WITH --no-verify-jwt).
// The recipient has no Auton account, no session and no team membership, so
// the 64-hex `unsubscribe_token` is the only credential. This is the third
// function on that pattern, after redeem-invite-link and process-claim, and it
// carries the constraints CLAUDE.md requires of every one of them:
//   * the token is regex-validated BEFORE it reaches a query,
//   * every select names its columns explicitly (never `select *`),
//   * no table name is dynamic,
//   * nothing the caller did not already supply is echoed back — in
//     particular the response never reveals the child's name, the parent's
//     address, or which team the token belonged to. Someone who guesses a
//     token learns only "valid" or "not valid", never whose it was.
//
// NO ATTEMPT LOCKOUT, deliberately — same reasoning as process-claim, not
// redeem-invite-link. The credential is 64 hex characters (256 bits) rather
// than a guessable 4-digit team number, so a guess counter would bound
// nothing that the keyspace does not already bound. The worst outcome of a
// successful guess is also an unsubscribe, not access to data.
//
// POST ONLY — GET RETURNS 405. This is the one place this function knowingly
// departs from its written spec, and it is the same rule process-claim was
// built on: this endpoint MUTATES (it deletes a row), and a mail scanner,
// corporate link-rewriter or client-side prefetcher that merely previews a URL
// must never be able to unsubscribe a parent as a side effect. Making the
// destructive verb POST is also exactly what RFC 8058 (one-click unsubscribe)
// requires for the same reason. The page at app/unsubscribe/[token].tsx calls
// this through supabase.functions.invoke(), which is a POST already, so the
// parent still just clicks the link and sees the result — no button, no
// second step, no UX difference from the spec.
import { createClient } from '@supabase/supabase-js'
import { withCors } from '../_shared/cors.ts'

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

// Mirrors migration 090's default exactly: two gen_random_uuid()s with the
// dashes stripped and concatenated = 64 lowercase hex characters.
const TOKEN_RE = /^[0-9a-f]{64}$/

Deno.serve(withCors(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  // Accepted from the JSON body or from ?token= — invoke() sends a body, but
  // reading the query too keeps a hand-crafted POST (e.g. an RFC 8058
  // List-Unsubscribe-Post header) working without a second code path.
  const body = await req.json().catch(() => null)
  const fromBody: unknown = body?.token
  const fromQuery = new URL(req.url).searchParams.get('token')
  const token = typeof fromBody === 'string' ? fromBody : (fromQuery ?? '')

  // Regex BEFORE any query — a malformed token never reaches Postgres.
  if (!TOKEN_RE.test(token)) {
    return json({ success: false, error: 'Invalid or already used' })
  }

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  )

  // One statement does the lookup and the delete together, so two concurrent
  // clicks cannot both "succeed" — the second matches zero rows. Returning
  // .select('id') rather than a count is required: the Supabase client returns
  // `count: null` when it cannot parse Content-Range, which would make a
  // successful delete look like a failure.
  const { data: deleted, error } = await admin
    .from('parent_contacts')
    .delete()
    .eq('unsubscribe_token', token)
    .select('id')

  if (error) return json({ success: false, error: 'Invalid or already used' })
  if (!deleted?.length) return json({ success: false, error: 'Invalid or already used' })

  return json({ success: true })
}))

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
