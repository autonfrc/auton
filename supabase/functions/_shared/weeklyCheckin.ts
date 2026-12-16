// Weekly check-in email (owner, 2026-12-08): the rules, kept pure so they are
// tested (_tests/weekly_checkin_test.ts). The sender is weekly-checkin.
//
// Monday morning in the team's time zone (from 8 AM; the hourly run may be
// late, so until noon), at most once a week per person, never in the team's
// first 3 days, and only when there is something to do. The team admin gets
// every item that applies; a mentor who opted in gets only what a mentor can
// act on (students waiting to confirm, a quiet team).
import type { CheckinItem } from './emailTemplates.ts'

export const SEND_FROM_HOUR = 8
export const SEND_UNTIL_HOUR = 12
export const FIRST_DAYS = 3
export const INACTIVE_DAYS = 14
export const DEFAULT_TZ = 'America/New_York'

export type CheckinFacts = {
  team_number: number
  timezone: string | null
  started_at: string | null
  user_id: string
  role: string
  pending_mentor_names: string[] | null
  unconfirmed_students: number | null
  has_safety_contact: boolean  // still returned by checkin_candidates(); no longer an item
  has_backup_admin: boolean
  last_activity: string | null
}

function validTz(tz: string | null | undefined): string {
  if (!tz) return DEFAULT_TZ
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz } catch { return DEFAULT_TZ }
}

/** Weekday (0 = Sunday), hour and date (YYYY-MM-DD) in a time zone. */
export function localParts(now: Date, tz: string | null | undefined): { weekday: number; hour: number; date: string } {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: validTz(tz), weekday: 'short', hour: 'numeric', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
  })
  const p: Record<string, string> = {}
  for (const x of f.formatToParts(now)) p[x.type] = x.value
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday)
  return { weekday, hour: Number(p.hour) % 24, date: `${p.year}-${p.month}-${p.day}` }
}

/** Monday morning there? Then the week's key is that Monday's date; else null. */
export function sendWeek(now: Date, tz: string | null | undefined): string | null {
  const l = localParts(now, tz)
  return l.weekday === 1 && l.hour >= SEND_FROM_HOUR && l.hour < SEND_UNTIL_HOUR ? l.date : null
}

export function pastFirstDays(now: Date, startedAt: string | null): boolean {
  if (!startedAt) return false
  return now.getTime() - new Date(startedAt).getTime() >= FIRST_DAYS * 86_400_000
}

/** The items for this person, in the email's order. */
export function itemsFor(f: CheckinFacts, now: Date): CheckinItem[] {
  const admin = f.role === 'team_admin'
  const items: CheckinItem[] = []
  const names = (f.pending_mentor_names ?? []).filter((n) => !!n)
  if (admin && names.length > 0) items.push({ kind: 'mentors', names })
  if ((f.unconfirmed_students ?? 0) > 0) items.push({ kind: 'unconfirmed', count: f.unconfirmed_students! })
  // No "no safety contact" item (owner, 2026-12-15): safety alerts always reach
  // the team admin (safety_contact_ids), so a team with no listed contact is covered.
  if (admin && !f.has_backup_admin) items.push({ kind: 'backup_admin' })
  if (f.last_activity) {
    const days = Math.floor((now.getTime() - new Date(f.last_activity).getTime()) / 86_400_000)
    if (days >= INACTIVE_DAYS) items.push({ kind: 'inactive', days })
  }
  return items
}
