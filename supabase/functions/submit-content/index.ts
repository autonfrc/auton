// Content submission — Build Log entries and comments.
//
// The Build Log is TEAM-PRIVATE (migration 113): only members of the posting team
// can read it, so there is no AI moderation and no pending/review state here.
// Entries and comments are inserted directly as `approved`. What remains is
// authorization (team membership / role), the per-user rate limit, own-folder
// media validation, and the shared keyword filter
// (supabase/functions/_shared/contentFilter.ts), which REJECTS profanity, slurs
// and self-harm text with a 400 before anything is inserted. No external API is
// called.
//
// The insert uses service_role (RLS is not in play) so every authorization check
// below is load-bearing. Direct client inserts are still held as 'pending' by the
// force_pending_on_insert() trigger, which is why this function is the only
// sanctioned write path.
import { createClient } from '@supabase/supabase-js'
import { can, getMembership, isMember, isModuleOff, isTeamReadOnly, MODULE_OFF_MESSAGE, READ_ONLY_MESSAGE } from '../_shared/access.ts'
import { checkAll, detectSafety } from '../_shared/contentFilter.ts'
import { inBackground, raiseFlag, sendFlagAlerts } from '../_shared/safety.ts'
import { withCors } from '../_shared/cors.ts'
import { clientError } from '../_shared/errors.ts'

// Request keys that carry ids, enums or paths rather than user-typed text. Every
// OTHER string (and every string inside an array) in the payload is filtered, so a
// new text field added later is covered by default instead of silently skipped.
const NON_TEXT_KEYS = new Set([
  'type', 'team_number', 'entry_id', 'parent_id', 'project_id', 'post_id', 'media',
  'meeting_id', 'sub_team_id', 'project_ids',
])
function userTextFields(body: Record<string, unknown>): string[] {
  const out: string[] = []
  for (const [key, value] of Object.entries(body)) {
    if (NON_TEXT_KEYS.has(key)) continue
    if (typeof value === 'string') out.push(value)
    else if (Array.isArray(value)) for (const v of value) if (typeof v === 'string') out.push(v)
  }
  return out
}

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

