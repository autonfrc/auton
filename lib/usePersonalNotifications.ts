import { useCallback, useState } from 'react'
import { ACCOUNT_NOTICE_KINDS, useTeamModules, type TeamModule } from './teamModules'
import { useTeam } from './useTeam'
import { useFocusEffect } from 'expo-router'
import { usePageLoading, usePageState } from './pageState'
import { supabase } from './supabase'
import { userTopic, useTopic } from './realtimeTopics'
import { useAuth } from './AuthContext'
import { groupIdentical } from './groupNotifications'
import { dueWords } from './dueDateLabel'

// Backs home.tsx's "Notifications" panel. Reads the `notifications` table
// (migration 001, kind is plain unconstrained text — no CHECK constraint
// exists or is added here) — fed by triggers for `announcement`/
// `meeting_scheduled` (015), `scout_assigned`/`hours_decided` (067), the
// join-team Edge Function (`member_joined_as_lead`/`pending_mentor_request`/
// `minor_joined_as_lead`), and migration 106's 7 new kinds
// (project_added/project_status_changed/task_added/added_to_sub_team/
// removed_from_sub_team/role_changed/treasurer_appointed).
// `task_overdue`/`task_due_soon` are written by the check-overdue-tasks
// Edge Function, not a DB trigger. `meeting_soon` is computed live from
// `meetings` directly rather than stored, so it never goes stale or
// duplicates. `meeting_scheduled` itself is deliberately NOT in the filter
// below — meeting_soon supersedes it for this panel.

export type NotificationKind =
  | 'scout_assigned'
  | 'hours_decided'
  | 'announcement'
  | 'meeting_soon'
  | 'project_added'
  | 'project_status_changed'
  | 'task_added'
  | 'task_overdue'
  | 'task_due_soon'
  | 'added_to_sub_team'
  | 'removed_from_sub_team'
  | 'role_changed'
  | 'permissions_changed'
  | 'treasurer_appointed'
  | 'member_joined_as_lead'
  | 'pending_mentor_request'
  | 'minor_joined_as_lead'
  | 'mentor_approved'
  | 'mentor_rejected'
  | 'safety_flag'
  | 'mentor_offer'

export type PersonalNotification = {
  id: string
  kind: NotificationKind
  title: string
  detail: string
  createdAt: string
  /** null = no tap destination (e.g. role_changed, removed_from_sub_team). */
  route: string | null
  /** null = unread. Always null for synthetic meeting_soon rows — see below. */
  readAt: string | null
  /** Identical copies folded into this row (lib/groupNotifications.ts); 1 if none. */
  count?: number
  /** Every notifications row this row stands for; marking it read marks all of them. */
  ids?: string[]
}

// Exported so notifications.tsx can build the identical query rather than
// re-deriving its own filter list/window (the two screens disagreeing was
// exactly the bug this fixed).
export const FEED_WINDOW_MS   = 7 * 24 * 60 * 60 * 1000  // 1 week
const MEETING_SOON_MS  = 24 * 60 * 60 * 1000       // 24h

// Every stored kind this panel shows. meeting_scheduled is intentionally
// excluded — meeting_soon (computed below, not stored) covers meetings here.
export const SHOWN_KINDS: NotificationKind[] = [
  'scout_assigned', 'hours_decided', 'announcement',
  'project_added', 'project_status_changed', 'task_added',
  'task_overdue', 'task_due_soon',
  'added_to_sub_team', 'removed_from_sub_team',
  'role_changed', 'permissions_changed', 'treasurer_appointed',
  'member_joined_as_lead', 'pending_mentor_request', 'minor_joined_as_lead',
  'mentor_approved', 'mentor_rejected',
  // Written only to the team's safety contacts (migration 153). No content in it.
  'safety_flag',
  // The team admin offered this student the mentor role (migration 159).
  'mentor_offer',
]

// Current roles (migration 148), plus the old names so notifications written
// before the change still read correctly.
const ROLE_DISPLAY: Record<string, string> = {
  team_admin: 'Team Admin',
  mentor: 'Mentor',
  student: 'Student',
  pending_mentor: 'Pending Mentor',
  member: 'Member',
  lead: 'Lead',
  mentor_admin: 'Mentor Admin',
}
function fmtRole(role: string): string {
  return ROLE_DISPLAY[role] ?? role
}

