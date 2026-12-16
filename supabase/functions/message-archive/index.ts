// The team's message archive with links to its files (migration 193; owner,
// 2026-12-11). The team admin and the team's auditors only.
//
// The page is read by calling message_archive_list() AS THE SIGNED-IN USER, so
// the permission check and the audit row (rows and files counted) live in one
// place, the database. For the rows that carry a file, this function then
// signs a download link with the service role: 15 minutes, download only, so a
// file is never opened inline on the storage origin. The storage path never
// reaches the client.
//
// User-facing: verify_jwt true. POST { team_number, before?, before_id?, limit? }.

import { createClient } from '@supabase/supabase-js'
import { withCors } from '../_shared/cors.ts'

const LINK_SECONDS = 15 * 60
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

type Row = {
  id: string; message_id: string; kind: string; channel_id: string | null; channel_name: string | null
  author_id: string | null; body: string | null; attachment_id: string | null; attachment_name: string | null
  attachment_mime: string | null; attachment_size: number | null; sent_at: string; archived_at: string
}

Deno.serve(withCors(async (req) => {
  if (req.method === 'OPTIONS') return json({ ok: true })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const authHeader = req.headers.get('Authorization')
  if (!authHeader?.startsWith('Bearer ')) return json({ error: 'No authorization header' }, 401)

  const url = Deno.env.get('SUPABASE_URL')!
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const { data: { user }, error: authErr } = await admin.auth.getUser(authHeader.slice(7))
  if (authErr || !user) return json({ error: 'Invalid token' }, 401)

  const body = await req.json().catch(() => null)
  const team = body?.team_number
  if (!Number.isInteger(team) || team <= 0 || team > 999999) return json({ error: 'team_number required' }, 400)
  const before = body?.before ?? null
  const beforeId = body?.before_id ?? null
  if ((before === null) !== (beforeId === null)) return json({ error: 'Pass both before and before_id, or neither' }, 400)
  if (before !== null && (typeof before !== 'string' || Number.isNaN(Date.parse(before)))) return json({ error: 'Invalid before' }, 400)
  if (beforeId !== null && (typeof beforeId !== 'string' || !UUID.test(beforeId))) return json({ error: 'Invalid before_id' }, 400)
  const limit = Number.isInteger(body?.limit) ? Math.min(Math.max(body.limit, 1), 200) : 50

  // As the user: the database decides who may read, and logs the read.
  const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data, error } = await asUser.rpc('message_archive_list', {
    p_team: team, p_before: before, p_before_id: beforeId, p_limit: limit,
  })
  if (error) {
    if (error.code === '42501') return json({ error: 'Only the team admin and the team\'s auditors can open the archive.' }, 403)
    console.error('message-archive: list failed', error.code)
    return json({ error: "Couldn't load the archive." }, 500)
  }
  const rows = (data ?? []) as Row[]

  // Links for the rows that carry a file still on record.
  const withFile = rows.filter((r) => r.attachment_id && r.attachment_name).map((r) => r.id)
  const links: Record<string, string> = {}
  if (withFile.length) {
    const { data: files, error: fErr } = await admin.rpc('message_archive_file', { p_team: team, p_archive_ids: withFile })
    if (fErr) {
      console.error('message-archive: file lookup failed', fErr.code)
    } else {
      for (const f of (files ?? []) as { archive_id: string; storage_path: string; filename: string }[]) {
        const { data: s } = await admin.storage.from('team-files').createSignedUrl(f.storage_path, LINK_SECONDS, { download: f.filename })
        if (s?.signedUrl) links[f.archive_id] = s.signedUrl
      }
    }
  }

  return json({
    rows: rows.map((r) => ({
      id: r.id, message_id: r.message_id, kind: r.kind, channel_id: r.channel_id, channel_name: r.channel_name,
      author_id: r.author_id, body: r.body, sent_at: r.sent_at, archived_at: r.archived_at,
      attachment: r.attachment_id
        ? { name: r.attachment_name, mime: r.attachment_mime, size: r.attachment_size, url: links[r.id] ?? null }
        : null,
    })),
    link_seconds: LINK_SECONDS,
  })
}))

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
