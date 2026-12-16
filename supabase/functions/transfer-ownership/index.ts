// transfer-ownership — the team admin hands the role to another adult (migration 148)
//
// Auth pattern: user-facing (verify_jwt: true in config.toml)
// Caller:  the team admin of the team
// Target:  an approved mentor (an adult) of the same team; a backup admin is a
//          mentor too and stops being the backup when they take over
//
// Roles and permissions are protected by the team_members_access_immutable
// trigger, which blocks every JWT-bearing caller. The swap runs in
// transfer_team_admin(), callable by service_role only, which is what makes this
// function the one sanctioned path. The team admin must transfer before they can
// leave the team or delete their account.
//
// Audit: every transfer writes audit_log (owner_transferred, from -> to).

import { createClient } from '@supabase/supabase-js'
import { getMembership, isTeamAdmin } from '../_shared/access.ts'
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

  const { data: { user }, error: authError } = await admin.auth.getUser(
    authHeader.replace('Bearer ', ''),
  )
  if (authError || !user) return json({ error: 'Invalid token' }, 401)

  const body = await req.json().catch(() => null)
  const teamNumber: unknown = body?.team_number
  const targetUserId: unknown = body?.target_user_id

  if (typeof teamNumber !== 'number' || !teamNumber)
    return json({ error: 'team_number is required' }, 400)
  if (typeof targetUserId !== 'string' || !targetUserId)
    return json({ error: 'target_user_id is required' }, 400)

  // ── 1. Caller must be the team admin ─────────────────────────────────────────
  if (!isTeamAdmin(await getMembership(admin, teamNumber, user.id)))
    return json({ error: 'Only the team admin can transfer the role.' }, 403)

  if (targetUserId === user.id)
    return json({ error: 'You are already the team admin.' }, 400)

  // ── 2. Target must be an approved adult mentor of the same team ──────────────
  // Adults only: a student can never become team admin (migration 148).
  const target = await getMembership(admin, teamNumber, targetUserId)
  if (!target || target.role !== 'mentor')
    return json({ error: 'The new team admin must be an approved adult mentor on this team.' }, 400)

  // ── 3. Apply the transfer in one database transaction (transfer_team_admin,
  // migration 148): the old admin becomes a mentor with every permission, the new
  // one becomes team admin. The team is never without an admin in between. ─────
  const { error: rpcErr } = await admin.rpc('transfer_team_admin', {
    p_team: teamNumber, p_from: user.id, p_to: targetUserId,
  })
  if (rpcErr) return json({ error: 'Could not transfer the role. Try again.' }, 500)

  // ── 4. Audit log ──────────────────────────────────────────────────────────────
  await admin.from('audit_log').insert({
    actor_id: user.id,
    action: 'owner_transferred',
    subject_type: 'team',
    subject_id: String(teamNumber),
    detail: { from: user.id, to: targetUserId },
  })

  return json({ transferred: true })
}))

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
