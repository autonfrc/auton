// Admin-only, invoked hourly by .github/workflows/meeting-reminders.yml.
// Auth: Authorization: Bearer <SYNC_ADMIN_KEY> — same pattern as
// send-meeting-reminders. SYNC_ADMIN_KEY is an independent
// shared secret (NOT the service_role key) that is only compared to the header;
// the database client is built from the auto-injected SUPABASE_SERVICE_ROLE_KEY.
// The header is not compared against that injected key because its Deno runtime
// encoding differs from the dashboard/CLI value in this project.
//
// Finds every incomplete, due-dated project_tasks row and, per sub-team,
// notifies every sub_team_member: kind='task_overdue' for anything already
// past due, kind='task_due_soon' for anything due within the next 3 days.
// In-app only — no email sends.
//
// Dedup (owner, 2026-11-19): each person gets at most ONE task_due_soon and ONE
// task_overdue notification per task and due date, ever. A new one is sent only
// when the task's due date changes. Until then a 2-hour window let the same
// reminder come back on later hourly runs. A notification already sent before
// payloads carried due_date counts as sent for any date, so nothing is
// re-sent to existing teams.
import { createClient } from '@supabase/supabase-js'
import { withCors } from '../_shared/cors.ts'
import { alreadySent } from '../_shared/taskReminders.ts'
import { scheduledCaller } from '../_shared/cronKey.ts'

const corsHeaders = {
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const DUE_SOON_DAYS = 3

function todayStr(): string {
  return new Date().toISOString().slice(0, 10)
}

// Bare YYYY-MM-DD parsed/rebuilt as local date components — never
// `new Date(string)` directly (UTC-midnight trap documented throughout this
// app, e.g. lib/dueDateLabel.ts).
function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  const dt = new Date(y || 1970, (m || 1) - 1, (d || 1) + days)
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
}

Deno.serve(withCors(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  // SYNC_ADMIN_KEY, or CRON_KEY from pg_cron (migration 201, _shared/cronKey.ts).
  if (!(await scheduledCaller(req, 'check-overdue-tasks'))) {
    return json({ error: 'Unauthorized' }, 401)
  }

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  )

  const today = todayStr()
  const dueSoonCutoff = addDays(today, DUE_SOON_DAYS)

  // Every incomplete, due-dated task, joined to its project for sub_team_id
  // and team_number. team_number goes on each notification (migration 151):
  // without it, removing a member or wiping the team left these behind.
  const { data: taskRows, error: taskErr } = await admin
    .from('project_tasks')
    .select('id, title, project_id, due_date, projects!inner(sub_team_id, team_number)')
    .neq('status', 'complete')
    .not('due_date', 'is', null)

  if (taskErr) return json({ error: taskErr.message }, 500)

  // Teams that turned Projects off (migration 194) get no task notifications.
  // If the switch cannot be read, no team is notified this run.
  const { data: offRows, error: offErr } = await admin.from('team_modules').select('team_number').contains('off', ['projects'])
  if (offErr && !/team_modules|42P01|PGRST205/.test(`${offErr.code ?? ''} ${offErr.message ?? ''}`)) return json({ error: 'module check failed' }, 500)
  const projectsOff = new Set((offRows ?? []).map((r) => r.team_number as number))

  const tasks = ((taskRows ?? []) as unknown as {
    id: string; title: string; project_id: string; due_date: string
    projects: { sub_team_id: string | null; team_number: number } | null
  }[]).filter((t) => !projectsOff.has(t.projects?.team_number ?? -1))

  let overdueInserted = 0
  let dueSoonInserted = 0

  // Cache sub_team_members per sub_team_id — many tasks share a sub-team.
  const membersCache: Record<string, string[]> = {}
  async function membersFor(subTeamId: string): Promise<string[]> {
    if (membersCache[subTeamId]) return membersCache[subTeamId]
    const { data } = await admin
      .from('sub_team_members')
      .select('user_id')
      .eq('sub_team_id', subTeamId)
    const ids = (data ?? []).map((r) => r.user_id as string)
    membersCache[subTeamId] = ids
    return ids
  }

  for (const t of tasks) {
    const subTeamId = t.projects?.sub_team_id
    if (!subTeamId) continue

    const isOverdue = t.due_date < today
    const isDueSoon = !isOverdue && t.due_date <= dueSoonCutoff
    if (!isOverdue && !isDueSoon) continue

    const kind: 'task_overdue' | 'task_due_soon' = isOverdue ? 'task_overdue' : 'task_due_soon'
    const memberIds = await membersFor(subTeamId)
    if (memberIds.length === 0) continue

    // Who on this sub-team was already told about this task (this kind, this
    // due date), at any time? See the Dedup note at the top.
    const { data: existing, error: exErr } = await admin
      .from('notifications')
      .select('user_id, payload')
      .eq('kind', kind)
      .in('user_id', memberIds)
      .eq('payload->>task_id', t.id)
    // Never send blind: if the check fails, skip this task until the next run.
    if (exErr) continue

    const alreadyNotified = new Set(
      (existing ?? [])
        .filter((n) => alreadySent(n.payload as Record<string, unknown> | null, t.due_date))
        .map((n) => n.user_id as string),
    )

    const toNotify = memberIds.filter((id) => !alreadyNotified.has(id))
    if (toNotify.length === 0) continue

    const payload = { task_id: t.id, task_title: t.title, project_id: t.project_id, due_date: t.due_date }

    const { error: insErr } = await admin.from('notifications').insert(
      toNotify.map((user_id) => ({ user_id, kind, payload, team_number: t.projects?.team_number ?? null })),
    )
    if (insErr) continue

    if (kind === 'task_overdue') overdueInserted += toNotify.length
    else dueSoonInserted += toNotify.length
  }

  const summary = `Processed ${tasks.length} tasks, inserted ${overdueInserted} overdue notifications, ${dueSoonInserted} due-soon notifications`
  console.log(summary)

  return json({
    processed: tasks.length,
    overdue_inserted: overdueInserted,
    due_soon_inserted: dueSoonInserted,
  })
}))

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

