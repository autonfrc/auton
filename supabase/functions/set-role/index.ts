// set-role — student permissions, the student-lead label, the backup admin and
// the mentor offer. The function keeps its old name so no stale copy of an
// older version stays deployed under it.
//
// Auth pattern: user-facing (verify_jwt: true)
//
// Role model (migration 166, owner's decision 2026-11-10): the team admin and
// every mentor hold all five permissions by role, so a mentor has no toggles
// here. Permissions are set only on a STUDENT, and only while they carry the
// student-lead label.
//
// Body: { team_number, target_user_id, student_lead: boolean, permissions? }
//    or { team_number, target_user_id, permissions }        (a student lead)
//    or { team_number, target_user_id, backup_admin: boolean }
//    or { team_number, target_user_id, mentor_offer: boolean }   (on its own)
//
//   student_lead / permissions: ANY ADULT of the team (the team admin or a
//     mentor), never a student whatever they hold. Target: a student. Turning
//     the label off clears the student's permissions (database trigger).
//     permissions: any of manage_schedule, manage_projects_scouting,
//     manage_roster, budget, message_parents. (Parent contact addresses are
//     adults-only by role and are never a permission.)
//   backup_admin: THE TEAM ADMIN only; target a mentor. Naming a new backup
//     clears the previous one; there is at most one per team.
//   mentor_offer: THE TEAM ADMIN only; target a student. It takes effect only
//     when the student confirms on their own account that they are 18 or
//     older (accept-mentor-role). Mentor -> team admin stays transfer-only.
//
// Roles never change here.
// Side effects: the permissions_changed notification fires from a trigger.
// Audit: permissions_changed (actor, target, the new values); mentor_offer
// (actor, target, offered); student_lead_changed (actor, target, student_lead).

