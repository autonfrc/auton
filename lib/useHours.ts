import { useCallback, useEffect, useState } from 'react'
import { usePageLoading, usePageState } from './pageState'
import { fetchMemberNames } from './memberNames'
import { supabase } from './supabase'
import { FORMER_MEMBER } from './formerMember'

// ── Types ─────────────────────────────────────────────────────────────────────

export type Signin = {
  id: string
  meeting_id: string
  user_id: string | null   // NULL once the person's account is deleted (migration 146)
  clock_in_at: string
  clock_out_at: string | null
  auto_closed: boolean
  sub_team_id: string | null
  meetings?: { title: string; starts_at: string; season: number; team_number: number } | null
  sub_teams?: { id: string; name: string; color: string | null } | null
}

export type HourAdjustment = {
  id: string
  team_number: number
  user_id: string | null   // NULL once the person's account is deleted (migration 146)
  minutes: number
  reason: string
  kind: 'admin_adjustment' | 'member_submission'
  status: 'pending' | 'approved' | 'rejected'
  created_by: string | null
  decided_by: string | null
  decided_at: string | null
  season: number
  created_at: string
}

export type TimelineItem =
  | {
      type: 'signin'
      id: string
      date: string
      title: string
      duration: number | null   // null when open session
      isOpen: boolean
      // Signed out automatically (End Meeting, the end-time close or Sign Out
      // Everyone), not by the person: signins.auto_closed.
      autoClosed?: boolean
      // Optional: only MemberView's own local timeline builder populates
      // these (for the sub-team breakdown/filter). fetchUserTimeline's
      // admin-expanded-row timeline below does not set them, and every
      // TimelineRow read of them is optional-chained accordingly.
      subTeamId?: string | null
      subTeamName?: string | null
    }
  | {
      type: 'adjustment'
      id: string
      date: string
      adjustment: HourAdjustment
      creatorName?: string
    }

export type TeamSigninRow = {
  user_id: string
  display_name: string
  seasonTotal: number
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Hours between two timestamps. Returns 0 for invalid/reversed pairs. */
export function computeHours(clockIn: string, clockOut: string): number {
  const inMs = new Date(clockIn).getTime()
  const outMs = new Date(clockOut).getTime()
  if (isNaN(inMs) || isNaN(outMs) || outMs <= inMs) return 0
  return (outMs - inMs) / 3_600_000
}

/** Display-only elapsed hours since clock_in_at. Never written to DB. */
export function computeLiveHours(clockIn: string): number {
  const inMs = new Date(clockIn).getTime()
  if (isNaN(inMs)) return 0
  return (Date.now() - inMs) / 3_600_000
}

/** Format decimal hours as "Xh Ym", "Xh", or "Y min". */
export function formatHours(h: number): string {
  const totalMinutes = Math.floor(h * 60)
  const hrs = Math.floor(totalMinutes / 60)
  const mins = totalMinutes % 60
  if (hrs === 0) return `${mins} min`
  if (mins === 0) return `${hrs} h`
  return `${hrs} h ${mins} min`
}

/** Format signed integer minutes as "+Xh Ym" / "−Xh Ym" for adjustment display. */
export function formatMinutes(m: number): string {
  const prefix = m >= 0 ? '+' : '−'
  const abs = Math.abs(m)
  const hrs = Math.floor(abs / 60)
  const mins = abs % 60
  let body: string
  if (hrs === 0) body = `${abs} min`
  else if (mins === 0) body = `${hrs} h`
  else body = `${hrs} h ${mins} min`
  return prefix + body
}

// ── useMySignins ──────────────────────────────────────────────────────────────
// Used by: hours page (member view timeline + total) + home page stat strip.
// seasonTotal = closed signin hours + approved adjustment minutes / 60.

type MySigninsResult = {
  signins: Signin[]
  adjustments: HourAdjustment[]   // all statuses, current season — for timeline display
  openSession: Signin | null
  seasonTotal: number              // approved signins + approved adjustments, hours
  loading: boolean
  /** This mount's live load has finished. openSession is null until then. */
  live: boolean
  error: string | null
  reload: () => void
}

export function useMySignins(userId: string | null, teamNumber: number | null): MySigninsResult {
  // Past sign-ins and adjustments are remembered in memory per user and team
  // (lib/pageState.ts) so the timeline and totals paint at once. The open
  // clock-in session is never taken from memory: openSession stays null until
  // this mount's live load has finished.
  const [signins, setSignins] = usePageState<Signin[]>('hours:mySignins', [])
  const [adjustments, setAdjustments] = usePageState<HourAdjustment[]>('hours:myAdjustments', [])
  const [loading, setLoading] = usePageLoading('hours:mine')
  const [live, setLive] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    // Not known yet (the first render, before the session and team load): stay
    // loading. Ending the load here marked it done, and usePageLoading ignores a
    // later setLoading(true), so the real first fetch ran with no placeholder.
    if (!userId || !teamNumber) return
    setLoading(true)
    setError(null)

    const currentSeason = new Date().getFullYear()

    const [signinsRes, adjRes] = await Promise.all([
      supabase
        .from('signins')
        .select('*, meetings(title, starts_at, season, team_number), sub_teams(id, name, color)')
        .eq('user_id', userId)
        .order('clock_in_at', { ascending: false }),
      supabase
        .from('hour_adjustments')
        .select('*')
        .eq('user_id', userId)
        .eq('team_number', teamNumber)
        .eq('season', currentSeason)
        .order('created_at', { ascending: false }),
    ])

    if (signinsRes.error) { setError(signinsRes.error.message); setLoading(false); return }

    const teamSignins = ((signinsRes.data as Signin[]) ?? []).filter(
      (s) => (s.meetings as { team_number: number } | null)?.team_number === teamNumber,
    )
    const teamAdj = (adjRes.data ?? []) as HourAdjustment[]

    setSignins(teamSignins)
    setAdjustments(teamAdj)
    setLive(true)
    setLoading(false)
  }, [userId, teamNumber])

  useEffect(() => { load() }, [load])

  const openSession = live ? signins.find((s) => s.clock_out_at === null) ?? null : null

  const currentSeason = new Date().getFullYear()
  const signinHours = signins
    .filter((s) => s.clock_out_at && (s.meetings as { season: number } | null)?.season === currentSeason)
    .reduce((sum, s) => sum + computeHours(s.clock_in_at, s.clock_out_at!), 0)

  const approvedAdjMinutes = adjustments
    .filter((a) => a.status === 'approved')
    .reduce((sum, a) => sum + a.minutes, 0)

  const seasonTotal = signinHours + approvedAdjMinutes / 60

  return { signins, adjustments, openSession, seasonTotal, loading, live, error, reload: load }
}