const STATUS_DISPLAY: Record<string, string> = {
  planning: 'Planning',
  in_progress: 'In Progress',
  complete: 'Complete',
  on_hold: 'On Hold',
}
function fmtStatus(status: string): string {
  return STATUS_DISPLAY[status] ?? status
}


/** The feature a notification belongs to (none: always shown). */
export function featureOfKind(kind: NotificationKind): TeamModule | null {
  switch (kind) {
    case 'scout_assigned': return 'scouting.assignments'
    case 'hours_decided': return 'hours'
    case 'announcement': return 'chat.announcements'
    case 'project_added': case 'project_status_changed': case 'task_added': case 'task_overdue': case 'task_due_soon': return 'projects'
    default: return null
  }
}

export function usePersonalNotifications(teamNumber: number | null) {
  // Already-resolved locally by AuthContext — no network round-trip, unlike getUser().
  const { session } = useAuth()
  const userId = session?.user?.id ?? null
  // Memory only, per user and team (lib/pageState.ts); refreshed on focus.
  const [items, setItems] = usePageState<PersonalNotification[]>('notifications:items', [])
  const [loading, setLoading] = usePageLoading('notifications')

  const load = useCallback(async () => {
    if (!teamNumber || !userId) { setLoading(false); return }
    setLoading(true)

    const cutoff = new Date(Date.now() - FEED_WINDOW_MS).toISOString()
    const now = new Date().toISOString()
    const soonCutoff = new Date(Date.now() + MEETING_SOON_MS).toISOString()

    const [notifRes, annChannelRes, meetingsRes] = await Promise.all([
      supabase
        .from('notifications')
        .select('id, kind, payload, created_at, read_at')
        .eq('user_id', userId)
        .eq('team_number', teamNumber)
        .in('kind', SHOWN_KINDS)
        .gte('created_at', cutoff)
        .order('created_at', { ascending: false })
        .limit(50),
      // Announcements have no detail route of their own — the tap target is
      // the team's one auto-created announcements channel, scrolled to it.
      supabase
        .from('channels')
        .select('id')
        .eq('team_number', teamNumber)
        .eq('channel_type', 'announcements')
        .maybeSingle(),
      supabase
        .from('meetings')
        .select('id, title, starts_at')
        .eq('team_number', teamNumber)
        .eq('kind', 'meeting')
        .gte('starts_at', now)
        .lte('starts_at', soonCutoff)
        .order('starts_at', { ascending: true }),
    ])

    const annChannelId = (annChannelRes.data as { id: string } | null)?.id ?? null

    // member_joined_as_lead / minor_joined_as_lead payloads only carry
    // user_id (join-team Edge Function, out of this session's scope to
    // change) — batch-resolve display names for those rows' messages.
    const rawNotifs = (notifRes.data ?? []) as { id: string; kind: string; payload: Record<string, unknown>; created_at: string; read_at: string | null }[]
    const nameLookupIds = Array.from(new Set(
      rawNotifs
        .filter(r => r.kind === 'member_joined_as_lead' || r.kind === 'minor_joined_as_lead')
        .map(r => r.payload.user_id as string)
        .filter(Boolean),
    ))
    const nameById: Record<string, string> = {}
    if (nameLookupIds.length > 0) {
      const { data: profRows } = await supabase
        .from('profiles')
        .select('id, display_name')
        .in('id', nameLookupIds)
      for (const p of (profRows ?? []) as { id: string; display_name: string }[]) {
        nameById[p.id] = p.display_name
      }
    }

    const fromNotifs: PersonalNotification[] = rawNotifs.map((r) => {
      const p = r.payload ?? {}
      const kind = r.kind as NotificationKind
      // Every case below builds its own title/detail/route; readAt is the
      // same for all of them (the row's own read_at), so it's appended once
      // after the switch rather than repeated in all 14 branches.
      const base: Omit<PersonalNotification, 'readAt'> = (() => {
      switch (kind) {
        case 'scout_assigned': {
          const count = Number(p.count ?? 1)
          return {
            id: r.id, kind, title: `You've been assigned ${count} match${count === 1 ? '' : 'es'} to scout`,
            detail: '', createdAt: r.created_at, route: '/(app)/competition',
          }
        }
        case 'hours_decided':
          return {
            id: r.id, kind,
            title: `Your hours submission was ${p.decision === 'approved' ? 'approved' : 'rejected'}`,
            detail: '', createdAt: r.created_at, route: '/(app)/hours',
          }
        case 'announcement':
          return {
            id: r.id, kind, title: String(p.body_preview ?? '').slice(0, 60),
            detail: '', createdAt: r.created_at,
            route: annChannelId ? `/(app)/channel/${annChannelId}?highlight=${p.announcement_id}` : '/(app)/chat',
          }
        case 'project_added':
          return {
            id: r.id, kind, title: `New project: ${p.project_title}`,
            detail: '', createdAt: r.created_at, route: `/(app)/project/${p.project_id}?from=projects`,
          }
        case 'project_status_changed':
          return {
            id: r.id, kind, title: `${p.project_title} is now ${fmtStatus(String(p.new_status))}`,
            detail: '', createdAt: r.created_at, route: `/(app)/project/${p.project_id}?from=projects`,
          }
        case 'task_added':
          return {
            id: r.id, kind, title: `New task: ${p.task_title}`,
            detail: '', createdAt: r.created_at, route: `/(app)/project/${p.project_id}?from=projects`,
          }
        case 'task_overdue':
          return {
            // due_date is in the payload since 2026-11-12; older rows lack it.
            id: r.id, kind, title: p.due_date ? `${p.task_title} ${dueWords(String(p.due_date))}` : `${p.task_title} is overdue`,
            detail: '', createdAt: r.created_at, route: `/(app)/project/${p.project_id}?from=projects`,
          }
        case 'task_due_soon': {
          return {
            id: r.id, kind, title: `${p.task_title} ${dueWords(String(p.due_date))}`,
            detail: '', createdAt: r.created_at, route: `/(app)/project/${p.project_id}?from=projects`,
          }
        }
        case 'added_to_sub_team':
          return {
            id: r.id, kind, title: `You were added to ${p.sub_team_name}`,
            detail: '', createdAt: r.created_at, route: `/(app)/sub-team/${p.sub_team_id}`,
          }
        case 'removed_from_sub_team':
          return {
            id: r.id, kind, title: `You were removed from ${p.sub_team_name}`,
            detail: '', createdAt: r.created_at, route: null,
          }
        case 'role_changed':
          return {
            id: r.id, kind, title: `Your role changed to ${fmtRole(String(p.new_role))}`,
            detail: '', createdAt: r.created_at, route: null,
          }
        case 'permissions_changed': {
          const held = [
            p.manage_schedule && 'Schedule',
            p.manage_projects_scouting && 'Projects & Scouting',
            p.manage_roster && 'Roster',
            p.budget && 'Budget',
            p.message_parents && 'Message Parents',
          ].filter(Boolean) as string[]
          return {
            id: r.id, kind,
            title: p.backup_admin ? 'You are now the backup admin' : 'Your permissions changed',
            detail: held.length > 0 ? `You can manage: ${held.join(', ')}` : 'You have no extra permissions',
            createdAt: r.created_at, route: null,
          }
        }
        case 'treasurer_appointed':
          return {
            id: r.id, kind, title: `You can now manage the budget`,
            detail: '', createdAt: r.created_at, route: '/(app)/budget',
          }
        case 'member_joined_as_lead':
          return {
            id: r.id, kind, title: `${nameById[p.user_id as string] ?? 'A member'} joined as a student lead`,
            detail: '', createdAt: r.created_at, route: null,
          }
        case 'pending_mentor_request':
          return {
            id: r.id, kind, title: 'A mentor is waiting for your approval',
            detail: 'Mentors must be adults. Review them in Roster.', createdAt: r.created_at, route: '/roster',
          }
        case 'minor_joined_as_lead':
          return {
            id: r.id, kind, title: `${nameById[p.user_id as string] ?? 'A member'} joined as student lead`,
            detail: '', createdAt: r.created_at, route: null,
          }
        case 'mentor_approved':
          return {
            id: r.id, kind, title: 'Your mentor request was approved',
            detail: '', createdAt: r.created_at, route: null,
          }
        case 'mentor_rejected':
          return {
            id: r.id, kind, title: 'Your mentor request was not approved',
            detail: '', createdAt: r.created_at, route: null,
          }
        case 'safety_flag':
          return {
            id: r.id, kind, title: 'A safety alert needs your attention',
            detail: '', createdAt: r.created_at, route: '/safety',
          }
        case 'mentor_offer':
          return {
            id: r.id, kind, title: 'Your team admin asked to change you to a mentor',
            detail: 'Confirm in Settings that you are 18 or older.', createdAt: r.created_at, route: '/settings',
          }
        default:
          return { id: r.id, kind, title: 'New activity', detail: '', createdAt: r.created_at, route: null }
      }
      })()
      return { ...base, readAt: r.read_at }
    })

    // Synthetic — id is `meeting-<uuid>`, not a real notifications row, so
    // readAt is always null and must never be sent in a read_at UPDATE
    // (there is nothing in the notifications table to update).
    const fromMeetings: PersonalNotification[] = (
      (meetingsRes.data ?? []) as Array<{ id: string; title: string; starts_at: string }>
    ).map((m) => ({
      id: `meeting-${m.id}`,
      kind: 'meeting_soon' as const,
      title: 'Meeting Starting Soon',
      detail: `${m.title} — ${new Date(m.starts_at).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`,
      createdAt: m.starts_at,
      route: `/(app)/meeting/${m.id}`,
      readAt: null,
    }))

    // Identical copies (the same task's reminder sent twice) are one row with
    // a count (owner, 2026-11-19); groupIdentical also sorts newest first.
    setItems(groupIdentical([...fromMeetings, ...fromNotifs]))
    setLoading(false)
  }, [teamNumber, userId])

  // Refetch on every return to this screen, not just on mount — this app's
  // nav uses router.push() between tabs (not replace), so home.tsx doesn't
  // unmount on tab-away/tab-back and a plain useEffect only ever ran once
  // per session. Also subscribes to Realtime while focused, so a new
  // notification, a read_at change from another tab, etc. refetch without
  // waiting for the next focus. teamNumber is in the channel name so
  // switching teams tears down the old subscription and opens a fresh one
  // rather than reusing one scoped to the previous team.
  useFocusEffect(useCallback(() => { load() }, [teamNumber, userId]))
  // Live changes (migration 168): the user's own private topic, user:<id>,
  // carries a notification's id and change type; the list is re-read.
  useTopic(userId && teamNumber ? userTopic(userId) : null, (e) => { if (e.table === 'notifications') load() })

  // meeting_soon is excluded — it's a live-computed reminder with no
  // backing notifications row (readAt is always null for it), not a real
  // unread item a user can act on clearing.
  // Feature controls (202): nothing shows for a feature the team turned off.
  const modules = useTeamModules()
  // Automated notices to students turned off (migration 203): a student sees
  // none, including the computed "meeting soon" line (the database already
  // drops and hides the stored ones).
  const { currentMembership } = useTeam()
  const studentNoticesOff = currentMembership?.role === 'student' && !modules.isOn('notifications.students')
  // Account and role notices always reach the student (migration 203).
  const visible = items.filter((i) => {
    if (studentNoticesOff && !(ACCOUNT_NOTICE_KINDS as readonly string[]).includes(i.kind)) return false
    const f = featureOfKind(i.kind); return !f || modules.isOn(f)
  })
  const unreadCount = visible.filter(i => i.kind !== 'meeting_soon' && i.readAt === null).length

  // Exposed so a consumer (notifications.tsx) can write read_at itself
  // without a second, redundant supabase.auth call.
  return { items: visible, loading, reload: load, unreadCount, userId }
}
