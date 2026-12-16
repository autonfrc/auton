// team-data — the team admin's "Team Data" controls in Settings (CTO feedback
// Phase 4, migration 151).
//
// Auth pattern: user-facing (verify_jwt: true). Every action is THE team
// admin's only: not a mentor, not a permission.
//
// POST { team_number, action, ... }
//   status            contract end date, the planned wipe date, stored exports
//   set_contract_end  { date: 'YYYY-MM-DD' | null }. A date after today; null
//                     clears it. Audited (contract_end_date_set).
//   export            builds a full export now and returns download links (1 hour).
//                     The stored copy is deleted after a day. One every 10
//                     minutes per team. Audited (team_data_exported).
//   export_links      { export_id } fresh links (1 hour) for a stored export,
//                     e.g. the data-return export made on the contract end date
//   wipe              { confirm_team_number } must equal team_number. Deletes all
//                     the team's data (see _shared/teamWipe.ts); the members,
//                     the team admin included, go on to the 30-day account
//                     deletion. Audited by wipe_team_data itself.
//
// teams.contract_end_date is not readable or writable by clients (column
// grants, migration 151), so this function is the only way to see or set it.
import { createClient } from '@supabase/supabase-js'
import { getMembership, isTeamAdmin } from '../_shared/access.ts'
import { buildAndStoreExport, exportLinks } from '../_shared/teamExport.ts'
import { wipeTeam } from '../_shared/teamWipe.ts'
import { withCors } from '../_shared/cors.ts'
import {
  addDays, IN_APP_EXPORT_TTL_DAYS, isoDate, validContractEndDate, WIPE_AFTER_END_DAYS, wipeConfirmed,
} from '../_shared/lifecycleRules.ts'

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const LINK_SECONDS = 3600
const EXPORT_COOLDOWN_MS = 10 * 60 * 1000

Deno.serve(withCors(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const authHeader = req.headers.get('Authorization')
  if (!authHeader) return json({ error: 'No authorization header' }, 401)

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  )
  const { data: { user }, error: authError } = await admin.auth.getUser(authHeader.replace('Bearer ', ''))
  if (authError || !user) return json({ error: 'Invalid token' }, 401)

  const body = await req.json().catch(() => null)
  const team: unknown = body?.team_number
  const action: unknown = body?.action
  if (typeof team !== 'number' || !Number.isInteger(team) || team <= 0) return json({ error: 'team_number is required' }, 400)
  if (typeof action !== 'string') return json({ error: 'action is required' }, 400)

  if (!isTeamAdmin(await getMembership(admin, team, user.id))) {
    return json({ error: 'Only the team admin can manage team data.' }, 403)
  }

  try {
    switch (action) {
      case 'status':
        return json(await status(admin, team))

      case 'set_contract_end': {
        const date = validContractEndDate(body?.date ?? null, isoDate(new Date()))
        if (date === 'invalid') return json({ error: 'Choose a date after today (YYYY-MM-DD), or clear it.' }, 400)
        const { data: before } = await admin.from('teams').select('contract_end_date').eq('team_number', team).single()
        const { error } = await admin.from('teams').update({ contract_end_date: date }).eq('team_number', team)
        if (error) throw new Error(error.message)
        await admin.from('audit_log').insert({
          actor_id: user.id, action: 'contract_end_date_set', subject_type: 'team', subject_id: String(team),
          detail: { from: before?.contract_end_date ?? null, to: date },
        })
        return json(await status(admin, team))
      }

      case 'export': {
        const since = new Date(Date.now() - EXPORT_COOLDOWN_MS).toISOString()
        const { data: recent } = await admin.from('team_exports').select('id')
          .eq('team_number', team).eq('reason', 'in_app').gte('created_at', since).limit(1)
        if (recent?.length) return json({ error: 'An export was made in the last 10 minutes. Use its links, or try again later.' }, 429)
        const stored = await buildAndStoreExport(admin, team, 'in_app', IN_APP_EXPORT_TTL_DAYS)
        await admin.from('audit_log').insert({
          actor_id: user.id, action: 'team_data_exported', subject_type: 'team', subject_id: String(team),
          detail: { reason: 'in_app', parts: stored.parts.length, files: stored.files, rows: stored.rows },
        })
        return json({
          export_id: stored.exportId, expires_at: stored.expiresAt, files: stored.files, rows: stored.rows,
          links: await exportLinks(admin, team, stored.exportId, LINK_SECONDS),
        })
      }

      case 'export_links': {
        const exportId: unknown = body?.export_id
        if (typeof exportId !== 'string' || !/^[0-9a-f-]{36}$/.test(exportId)) return json({ error: 'export_id is required' }, 400)
        const links = await exportLinks(admin, team, exportId, LINK_SECONDS)
        if (!links.length) return json({ error: 'That export has expired.' }, 404)
        return json({ links })
      }

      case 'wipe': {
        if (!wipeConfirmed(body?.confirm_team_number, team)) {
          return json({ error: `Type your team number (${team}) to confirm.` }, 400)
        }
        const { result, storage } = await wipeTeam(admin, team, user.id, 'in_app')
        return json({
          wiped: true, rows: result.rows, members: result.members,
          files_removed: storage.removed, files_pending: storage.failed,
        })
      }

      default:
        return json({ error: 'Unknown action' }, 400)
    }
  } catch (e) {
    console.error(`team-data ${action} failed:`, e instanceof Error ? e.message : String(e))
    return json({ error: 'Something went wrong. Nothing was deleted unless the response said so; try again or contact support@autonfrc.com.' }, 500)
  }
}))

// deno-lint-ignore no-explicit-any
async function status(admin: any, team: number) {
  const { data: t } = await admin.from('teams').select('contract_end_date').eq('team_number', team).single()
  const end: string | null = t?.contract_end_date ?? null
  const { data: parts } = await admin.from('team_exports')
    .select('export_id, reason, parts, created_at, expires_at')
    .eq('team_number', team).gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false })
  const seen = new Set<string>()
  const exports = []
  for (const p of parts ?? []) {
    if (seen.has(p.export_id)) continue
    seen.add(p.export_id)
    exports.push(p)
  }
  return {
    contract_end_date: end,
    wipe_on: end ? addDays(end, WIPE_AFTER_END_DAYS) : null,
    exports,
  }
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