import { createClient } from '@supabase/supabase-js'
import { getMembership, isAdult, isTeamAdmin } from '../_shared/access.ts'
import { withCors } from '../_shared/cors.ts'

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const PERMISSION_COLUMNS: Record<string, string> = {
  manage_schedule: 'perm_manage_schedule',
  manage_projects_scouting: 'perm_manage_projects_scouting',
  manage_roster: 'perm_manage_roster',
  budget: 'perm_budget',
  message_parents: 'perm_message_parents',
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
  const permissions: unknown = body?.permissions
  const backupAdmin: unknown = body?.backup_admin
  const mentorOffer: unknown = body?.mentor_offer
  const studentLead: unknown = body?.student_lead

  if (typeof teamNumber !== 'number' || !teamNumber) return json({ error: 'team_number is required' }, 400)
  if (typeof targetUserId !== 'string' || !targetUserId) return json({ error: 'target_user_id is required' }, 400)
  if (permissions !== undefined && (typeof permissions !== 'object' || permissions === null || Array.isArray(permissions))) {
    return json({ error: 'permissions must be an object' }, 400)
  }
  if (backupAdmin !== undefined && typeof backupAdmin !== 'boolean') {
    return json({ error: 'backup_admin must be true or false' }, 400)
  }

  // ── The mentor offer (on its own) ──────────────────────────────────────────
  if (mentorOffer !== undefined) {
    if (typeof mentorOffer !== 'boolean') return json({ error: 'mentor_offer must be true or false' }, 400)
    if (permissions !== undefined || backupAdmin !== undefined || studentLead !== undefined) {
      return json({ error: 'Send the mentor offer on its own.' }, 400)
    }
    if (!isTeamAdmin(await getMembership(admin, teamNumber, user.id))) {
      return json({ error: 'Only the team admin can change someone to a mentor.' }, 403)
    }
    const target = await getMembership(admin, teamNumber, targetUserId)
    if (!target) return json({ error: 'That person is not on this team.' }, 404)
    if (target.role !== 'student') {
      return json({ error: 'Only a student can be changed to a mentor.' }, 409)
    }
    const { data: offered, error: offerErr } = await admin
      .from('team_members')
      .update(mentorOffer
        ? { mentor_offered_at: new Date().toISOString(), mentor_offered_by: user.id }
        : { mentor_offered_at: null, mentor_offered_by: null })
      .eq('team_number', teamNumber)
      .eq('user_id', targetUserId)
      .eq('role', 'student')
      .select('user_id')
    if (offerErr || !offered || offered.length !== 1) return json({ error: 'Could not save the change. Try again.' }, 500)

    await admin.from('notifications').delete()
      .eq('user_id', targetUserId).eq('team_number', teamNumber).eq('kind', 'mentor_offer')
    if (mentorOffer) {
      await admin.from('notifications').insert({
        user_id: targetUserId, kind: 'mentor_offer', team_number: teamNumber, payload: { team_number: teamNumber },
      })
    }
    await admin.from('audit_log').insert({
      actor_id: user.id,
      action: 'mentor_offer',
      subject_type: 'team_member',
      subject_id: targetUserId,
      detail: { team_number: teamNumber, offered: mentorOffer },
    })
    return json({ ok: true, member: { user_id: targetUserId, role: 'student', mentor_offer: mentorOffer } })
  }

  const update: Record<string, boolean> = {}
  for (const [key, value] of Object.entries((permissions ?? {}) as Record<string, unknown>)) {
    const column = PERMISSION_COLUMNS[key]
    if (!column) return json({ error: `Unknown permission: ${key}` }, 400)
    if (typeof value !== 'boolean') return json({ error: `${key} must be true or false` }, 400)
    update[column] = value
  }

  // ── The Student lead label (migration 163) ─────────────────────────────────
  if (studentLead !== undefined) {
    if (typeof studentLead !== 'boolean') return json({ error: 'student_lead must be true or false' }, 400)
    if (backupAdmin !== undefined) return json({ error: 'The backup admin is a mentor, not a student lead.' }, 400)
    // Any adult (team admin or mentor); never a student, whatever they hold.
    if (!isAdult(await getMembership(admin, teamNumber, user.id))) {
      return json({ error: 'Only the team admin or a mentor can change this.' }, 403)
    }
    const target = await getMembership(admin, teamNumber, targetUserId)
    if (!target) return json({ error: 'That person is not on this team.' }, 404)
    if (target.role !== 'student') return json({ error: 'Only a student can be a student lead.' }, 409)

    const { data: changed, error: leadErr } = await admin
      .from('team_members')
      .update({ ...update, is_student_lead: studentLead })
      .eq('team_number', teamNumber)
      .eq('user_id', targetUserId)
      .eq('role', 'student')
      .select('perm_manage_schedule, perm_manage_projects_scouting, perm_manage_roster, perm_budget, perm_message_parents, is_backup_admin, is_student_lead')
    if (leadErr || !changed || changed.length !== 1) return json({ error: 'Could not save the change. Try again.' }, 500)

    await admin.from('audit_log').insert({
      actor_id: user.id,
      action: 'student_lead_changed',
      subject_type: 'team_member',
      subject_id: targetUserId,
      detail: { team_number: teamNumber, student_lead: studentLead },
    })
    if (Object.keys(update).length > 0) {
      const { is_student_lead: _lead, ...perms } = changed[0]
      await admin.from('audit_log').insert({
        actor_id: user.id,
        action: 'permissions_changed',
        subject_type: 'team_member',
        subject_id: targetUserId,
        detail: { team_number: teamNumber, role: 'student', ...perms },
      })
    }
    return json({ ok: true, member: { user_id: targetUserId, role: 'student', ...changed[0] } })
  }
  const hasPerms = Object.keys(update).length > 0
  if (hasPerms && typeof backupAdmin === 'boolean') {
    return json({ error: 'Send the backup admin on its own.' }, 400)
  }
  if (typeof backupAdmin === 'boolean') update.is_backup_admin = backupAdmin
  if (Object.keys(update).length === 0) return json({ error: 'Nothing to change' }, 400)

  const caller = await getMembership(admin, teamNumber, user.id)
  if (hasPerms ? !isAdult(caller) : !isTeamAdmin(caller)) {
    return json({ error: hasPerms
      ? "Only the team admin or a mentor can change a student's permissions."
      : 'Only the team admin can name the backup admin.' }, 403)
  }

  const target = await getMembership(admin, teamNumber, targetUserId)
  if (!target) return json({ error: 'That person is not on this team.' }, 404)
  if (target.role === 'team_admin') {
    return json({ error: 'The team admin always has every permission. Transfer the role in Settings to change who the team admin is.' }, 403)
  }
  if (target.role === 'pending_mentor') {
    return json({ error: 'Approve this mentor first.' }, 409)
  }
  if (hasPerms && target.role === 'mentor') {
    return json({ error: 'Mentors hold every permission by role.' }, 409)
  }
  if (hasPerms && !target.is_student_lead) {
    return json({ error: 'Make them a student lead first.' }, 409)
  }
  if (update.is_backup_admin === true && target.role !== 'mentor') {
    return json({ error: 'The backup admin must be an adult mentor.' }, 403)
  }

  // A new backup replaces the old one (at most one per team, migration 148).
  if (update.is_backup_admin === true) {
    await admin
      .from('team_members')
      .update({ is_backup_admin: false })
      .eq('team_number', teamNumber)
      .eq('is_backup_admin', true)
      .neq('user_id', targetUserId)
  }

  const { data: updated, error: updErr } = await admin
    .from('team_members')
    .update(update)
    .eq('team_number', teamNumber)
    .eq('user_id', targetUserId)
    .in('role', ['mentor', 'student'])
    .select('perm_manage_schedule, perm_manage_projects_scouting, perm_manage_roster, perm_budget, perm_message_parents, is_backup_admin')
  if (updErr || !updated || updated.length !== 1) {
    return json({ error: 'Could not save the change. Try again.' }, 500)
  }

  await admin.from('audit_log').insert({
    actor_id: user.id,
    action: 'permissions_changed',
    subject_type: 'team_member',
    subject_id: targetUserId,
    detail: { team_number: teamNumber, role: target.role, ...updated[0] },
  })

  return json({ ok: true, member: { user_id: targetUserId, role: target.role, ...updated[0] } })
}))

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
