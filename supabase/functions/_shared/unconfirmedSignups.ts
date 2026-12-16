// Deletes sign-ups that never confirmed their email (owner, 2026-12-07), run daily by
// account-lifecycle. Only accounts that are over 30 days old, unconfirmed, on no team
// (no team_members row of any kind), never on a team (no membership_history) and with
// no pending team claim. The pending sign-up row (signup_memberships) goes with the
// account (on delete cascade). Deleted through deleteAccount, like every account
// deletion: one transaction, the avatar if any, a content-free audit row.
import { unconfirmedSignupDue } from './lifecycleRules.ts'
import { deleteAccount } from './accountDeletion.ts'

// deno-lint-ignore no-explicit-any
type Admin = any

export const MAX_UNCONFIRMED_DELETES_PER_RUN = 50

// Dry until the owner turns it on (2026-12-07): with apply false nothing is deleted and
// the run reports how many accounts are due and the team numbers they signed up for
// (from the pending sign-up row; never an email or a name).
export async function deleteUnconfirmedSignups(admin: Admin, now = new Date(), apply = false): Promise<{ apply: boolean; due: number; teams: number[]; deleted: number; skipped_with_data: number; failed: number }> {
  const out = { apply, due: 0, teams: [] as number[], deleted: 0, skipped_with_data: 0, failed: 0 }
  const due: string[] = []
  for (let page = 1; page <= 50 && due.length < MAX_UNCONFIRMED_DELETES_PER_RUN; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 })
    if (error) throw new Error(`listUsers failed: ${error.message}`)
    const users = (data?.users ?? []) as { id: string; email_confirmed_at?: string | null; created_at: string }[]
    for (const u of users) if (unconfirmedSignupDue(u.email_confirmed_at ?? null, u.created_at, now)) due.push(u.id)
    if (users.length < 1000) break
  }
  for (const id of due.slice(0, MAX_UNCONFIRMED_DELETES_PER_RUN)) {
    const [mem, hist, claim, prof] = await Promise.all([
      admin.from('team_members').select('user_id', { count: 'exact', head: true }).eq('user_id', id),
      admin.from('membership_history').select('user_id', { count: 'exact', head: true }).eq('user_id', id),
      admin.from('team_claims').select('id', { count: 'exact', head: true }).eq('claimer_id', id).eq('status', 'pending'),
      admin.from('profiles').select('is_admin').eq('id', id).maybeSingle(),
    ])
    if (mem.error || hist.error || claim.error || prof.error) { out.failed++; continue }
    if ((mem.count ?? 0) > 0 || (hist.count ?? 0) > 0 || (claim.count ?? 0) > 0 || prof.data?.is_admin) { out.skipped_with_data++; continue }
    out.due++
    const { data: sm } = await admin.from('signup_memberships').select('team_number').eq('user_id', id).maybeSingle()
    if (sm?.team_number && !out.teams.includes(sm.team_number)) out.teams.push(sm.team_number)
    if (!apply) continue
    const r = await deleteAccount(admin, id, 'unconfirmed_30_days')
    if (r.ok) out.deleted++; else out.failed++
  }
  out.teams.sort((a, b) => a - b)
  return out
}
