// Admin-only, invoked daily by .github/workflows/daily-lifecycle.yml.
// Auth: Authorization: Bearer <SYNC_ADMIN_KEY>, the same pattern as
// check-overdue-tasks (header comparison only; the database client is built
// from the auto-injected SUPABASE_SERVICE_ROLE_KEY).
//
// Contract end and data return (CTO feedback Phase 4, migration 151), for
// every team with a teams.contract_end_date:
//   30 and 7 days before   email the team admin
//   on the date            build a full export (_shared/teamExport.ts), keep it
//                          30 days in the private team-exports bucket, and
//                          email the team admin to download it in Settings
//   30 days after          wipe the team (_shared/teamWipe.ts), but never while
//                          that export can still be downloaded
// and for every ORPHANED team (no adult left; read-only, migration 156): a
// content-free notice to support@autonfrc.com and the team's outside safety
// addresses once per orphaning, and the team wipe 30 days after it was orphaned
// unless an authorized adult reclaimed it.
// Internal teams (teams.internal, migration 160: 999999, AUTON Support) are
// skipped by both: no contract notices, no export, no wipe. wipe_team_data()
// refuses them for these two triggers as well.
// The rules are lifecycleRules.contractStep. contract_notices records what went
// out for which date, so changing the date starts over.
//
// Exports and wipes are heavy, so one run does at most one of them and answers
// { more: true }; the workflow calls again until more is false. Answers 500
// when anything failed, after doing everything it could.
import { createClient } from '@supabase/supabase-js'
import { longDate, sendEmail } from '../_shared/email.ts'
import { APP_ORIGIN } from '../_shared/origins.ts'
import {
  addDays, contractStep, daysBetween, EXPORT_TTL_DAYS, isoDate, MAX_LIFECYCLE_EMAILS_PER_RUN, WIPE_AFTER_END_DAYS,
} from '../_shared/lifecycleRules.ts'
import { buildAndStoreExport } from '../_shared/teamExport.ts'
import { wipeTeam } from '../_shared/teamWipe.ts'
import { withCors } from '../_shared/cors.ts'
import { contractExportReady, contractReminder, orphanNotice } from '../_shared/emailTemplates.ts'
import { scheduledCaller } from '../_shared/cronKey.ts'

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

