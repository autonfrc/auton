// User-facing (verify_jwt: true). An existing account with no team joins one
// with a code (a new account joins at sign-up instead; migration 149).
//   student code -> student
//   mentor code  -> pending_mentor, only with adult_confirmed: true (mentors are
//                   adults); the team admin approves it (approve-mentor)
// Lead codes no longer exist (migration 148).
import { createClient } from '@supabase/supabase-js'
import { withCors } from '../_shared/cors.ts'
import { clientError } from '../_shared/errors.ts'

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

// The canonical form codes are stored and compared in (migration 174, lib/joinCode.ts):
// case and spaces ignored, O read as 0, I and L as 1, S as 5, B as 8.
function canonJoinCode(raw: string): string {
  return raw.replace(/[^A-Za-z0-9]/g, '').toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/S/g, '5').replace(/B/g, '8')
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
  const code: string | undefined = body?.code
  const adultConfirmed = body?.adult_confirmed === true

  if (!code || typeof code !== 'string') return json({ error: 'code is required' }, 400)

  // Look up active join code
  const { data: joinCode } = await admin
    .from('join_codes')
    .select('id, team_number, type')
    .eq('code', canonJoinCode(code))
    .eq('active', true)
    .single()

  if (!joinCode || (joinCode.type !== 'student' && joinCode.type !== 'mentor')) {
    return json({ error: "That code isn't valid. Ask your mentor or team admin for your team's student code or mentor code." }, 404)
  }

  const teamNumber: number = joinCode.team_number
  const codeType: 'student' | 'mentor' = joinCode.type

  if (codeType === 'mentor' && !adultConfirmed) {
    return json({
      error: 'Mentors must be adults. Confirm that you are 18 or older to join as a mentor.',
      code: 'adult_confirmation_required',
    }, 400)
  }

  // Fetch team info
  const { data: team } = await admin
    .from('teams')
    .select('team_number, name, status')
    .eq('team_number', teamNumber)
    .single()

  if (!team || team.status === 'orphaned') return json({ error: 'Team not available' }, 410)

  // One team per account (2026-10-13). The client already refuses this, but a
  // direct call with another team's code used to create a second membership.
  // A pending_mentor row on another team counts too. Migration 144's unique
  // index on team_members.user_id is the database-level guarantee behind this.
  const { data: otherTeams } = await admin
    .from('team_members')
    .select('team_number')
    .eq('user_id', user.id)
    .neq('team_number', teamNumber)
    .limit(1)
  if (otherTeams && otherTeams.length > 0) {
    return json({ error: "You're already on a team. Leave your current team first." }, 409)
  }

  // Check existing membership
  const { data: existing } = await admin
    .from('team_members')
    .select('role')
    .eq('team_number', teamNumber)
    .eq('user_id', user.id)
    .single()

  if (existing && existing.role !== 'pending_mentor') {
    return json({ status: 'already_member', role: existing.role })
  }

  const { data: profile } = await admin
    .from('profiles')
    .select('id')
    .eq('id', user.id)
    .single()

  if (!profile) return json({ error: 'Profile not found' }, 404)

  let role: string
  let auditDetail: Record<string, unknown>

  if (codeType === 'student') {
    role = 'student'
    auditDetail = { code_type: 'student', team_number: teamNumber }
  } else {
    // Mentor code: pending until the team admin approves (approve-mentor).
    role = 'pending_mentor'
    auditDetail = { code_type: 'mentor', result: 'pending_mentor', adult_confirmed: true, team_number: teamNumber }
  }

  // Upsert membership (handles re-joining or replacing a stale pending row)
  const { error: insertError } = await admin
    .from('team_members')
    .upsert(
      { team_number: teamNumber, user_id: user.id, role, joined_at: new Date().toISOString() },
      { onConflict: 'team_number,user_id' },
    )

  // 23505 here is team_members_one_team_per_user: a second membership raced in
  // between the check above and this write.
  if (insertError?.code === '23505') {
    return json({ error: "You're already on a team. Leave your current team first." }, 409)
  }
  if (insertError) return json({ error: clientError(insertError, 'Could not join the team. Try again.', 'join-team') }, 500)

  // The team admin approves mentors, so they are the one told.
  if (role === 'pending_mentor') {
    const { data: admins } = await admin
      .from('team_members')
      .select('user_id')
      .eq('team_number', teamNumber)
      .eq('role', 'team_admin')

    if (admins && admins.length > 0) {
      await admin.from('notifications').insert(
        admins.map((a: { user_id: string }) => ({
          user_id: a.user_id,
          kind: 'pending_mentor_request',
          payload: { team_number: teamNumber, user_id: user.id },
          team_number: teamNumber,
        })),
      )
    }
  }

  // Audit log
  await admin.from('audit_log').insert({
    actor_id: user.id,
    action: 'team_join',
    subject_type: 'team',
    subject_id: String(teamNumber),
    detail: auditDetail,
  })

  return json({ status: role === 'pending_mentor' ? 'pending_mentor' : 'joined', role })
}))

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
