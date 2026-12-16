// weekly-checkin — the Monday check-in email to team admins, and to mentors who
// opted in (owner, 2026-12-08). Rules: _shared/weeklyCheckin.ts.
//
// Admin pattern: deploy with --no-verify-jwt; Authorization: Bearer
// <SYNC_ADMIN_KEY>, compared to the header only; the database client uses the
// injected SUPABASE_SERVICE_ROLE_KEY. Run hourly by meeting-reminders.yml.
//
// Once a week per person: a checkin_sends row for (person, that Monday) is
// claimed BEFORE sending, so two runs never both send; it is released if the
// email fails, so the next hour tries again. At most MAX_PER_RUN emails a run
// (Resend Free's 100/day is shared with every other email). Logs and replies
// with counts only: never an address, a name or a team's items.
//
// {"mode":"preview"} (owner, 2026-12-08): the email for the internal AUTON
// Support team (999999) built from its real facts, sent at once, ONLY to
// support@autonfrc.com (refused if 999999's team admin has any other address).
// No day, week or first-days rule and nothing recorded. Run it from the
// "Check-in preview" workflow (checkin-preview.yml).
import { createClient } from '@supabase/supabase-js'
import { withCors } from '../_shared/cors.ts'
import { sendEmail } from '../_shared/email.ts'
import { checkinSubject, weeklyCheckin } from '../_shared/emailTemplates.ts'
import { APP_ORIGIN } from '../_shared/origins.ts'
import { itemsFor, pastFirstDays, sendWeek, type CheckinFacts } from '../_shared/weeklyCheckin.ts'
import { scheduledCaller } from '../_shared/cronKey.ts'

const MAX_PER_RUN = 40
const SUPPORT = 'support@autonfrc.com'

Deno.serve(withCors(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  // SYNC_ADMIN_KEY, or CRON_KEY from pg_cron (migration 201, _shared/cronKey.ts).
  if (!(await scheduledCaller(req, 'weekly-checkin'))) return json({ error: 'Unauthorized' }, 401)

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const now = new Date()
  const body = await req.json().catch(() => null)
  if (body?.mode === 'preview') return json(await preview(admin, now))
  const done = { candidates: 0, due: 0, sent: 0, already: 0, nothing_to_do: 0, failed: 0, capped: 0 }

  // Keep the send log small: 8 weeks is enough to know "already sent this week".
  await admin.from('checkin_sends').delete().lt('week_start', new Date(now.getTime() - 56 * 86_400_000).toISOString().slice(0, 10))

  const { data, error } = await admin.rpc('checkin_candidates')
  if (error) { console.error('weekly-checkin: candidates failed'); return json({ error: 'Could not read candidates' }, 500) }
  const rows = (data ?? []) as CheckinFacts[]
  done.candidates = rows.length

  for (const f of rows) {
    const week = sendWeek(now, f.timezone)
    if (!week || !pastFirstDays(now, f.started_at)) continue
    const items = itemsFor(f, now)
    if (items.length === 0) { done.nothing_to_do++; continue }
    done.due++
    if (done.sent + done.failed >= MAX_PER_RUN) { done.capped++; continue }

    const { data: claimed, error: claimErr } = await admin.from('checkin_sends')
      .upsert({ user_id: f.user_id, week_start: week }, { onConflict: 'user_id,week_start', ignoreDuplicates: true })
      .select('user_id')
    if (claimErr) { done.failed++; continue }
    if (!claimed?.length) { done.already++; continue }
    const release = () => admin.from('checkin_sends').delete().eq('user_id', f.user_id).eq('week_start', week)

    const [{ data: u }, { data: token }] = await Promise.all([
      admin.auth.admin.getUserById(f.user_id),
      admin.rpc('checkin_token_for', { p_user: f.user_id }),
    ])
    const to = u?.user?.email_confirmed_at ? u.user.email : null
    if (!to || typeof token !== 'string') { await release(); done.failed++; continue }

    const role = f.role === 'team_admin' ? 'team_admin' : 'mentor'
    const spec = weeklyCheckin({ team: f.team_number, role, items, appUrl: APP_ORIGIN, unsubscribeUrl: `${APP_ORIGIN}/checkin-off/${token}` })
    const res = await sendEmail(to, checkinSubject(f.team_number, items.length), spec, { replyTo: SUPPORT })
    if (res.ok) done.sent++
    else { await release(); done.failed++; console.error(`weekly-checkin: send failed (${res.error?.slice(0, 40)})`) }
  }

  return json(done)
}))