Deno.serve(withCors(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  // SYNC_ADMIN_KEY, or CRON_KEY from pg_cron (migration 201, _shared/cronKey.ts).
  if (!(await scheduledCaller(req, 'contract-lifecycle'))) {
    return json({ error: 'Unauthorized' }, 401)
  }

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  )
  const now = new Date()
  const today = isoDate(now)
  const errors: string[] = []
  const done = { reminders: 0, exports: 0, wipes: 0, orphan_notices: 0, orphan_wipes: 0 }
  let heavyDone = false
  let more = false
  let emails = 0

  const { data: teams, error } = await admin.from('teams')
    .select('team_number, contract_end_date').not('contract_end_date', 'is', null).eq('internal', false).order('contract_end_date')
  if (error) return json({ error: `teams read failed: ${error.message}` }, 500)

  for (const t of (teams ?? []) as { team_number: number; contract_end_date: string }[]) {
    const team = t.team_number
    const end = t.contract_end_date
    const [{ data: notices }, { data: exp }] = await Promise.all([
      admin.from('contract_notices').select('kind').eq('team_number', team).eq('contract_end_date', end),
      admin.from('team_exports').select('expires_at').eq('team_number', team).eq('reason', 'contract_end')
        .order('expires_at', { ascending: false }).limit(1),
    ])
    const sent = new Set<string>((notices ?? []).map((n: { kind: string }) => n.kind))
    const step = contractStep(end, today, sent, exp?.[0]?.expires_at ?? null, now)
    if (!step) continue

    if (step === 'wipe') {
      if (heavyDone) { more = true; continue }
      heavyDone = true
      try {
        const { storage } = await wipeTeam(admin, team, null, 'contract_end')
        done.wipes++
        if (storage.failed) errors.push(`team ${team}: ${storage.failed} file(s) left queued`)
      } catch (e) { errors.push(`team ${team} wipe: ${msg(e)}`) }
      continue
    }

    // Over the daily email cap: the rest wait for tomorrow's run.
    if (emails >= MAX_LIFECYCLE_EMAILS_PER_RUN) continue
    const to = await teamAdminEmail(admin, team)
    if (!to) { errors.push(`team ${team} has no team admin to email`); continue }

    if (step === 'export') {
      if (heavyDone) { more = true; continue }
      heavyDone = true
      let expiresAt: string
      try {
        expiresAt = (await buildAndStoreExport(admin, team, 'contract_end', EXPORT_TTL_DAYS)).expiresAt
      } catch (e) { errors.push(`team ${team} export: ${msg(e)}`); continue }
      done.exports++
      const wipeOn = laterOf(addDays(end, WIPE_AFTER_END_DAYS), expiresAt)
      const r = await sendEmail(to, `AUTON: Team ${team}'s data export is ready`, contractExportReady({
        team, endOn: longDate(end), downloadUntil: longDate(expiresAt), wipeOn: longDate(wipeOn), settingsUrl: `${APP_ORIGIN}/settings`,
      }))
      emails++
      // Recorded even if the email failed: the export exists and the team admin
      // sees it in Settings. The failure turns the run red.
      await admin.from('contract_notices').insert({ team_number: team, contract_end_date: end, kind: 'export_ready' })
      if (!r.ok) errors.push(`team ${team} export email: ${r.error}`)
      continue
    }

    // reminder_30 / reminder_7
    const daysLeft = daysBetween(today, end)
    const r = await sendEmail(to, `AUTON: Team ${team}'s contract ends on ${longDate(end)}`, contractReminder({
      team, endOn: longDate(end), daysLeft, wipeOn: longDate(addDays(end, WIPE_AFTER_END_DAYS)), settingsUrl: `${APP_ORIGIN}/settings`,
    }))
    emails++
    if (!r.ok) { errors.push(`team ${team} reminder: ${r.error}`); continue }
    await admin.from('contract_notices').insert({ team_number: team, contract_end_date: end, kind: step })
    done.reminders++
  }

  // ── Orphaned teams (migration 156) ─────────────────────────────────────
  // A team with no adult is read-only. Once per orphaning, a content-free
  // notice to support and the team's outside safety addresses; after 30 days
  // with no reclaim, the team wipe (members go into the 30-day account flow).
  const { data: orphans, error: oErr } = await admin.from('teams')
    .select('team_number, orphaned_at').eq('status', 'orphaned').not('orphaned_at', 'is', null).eq('internal', false).order('orphaned_at')
  if (oErr) errors.push(`orphaned teams read failed: ${oErr.message}`)
  for (const o of (orphans ?? []) as { team_number: number; orphaned_at: string }[]) {
    const team = o.team_number
    const since = Date.parse(o.orphaned_at)
    if (now.getTime() - since >= ORPHAN_WIPE_DAYS * 86_400_000) {
      if (heavyDone) { more = true; continue }
      heavyDone = true
      try {
        const { storage } = await wipeTeam(admin, team, null, 'orphaned')
        done.orphan_wipes++
        if (storage.failed) errors.push(`team ${team}: ${storage.failed} file(s) left queued`)
      } catch (e) { errors.push(`team ${team} orphan wipe: ${msg(e)}`) }
      continue
    }
    const { data: sentFor } = await admin.from('orphan_notices').select('orphaned_at').eq('team_number', team).maybeSingle()
    if (sentFor && Date.parse(sentFor.orphaned_at) === since) continue
    if (emails >= MAX_LIFECYCLE_EMAILS_PER_RUN) continue
    const wipeOn = isoDate(new Date(since + ORPHAN_WIPE_DAYS * 86_400_000))
    const text = orphanNotice({ team, wipeOn: longDate(wipeOn) })
    const { data: outside } = await admin.from('safety_outside_contacts').select('email').eq('team_number', team)
    const to = [SUPPORT_ADDRESS, ...((outside ?? []) as { email: string }[]).map((x) => x.email)]
    let delivered = 0
    for (const addr of to) {
      const r = await sendEmail(addr, `AUTON: Team ${team} has no adult and is read-only`, text)
      emails++
      if (r.ok) delivered++; else errors.push(`team ${team} orphan notice: ${r.error}`)
    }
    if (delivered > 0) {
      await admin.from('orphan_notices').upsert({ team_number: team, orphaned_at: o.orphaned_at, sent_at: now.toISOString() })
      done.orphan_notices++
    }
  }

  return json({ ...done, more, errors }, errors.length ? 500 : 200)
}))

const ORPHAN_WIPE_DAYS = 30
const SUPPORT_ADDRESS = 'support@autonfrc.com'

// deno-lint-ignore no-explicit-any
async function teamAdminEmail(admin: any, team: number): Promise<string | null> {
  const { data } = await admin.from('team_members').select('user_id')
    .eq('team_number', team).eq('role', 'team_admin').maybeSingle()
  if (!data) return null
  const { data: u } = await admin.auth.admin.getUserById(data.user_id)
  return u?.user?.email ?? null
}

function laterOf(date: string, iso: string): string {
  return Date.parse(`${date}T00:00:00Z`) >= Date.parse(iso) ? date : isoDate(new Date(iso))
}

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}
