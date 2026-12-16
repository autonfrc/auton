// Validates a pending upload and returns a short-lived signed upload URL.
//
// The Edge Function body size limit (~6 MB on Supabase's managed platform)
// means large files cannot be sent through Deno. Instead this function
// validates everything server-side and returns a Supabase Storage signed
// upload URL. The client PUT-uploads the file bytes directly to storage,
// then calls register-file to persist the metadata row.
//
// Security gates enforced HERE (not just client-side):
//   - JWT identity + team membership
//   - MIME type allowlist
//   - File extension allowlist (catches application/octet-stream spoofing)
//   - 25 MB per-file hard limit
//   - 2 GB per-team quota (configurable constant; no migration to change)

import { createClient } from '@supabase/supabase-js'
import { can, getMembership, isAdult, isMember, isTeamReadOnly, READ_ONLY_MESSAGE } from '../_shared/access.ts'
import { withCors } from '../_shared/cors.ts'
import { ALLOWED_EXTENSIONS, ALLOWED_MIME_TYPES, MAX_FILE_BYTES, TEAM_QUOTA_BYTES, mimeFitsExtension } from '../_shared/teamFileRules.ts'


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

  const {
    team_number,
    filename,
    mime_type,
    size_bytes,
    context    = 'files',
    context_id = null,
  } = body

  // ── Input shape ───────────────────────────────────────────────────────────
  if (!Number.isInteger(team_number) || team_number <= 0)
    return json({ error: 'Invalid team_number' }, 400)
  if (typeof filename !== 'string' || !filename.trim())
    return json({ error: 'filename required' }, 400)
  if (typeof mime_type !== 'string')
    return json({ error: 'mime_type required' }, 400)
  if (!Number.isInteger(size_bytes) || size_bytes <= 0)
    return json({ error: 'size_bytes must be a positive integer' }, 400)

  // ── Per-file size limit ───────────────────────────────────────────────────
  if (size_bytes > MAX_FILE_BYTES)
    return json({ error: `File too large (max ${MAX_FILE_BYTES / 1024 / 1024} MB)` }, 400)

  // ── MIME type allowlist ───────────────────────────────────────────────────
  const mime = mime_type.toLowerCase().trim()
  if (!ALLOWED_MIME_TYPES.has(mime))
    return json({ error: `File type not allowed: ${mime}` }, 400)

  // ── Extension allowlist (required when MIME is the generic octet-stream) ──
  const ext = filename.trim().split('.').pop()?.toLowerCase() ?? ''
  if (mime === 'application/octet-stream' && !ALLOWED_EXTENSIONS.has(ext))
    return json({ error: `File extension not allowed: .${ext}` }, 400)
  // Even for known MIMEs we require a recognizable extension to keep storage clean
  if (!ALLOWED_EXTENSIONS.has(ext))
    return json({ error: `File extension not allowed: .${ext}` }, 400)
  // The type must fit the extension (octet-stream only for CAD files).
  if (!mimeFitsExtension(mime, ext))
    return json({ error: `A .${ext} file can't be uploaded as ${mime}` }, 400)

  // ── Team membership ───────────────────────────────────────────────────────
  const membership = await getMembership(admin, team_number, user.id)
  if (!isMember(membership))
    return json({ error: 'Not a member of this team' }, 403)
  if (await isTeamReadOnly(admin, team_number)) return json({ error: READ_ONLY_MESSAGE, code: 'team_read_only' }, 403)

  // ── Ideas editor check + per-card file cap (context='ideas' only) ─────────
  // For all other contexts (chat, meeting_report, etc.) team membership is sufficient.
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

    const MAX_IDEA_CARD_FILES = 10
    const { count: ideaFileCount, error: countErr } = await admin
      .from('team_files')
      .select('id', { count: 'exact', head: true })
      .eq('context', 'ideas')
      .eq('context_id', context_id)
    if (countErr) return json({ error: 'Failed to check file count' }, 500)
    if ((ideaFileCount ?? 0) >= MAX_IDEA_CARD_FILES)
      return json({ error: `This idea card already has the maximum of ${MAX_IDEA_CARD_FILES} files.` }, 400)
  }

  // ── Per-team quota check ──────────────────────────────────────────────────
  // Pulls size_bytes only (not full rows). Move to DB SUM if team > ~500 files.
  const { data: usageRows, error: usageErr } = await admin
    .from('team_files')
    .select('size_bytes')
    .eq('team_number', team_number)
  if (usageErr) return json({ error: 'Failed to check quota' }, 500)

  const currentUsage = (usageRows ?? []).reduce(
    (sum: number, r: { size_bytes: number }) => sum + (r.size_bytes ?? 0), 0
  )
  if (currentUsage + size_bytes > TEAM_QUOTA_BYTES)
    return json({
      error: `Team storage quota exceeded (${TEAM_QUOTA_BYTES / 1024 / 1024 / 1024} GB limit)`,
    }, 400)

  // ── Generate storage path ─────────────────────────────────────────────────
  // Format: '<team_number>/<uuid>.<ext>'
  // UUID prevents enumeration; ext is taken from filename (normalized to lowercase).
  const safeExt  = ALLOWED_EXTENSIONS.has(ext) ? ext : 'bin'
  const filePath = `${team_number}/${crypto.randomUUID()}.${safeExt}`

  // ── Create signed upload URL (service_role bypasses storage RLS) ──────────
  const { data: uploadData, error: urlErr } = await admin.storage
    .from('team-files')
    .createSignedUploadUrl(filePath)
  if (urlErr || !uploadData)
    return json({ error: 'Failed to create upload URL' }, 500)

  return json({
    signed_url:   uploadData.signedUrl,
    token:        uploadData.token,
    storage_path: filePath,
  })
}))

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
