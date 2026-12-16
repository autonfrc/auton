// User-facing (verify_jwt: true). The second step of the student -> mentor
// change on the same team (migration 159). The team admin offers it first
// (set-role, mentor_offer); the student then confirms here, on their own
// account, that they are 18 or older. Both steps are required, and neither
// side can do the other's: only the team admin can offer, only the student can
// accept, and nobody can go straight to team admin (that stays transfer-only).
//
// Body: { team_number, adult_confirmed: true }   accept: the student becomes a
//                                                mentor (all permissions, like
//                                                an approved mentor), the offer
//                                                is cleared
//       { team_number, decline: true }           decline: the offer is cleared
//
// Their history keeps their name: sign-ins, hours and posts are untouched; only
// the membership row's role changes.
// Audit: role_change (actor = the student, from student to mentor, the offer's
// author and time, adult_confirmed) or mentor_offer_declined.
import { createClient } from '@supabase/supabase-js'
import { ALL_PERMISSIONS_ON, isTeamReadOnly, READ_ONLY_MESSAGE } from '../_shared/access.ts'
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
  const { data: { user }, error: authError } = await admin.auth.getUser(authHeader.replace('Bearer ', ''))
  if (authError || !user) return json({ error: 'Invalid token' }, 401)

  const body = await req.json().catch(() => null)
  const teamNumber: unknown = body?.team_number
  const decline = body?.decline === true
  if (typeof teamNumber !== 'number' || !teamNumber) return json({ error: 'team_number is required' }, 400)

  const { data: row } = await admin
    .from('team_members')
    .select('role, mentor_offered_at, mentor_offered_by')
    .eq('team_number', teamNumber)
    .eq('user_id', user.id)
    .maybeSingle()
  if (!row) return json({ error: "You're not on this team." }, 404)
  if (row.role !== 'student' || !row.mentor_offered_at) {
    return json({ error: 'There is no mentor offer for you on this team. Only the team admin can offer it.', code: 'no_offer' }, 409)
  }

  if (decline) {
    await admin.from('team_members').update({ mentor_offered_at: null, mentor_offered_by: null })
      .eq('team_number', teamNumber).eq('user_id', user.id).eq('role', 'student')
    await admin.from('notifications').delete()
      .eq('user_id', user.id).eq('team_number', teamNumber).eq('kind', 'mentor_offer')
    await admin.from('audit_log').insert({
      actor_id: user.id, action: 'mentor_offer_declined', subject_type: 'team_member', subject_id: user.id,
      detail: { team_number: teamNumber },
    })
    return json({ ok: true, declined: true })
  }

  if (body?.adult_confirmed !== true) {
    return json({
      error: 'Mentors must be adults. Confirm that you are 18 or older to become a mentor.',
      code: 'adult_confirmation_required',
    }, 400)
  }
  if (await isTeamReadOnly(admin, teamNumber)) return json({ error: READ_ONLY_MESSAGE, code: 'team_read_only' }, 403)

  // The guarded update is the whole change: still a student, still offered.
  const { data: changed, error: updErr } = await admin
    .from('team_members')
    .update({ role: 'mentor', ...ALL_PERMISSIONS_ON, mentor_offered_at: null, mentor_offered_by: null })
    .eq('team_number', teamNumber)
    .eq('user_id', user.id)
    .eq('role', 'student')
    .not('mentor_offered_at', 'is', null)
    .select('user_id')
  if (updErr || !changed || changed.length !== 1) {
    return json({ error: 'Could not change your role. Try again.' }, 500)
  }

  await admin.from('notifications').delete()
    .eq('user_id', user.id).eq('team_number', teamNumber).eq('kind', 'mentor_offer')
  await admin.from('audit_log').insert({
    actor_id: user.id,
    action: 'role_change',
    subject_type: 'team_member',
    subject_id: user.id,
    detail: {
      team_number: teamNumber, from: 'student', to: 'mentor', via: 'mentor_offer_accepted',
      offered_by: row.mentor_offered_by, offered_at: row.mentor_offered_at, adult_confirmed: true,
    },
  })
  return json({ ok: true, role: 'mentor' })
}))

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
