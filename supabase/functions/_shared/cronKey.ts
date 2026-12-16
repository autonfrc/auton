// Scheduled calls from the database (migration 201, owner 2026-12-15).
//
// pg_cron jobs call the admin Edge Functions through pg_net with CRON_KEY, a
// key of its own (Vault secret CRON_KEY, and a function secret of the same
// value). pg_net's request queue is readable by every database login (PUBLIC
// grants we cannot revoke; see migration 178), so the key a job sends must be
// worth as little as possible: with CRON_KEY a caller can make exactly the
// scheduled calls below, each of which only does what is already due (the
// functions are safe to call more often than their schedule). Never
// SYNC_ADMIN_KEY (every mode, wipes included) and never the service role key.

export type CronFn =
  | 'send-meeting-reminders' | 'check-overdue-tasks' | 'close-ended-meetings' | 'safety-alerts'
  | 'account-lifecycle' | 'weekly-checkin' | 'stats-refresh' | 'contract-lifecycle'
  | 'team-overview-batch' | 'purge-old-data'

// The only bodies CRON_KEY may send, per function. {} = no mode.
const ALLOWED: Record<CronFn, string[]> = {
  'send-meeting-reminders': [''],
  'check-overdue-tasks':    [''],
  'close-ended-meetings':   [''],
  'safety-alerts':          ['alerts', 'daily'],
  'account-lifecycle':      ['', 'claim_new'],
  'weekly-checkin':         [''],
  'stats-refresh':          ['events', 'daily'],
  'contract-lifecycle':     [''],
  'team-overview-batch':    ['collect', 'submit_if_due'],
  'purge-old-data':         [''],
}

function sameText(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a)
  const y = new TextEncoder().encode(b)
  let diff = x.length ^ y.length
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0)
  return diff === 0
}

/** Whether CRON_KEY may send this body to this function: an object whose only
 *  key is `mode` (or nothing), with an allowed mode. */
export function cronCallAllowed(fn: CronFn, body: unknown): boolean {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return false
  const b = body as Record<string, unknown>
  const keys = Object.keys(b)
  if (keys.some((k) => k !== 'mode')) return false
  const mode = b.mode === undefined ? '' : b.mode
  return typeof mode === 'string' && ALLOWED[fn].includes(mode)
}

/** True when the header carries CRON_KEY. An unset or empty key never matches,
 *  and CRON_KEY must differ from SYNC_ADMIN_KEY and DB_TRIGGER_KEY. */
export function isCronKey(authHeader: string | null, cronKey: string | undefined,
                          syncKey: string | undefined, triggerKey: string | undefined): boolean {
  const header = (authHeader ?? '').trim()
  const cron = (cronKey ?? '').trim()
  if (!cron || cron === (syncKey ?? '').trim() || cron === (triggerKey ?? '').trim()) return false
  return sameText(header, `Bearer ${cron}`)
}

/** The scheduled-call check for one function: 'admin' for SYNC_ADMIN_KEY (every
 *  mode, as before), 'cron' for CRON_KEY with an allowed body, else null. Reads
 *  the body from a clone, so the function can still read it. */
export async function scheduledCaller(req: Request, fn: CronFn): Promise<'admin' | 'cron' | null> {
  const header = req.headers.get('Authorization')
  const sync = (Deno.env.get('SYNC_ADMIN_KEY') ?? '').trim()
  if (sync && sameText((header ?? '').trim(), `Bearer ${sync}`)) return 'admin'
  if (!isCronKey(header, Deno.env.get('CRON_KEY'), Deno.env.get('SYNC_ADMIN_KEY'), Deno.env.get('DB_TRIGGER_KEY'))) return null
  const text = await req.clone().text().catch(() => '')
  let body: unknown = {}
  if (text.trim()) { try { body = JSON.parse(text) } catch { return null } }
  return cronCallAllowed(fn, body) ? 'cron' : null
}
