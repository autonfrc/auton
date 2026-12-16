// Safety flags (CTO feedback Phase 5, migration 153): raising one from an Edge
// Function, and the emails that tell people about it.
//
// Detection is the shared keyword detector (contentFilter.ts detectSafety) and
// its database mirror; nothing here sends any text to an outside service.
//
// Who hears about a flag:
//   safety contacts (the team admin, the backup admin, plus the adults the team admin added; support@autonfrc.com when the team has none of them):
//     an in-app notification at once (written by raise_safety_flag()), and an
//     email with NO content: "A safety alert needs your attention — open AUTON"
//     and a link to /safety, where the flag is shown to them in the app.
//   outside contacts (a school counselor the team admin added): a content-free
//     notice only, never a link to the flag.
// One email per team per run, however many flags it has.
import { sendEmail } from './email.ts'
import { APP_ORIGIN } from './origins.ts'
import { safetyAlert, safetyOutsideNotice, safetySupportFallback } from './emailTemplates.ts'

// deno-lint-ignore no-explicit-any
type Admin = any

export const CONTACT_ALERT_SUBJECT = 'AUTON safety alert'
export const CONTACT_ALERT_TEXT = 'A safety alert needs your attention — open AUTON'
export const OUTSIDE_NOTICE_TEXT = 'A safety alert was raised on your team in AUTON; the team admin has been notified.'
export const REMINDER_TEXT = 'A safety alert on your team is still open — open AUTON'
// The headlines of the HTML emails (the button says Open AUTON).
export const CONTACT_ALERT_HEADLINE = 'A safety alert needs your attention'
export const REMINDER_HEADLINE = 'A safety alert on your team is still open'
// A team with no member who can receive an alert (no team admin: an orphaned
// team, migration 156) must still reach a person, so support gets this
// content-free notice instead (migration 157). It names the team only.
export const SUPPORT_INBOX = 'support@autonfrc.com'
export const supportFallbackText = (team: number) =>
  `A safety alert was raised on Team ${team} in AUTON, and the team has no team admin or safety contact to receive it. Follow the incident response plan.`

export type RaiseInput = {
  team: number
  user: string | null
  category: 'self_harm' | 'harassment'
  phrase: string
  text: string
  sourceTable?: string | null
  sourceId?: string | null
  sourceColumn?: string | null
  context?: Record<string, unknown>
  blocked: boolean
}

/** Store a flag (and its in-app alerts) through raise_safety_flag(). Returns the flag id. */
export async function raiseFlag(admin: Admin, f: RaiseInput): Promise<string | null> {
  const { data, error } = await admin.rpc('raise_safety_flag', {
    p_team: f.team, p_user: f.user, p_category: f.category, p_phrase: f.phrase, p_text: f.text,
    p_source_table: f.sourceTable ?? null, p_source_id: f.sourceId ?? null, p_source_column: f.sourceColumn ?? null,
    p_context: f.context ?? {}, p_blocked: f.blocked,
  })
  if (error) throw new Error(`raise_safety_flag failed: ${error.message}`)
  return (data as string | null) ?? null
}

/**
 * The user ids of a team's safety contacts: the team admin, the backup admin and
 * the mentors listed in safety_contacts. One definition, in the database
 * (safety_contact_ids, migration 157), shared with the in-app notifications.
 */
export async function contactIds(admin: Admin, team: number): Promise<string[]> {
  const { data, error } = await admin.rpc('safety_contact_ids', { p_team: team })
  if (error) throw new Error(`safety_contact_ids failed: ${error.message}`)
  return ((data ?? []) as unknown[]).map((r) =>
    typeof r === 'string' ? r : (r as { safety_contact_ids: string }).safety_contact_ids)
}

async function emailOf(admin: Admin, userId: string): Promise<string | null> {
  const { data } = await admin.auth.admin.getUserById(userId)
  return data?.user?.email ?? null
}

/**
 * Email every flag that has not been emailed yet (optionally only these ids):
 * contacts get the content-free alert, outside contacts the content-free
 * notice.
 *
 * Race-safe (migration 154): a self-harm flag can be sent for by the database
 * trigger (pg_net -> safety-alerts) AND by the Edge Function that saved the
 * text, at the same moment. Each run first CLAIMS its flags by setting
 * alert_sent_at where it is still empty; only the run that claimed a flag
 * emails about it. If no contact of a team could be emailed, the claim is
 * released so the hourly run tries again.
 */
