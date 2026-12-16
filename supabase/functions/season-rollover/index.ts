// User-facing: mentor_admin-of-this-team only. Calls the season_rollover()
// Postgres function (migration 071, redefined by 095 to cover 081-094),
// which is itself revoked from every role except service_role — this
// function is the only caller.
// dry_run defaults to true (the safe default) so a malformed request never
// accidentally wipes data; the client must explicitly pass dry_run: false
// to execute.
//
// sub_team_links (migration 100, postdates 095) carries forward across a
// season rollover — confirmed, not assumed: the SQL function's delete list
// (095) has no statement touching it, and it can only ever be reached via
// a cascade from sub_teams.id, which 095's own VERIFY block asserts is
// never deleted (sub_teams is durable team structure, explicitly excluded
// alongside inventory_items/parent_contacts/pit_form_config/
// scout_form_config). Same reasoning as sub_teams itself: a sub-team's
// links are structure, not season content, so they outlive the season the
// same way the sub-team record does. This is a documentation note, not a
// functional change — 095 is not edited (migrations are never edited after
// being pushed; see CLAUDE.md) and no redeploy was needed for a comment
// with no behavior change.
import { createClient } from '@supabase/supabase-js'
import { getMembership, isTeamAdmin } from '../_shared/access.ts'
import { withCors } from '../_shared/cors.ts'
import { clientError } from '../_shared/errors.ts'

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

  const { data: { user }, error: authErr } = await admin.auth.getUser(
    authHeader.replace('Bearer ', ''),
  )
  if (authErr || !user) return json({ error: 'Invalid token' }, 401)

  const body = await req.json().catch(() => null)
  const teamNumber: number | undefined = body?.team_number
  const dryRun: boolean = body?.dry_run !== false // default true — safest default
  // Optional human label for this reset ("Mid-Season Reset"), migration 101/102.
  // Blank/whitespace-only collapses to null so an empty input field doesn't
  // store an empty string — season_archive.title is meant to be either a real
  // label or genuinely absent, not "".
  const title: string | null = typeof body?.title === 'string' && body.title.trim() ? body.title.trim() : null
  if (!teamNumber) return json({ error: 'team_number is required' }, 400)

  // A rollover deletes the season's data, so it is the team admin's alone
  // (migration 148; wiping team data is adults-only and team-admin-only).
  if (!isTeamAdmin(await getMembership(admin, teamNumber, user.id))) {
    return json({ error: 'Only the team admin can start a new season.' }, 403)
  }

  const season = new Date().getFullYear()

  const { data, error } = await admin.rpc('season_rollover', {
    p_team_number: teamNumber,
    p_season: season,
    p_dry_run: dryRun,
    p_title: title,
  })

  if (error) return json({ error: clientError(error, 'Could not roll over the season. Try again.', 'season-rollover') }, 500)

  if (!dryRun) {
    await admin.from('audit_log').insert({
      actor_id: user.id,
      action: 'season_rollover',
      subject_type: 'team',
      subject_id: String(teamNumber),
      detail: { season, wiped: data?.wiped ?? null },
    })
  }

  return json(data)
}))

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
