// Hands out a 5-minute link to one team file (owner, 2026-12-14, migration 200).
//
// Since 200 no client can read a chat file's stored object, so nobody can make
// a link to one themselves (a hand-made link could last a year and kept
// working after access ended). This is the only way the app opens a team file.
//
// The file row is looked up AS THE SIGNED-IN USER, so the read policies decide,
// exactly as for delete-file: a file outside chat is the whole team's, a chat
// file belongs to people who can read a channel showing it (196), auditors see
// chat files a message still shows (192), and an unsent or archived file is not
// found (the archive serves those through message-archive). Only then does the
// service role sign the stored path. Reading needs no write checks: an orphaned
// (read-only) team's members still open their files.
//
// Answers { url, expires_in } or an error; never the storage path.

import { createClient } from '@supabase/supabase-js'
import { withCors } from '../_shared/cors.ts'
import { fileIdFrom, TEAM_FILE_LINK_SECONDS } from '../_shared/fileLink.ts'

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
  const { data: { user }, error: authErr } = await admin.auth.getUser(authHeader.replace('Bearer ', ''))
  if (authErr || !user) return json({ error: 'Invalid token' }, 401)

  const fileId = fileIdFrom(await req.json().catch(() => null))
  if (!fileId) return json({ error: 'file_id required' }, 400)

  // As the user: a file they can't read is not found.
  const asUser = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: file, error: fetchErr } = await asUser
    .from('team_files')
    .select('id, storage_path')
    .eq('id', fileId)
    .maybeSingle()
  if (fetchErr || !file) return json({ error: 'File not found' }, 404)

  const { data: signed, error: signErr } = await admin.storage
    .from('team-files')
    .createSignedUrl(file.storage_path, TEAM_FILE_LINK_SECONDS)
  if (signErr || !signed?.signedUrl) return json({ error: 'File not found' }, 404)

  return json({ url: signed.signedUrl, expires_in: TEAM_FILE_LINK_SECONDS })
}))

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}