// ── useTeamSignins ────────────────────────────────────────────────────────────
// Used by: hours page leaderboard. Returns ALL non-mentor members ranked by
// total season hours (signins + approved adjustments), including zero-hour members.

export function useTeamSignins(teamNumber: number | null) {
  // Memory only (never sessionStorage: the hours leaderboard is not cached
  // across reloads), per user and team (lib/pageState.ts).
  const [rows, setRows] = usePageState<TeamSigninRow[]>('hours:teamRows', [])
  const [loading, setLoading] = usePageLoading('hours:team')
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!teamNumber) { setLoading(false); return }
    setLoading(true)
    setError(null)

    const currentSeason = new Date().getFullYear()

    const [membersRes, meetingsRes] = await Promise.all([
      supabase
        .from('team_members')
        .select('user_id, profiles!user_id(display_name)')
        .eq('team_number', teamNumber)
        .in('role', ['student']),
      supabase
        .from('meetings')
        .select('id')
        .eq('team_number', teamNumber)
        .eq('season', currentSeason),
    ])

    const members = (membersRes.data ?? []) as Array<{
      user_id: string
      profiles: unknown
    }>
    const meetingIds = (meetingsRes.data ?? []).map((m) => m.id)

    // Fetch signins + adjustments in parallel (adjustments don't need meeting IDs)
    const [signinsRes, adjRes] = await Promise.all([
      meetingIds.length > 0
        ? supabase
            .from('signins')
            .select('user_id, clock_in_at, clock_out_at')
            .in('meeting_id', meetingIds)
            .not('clock_out_at', 'is', null)
        : Promise.resolve({ data: [], error: null }),
      supabase
        .from('hour_adjustments')
        .select('user_id, minutes')
        .eq('team_number', teamNumber)
        .eq('season', currentSeason)
        .eq('status', 'approved'),
    ])

    if (signinsRes.error) { setError(signinsRes.error.message); setLoading(false); return }

    // Aggregate signin hours by user. A former member's rows (user_id NULL,
    // migration 146) are kept for the team's records but are not ranked: the
    // leaderboard lists current members only, as it does for anyone who left.
    const signinMap = new Map<string, number>()
    for (const s of (signinsRes.data ?? []) as { user_id: string | null; clock_in_at: string; clock_out_at: string }[]) {
      if (!s.user_id) continue
      signinMap.set(s.user_id, (signinMap.get(s.user_id) ?? 0) + computeHours(s.clock_in_at, s.clock_out_at))
    }

    // Aggregate approved adjustment minutes by user
    const adjMap = new Map<string, number>()
    for (const a of (adjRes.data ?? []) as { user_id: string | null; minutes: number }[]) {
      if (!a.user_id) continue
      adjMap.set(a.user_id, (adjMap.get(a.user_id) ?? 0) + a.minutes)
    }

    // Build leaderboard from all members (including 0-hour)
    const sorted = members
      .map((m) => {
        const name = (m.profiles as unknown as { display_name: string } | null)?.display_name ?? 'Unknown'
        const total = (signinMap.get(m.user_id) ?? 0) + (adjMap.get(m.user_id) ?? 0) / 60
        return { user_id: m.user_id, display_name: name, seasonTotal: total }
      })
      .sort((a, b) => b.seasonTotal - a.seasonTotal)

    setRows(sorted)
    setLoading(false)
  }, [teamNumber])

  useEffect(() => { load() }, [load])

  return { rows, loading, error, reload: load }
}