const PREVIEW_TEAM = 999999
// Person-made records, as in checkin_candidates() (signins and tasks left out:
// they always come with a meeting or a project).
const ACTIVITY_TABLES = ['meetings', 'projects', 'announcements', 'scouting_entries', 'budget_expenses',
  'budget_funding', 'team_files', 'build_log_entries', 'sub_teams'] as const

// deno-lint-ignore no-explicit-any
async function preview(admin: any, now: Date): Promise<Record<string, unknown>> {
  const team = PREVIEW_TEAM
  const { data: t } = await admin.from('teams').select('timezone, internal').eq('team_number', team).maybeSingle()
  if (!t?.internal) return { sent: false, error: 'preview is for the internal support team only' }
  const { data: members } = await admin.from('team_members')
    .select('user_id, role, is_backup_admin, joined_at, profiles!user_id(display_name)').eq('team_number', team).order('joined_at')
  const rows = (members ?? []) as { user_id: string; role: string; is_backup_admin: boolean | null; joined_at: string; profiles: { display_name: string | null } | null }[]
  const ta = rows.find((m) => m.role === 'team_admin')
  if (!ta) return { sent: false, error: 'no team admin' }
  const { data: u } = await admin.auth.admin.getUserById(ta.user_id)
  if ((u?.user?.email ?? '').toLowerCase() !== SUPPORT || !u?.user?.email_confirmed_at) return { sent: false, error: 'team admin is not the support inbox' }

  const { data: sm } = await admin.from('signup_memberships').select('user_id').eq('team_number', team).eq('role', 'student')
  let unconfirmed = 0
  for (const r of (sm ?? []) as { user_id: string }[]) {
    const { data: x } = await admin.auth.admin.getUserById(r.user_id)
    if (x?.user && !x.user.email_confirmed_at) unconfirmed++
  }
  const [sc, so] = await Promise.all([
    admin.from('safety_contacts').select('user_id', { count: 'exact', head: true }).eq('team_number', team),
    admin.from('safety_outside_contacts').select('id', { count: 'exact', head: true }).eq('team_number', team),
  ])
  const times: string[] = rows.filter((m) => m.role !== 'team_admin').map((m) => m.joined_at)
  for (const tbl of ACTIVITY_TABLES) {
    const { data: r } = await admin.from(tbl).select('created_at').eq('team_number', team).order('created_at', { ascending: false }).limit(1)
    if (r?.[0]?.created_at) times.push(r[0].created_at)
  }
  const { data: msg } = await admin.from('messages').select('created_at, channels!inner(team_number)')
    .eq('channels.team_number', team).order('created_at', { ascending: false }).limit(1)
  if (msg?.[0]?.created_at) times.push(msg[0].created_at)
  const last = times.sort().at(-1) ?? ta.joined_at

  const facts: CheckinFacts = {
    team_number: team, timezone: t.timezone, started_at: ta.joined_at, user_id: ta.user_id, role: 'team_admin',
    pending_mentor_names: rows.filter((m) => m.role === 'pending_mentor').map((m) => m.profiles?.display_name?.trim() || 'A mentor'),
    unconfirmed_students: unconfirmed,
    has_safety_contact: (sc.count ?? 0) + (so.count ?? 0) > 0,
    has_backup_admin: rows.some((m) => !!m.is_backup_admin),
    last_activity: last,
  }
  const items = itemsFor(facts, now)
  if (items.length === 0) return { sent: false, items: 0, note: 'nothing to do for 999999 this week' }
  const { data: token } = await admin.rpc('checkin_token_for', { p_user: ta.user_id })
  if (typeof token !== 'string') return { sent: false, error: 'no token' }
  const spec = weeklyCheckin({ team, role: 'team_admin', items, appUrl: APP_ORIGIN, unsubscribeUrl: `${APP_ORIGIN}/checkin-off/${token}` })
  const res = await sendEmail(SUPPORT, checkinSubject(team, items.length), spec, { replyTo: SUPPORT })
  return { sent: res.ok, items: items.map((i) => i.kind), error: res.ok ? undefined : res.error?.slice(0, 40) }
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}
