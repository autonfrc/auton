import { createClient } from '@supabase/supabase-js'
import { can, getMembership, isModuleOff, isTeamReadOnly, MODULE_OFF_MESSAGE, READ_ONLY_MESSAGE } from '../_shared/access.ts'
import { withCors } from '../_shared/cors.ts'
import { AI_SUMMARIES_PER_TEAM_PER_DAY, parseEventKey, validSeason } from '../_shared/aiSummaryRules.ts'
import { buildSummaryPrompt, summaryParams, summaryText } from '../_shared/aiSummaryPrompt.ts'
import { labeledEntryData, type FormDefLite } from '../_shared/matchFormAi.ts'
import { computeSummaryStats, legacyFormDef, type StatDef } from '../_shared/matchFormStats.ts'
import { createMessage } from '../_shared/anthropic.ts'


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

  const { data: { user }, error: authError } = await admin.auth.getUser(
    authHeader.replace('Bearer ', ''),
  )
  if (authError || !user) return json({ error: 'Invalid token' }, 401)

  const body = await req.json().catch(() => ({}))
  const teamNumber = Number(body.team_number)
  const targetTeam = Number(body.target_team)
  const rawEventKey: unknown = body.event_key
  const season = Number(body.season) || new Date().getFullYear()

  if (!teamNumber || !targetTeam) {
    return json({ error: 'team_number and target_team are required' }, 400)
  }
  // M2 (2026-11-08): event_key is a TBA event key (2026casj) or the preseason
  // sentinel, or absent for the whole season. Anything else is refused before
  // it can become a new cache key. It must also be an event this team has
  // scouting data for (the entries check below), so no Claude call is ever made
  // for an unknown event.
  const parsedKey = parseEventKey(rawEventKey)
  if (parsedKey === null) return json({ error: 'Invalid event_key' }, 400)
  const eventKey: string | undefined = parsedKey
  if (!validSeason(season)) return json({ error: 'Invalid season' }, 400)

  // Cost control: holders of manage_projects_scouting (scouting and strategy).
  if (await isTeamReadOnly(admin, teamNumber)) return json({ error: READ_ONLY_MESSAGE, code: 'team_read_only' }, 403)
  if (!can(await getMembership(admin, teamNumber, user.id), 'manage_projects_scouting')) {
    return json({ error: 'You do not have permission to generate AI summaries.' }, 403)
  }
  if (await isModuleOff(admin, teamNumber, 'scouting.pick_board')) return json({ error: MODULE_OFF_MESSAGE, code: 'module_off' }, 403)

  // Return existing summary if generated within the last hour
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString()
  const { data: existing } = await admin
    .from('ai_summaries')
    .select('content, generated_at')
    .eq('team_number', teamNumber)
    .eq('target_team', targetTeam)
    .eq('season', season)
    .eq('event_key', eventKey ?? '')
    .gte('generated_at', oneHourAgo)
    .order('generated_at', { ascending: false })
    .limit(1)
    .single()

  if (existing) {
    return json({ summary: existing.content, cached: true, generated_at: existing.generated_at })
  }

  // M2: at most AI_SUMMARIES_PER_TEAM_PER_DAY new summaries per team per 24 hours.
  const { count: recent, error: countErr } = await admin
    .from('ai_summaries')
    .select('id', { count: 'exact', head: true })
    .eq('team_number', teamNumber)
    .gte('generated_at', new Date(Date.now() - 24 * 3600_000).toISOString())
  if (countErr) return json({ error: 'Could not generate a summary. Try again later.' }, 500)
  if ((recent ?? 0) >= AI_SUMMARIES_PER_TEAM_PER_DAY) {
    return json({ error: `Your team has used today's ${AI_SUMMARIES_PER_TEAM_PER_DAY} AI summaries. Try again tomorrow.`, code: 'ai_daily_limit' }, 429)
  }

  // Gather our scouting entries for this target team
  let entriesQuery = admin
    .from('scouting_entries')
    .select('match_key, data, created_at, form_version_id')
    .eq('team_number', teamNumber)
    .eq('target_team', targetTeam)
    .eq('season', season)
    .order('created_at', { ascending: true })

  if (eventKey) entriesQuery = entriesQuery.eq('event_key', eventKey)

  const { data: rawEntries } = await entriesQuery

  if (!rawEntries || rawEntries.length === 0) {
    return json({ error: 'No scouting data found for this team' }, 404)
  }

  // Entries saved with the team's own match form (migration 182) go to the
  // prompt with that version's labels, only fields marked for AI summaries
  // (_shared/matchFormAi.ts); older entries exactly as before.
  const versionIds = [...new Set(rawEntries.map((e) => e.form_version_id).filter((x): x is string => !!x))]
  const defs = new Map<string, FormDefLite>()
  if (versionIds.length) {
    const { data: versions } = await admin
      .from('match_form_versions')
      .select('id, fields')
      .eq('team_number', teamNumber)
      .in('id', versionIds)
    for (const v of versions ?? []) defs.set(v.id as string, v.fields as FormDefLite)
  }
  const entries = rawEntries.map((e) => {
    const def = e.form_version_id ? defs.get(e.form_version_id) : null
    return { match_key: e.match_key, data: def ? labeledEntryData(def, (e.data ?? {}) as Record<string, unknown>) : e.data }
  })

  // Every count and average the summary may quote, computed here, each entry
  // with its own form (older entries with the season config); the model is
  // told never to count or calculate (_shared/matchFormStats.ts).
  let legacy: StatDef | null = null
  if (rawEntries.some((e) => !e.form_version_id)) {
    const { data: cfg } = await admin.from('season_configs').select('config').eq('season', season).maybeSingle()
    legacy = legacyFormDef(cfg?.config ?? null)
  }
  const stats = computeSummaryStats(rawEntries.map((e) => ({
    match_key: e.match_key,
    def: e.form_version_id ? (defs.get(e.form_version_id) as unknown as StatDef | undefined) ?? null : legacy,
    data: (e.data ?? {}) as Record<string, unknown>,
  })))

  // Fetch Statbotics data (from cache)
  const statCacheKey = eventKey
    ? `statbotics:team_event/${targetTeam}/${eventKey}`
    : `statbotics:team_year/${targetTeam}/${season}`

  const { data: statCache } = await admin
    .from('api_cache')
    .select('payload')
    .eq('cache_key', statCacheKey)
    .maybeSingle()

  // Scout-written strategic assessment for this team, if one exists
  // (migration 093). One row per (our team, scouted team, season). The prompt
  // (_shared/aiSummaryPrompt.ts) adds it only when a scout wrote something.
  // Feature controls (202): the notes are left out while every page that shows
  // them (Scout's form, Pit Scout, Pit Data) is turned off.
  const notesOff = await isModuleOff(admin, teamNumber, 'scouting.scout')
    && await isModuleOff(admin, teamNumber, 'scouting.pit_scout')
    && await isModuleOff(admin, teamNumber, 'scouting.pit_data')
  const { data: strategic } = notesOff ? { data: null } : await admin
    .from('team_strategic_notes')
    .select('strength, weakness, issues, compatibility, notes')
    .eq('team_number', teamNumber)
    .eq('target_team_number', targetTeam)
    .eq('season', season)
    .maybeSingle()

  const prompt = buildSummaryPrompt(targetTeam, entries, statCache?.payload ?? null, strategic ?? null, stats)

  const anthropicKey = Deno.env.get('ANTHROPIC_API_KEY')
  if (!anthropicKey) return json({ error: 'Could not generate a summary. Try again later.' }, 500)

  const res = await createMessage(anthropicKey, summaryParams(prompt))
  if (!res.ok) {
    console.error('generate-ai-summary: Anthropic status', res.status)
    return json({ error: 'Could not generate a summary. Try again later.' }, 502)
  }
  const content = summaryText(res.message)
  if (!content) {
    console.error('generate-ai-summary: no usable text, stop_reason', res.message.stop_reason ?? 'none')
    return json({ error: 'Could not generate a summary. Try again later.' }, 502)
  }

  // Store the summary
  await admin.from('ai_summaries').insert({
    team_number: teamNumber,
    target_team: targetTeam,
    season,
    event_key: eventKey ?? '',
    content,
  })

  return json({ summary: content, cached: false })
}))

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