// ── usePendingSubmissions ─────────────────────────────────────────────────────
// Admin-only: all pending member_submission rows for the team, with names.

export type PendingSubmission = HourAdjustment & { submitterName: string }

export function usePendingSubmissions(teamNumber: number | null) {
  const [submissions, setSubmissions] = usePageState<PendingSubmission[]>('hours:pending', [])
  const [loading, setLoading] = usePageLoading('hours:pending')
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!teamNumber) { setLoading(false); return }
    setLoading(true)
    setError(null)

    const { data, error: err } = await supabase
      .from('hour_adjustments')
      .select('*')
      .eq('team_number', teamNumber)
      .eq('kind', 'member_submission')
      .eq('status', 'pending')
      .order('created_at', { ascending: true })

    if (err) { setError(err.message); setLoading(false); return }

    // Batch fetch submitter names — replyRefMap pattern (avoid multi-FK join ambiguity)
    // user_id is NULL for a former member's request (migration 146); it can
    // still be approved or rejected.
    const userIds = [...new Set((data ?? []).map((d) => d.user_id as string | null).filter((id): id is string => !!id))]
    let nameMap: Record<string, string> = {}
    if (userIds.length > 0) {
      // Includes people who have left (member_display_names, migration 159).
      const names = await fetchMemberNames(userIds)
      nameMap = Object.fromEntries(Object.entries(names).map(([pid, n]) => [pid, n.display_name ?? FORMER_MEMBER]))
    }

    setSubmissions(
      (data ?? []).map((d) => ({
        ...(d as HourAdjustment),
        submitterName: d.user_id ? nameMap[d.user_id as string] ?? FORMER_MEMBER : FORMER_MEMBER,
      }))
    )
    setLoading(false)
  }, [teamNumber])

  useEffect(() => { load() }, [load])

  return { submissions, loading, error, reload: load }
}

// ── fetchUserTimeline ─────────────────────────────────────────────────────────
// One-shot async fetch for admin expanded-row detail: signins + adjustments
// for a given user/team/season, merged and sorted newest-first.

export async function fetchUserTimeline(
  userId: string,
  teamNumber: number,
  season: number,
): Promise<TimelineItem[]> {
  // Fetch meeting IDs + metadata for this team/season
  const { data: meetings } = await supabase
    .from('meetings')
    .select('id, title, starts_at')
    .eq('team_number', teamNumber)
    .eq('season', season)

  const meetingMap = Object.fromEntries(
    (meetings ?? []).map((m) => [m.id as string, m as { id: string; title: string; starts_at: string }])
  )
  const meetingIds = Object.keys(meetingMap)

  const [signinsRes, adjRes] = await Promise.all([
    meetingIds.length > 0
      ? supabase
          .from('signins')
          .select('id, meeting_id, clock_in_at, clock_out_at, auto_closed')
          .eq('user_id', userId)
          .in('meeting_id', meetingIds)
      : Promise.resolve({ data: [], error: null }),
    supabase
      .from('hour_adjustments')
      .select('*')
      .eq('user_id', userId)
      .eq('team_number', teamNumber)
      .eq('season', season)
      .order('created_at', { ascending: false }),
  ])

  const signinItems: TimelineItem[] = (
    (signinsRes.data ?? []) as Array<{
      id: string; meeting_id: string; clock_in_at: string; clock_out_at: string | null; auto_closed: boolean
    }>
  ).map((s) => ({
    type: 'signin' as const,
    id: s.id,
    date: s.clock_in_at,
    title: meetingMap[s.meeting_id]?.title ?? 'Meeting',
    duration: s.clock_out_at ? computeHours(s.clock_in_at, s.clock_out_at) : null,
    isOpen: !s.clock_out_at,
    autoClosed: !!s.clock_out_at && s.auto_closed,
  }))

  const adjustments = (adjRes.data ?? []) as HourAdjustment[]

  // Batch fetch creator names
  // created_by is NULL once the mentor who entered it deletes their account (143).
  const creatorIds = [...new Set(adjustments.map((a) => a.created_by).filter((id): id is string => !!id))]
  let creatorMap: Record<string, string> = {}
  if (creatorIds.length > 0) {
    const names = await fetchMemberNames(creatorIds)
    creatorMap = Object.fromEntries(Object.entries(names).map(([pid, n]) => [pid, n.display_name ?? FORMER_MEMBER]))
  }

  const adjItems: TimelineItem[] = adjustments.map((a) => ({
    type: 'adjustment' as const,
    id: a.id,
    date: a.created_at,
    adjustment: a,
    creatorName: a.created_by ? creatorMap[a.created_by] : undefined,
  }))

  return [...signinItems, ...adjItems].sort(
    (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
  )
}
