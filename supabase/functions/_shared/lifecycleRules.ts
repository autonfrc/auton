// Data lifecycle rules (CTO feedback Phase 4), as pure functions with no
// imports so jest can test them (lib/__tests__/lifecycleRules.test.ts) and the
// Edge Functions can share them. Every date here is UTC.
//
// Account on no team (account-lifecycle):
//   day 0   first email; the account is deleted 30 days after it
//   day 23  reminder (7 days before)
//   day 30  deleted
// An email that goes out late (the daily email cap, a Resend outage) moves the
// date so the person still gets the full notice: 30 days after the first
// email, 7 days after the reminder. Deletion never happens before both emails
// went out.
//
// Contract end (contract-lifecycle):
//   end - 30  reminder to the team admin
//   end - 7   reminder
//   end       full export, stored privately for 30 days; the team admin is emailed
//   end + 30  team wipe, and never while that export is still downloadable

export const DAY_MS = 86_400_000
export const ACCOUNT_GRACE_DAYS = 30
export const ACCOUNT_REMINDER_DAYS = 7
export const CONTRACT_REMINDER_EARLY = 30
export const CONTRACT_REMINDER_LATE = 7
export const EXPORT_TTL_DAYS = 30
export const IN_APP_EXPORT_TTL_DAYS = 1
export const WIPE_AFTER_END_DAYS = 30
// Shared with every other email (auth confirmations included): Resend Free
// allows 100 a day, so one daily run sends at most this many lifecycle emails
// and the rest wait for the next run.
export const MAX_LIFECYCLE_EMAILS_PER_RUN = 30

export type ScheduleRow = {
  user_id: string
  delete_after: string
  notice_sent_at: string | null
  reminder_sent_at: string | null
}

export type AccountStep = 'notice' | 'reminder' | 'delete' | 'wait'

/** What the daily job does next for one scheduled account. */
export function accountStep(row: ScheduleRow, now: Date): AccountStep {
  if (!row.notice_sent_at) return 'notice'
  const deleteAfter = Date.parse(row.delete_after)
  if (!row.reminder_sent_at) {
    return now.getTime() >= deleteAfter - ACCOUNT_REMINDER_DAYS * DAY_MS ? 'reminder' : 'wait'
  }
  return now.getTime() >= deleteAfter ? 'delete' : 'wait'
}

/** The deletion date to store (and state in the email) when an email goes out now. */
export function deleteAfterOnSend(step: 'notice' | 'reminder', row: ScheduleRow, now: Date): Date {
  const minimum = now.getTime() + (step === 'notice' ? ACCOUNT_GRACE_DAYS : ACCOUNT_REMINDER_DAYS) * DAY_MS
  return new Date(Math.max(Date.parse(row.delete_after), minimum))
}

/** YYYY-MM-DD of a Date, in UTC. */
export function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10)
}

/** Whole days from `from` to `to`, both YYYY-MM-DD (negative when `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS)
}

/** YYYY-MM-DD plus n days. */
export function addDays(date: string, n: number): string {
  return isoDate(new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS))
}

export type ContractStep = 'reminder_30' | 'reminder_7' | 'export' | 'wipe'

/**
 * What is due for one team today. `sent` holds the contract_notices kinds
 * already recorded for this end date; `exportAvailableUntil` is the latest
 * expiry of the team's stored contract-end export (null when none is left).
 */
export function contractStep(
  endDate: string,
  today: string,
  sent: ReadonlySet<string>,
  exportAvailableUntil: string | null,
  now: Date,
): ContractStep | null {
  const daysLeft = daysBetween(today, endDate)
  if (daysLeft > 0) {
    if (daysLeft <= CONTRACT_REMINDER_LATE) return sent.has('reminder_7') ? null : 'reminder_7'
    if (daysLeft <= CONTRACT_REMINDER_EARLY) return sent.has('reminder_30') ? null : 'reminder_30'
    return null
  }
  if (!sent.has('export_ready')) return 'export'
  if (-daysLeft < WIPE_AFTER_END_DAYS) return null
  if (exportAvailableUntil && now.getTime() < Date.parse(exportAvailableUntil)) return null
  return 'wipe'
}

/**
 * A contract end date the team admin may set: a real YYYY-MM-DD date after
 * today (UTC), at most 10 years ahead. null clears it.
 */
export function validContractEndDate(value: unknown, today: string): string | null | 'invalid' {
  if (value === null) return null
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return 'invalid'
  const t = Date.parse(`${value}T00:00:00Z`)
  if (Number.isNaN(t) || isoDate(new Date(t)) !== value) return 'invalid'
  const days = daysBetween(today, value)
  if (days < 1 || days > 3660) return 'invalid'
  return value
}

/** The typed confirmation for a team wipe: exactly the team number. */
export function wipeConfirmed(typed: unknown, teamNumber: number): boolean {
  return typeof typed === 'string' && typed.trim() === String(teamNumber)
    || typeof typed === 'number' && typed === teamNumber
}

// Sign-ups that never confirm their email (owner, 2026-12-07): deleted 30 days after
// the account was made, if it is on no team and holds nothing (account-lifecycle,
// _shared/unconfirmedSignups.ts). Such an account cannot sign in, so it is never emailed.
export const UNCONFIRMED_SIGNUP_DAYS = 30

/** True for an account whose email was never confirmed and that is over 30 days old. */
export function unconfirmedSignupDue(confirmedAt: string | null | undefined, createdAt: string, now: Date): boolean {
  if (confirmedAt) return false
  const made = Date.parse(createdAt)
  return Number.isFinite(made) && made < now.getTime() - UNCONFIRMED_SIGNUP_DAYS * DAY_MS
}