// Returns the storage path if `raw` is a valid post-media path in `userId`'s
// own folder — either the bare path, or a legacy public URL of this project's
// own bucket, from which only the path is kept (the URL itself is discarded, so
// its host is irrelevant). Anything else, including a path in someone else's
// folder, returns null.
//
// Two layouts: <team>/<user>/<uuid>.jpg since migration 152 (the team must be
// the post's team), and the older <user>/<uuid>.jpg, which can no longer be
// uploaded but is accepted for photos that already exist (editing a post).
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const TEAM_MEDIA_PATH = new RegExp('^([0-9]{1,6})/(' + UUID + ')/' + UUID + '[.]jpg$', 'i')
const OLD_MEDIA_PATH = new RegExp('^(' + UUID + ')/' + UUID + '[.]jpg$', 'i')
function toOwnMediaPath(raw: unknown, userId: string, teamNumber: number): string | null {
  if (typeof raw !== 'string') return null
  const legacy = raw.match(/\/storage\/v1\/object\/public\/post-media\/([^?#]+)$/)
  let candidate = legacy ? legacy[1] : raw
  try { candidate = decodeURIComponent(candidate) } catch { return null }
  const t = candidate.match(TEAM_MEDIA_PATH)
  if (t) return Number(t[1]) === teamNumber && t[2].toLowerCase() === userId.toLowerCase() ? candidate : null
  const o = candidate.match(OLD_MEDIA_PATH)
  return o && o[1].toLowerCase() === userId.toLowerCase() ? candidate : null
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

  const body = await req.json().catch(() => null)
  if (!body) return json({ error: 'Invalid body' }, 400)

  const type: string = body.type  // 'board_post' | 'build_log' | 'board_comment' | 'build_log_comment'
  if (!['board_post', 'build_log', 'board_comment', 'build_log_comment'].includes(type)) {
    return json({ error: 'Invalid type' }, 400)
  }

  // Board is permanently cancelled (CLAUDE.md). Its tables still exist and
  // board_public_read lets anon read approved rows, so leaving these two types
  // writable let any signed-in user publish content to the open web through this
  // endpoint. The insert branches below for them are now unreachable.
  if (type === 'board_post' || type === 'board_comment') {
    return json({ error: 'The Board is not available.' }, 403)
  }

  // A build log comment must land on an entry belonging to a team the caller is
  // an active member of. The insert below uses a service_role client, so RLS is
  // not in play and nothing else stops a caller from naming another team's
  // entry_id. Checked here, before the rate-limit counts, so a non-member is
  // refused before we do any work on their behalf.
  // The team a safety flag belongs to (CTO feedback Phase 5).
  let flagTeam: number | null = type === 'build_log' && Number.isInteger(body.team_number) ? body.team_number : null
  if (type === 'build_log_comment') {
    if (!body.entry_id) return json({ error: 'entry_id is required' }, 400)
    const { data: entry } = await admin
      .from('build_log_entries')
      .select('team_number')
      .eq('id', body.entry_id)
      .maybeSingle()
    if (!entry) return json({ error: 'Entry not found' }, 404)
    flagTeam = entry.team_number
    if (await isTeamReadOnly(admin, entry.team_number)) return json({ error: READ_ONLY_MESSAGE, code: 'team_read_only' }, 403)

    if (!isMember(await getMembership(admin, entry.team_number, user.id))) {
      return json({ error: "You can only comment on your own team's build log." }, 403)
    }
    if (await isModuleOff(admin, entry.team_number, 'build_log')) return json({ error: MODULE_OFF_MESSAGE, code: 'module_off' }, 403)

    // A reply's parent must be a comment on this same entry, otherwise a
    // member could thread their comment under another team's.
    if (body.parent_id) {
      const { data: parent } = await admin
        .from('build_log_comments')
        .select('id')
        .eq('id', body.parent_id)
        .eq('entry_id', body.entry_id)
        .maybeSingle()
      if (!parent) return json({ error: 'parent_id must be a comment on this entry' }, 400)
    }
  }

  // Keyword filter — runs on EVERY user-typed field in the payload, before any
  // database write. Placed after the authorization checks above so an
  // unauthorized caller gets 403, not a filter verdict. Since migration 153:
  //   harassment -> 400 and a safety flag (the text is not saved)
  //   profanity / slur -> 400
  //   self-harm -> SAVED; the insert trigger raises the flag, we email the
  //                safety contacts and answer support: true (the app shows the
  //                sender the support card).
  const texts = userTextFields(body)
  const filtered = checkAll(texts)
  if (filtered.category === 'harassment') {
    const text = texts.find((t) => detectSafety(t)?.category === 'harassment') ?? ''
    if (flagTeam) {
      try {
        const flagId = await raiseFlag(admin, {
          team: flagTeam, user: user.id, category: 'harassment', phrase: detectSafety(text)?.phrase ?? 'harassment',
          text, sourceTable: type === 'build_log' ? 'build_log_entries' : 'build_log_comments',
          context: type === 'build_log_comment' ? { entry_id: body.entry_id } : { path: '/build-log' }, blocked: true,
        })
        if (flagId) await inBackground(sendFlagAlerts(admin, [flagId]))
      } catch (e) {
        console.error('submit-content: flag failed:', e instanceof Error ? e.message : String(e))
      }
    }
    return json({ error: filtered.reason, category: 'harassment' }, 400)
  }
  if (filtered.blocked) {
    return json({ error: filtered.reason ?? 'This content is not allowed.', category: filtered.category }, 400)
  }
  const selfHarm = filtered.category === 'self_harm'

  // Collect text + media.
  //
  // `media` entries are STORAGE PATHS in the private post-media bucket
  // (`<team>/<uploader uid>/<uuid>.jpg`, or the pre-152 `<uploader uid>/<uuid>.jpg`), never URLs. Two reasons this is validated
  // hard rather than passed through: (1) the bucket is private now, so a stored
  // URL would be useless — readers sign paths on demand; (2) it used to accept
  // any string, so a caller could attach an arbitrary external image URL that
  // every viewer's browser then loaded (an IP tracking pixel aimed at minors,
  // swappable after posting). Only a path
  // inside the caller's own folder is accepted. A legacy own-bucket public URL
  // is normalised to its path so a cached older client keeps working.
  const submittedText = [body.title, body.body].filter(Boolean).join('\n')
  const mediaPaths: string[] = []
  if (Array.isArray(body.media)) {
    for (const raw of body.media.slice(0, 4)) {
      // The post's team (build log); a Board post has none, so only old-layout paths pass.
      const p = toOwnMediaPath(raw, user.id, Number(body.team_number) || 0)
      if (!p) return json({ error: 'Invalid media reference.' }, 400)
      mediaPaths.push(p)
    }
  }
  if (!submittedText.trim() && mediaPaths.length === 0) return json({ error: 'Content is required' }, 400)

  // Rate limit: count submissions in the last hour
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString()
  const tables = ['board_posts', 'board_comments', 'build_log_entries', 'build_log_comments'] as const
  let recentCount = 0
  for (const table of tables) {
    const { count } = await admin
      .from(table)
      .select('id', { count: 'exact', head: true })
      .eq('author_id', user.id)
      .gte('created_at', oneHourAgo)
    recentCount += count ?? 0
  }

  // Count total approved posts (determines "new user" status)
  let approvedCount = 0
  for (const table of ['board_posts', 'build_log_entries'] as const) {
    const { count } = await admin
      .from(table)
      .select('id', { count: 'exact', head: true })
      .eq('author_id', user.id)
      .eq('mod_status', 'approved')
    approvedCount += count ?? 0
  }

  const isNewUser = approvedCount < 5
  const rateLimit = isNewUser ? 5 : 20
  if (recentCount >= rateLimit) {
    return json({
      error: `You're posting too quickly. Please wait before posting again.`,
    }, 429)
  }

  // Contact details (emails, phone numbers, social handles) are stored as
  // written: sharing them is a core team feature, and the keyword filter above
  // is the content-safety control. There is no PII stripping any more.
  const cleanBody = body.body ?? null
  const cleanTitle = body.title ?? null

  // Insert the content
  let insertedId: string | null = null

  if (type === 'board_post') {
    const { data: inserted, error: insertErr } = await admin
      .from('board_posts')
      .insert({
        author_id: user.id,
        title: cleanTitle ?? '',
        body: cleanBody,
        tags: Array.isArray(body.tags) ? body.tags : [],
        media: mediaPaths,
        mod_status: 'approved',
      })
      .select('id')
      .single()
    if (insertErr) return json({ error: clientError(insertErr, 'Could not save. Try again.', 'submit-content') }, 500)
    insertedId = inserted?.id ?? null
  } else if (type === 'build_log') {
    if (!body.team_number) return json({ error: 'team_number is required' }, 400)
    // Posting to the build log: manage_projects_scouting (migration 148).
    if (await isTeamReadOnly(admin, body.team_number)) return json({ error: READ_ONLY_MESSAGE, code: 'team_read_only' }, 403)
    if (!can(await getMembership(admin, body.team_number, user.id), 'manage_projects_scouting')) {
      return json({ error: 'You do not have permission to post build log entries.' }, 403)
    }
    if (await isModuleOff(admin, body.team_number, 'build_log')) return json({ error: MODULE_OFF_MESSAGE, code: 'module_off' }, 403)

    const { data: inserted, error: insertErr } = await admin
      .from('build_log_entries')
      .insert({
        team_number: body.team_number,
        author_id: user.id,
        title: cleanTitle ?? '',
        body: cleanBody,
        subsystem_tags: Array.isArray(body.subsystem_tags) ? body.subsystem_tags : [],
        media: mediaPaths,
        // build_log_entries.meeting_id / sub_team_id / project_ids (migration
        // 122, replacing the old single project_id — 086). All optional; this
        // insert uses an explicit column list, so a field arriving in the body
        // without a line here would be silently dropped: the entry saves and
        // simply never tags, with no error anywhere. That is the same failure
        // mode that hid broken build-log comments until this function was
        // deployed, which is why this must ship BEFORE any client sends these.
        //
        // NOT validated against the caller's team here on purpose, matching
        // project_id's own prior stance: RLS is not in play (this is a
        // service_role client), but all three targets are themselves
        // team-scoped and each has its own delete-driven cleanup (ON DELETE
        // SET NULL for the first two, migration 122's trigger for the third),
        // so a forged id from another team would render as a dangling tag on
        // a screen that only ever queries by the viewer's own team_number —
        // it leaks nothing. Revisit if any of these ever drive visibility
        // rather than display. project_name_snapshot(s) are never set here —
        // the 122 trigger derives them itself from project_ids/meeting_id/
        // sub_team_id on insert.
        meeting_id: typeof body.meeting_id === 'string' ? body.meeting_id : null,
        sub_team_id: typeof body.sub_team_id === 'string' ? body.sub_team_id : null,
        project_ids: (() => {
          const ids = Array.isArray(body.project_ids)
            ? body.project_ids.filter((v: unknown) => typeof v === 'string')
            : []
          return ids.length > 0 ? ids : null
        })(),
        mod_status: 'approved',
      })
      .select('id')
      .single()
    if (insertErr) return json({ error: clientError(insertErr, 'Could not save. Try again.', 'submit-content') }, 500)
    insertedId = inserted?.id ?? null
  } else if (type === 'board_comment') {
    if (!body.post_id) return json({ error: 'post_id is required' }, 400)
    const { data: inserted, error: insertErr } = await admin
      .from('board_comments')
      .insert({
        post_id: body.post_id,
        author_id: user.id,
        body: cleanBody ?? '',
        parent_id: body.parent_id ?? null,
        mod_status: 'approved',
      })
      .select('id')
      .single()
    if (insertErr) return json({ error: clientError(insertErr, 'Could not save. Try again.', 'submit-content') }, 500)
    insertedId = inserted?.id ?? null
  } else if (type === 'build_log_comment') {
    if (!body.entry_id) return json({ error: 'entry_id is required' }, 400)
    const { data: inserted, error: insertErr } = await admin
      .from('build_log_comments')
      .insert({
        entry_id: body.entry_id,
        author_id: user.id,
        body: cleanBody ?? '',
        parent_id: body.parent_id ?? null,
        mod_status: 'approved',
      })
      .select('id')
      .single()
    if (insertErr) return json({ error: clientError(insertErr, 'Could not save. Try again.', 'submit-content') }, 500)
    insertedId = inserted?.id ?? null
  }

  if (selfHarm && insertedId) {
    const { data: raised } = await admin.from('safety_flags').select('id').eq('source_id', insertedId)
    const ids = ((raised ?? []) as { id: string }[]).map((f) => f.id)
    if (ids.length) await inBackground(sendFlagAlerts(admin, ids))
  }

  return json({
    id: insertedId,
    mod_status: 'approved',
    message: 'Posted!',
    support: selfHarm,
  })
}))

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