export async function sendFlagAlerts(admin: Admin, flagIds?: string[]): Promise<{ teams: number; emails: number; errors: string[] }> {
  let q = admin.from('safety_flags').select('id').is('alert_sent_at', null).limit(500)
  if (flagIds?.length) q = q.in('id', flagIds)
  const { data: pending, error } = await q
  if (error) return { teams: 0, emails: 0, errors: [`safety_flags read failed: ${error.message}`] }
  const ids = ((pending ?? []) as { id: string }[]).map((f) => f.id)
  if (!ids.length) return { teams: 0, emails: 0, errors: [] }
  const { data: claimed, error: claimErr } = await admin.from('safety_flags')
    .update({ alert_sent_at: new Date().toISOString() })
    .in('id', ids).is('alert_sent_at', null)
    .select('id, team_number')
  if (claimErr) return { teams: 0, emails: 0, errors: [`claiming flags failed: ${claimErr.message}`] }
  const byTeam = new Map<number, string[]>()
  for (const f of (claimed ?? []) as { id: string; team_number: number }[]) {
    if (!byTeam.has(f.team_number)) byTeam.set(f.team_number, [])
    byTeam.get(f.team_number)!.push(f.id)
  }
  const errors: string[] = []
  let emails = 0
  for (const [team, teamIds] of byTeam) {
    let delivered = 0
    const contacts = await contactIds(admin, team)
    for (const uid of contacts) {
      const to = await emailOf(admin, uid)
      if (!to) continue
      const r = await sendEmail(to, CONTACT_ALERT_SUBJECT, safetyAlert({ headline: CONTACT_ALERT_HEADLINE, safetyUrl: `${APP_ORIGIN}/safety` }))
      if (r.ok) { delivered++; emails++ } else errors.push(`team ${team} contact alert: ${r.error}`)
    }
    if (contacts.length === 0) {
      // Nobody on the team can receive it: a flag never goes to nobody.
      const r = await sendEmail(SUPPORT_INBOX, CONTACT_ALERT_SUBJECT, safetySupportFallback(supportFallbackText(team)))
      if (r.ok) { delivered++; emails++ } else errors.push(`team ${team} support fallback: ${r.error}`)
    }
    const { data: outside } = await admin.from('safety_outside_contacts').select('email').eq('team_number', team)
    for (const o of (outside ?? []) as { email: string }[]) {
      const r = await sendEmail(o.email, CONTACT_ALERT_SUBJECT, safetyOutsideNotice(OUTSIDE_NOTICE_TEXT))
      if (r.ok) emails++; else errors.push(`team ${team} outside notice: ${r.error}`)
    }
    if (delivered === 0) {
      await admin.from('safety_flags').update({ alert_sent_at: null }).in('id', teamIds)
      errors.push(`team ${team}: no safety contact could be emailed; left for the hourly run`)
    }
  }
  return { teams: byTeam.size, emails, errors }
}

/** Once a day per team: remind every safety contact while the team has any open flag. */
export async function sendDailyReminders(admin: Admin): Promise<{ teams: number; emails: number; errors: string[] }> {
  const today = new Date().toISOString().slice(0, 10)
  const { data: open } = await admin.from('safety_flags').select('team_number').eq('status', 'open').limit(5000)
  const teams = [...new Set(((open ?? []) as { team_number: number }[]).map((r) => r.team_number))]
  const errors: string[] = []
  let emails = 0
  let reminded = 0
  for (const team of teams) {
    const { data: done } = await admin.from('safety_reminder_log').select('team_number')
      .eq('team_number', team).eq('sent_on', today).maybeSingle()
    if (done) continue
    let delivered = 0
    const contacts = await contactIds(admin, team)
    for (const uid of contacts) {
      const to = await emailOf(admin, uid)
      if (!to) continue
      const r = await sendEmail(to, `Reminder: ${CONTACT_ALERT_SUBJECT}`, safetyAlert({ headline: REMINDER_HEADLINE, safetyUrl: `${APP_ORIGIN}/safety` }))
      if (r.ok) { delivered++; emails++ } else errors.push(`team ${team} reminder: ${r.error}`)
    }
    if (contacts.length === 0) {
      const r = await sendEmail(SUPPORT_INBOX, `Reminder: ${CONTACT_ALERT_SUBJECT}`, safetySupportFallback(supportFallbackText(team)))
      if (r.ok) { delivered++; emails++ } else errors.push(`team ${team} support fallback reminder: ${r.error}`)
    }
    if (delivered > 0) {
      await admin.from('safety_reminder_log').insert({ team_number: team, sent_on: today })
      reminded++
    }
  }
  return { teams: reminded, emails, errors }
}

/** Run `work` after the response when the runtime allows it (EdgeRuntime.waitUntil), else await it. */
export async function inBackground(work: Promise<unknown>): Promise<void> {
  // deno-lint-ignore no-explicit-any
  const runtime = (globalThis as any).EdgeRuntime
  if (runtime?.waitUntil) runtime.waitUntil(work.catch(() => {}))
  else await work.catch(() => {})
}
