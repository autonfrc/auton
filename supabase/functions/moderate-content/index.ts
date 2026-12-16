// RETIRED — build logs are team-private and require no moderation. This function
// is no longer called from any UI. Do not redeploy.
//
// (Left in the repo, and still deployed as it was last shipped, on purpose:
// deployed functions are not deleted without explicit approval. Its only caller
// was app/(app)/mod-queue.tsx, which is now a retirement stub.)
//
// Mod action: approve or remove content.
// Only accessible to mentor_admins of the team that owns the content
// (build_log_entries.team_number). Board content has no team and Board is
// permanently disabled, so board types are refused. Every action is audit-logged.
import { createClient } from '@supabase/supabase-js'
import { withCors } from '../_shared/cors.ts'
import { clientError } from '../_shared/errors.ts'

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

type ContentTable = 'board_posts' | 'board_comments' | 'build_log_entries'
type ModAction = 'approve' | 'remove'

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
  const contentType: ContentTable | undefined = body?.content_type
  const contentId: string | undefined = body?.content_id
  const action: ModAction | undefined = body?.action
  const reason: string | undefined = body?.reason

  if (!contentType || !contentId || !action) {
    return json({ error: 'content_type, content_id, and action are required' }, 400)
  }
  if (!['board_posts', 'board_comments', 'build_log_entries'].includes(contentType)) {
    return json({ error: 'Invalid content_type' }, 400)
  }
  if (!['approve', 'remove'].includes(action)) {
    return json({ error: 'action must be approve or remove' }, 400)
  }

  // Check caller is a mentor_admin on any active team
  const { data: adminMemberships } = await admin
    .from('team_members')
    .select('team_number')
    .eq('user_id', user.id)
    .eq('role', 'mentor_admin')

  if (!adminMemberships || adminMemberships.length === 0) {
    return json({ error: 'Only team mentors/admins can moderate content' }, 403)
  }

  // Being a mentor_admin of SOME team is not enough — the content must belong
  // to a team the caller administers. Only build_log_entries carries a
  // team_number; board_posts/board_comments have none, so there is nothing to
  // scope them by. Board is permanently disabled, and an unscopable table
  // would let any mentor moderate any other team's rows, so those types are
  // refused rather than left open.
  if (contentType !== 'build_log_entries') {
    return json({ error: "You can only moderate your own team's content." }, 403)
  }

  const { data: entry } = await admin
    .from('build_log_entries')
    .select('team_number')
    .eq('id', contentId)
    .maybeSingle()

  if (!entry || !adminMemberships.some((m) => m.team_number === entry.team_number)) {
    return json({ error: "You can only moderate your own team's content." }, 403)
  }

  const newStatus = action === 'approve' ? 'approved' : 'removed'

  const { error: updateErr } = await admin
    .from(contentType)
    .update({ mod_status: newStatus })
    .eq('id', contentId)

  if (updateErr) return json({ error: clientError(updateErr, 'Could not update. Try again.', 'moderate-content') }, 500)

  await admin.from('audit_log').insert({
    actor_id: user.id,
    action: `mod_${action}`,
    subject_type: contentType,
    subject_id: contentId,
    detail: { reason: reason ?? null, new_status: newStatus },
  })

  return json({ content_id: contentId, mod_status: newStatus })
}))

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
