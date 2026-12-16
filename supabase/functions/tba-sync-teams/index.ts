import { createClient } from '@supabase/supabase-js'
import { withCors } from '../_shared/cors.ts'

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

Deno.serve(withCors(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  // Admin-only: requires SYNC_ADMIN_KEY in the Authorization: Bearer header.
  // SYNC_ADMIN_KEY is an independent shared secret (a random value set with
  // `supabase secrets set SYNC_ADMIN_KEY=<value>`), NOT the service_role key. It is only
  // ever compared to the header; the database client below is built from the
  // auto-injected SUPABASE_SERVICE_ROLE_KEY. The header is not compared against that
  // injected key because its Deno runtime encoding differs from the dashboard value in
  // this project. Invocation: Authorization: Bearer <SYNC_ADMIN_KEY>.
  const authHeader = (req.headers.get('Authorization') ?? '').trim()
  const syncKey = (Deno.env.get('SYNC_ADMIN_KEY') ?? '').trim()
  if (!syncKey || authHeader !== `Bearer ${syncKey}`) {
    return json({ error: 'Unauthorized' }, 401)
  }

  const url = new URL(req.url)
  const year = parseInt(url.searchParams.get('year') ?? String(new Date().getFullYear()))
  if (isNaN(year) || year < 1992) return json({ error: 'Invalid year' }, 400)

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  )
  const tbaKey = Deno.env.get('TBA_API_KEY') ?? ''

  // Internal teams (teams.internal, migration 160: 999999, AUTON Support) are
  // never written by the sync, whatever TBA returns.
  const { data: internalRows, error: internalErr } = await supabase.from('teams').select('team_number').eq('internal', true)
  if (internalErr) return json({ error: internalErr.message }, 500)
  const internalTeams = new Set((internalRows ?? []).map((r: { team_number: number }) => r.team_number))

  let page = 0
  let inserted = 0
  let updated = 0
  let pagesTotal = 0

  while (true) {
    const cacheKey = `tba:teams:${year}:page:${page}`

    // Check ETag cache
    const { data: cached } = await supabase
      .from('api_cache')
      .select('payload, etag, fetched_at')
      .eq('cache_key', cacheKey)
      .maybeSingle()

    const tbaUrl = `https://www.thebluealliance.com/api/v3/teams/${year}/${page}`
    const headers: Record<string, string> = { 'X-TBA-Auth-Key': tbaKey }
    if (cached?.etag) headers['If-None-Match'] = cached.etag

    const resp = await fetch(tbaUrl, { headers })

    let teams: TBATeam[]

    if (resp.status === 304 && cached) {
      teams = cached.payload as TBATeam[]
    } else if (resp.ok) {
      teams = await resp.json() as TBATeam[]
      const etag = resp.headers.get('etag') ?? undefined
      await supabase.from('api_cache').upsert({
        cache_key: cacheKey,
        payload: teams,
        etag: etag ?? null,
        fetched_at: new Date().toISOString(),
      })
    } else {
      return json({ error: `TBA returned ${resp.status} for page ${page}` }, 502)
    }

    if (teams.length === 0) break
    pagesTotal++

    const rows = teams.filter((t) => t.team_number > 0 && !internalTeams.has(t.team_number)).map((t) => ({
      team_number: t.team_number,
      name: t.nickname ?? t.name ?? `Team ${t.team_number}`,
      city: t.city ?? null,
      state_prov: t.state_prov ?? null,
      country: t.country ?? null,
      rookie_year: t.rookie_year ?? null,
      tba_synced_at: new Date().toISOString(),
      // status intentionally omitted: never downgrade an active team via sync
    }))

    const { error, count } = await supabase
      .from('teams')
      .upsert(rows, {
        onConflict: 'team_number',
        ignoreDuplicates: false,
        count: 'exact',
      })

    if (error) return json({ error: error.message, page }, 500)

    // Supabase upsert count reflects rows touched; distinguish insert vs update
    // is not directly available — approximate: new rows won't have tba_synced_at set before.
    updated += count ?? 0
    page++
  }

  return json({ inserted, updated, pages_fetched: pagesTotal, year })
}))

interface TBATeam {
  team_number: number
  key: string
  nickname: string | null
  name: string
  city: string | null
  state_prov: string | null
  country: string | null
  rookie_year: number | null
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
