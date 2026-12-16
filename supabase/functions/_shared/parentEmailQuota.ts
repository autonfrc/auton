// Parent email budget (security audit M1, 2026-11-08).
//
// Resend Free allows 100 emails a day for ALL of Auton's mail, sign-up
// confirmations and password resets included. Parent emails (send-parent-email
// and send-announcement-emails) therefore share a budget that, by default,
// leaves at least half of the day for everything else:
//   - 30 parent emails per team per 24 hours,
//   - 50 parent emails across all teams per 24 hours,
//   - 10 minutes between two sends by the same person (send-parent-email).
// Each can be changed without a deploy by setting a function secret (a
// positive whole number; anything else falls back to the default):
//   PARENT_EMAIL_TEAM_DAILY_CAP, PARENT_EMAIL_GLOBAL_DAILY_CAP,
//   PARENT_EMAIL_COOLDOWN_MINUTES (0 turns the cooldown off).
// The secrets are read on every request.
//
// Every send is recorded as one audit_log row (action parent_emails_sent) with
// counts only, never an address or any text, and the budget is counted from
// those rows.

export const DEFAULT_TEAM_DAILY_CAP = 30
export const DEFAULT_GLOBAL_DAILY_CAP = 50
export const DEFAULT_COOLDOWN_MINUTES = 10
const ACTION = 'parent_emails_sent'

export type ParentEmailSource = 'parent_email' | 'announcement'
export type ParentEmailLimits = { teamDaily: number; globalDaily: number; cooldownMinutes: number }

function readInt(name: string, fallback: number, allowZero: boolean): number {
  const raw = (Deno.env.get(name) ?? '').trim()
  if (!/^\d+$/.test(raw)) return fallback
  const n = Number(raw)
  if (!Number.isSafeInteger(n) || (n === 0 && !allowZero)) return fallback
  return n
}

export function parentEmailLimits(): ParentEmailLimits {
  return {
    teamDaily: readInt('PARENT_EMAIL_TEAM_DAILY_CAP', DEFAULT_TEAM_DAILY_CAP, false),
    globalDaily: readInt('PARENT_EMAIL_GLOBAL_DAILY_CAP', DEFAULT_GLOBAL_DAILY_CAP, false),
    cooldownMinutes: readInt('PARENT_EMAIL_COOLDOWN_MINUTES', DEFAULT_COOLDOWN_MINUTES, true),
  }
}

type Allowance =
  | { ok: true; remaining: number; teamLimit: number; limits: ParentEmailLimits }
  | { ok: false; status: number; code: string; error: string; retryMinutes?: number }

// deno-lint-ignore no-explicit-any
export async function parentEmailAllowance(admin: any, team: number, cooldownUser: string | null): Promise<Allowance> {
  const limits = parentEmailLimits()
  const since = new Date(Date.now() - 24 * 3600_000).toISOString()
  const { data, error } = await admin
    .from('audit_log')
    .select('actor_id, detail, created_at')
    .eq('action', ACTION)
    .gte('created_at', since)
    .limit(10000)
  if (error) {
    return { ok: false, status: 503, code: 'quota_unavailable', error: 'Could not check the email limit. Try again later.' }
  }
  let teamCount = 0
  let allCount = 0
  let lastByUser = 0
  for (const r of (data ?? []) as { actor_id: string | null; detail: Record<string, unknown> | null; created_at: string }[]) {
    const n = Number(r.detail?.attempted ?? 0) || 0
    allCount += n
    if (Number(r.detail?.team_number) === team) teamCount += n
    if (cooldownUser && r.actor_id === cooldownUser && r.detail?.source === 'parent_email') {
      lastByUser = Math.max(lastByUser, Date.parse(r.created_at))
    }
  }
  if (cooldownUser && lastByUser && limits.cooldownMinutes > 0) {
    const waitMs = lastByUser + limits.cooldownMinutes * 60_000 - Date.now()
    if (waitMs > 0) {
      const mins = Math.ceil(waitMs / 60_000)
      return { ok: false, status: 429, code: 'parent_email_cooldown', retryMinutes: mins,
               error: `You can send another parent email in ${mins} minute${mins === 1 ? '' : 's'}.` }
    }
  }
  const remaining = Math.min(limits.teamDaily - teamCount, limits.globalDaily - allCount)
  return { ok: true, remaining: Math.max(0, remaining), teamLimit: limits.teamDaily, limits }
}

// The message the sender sees, both from the check before sending and from a
// refused send: "This would email 42 parents; today's limit is 30."
export function overBudgetMessage(wanted: number, remaining: number, teamLimit: number): string {
  const who = `This would email ${wanted} parent${wanted === 1 ? '' : 's'}`
  if (remaining <= 0) return `${who}, but today's limit of ${teamLimit} has been reached. Try again tomorrow.`
  if (remaining >= teamLimit) return `${who}; today's limit is ${teamLimit}.`
  return `${who}; only ${remaining} more can go out today (the limit is ${teamLimit}).`
}

export function overBudget(remaining: number, wanted: number, teamLimit: number) {
  return { status: 429, code: 'parent_email_daily_limit', error: overBudgetMessage(wanted, remaining, teamLimit) }
}

// deno-lint-ignore no-explicit-any
export async function recordParentEmails(admin: any, team: number, actor: string, source: ParentEmailSource, sent: number, failed: number) {
  await admin.from('audit_log').insert({
    actor_id: actor,
    action: ACTION,
    subject_type: 'team',
    subject_id: String(team),
    detail: { team_number: team, source, attempted: sent + failed, sent, failed },
  })
}
