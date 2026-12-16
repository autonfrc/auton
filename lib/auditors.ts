// Auditors and the unsent-message archive (owner, 2026-12-10; migration 192).
//
// An auditor is read-only on the team's chat (every channel, announcements,
// chat attachments) and the archive of unsent and edited messages, and nothing else. They
// are not a team member. The team admin invites up to two with a one-time code
// (shown once, 7 days). Everything here goes through security-definer RPCs that
// check the caller; the client decides nothing.
import { supabase } from './supabase'

export const MAX_AUDITORS = 2

/** The sentence the unsend dialog must show (owner's wording). */
export const UNSEND_NOTICE = 'Your team admin can still see unsent messages.'

export type ArchivedMessage = {
  id: string
  message_id: string
  /** 'edited': the text an edit replaced; 'unsent': the last text before an unsend;
   *  'file_removed': someone deleted the message's file. */
  kind: 'edited' | 'unsent' | 'file_removed' | 'channel_deleted'
  channel_id: string | null
  channel_name: string | null
  author_id: string | null
  body: string | null
  /** The file the message carried (migration 193). `url` is a 15-minute download
   *  link; null with a name means the link could not be made, null with no name
   *  that the file is no longer on record. */
  attachment: { name: string | null; mime: string | null; size: number | null; url: string | null } | null
  sent_at: string
  archived_at: string
}

export type AuditorRow = { user_id: string; created_at: string }
export type AuditorInvite = { id: string; created_at: string; expires_at: string; used_at: string | null; revoked_at: string | null }

const ERRORS: Record<string, string> = {
  not_allowed: 'Only the team admin can do that.',
  read_only: 'This team is read-only.',
  limit: `A team can have at most ${MAX_AUDITORS} auditors.`,
  too_many_invites: 'Two invites are already open. Revoke one first.',
  not_found: 'That auditor was already removed.',
  not_signed_in: 'Sign in first.',
  on_a_team: "You're on a team, so this account can't be an auditor. Use a separate account.",
  already_auditor: 'This account is already an auditor.',
  invalid_code: "That code isn't valid. Check it, or ask the team admin for a new one.",
  slow_down: 'Too many tries. Wait 15 minutes and try again.',
  adult: 'Auditors must be adults. Confirm that you are 18 or older.',
}

/** A fixed sentence for an RPC error code; never the server's own text. */
export function auditorError(code: string | null | undefined): string {
  return (code && ERRORS[code]) || "That didn't work. Try again."
}

/** Codes are 10 characters; people may type them with spaces, dashes or in lower case. */
export function normalizeAuditorCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '')
}

/** Shown in groups of five so it is easy to read out: ABCDE-FGHJK. */
export function formatAuditorCode(code: string): string {
  const c = normalizeAuditorCode(code)
  return c.length === 10 ? `${c.slice(0, 5)}-${c.slice(5)}` : c
}

export function inviteState(i: AuditorInvite, now = Date.now()): 'used' | 'revoked' | 'expired' | 'open' {
  if (i.used_at) return 'used'
  if (i.revoked_at) return 'revoked'
  if (new Date(i.expires_at).getTime() <= now) return 'expired'
  return 'open'
}

type Rpc<T> = { ok: true } & T | { ok: false; error: string }

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<Rpc<T>> {
  const { data, error } = await supabase.rpc(name, args)
  if (error) return { ok: false, error: 'failed' }
  const d = (data ?? {}) as { ok?: boolean; error?: string } & T
  return d.ok ? ({ ok: true, ...d } as Rpc<T>) : { ok: false, error: d.error ?? 'failed' }
}

export const createAuditorInvite = (team: number) => rpc<{ code: string; invite_id: string }>('create_auditor_invite', { p_team: team })
export const revokeAuditorInvite = (id: string) => rpc<{}>('revoke_auditor_invite', { p_invite: id })
export const removeAuditor = (team: number, userId: string) => rpc<{}>('remove_auditor', { p_team: team, p_user: userId })
export const redeemAuditorInvite = (code: string, adult: boolean) => rpc<{ team_number: number }>('redeem_auditor_invite', { p_code: normalizeAuditorCode(code), p_adult: adult })

/** The team this account audits, or null. */
export async function myAuditorTeam(): Promise<{ team_number: number; team_name: string } | null> {
  const { data, error } = await supabase.rpc('my_auditor_team')
  if (error || !data || typeof data !== 'object') return null
  const d = data as { team_number?: number; team_name?: string }
  return typeof d.team_number === 'number' ? { team_number: d.team_number, team_name: d.team_name ?? '' } : null
}

/** Newest first; pass the last row as `after` for the next page (paged on archived_at and id, so rows
 *  archived in one statement are never skipped). Each call is audit-logged. */
export async function listArchive(team: number, after?: Pick<ArchivedMessage, 'archived_at' | 'id'> | null, limit = 50): Promise<ArchivedMessage[]> {
  // Through the message-archive function, which signs the file links (migration 193).
  const { data, error } = await supabase.functions.invoke('message-archive', {
    body: { team_number: team, before: after?.archived_at ?? null, before_id: after?.id ?? null, limit },
  })
  if (error || !data || !Array.isArray((data as { rows?: unknown }).rows)) throw new Error("Couldn't load the archive.")
  return (data as { rows: ArchivedMessage[] }).rows
}

/** How many auditors the team has (members and the team's auditors only; null otherwise). */
export async function teamAuditorCount(team: number): Promise<number | null> {
  const { data, error } = await supabase.rpc('team_auditor_count', { p_team: team })
  return error || typeof data !== 'number' ? null : data
}

/** The chat notice, or null when the team has no auditor (owner's wording, 2026-12-11). */
export function auditorNotice(count: number | null): string | null {
  if (!count || count < 1) return null
  return `This team's chat can be reviewed by ${count} ${count === 1 ? 'auditor' : 'auditors'}.`
}

export async function loadAuditors(team: number): Promise<{ auditors: AuditorRow[]; invites: AuditorInvite[] }> {
  const [a, i] = await Promise.all([
    supabase.from('team_auditors').select('user_id, created_at').eq('team_number', team).order('created_at'),
    supabase.from('auditor_invites').select('id, created_at, expires_at, used_at, revoked_at').eq('team_number', team)
      .order('created_at', { ascending: false }).limit(20),
  ])
  if (a.error || i.error) throw new Error("Couldn't load auditors.")
  return { auditors: (a.data ?? []) as AuditorRow[], invites: (i.data ?? []) as AuditorInvite[] }
}
