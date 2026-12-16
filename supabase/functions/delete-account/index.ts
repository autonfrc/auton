// Permanently deletes the calling user's account.
//
// Order matters (rewritten 2026-10-13): read, delete the auth user (one
// transaction), then remove the avatar and write the audit record. The steps
// live in _shared/accountDeletion.ts since 2026-10-20, shared with
// account-lifecycle, which deletes accounts that have been on no team for 30
// days.
//
// What happens to content (migrations 143, 145 and 146): everything the user
// created for a team stays with the team with its author set to NULL, which
// the app shows as "Former member". That includes chat messages (no longer
// blanked), sign-ins and hour adjustments (an open session is clocked out),
// and files uploaded to the team-files bucket: those belong to the team, so
// this function does NOT touch them. The only personal file is the avatar, and
// that is the only Storage object removed here. The user's own rows
// (membership, reactions, votes, notifications, settings) cascade away.
//
// A dry run (confirm !== true) returns { warnings: [] }. A team admin gets 409
// code 'team_admin_must_transfer' from both calls: they transfer the role first.
import { createClient } from '@supabase/supabase-js'
import { deleteAccount } from '../_shared/accountDeletion.ts'
import { withCors } from '../_shared/cors.ts'

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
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

  const { data: { user }, error: authErr } = await admin.auth.getUser(
    authHeader.replace('Bearer ', ''),
  )
  if (authErr || !user) return json({ error: 'Invalid token' }, 401)

  const body = await req.json().catch(() => ({}))

  // The team admin must hand the role to another adult before deleting their
  // account (CTO correction 3, 2026-10-14), so a team is never left without an
  // admin this way. Checked on the dry run (so the screen can say so before the
  // confirm step) and again on the real call.
  const { data: adminRow } = await admin
    .from('team_members')
    .select('team_number')
    .eq('user_id', user.id)
    .eq('role', 'team_admin')
    .maybeSingle()
  if (adminRow) {
    return json({
      error: `You are the team admin of Team ${adminRow.team_number}. Transfer the team admin role to another adult in Settings before deleting your account.`,
      code: 'team_admin_must_transfer',
      team_number: adminRow.team_number,
    }, 409)
  }

  if (body?.confirm !== true) {
    return json({ warnings: [] })
  }

  // Read, delete, then clean up: see _shared/accountDeletion.ts for the order.
  const outcome = await deleteAccount(admin, user.id, 'self')
  if (!outcome.ok) {
    console.error('delete-account: deleteUser failed:', outcome.error)
    return json({ error: 'Could not delete your account. Nothing was changed.' }, 500)
  }

  return json({ deleted: true })
}))

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
