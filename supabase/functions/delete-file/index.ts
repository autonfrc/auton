// Deletes a team file: verifies authorization, removes the storage object,
// then removes the metadata row.
//
// Authorization: any team member (not pending_mentor) who can read the file.
// The row is looked up AS THE SIGNED-IN USER, so the file's read policy
// decides: a file outside chat is the whole team's, a chat file only belongs to
// people who can read its channel (migration 196), and an archived one is not
// found. Widened from uploader-or-mentor_admin -- deleting a team file is team
// work, not personal or mentor-gated, matching inventory_items' own
// team-member write posture (092).
//
// Order of operations:
//   1. Delete storage object first.
//      If this fails → both still exist → return error, nothing lost.
//   2. Delete metadata row second.
//      If this fails after storage delete → orphaned metadata row remains.
//      This is the safer failure mode: a stale row is non-critical (visible
//      to team but un-downloadable) vs. a hidden storage object consuming quota.
//      The partial failure is logged; a future cleanup pass can reconcile.

import { createClient } from '@supabase/supabase-js'
import { getMembership, isMember, isTeamReadOnly, READ_ONLY_MESSAGE } from '../_shared/access.ts'
import { withCors } from '../_shared/cors.ts'

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

Deno.serve(withCors(async (req) => {
  if (req.method === 'OPTIONS') return json({ ok: true })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const authHeader = req.headers.get('Authorization')
  if (!authHeader) return json({ error: 'No authorization header' }, 401)

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  )

  // ── Identity ──────────────────────────────────────────────────────────────
  const { data: { user }, error: authErr } = await admin.auth.getUser(
    authHeader.replace('Bearer ', ''),
  )
  if (authErr || !user) return json({ error: 'Invalid token' }, 401)

  const body = await req.json().catch(() => null)
  if (!body) return json({ error: 'Invalid JSON body' }, 400)

  const { file_id } = body
  if (typeof file_id !== 'string' || !file_id)
    return json({ error: 'file_id required' }, 400)

  // ── Fetch metadata, as the user: a file they can't read is not found ──────
  const asUser = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: file, error: fetchErr } = await asUser
    .from('team_files')
    .select('id, team_number, storage_path, filename')
    .eq('id', file_id)
    .maybeSingle()
  if (fetchErr || !file) return json({ error: 'File not found' }, 404)

  // ── Authorization: any team member (team-scoped) ──────────────────────────
  // Matches upload-file's own membership check exactly. pending_mentor is
  // still excluded -- an unapproved mentor has no standing on team_files
  // either way.
  if (!isMember(await getMembership(admin, file.team_number, user.id)))
    return json({ error: 'Not authorized to delete this file' }, 403)
  if (await isTeamReadOnly(admin, file.team_number)) return json({ error: READ_ONLY_MESSAGE, code: 'team_read_only' }, 403)

  // A file posted in chat is never destroyed here (migration 193): it leaves
  // the channel and the team's files, and stays in the message archive (team
  // admin and auditors only) until its row is purged after a year. A file chat
  // never used answers false and is deleted below. A trigger on team_files is
  // the backstop.
  const { data: kept, error: archErr } = await admin.rpc('archive_chat_file', { p_file: file.id, p_actor: user.id })
  if (archErr) {
    console.error('delete-file: archive step failed', archErr.code)
    return json({ error: 'Could not delete the file. Try again.' }, 500)
  }
  if (kept === true) return json({ deleted: true, archived: true })

  // ── 1. Delete storage object ──────────────────────────────────────────────
  const { error: storageErr } = await admin.storage
    .from('team-files')
    .remove([file.storage_path])
  if (storageErr)
    return json({ error: `Storage deletion failed: ${storageErr.message}` }, 500)

  // ── 2. Delete metadata row ────────────────────────────────────────────────
  const { error: dbErr } = await admin
    .from('team_files')
    .delete()
    .eq('id', file_id)
  if (dbErr) {
    // Storage object is gone; metadata row remains as an orphan.
    // Non-critical: the file is inaccessible and not consuming meaningful resources.
    // A future cleanup job or admin can remove the row via service_role.
    console.error('Metadata delete failed after storage delete:', dbErr.message, { file_id })
    return json({ deleted: true, warning: 'Storage removed; metadata cleanup pending' })
  }

  return json({ deleted: true })
}))

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
