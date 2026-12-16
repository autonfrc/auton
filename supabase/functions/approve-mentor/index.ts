// User-facing (verify_jwt: true). The TEAM ADMIN approves or declines a pending
// mentor (migration 148: approving mentors is adults-only and belongs to the
// team admin alone, never a permission). Approval makes them a mentor, and a
// mentor holds all five permissions by role (migration 166): schedule,
// projects and scouting, roster, budget and messaging parents. There are no
// per-mentor toggles.
import { createClient } from '@supabase/supabase-js'
import { ALL_PERMISSIONS_ON, getMembership, isTeamAdmin } from '../_shared/access.ts'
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
  const teamNumber: number | undefined = body?.team_number
  const targetUserId: string | undefined = body?.target_user_id
  const approve: boolean | undefined = body?.approve

  if (!teamNumber || typeof teamNumber !== 'number') return json({ error: 'team_number is required' }, 400)
  if (!targetUserId || typeof targetUserId !== 'string') return json({ error: 'target_user_id is required' }, 400)
  if (typeof approve !== 'boolean') return json({ error: 'approve (boolean) is required' }, 400)

  if (!isTeamAdmin(await getMembership(admin, teamNumber, user.id))) {
    return json({ error: 'Only the team admin can approve or decline mentors.' }, 403)
  }

  const targetMembership = await getMembership(admin, teamNumber, targetUserId)
  if (!targetMembership || targetMembership.role !== 'pending_mentor') {
    return json({ error: 'User is not a pending mentor for this team' }, 404)
  }

  if (approve) {
    // Mentors are adults by their own confirmation at sign-up and by the team
    // admin's approval here. There is no platform-level age check.
    const { error: updErr } = await admin
      .from('team_members')
      .update({ role: 'mentor', ...ALL_PERMISSIONS_ON })
      .eq('team_number', teamNumber)
      .eq('user_id', targetUserId)
      .eq('role', 'pending_mentor')
    if (updErr) return json({ error: 'Could not approve this mentor. Try again.' }, 500)

    await admin.from('notifications').insert({
      user_id: targetUserId,
      kind: 'mentor_approved',
      team_number: teamNumber,
      payload: { team_number: teamNumber, approved_by: user.id },
    })

    await admin.from('audit_log').insert({
      actor_id: user.id,
      action: 'role_change',
      subject_type: 'team_member',
      subject_id: targetUserId,
      detail: { team_number: teamNumber, from: 'pending_mentor', to: 'mentor' },
    })

    return json({ approved: true, target_user_id: targetUserId })
  } else {
    await admin
      .from('team_members')
      .delete()
      .eq('team_number', teamNumber)
      .eq('user_id', targetUserId)

    await admin.from('notifications').insert({
      user_id: targetUserId,
      kind: 'mentor_rejected',
      team_number: teamNumber,
      payload: { team_number: teamNumber, rejected_by: user.id },
    })

    await admin.from('audit_log').insert({
      actor_id: user.id,
      action: 'role_change',
      subject_type: 'team_member',
      subject_id: targetUserId,
      detail: { team_number: teamNumber, from: 'pending_mentor', to: 'rejected' },
    })

    return json({ approved: false, target_user_id: targetUserId })
  }
}))

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
