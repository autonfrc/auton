// On-demand AI overview of one public FRC team (the fallback for teams the
// monthly batch has not covered yet; owner's decision 2026-11-11, plan B,
// migration 169). Called from a team profile's GENERATE AI OVERVIEW button.
//
// - Returns the stored overview while it has not expired (35 days).
// - Otherwise writes a new one with Claude Haiku 5.5 from public team facts
//   (_shared/teamOverview.ts), cached Statbotics/FIRST data only: no live
//   upstream calls here.
// - Each team may cause at most OVERVIEWS_PER_TEAM_PER_DAY new overviews per
//   24 hours (ai_overview_requests), so direct calls cannot regenerate
//   overviews in bulk.
import { createClient } from '@supabase/supabase-js'
import { withCors } from '../_shared/cors.ts'
import { getMembership, isMember, isTeamReadOnly, READ_ONLY_MESSAGE } from '../_shared/access.ts'
import {
  buildOverviewPrompt, createMessage, OVERVIEW_MODEL, overviewParams, overviewRow, overviewText,
  OVERVIEWS_PER_TEAM_PER_DAY, statsFromStatbotics, type TeamFacts, validTargetTeam, withRatingNote,
} from '../_shared/teamOverview.ts'

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const DAY_MS = 24 * 60 * 60 * 1000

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

  const body = await req.json().catch(() => ({}))
  const teamNumber = Number(body.team_number)
  const targetTeam = Number(body.target_team)

  if (!Number.isInteger(teamNumber) || teamNumber < 1) return json({ error: 'team_number is required' }, 400)
  if (!validTargetTeam(targetTeam)) return json({ error: 'target_team is invalid' }, 400)

  // Any active member of the requesting team.
  const membership = await getMembership(admin, teamNumber, user.id)
  if (!isMember(membership)) return json({ error: 'Not a member of this team' }, 403)

  const now = new Date()

  // A stored overview that has not expired is the answer.
  const { data: existing } = await admin
    .from('ai_team_overviews')
    .select('content, generated_at')
    .eq('team_number', targetTeam)
    .gt('expires_at', now.toISOString())
    .maybeSingle()
  if (existing) {
    return json({ overview: existing.content, cached: true, generated_at: existing.generated_at })
  }

  if (await isTeamReadOnly(admin, teamNumber)) return json({ error: READ_ONLY_MESSAGE }, 403)

  // Only real, visible teams (never the internal support team or a fixture).
  const { data: teamRow } = await admin
    .from('teams')
    .select('team_number, name, city, state_prov, country, rookie_year, internal')
    .eq('team_number', targetTeam)
    .maybeSingle()
  if (!teamRow || teamRow.internal) return json({ error: 'Team not found' }, 404)

  // Per-team cap, counted before the call so failed attempts count too.
  const since = new Date(now.getTime() - DAY_MS).toISOString()
  const { count: recent, error: countErr } = await admin
    .from('ai_overview_requests')
    .select('id', { count: 'exact', head: true })
    .eq('team_number', teamNumber)
    .gte('created_at', since)
  if (countErr) return json({ error: 'Could not generate an overview right now' }, 500)
  if ((recent ?? 0) >= OVERVIEWS_PER_TEAM_PER_DAY) {
    return json({
      error: `Your team has used today's ${OVERVIEWS_PER_TEAM_PER_DAY} AI overviews. Try again tomorrow.`,
      code: 'ai_daily_limit',
    }, 429)
  }
  const { error: logErr } = await admin
    .from('ai_overview_requests')
    .insert({ team_number: teamNumber, target_team: targetTeam })
  if (logErr) return json({ error: 'Could not generate an overview right now' }, 500)

  // Cached public facts: this season's, else last season's.
  const facts: TeamFacts = {
    team_number: teamRow.team_number, name: teamRow.name, city: teamRow.city,
    state_prov: teamRow.state_prov, country: teamRow.country, rookie_year: teamRow.rookie_year,
  }
  const year = now.getUTCFullYear()
  for (const season of [year, year - 1]) {
    const [{ data: statCache }, { data: firstCache }] = await Promise.all([
      admin.from('api_cache').select('payload').eq('cache_key', `statbotics:team_year/${targetTeam}/${season}`).maybeSingle(),
      admin.from('api_cache').select('payload').eq('cache_key', `first:team/${targetTeam}/${season}`).maybeSingle(),
    ])
    const stats = statsFromStatbotics(statCache?.payload)
    const first = firstCache?.payload as Record<string, unknown> | null
    if (stats && facts.season == null) Object.assign(facts, { season, ...stats })
    if (first && facts.school_name == null) {
      facts.school_name = typeof first.schoolName === 'string' ? first.schoolName : null
      facts.name_full = typeof first.nameFull === 'string' ? first.nameFull : null
    }
  }

  const anthropicKey = Deno.env.get('ANTHROPIC_API_KEY')
  if (!anthropicKey) return json({ error: 'Could not generate an overview right now' }, 500)

  const res = await createMessage(anthropicKey, overviewParams(buildOverviewPrompt(facts)))
  if (!res.ok) {
    console.error('generate-team-overview: Anthropic status', res.status)
    return json({ error: 'Could not generate an overview right now' }, 502)
  }
  const text = overviewText(res.message)
  const content = text ? withRatingNote(text, facts) : null
  if (!content) {
    console.error('generate-team-overview: no usable text, stop_reason', res.message.stop_reason ?? 'none')
    return json({ error: 'Could not generate an overview right now' }, 502)
  }

  const row = overviewRow(targetTeam, content, facts.season ?? null, OVERVIEW_MODEL, now)
  const { error: upErr } = await admin.from('ai_team_overviews').upsert(row, { onConflict: 'team_number' })
  if (upErr) console.error('generate-team-overview: store failed', upErr.code ?? 'unknown')

  return json({ overview: content, cached: false, generated_at: row.generated_at })
}))

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
