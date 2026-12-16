// Registers a team_files metadata row after the client has successfully
// PUT-uploaded to the signed URL returned by upload-file.
//
// Hard steps performed here:
//   1. Re-verify team membership (never trust the client's claim)
//   2. Verify the storage object actually exists at storage_path
//   3. Sanitize filename (strip path separators, null bytes, control chars; cap 255)
//   4. Insert the team_files row

import { createClient } from '@supabase/supabase-js'
import { can, getMembership, isAdult, isMember, isTeamReadOnly, MODULE_OFF_MESSAGE, READ_ONLY_MESSAGE } from '../_shared/access.ts'
import { withCors } from '../_shared/cors.ts'
import { ALLOWED_MIME_TYPES, MAX_FILE_BYTES, TEAM_QUOTA_BYTES, mimeFitsExtension } from '../_shared/teamFileRules.ts'

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

// Hard sanitization — storage_path is a separate UUID so this is display-only,
// but a malicious filename must not be able to do anything regardless.
function sanitizeFilename(raw: string): string {
  return (
    raw
      .replace(/[/\\]/g, '')            // no path separators
      .replace(/\0/g, '')               // no null bytes
      // deno-lint-ignore no-control-regex
      .replace(/[\x00-\x1f\x7f]/g, '') // no ASCII control characters
      .trim()
      .slice(0, 255) ||                 // cap at 255 chars
    'file'                              // fallback if everything was stripped
  )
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

  const {
    team_number,
    filename,
    mime_type,
    size_bytes,
    storage_path,
    context    = 'files',
    context_id = null,
    title      = null,
  } = body

  // ── Input shape ───────────────────────────────────────────────────────────
  if (!Number.isInteger(team_number) || team_number <= 0)
    return json({ error: 'Invalid team_number' }, 400)
  if (typeof filename !== 'string' || !filename.trim())
    return json({ error: 'filename required' }, 400)
  if (typeof mime_type !== 'string')
    return json({ error: 'mime_type required' }, 400)
  if (!Number.isInteger(size_bytes) || size_bytes <= 0)
    return json({ error: 'size_bytes required' }, 400)
  // Only the path upload-file hands out: <team>/<uuid>.<ext>.
  if (typeof storage_path !== 'string'
      || !new RegExp(`^${team_number}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.[a-z0-9]{1,8}$`).test(storage_path))
    return json({ error: 'Invalid storage_path' }, 400)

  // ── Re-verify team membership ─────────────────────────────────────────────
  // A signed upload URL is a capability token — a user who somehow obtained
  // a URL for another team's path would be caught here.
  const membership = await getMembership(admin, team_number, user.id)
  if (!isMember(membership))
    return json({ error: 'Not a member of this team' }, 403)
  if (await isTeamReadOnly(admin, team_number)) return json({ error: READ_ONLY_MESSAGE, code: 'team_read_only' }, 403)

  // ── Budget receipt re-check (defense in depth for context='budget_funding'
  // / 'budget_expenses') ──────────────────────────────────────────────────
  // budget_funding/budget_expenses writes need the budget permission at the DB
  // (has_team_perm(team, 'budget'), migration 148). A receipt upload is the
  // write half of that same row, so it gets the identical gate. RLS on the table
  // row itself would reject an unauthorized insert regardless — this just
  // gives a clean 403 instead of letting an orphaned storage object get
  // created for a metadata row that RLS is about to refuse.
  if (context === 'budget_funding' || context === 'budget_expenses') {
    if (!can(membership, 'budget'))
      return json({ error: 'Budget access required' }, 403)
  }

  // ── Ideas editor re-check (defense in depth for context='ideas') ───────────
  // Mirrors is_idea_editor(): adults, holders of manage_projects_scouting, or a grant.
  if (context === 'ideas') {
    if (!isAdult(membership) && !can(membership, 'manage_projects_scouting')) {
      const { data: editGrant } = await admin
        .from('idea_members')
        .select('user_id')
        .eq('team_number', team_number)
        .eq('user_id', user.id)
        .maybeSingle()
      if (!editGrant)
        return json({ error: 'Idea board edit access required' }, 403)
    }
  }

  // A path that already belongs to a file is never registered again: the checks
  // below remove the stored object when they refuse it, which must not reach an
  // existing (possibly archived) file.
  const { data: owned, error: ownedErr } = await admin
    .from('team_files').select('id').eq('storage_path', storage_path).maybeSingle()
  if (ownedErr) return json({ error: 'Could not save the file. Try again.' }, 500)
  if (owned) return json({ error: 'This file is already saved.' }, 409)

  // ── Verify the storage object exists ─────────────────────────────────────
  // Protects against clients registering metadata for files that were never
  // actually uploaded (or failed mid-transfer).
  const folder   = storage_path.substring(0, storage_path.lastIndexOf('/'))
  const objName  = storage_path.substring(storage_path.lastIndexOf('/') + 1)
  const { data: listed, error: listErr } = await admin.storage
    .from('team-files')
    .list(folder, { search: objName })
  const stored = (listed ?? []).find((o: { name: string }) => o.name === objName)
  if (listErr || !stored)
    return json({ error: 'Storage object not found — did the upload complete?' }, 400)

  // L2 (2026-11-08): size and type come from what storage holds, never from
  // the request, so the per-file limit, the allowed types and the team quota
  // hold even for a client that lies to upload-file.
  const meta = (stored as { metadata?: { size?: number; mimetype?: string } }).metadata ?? {}
  const realSize = Number(meta.size)
  const realMime = String(meta.mimetype ?? '').toLowerCase().trim()
  const discard = async (error: string) => {
    await admin.storage.from('team-files').remove([storage_path])
    return json({ error }, 400)
  }
  if (!Number.isInteger(realSize) || realSize <= 0 || realSize > MAX_FILE_BYTES)
    return await discard(`File too large (max ${MAX_FILE_BYTES / 1024 / 1024} MB)`)
  if (!ALLOWED_MIME_TYPES.has(realMime))
    return await discard('File type not allowed')
  if (!mimeFitsExtension(realMime, storage_path.split('.').pop() ?? ''))
    return await discard('File type does not match its extension')
  const { data: existingFiles, error: usageErr } = await admin
    .from('team_files').select('size_bytes').eq('team_number', team_number)
  if (usageErr) return json({ error: 'Could not save the file. Try again.' }, 500)
  const usage = (existingFiles ?? []).reduce((sum: number, r: { size_bytes: number }) => sum + (r.size_bytes ?? 0), 0)
  if (usage + realSize > TEAM_QUOTA_BYTES)
    return await discard('Your team has used its file storage. Delete some files first.')

  // ── Sanitize filename (hard step — not just cosmetic) ────────────────────
  const cleanFilename = sanitizeFilename(filename)
  const cleanTitle = typeof title === 'string' && title.trim() ? sanitizeFilename(title) : null

  // ── Insert metadata row ───────────────────────────────────────────────────
  const { data: fileRow, error: insertErr } = await admin
    .from('team_files')
    .insert({
      team_number,
      uploader_id:  user.id,
      filename:     cleanFilename,
      title:        cleanTitle,
      storage_path,
      size_bytes:   realSize,
      mime_type:    realMime,
      context,
      context_id:   context_id ?? null,
    })
    .select()
    .single()

  if (insertErr) {
    // The feature this file belongs to is turned off (migration 202's trigger).
    if (/AUTON_MODULE_OFF/.test(insertErr.message ?? '')) return json({ error: MODULE_OFF_MESSAGE, code: 'module_off' }, 403)
    console.error('register-file insert failed:', insertErr.code)
    return json({ error: 'Could not save the file. Try again.' }, 500)
  }

  return json({ file: fileRow })
}))

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
