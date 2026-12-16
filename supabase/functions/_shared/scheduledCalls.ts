// Failed scheduled calls (migration 201): the daily account-lifecycle run tells
// support@autonfrc.com, since nothing else would (GitHub used to email when a
// workflow run turned red). Function names, modes, counts and status codes only.
import { sendEmail } from './email.ts'

// deno-lint-ignore no-explicit-any
type Admin = any
export type ScheduledFailure = { fn: string; mode: string | null; failures: number; last_status: number | null; last_error: string | null }

export const SUPPORT_INBOX = 'support@autonfrc.com'

export function failureNoticeText(rows: ScheduledFailure[]): string {
  const total = rows.reduce((n, r) => n + Number(r.failures), 0)
  const lines = rows.map((r) => `- ${r.fn}${r.mode ? ` (${r.mode})` : ''}: ${r.failures} failed, last ${r.last_status ?? r.last_error ?? 'no answer'}`)
  return [
    `${total} scheduled call${total === 1 ? '' : 's'} failed in the last 24 hours:`,
    '',
    ...lines,
    '',
    'Details: npm run ops. Each job runs again at its next time; a 401 usually means CRON_KEY differs between Vault and the function secrets (scripts/set-cron-key.mjs).',
  ].join('\n')
}

/** Emails support when any scheduled call failed in the last 24 hours. Returns the number of failed calls. */
export async function reportScheduledFailures(admin: Admin, now = new Date()): Promise<{ failed: number; error?: string }> {
  const since = new Date(now.getTime() - 24 * 3600_000).toISOString()
  const { data, error } = await admin.rpc('scheduled_call_failures', { p_since: since })
  if (error) return { failed: 0, error: `scheduled_call_failures: ${error.message}` }
  const rows = (data ?? []) as ScheduledFailure[]
  const failed = rows.reduce((n, r) => n + Number(r.failures), 0)
  if (!failed) return { failed: 0 }
  const r = await sendEmail(SUPPORT_INBOX, `AUTON: ${failed} scheduled call${failed === 1 ? '' : 's'} failed`, failureNoticeText(rows))
  return r.ok ? { failed } : { failed, error: `scheduled-call notice: ${r.error}` }
}
