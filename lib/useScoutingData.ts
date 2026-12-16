import { useState, useCallback, useEffect } from 'react'
// List data below is remembered in memory per user, team and event
// (lib/pageState.ts), so a revisit paints it at once and refreshes it.
import { fillFormerAuthors } from './memberNames'
import { supabase } from './supabase'
import { offlineKey, rememberQuery } from './offline/store'
import { fetchMyAssignments } from './offline/queries'
import { usePageLoading, usePageState } from './pageState'

// Synthetic event_key used for pre-season/practice activity — scouting_assignments,
// scouting_entries, and picklists all store event_key as free text (no FK to a real
// TBA event), so this is a safe, no-migration way to give Competition's tools
// somewhere to write before the first event of the season is selected. Screens pass
// `eventKey || PRESEASON_KEY` down to these hooks; never pass '' through directly.
export const PRESEASON_KEY = 'preseason'

// match_key is free text ("2026vabla_qm1", "...qm10", "...qm2") — a plain
// column sort orders it alphabetically (1, 10, 2, 3...). Extract the
// trailing match number and sort on that instead.
function matchNumberFromKey(matchKey: string): number {
  const m = matchKey.match(/(\d+)$/)
  return m ? parseInt(m[1], 10) : 0
}

export type Assignment = {
  id: string
  team_number: number
  event_key: string
  match_key: string
  scout_id: string
  target_team: number
  status: 'active' | 'dismissed'
  profiles: { display_name: string } | null
}

// Scout-only: flips their own assignment from 'active' to 'dismissed'.
// RLS (assignments_scout_dismiss) + a guard trigger enforce that this is the
// only change a non-admin caller can make to the row (migration 065).
export async function dismissAssignment(id: string): Promise<string | null> {
  const { error } = await supabase
    .from('scouting_assignments')
    .update({ status: 'dismissed' })
    .eq('id', id)
  return error?.message ?? null
}

export type ScoutMode = 'assigned' | 'structured' | 'free'

export type ScoutingEntry = {
  id: string
  event_key: string
  match_key: string
  target_team: number
  scout_id: string | null
  data: Record<string, number | boolean | string>
  created_at: string
  scout_mode: ScoutMode
  /** The match form version it was saved with (migration 182); null = season config. */
  form_version_id?: string | null
  profiles: { display_name: string } | null
}

export function useAssignments(teamNumber: number | null, eventKey: string | null) {
  const [assignments, setAssignments] = usePageState<Assignment[]>(`scout:assignments:${eventKey}`, [])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    if (!teamNumber || !eventKey) return
    setLoading(true)
    setError(null)
    const { data, error: err } = await supabase
      .from('scouting_assignments')
      .select('id, team_number, event_key, match_key, scout_id, target_team, status, profiles(display_name)')
      .eq('team_number', teamNumber)
      .eq('event_key', eventKey)
    if (err) { setError(err.message); setLoading(false); return }
    const rows = (data ?? []) as unknown as Assignment[]
    rows.sort((a, b) => matchNumberFromKey(a.match_key) - matchNumberFromKey(b.match_key))
    setAssignments(rows)
    setLoading(false)
  }, [teamNumber, eventKey])

  return { assignments, loading, error, reload }
}

// Every assignment for the team, regardless of event_key — backs the
// Assignments management page's own "All Events" / per-event dropdown,
// which is independent of (and replaces filtering by) the Competition
// hub's single globally-selected event.
export function useAllTeamAssignments(teamNumber: number | null) {
  const [assignments, setAssignments] = usePageState<Assignment[]>('scout:allAssignments', [])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    if (!teamNumber) return
    setLoading(true)
    setError(null)
    const { data, error: err } = await supabase
      .from('scouting_assignments')
      .select('id, team_number, event_key, match_key, scout_id, target_team, status, profiles(display_name)')
      .eq('team_number', teamNumber)
    if (err) { setError(err.message); setLoading(false); return }
    const rows = (data ?? []) as unknown as Assignment[]
    rows.sort((a, b) => matchNumberFromKey(a.match_key) - matchNumberFromKey(b.match_key))
    setAssignments(rows)
    setLoading(false)
  }, [teamNumber])

  return { assignments, loading, error, reload }
}

// A scout's own assignments across every scouting event, not just whichever
// event happens to be the Competition hub's globally-selected one — New/Bulk
// Assign use an independent per-assignment event picker (any registered
// event, not just the team's own), so a scout's assignments can legitimately
// span multiple event_keys that never match the hub's selection.
export function useMyAssignmentsAllEvents(teamNumber: number | null, userId: string | null) {
  const [assignments, setAssignments] = usePageState<Assignment[]>('scout:myAssignments', [])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    if (!teamNumber || !userId) return
    setLoading(true)
    setError(null)
    // Kept on the device for offline scouting (lib/offline/store.ts).
    const { data, error: err } = await rememberQuery(offlineKey(userId, teamNumber, 'my_assignments'), () => fetchMyAssignments(teamNumber, userId))
    if (err) { setError(String((err as { message?: string }).message ?? err)); setLoading(false); return }
    const rows = (data ?? []) as unknown as Assignment[]
    rows.sort((a, b) => matchNumberFromKey(a.match_key) - matchNumberFromKey(b.match_key))
    setAssignments(rows)
    setLoading(false)
  }, [teamNumber, userId])

  return { assignments, loading, error, reload }
}

// eventKey/targetTeam are optional server-side narrowing only — Scouting
// Data now fetches every entry for the team and does event/team/mode/
// capability filtering + sorting client-side (see scouting-data.tsx), so it
// always calls this with eventKey omitted to get the full set the event
// dropdown is populated from.
export function useScoutingEntries(teamNumber: number | null, eventKey?: string | null, targetTeam?: number) {
  const [entries, setEntries] = usePageState<ScoutingEntry[]>(`scout:entries:${eventKey ?? ''}:${targetTeam ?? ''}`, [])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    if (!teamNumber) return
    setLoading(true)
    setError(null)
    let q = supabase
      .from('scouting_entries')
      .select('id, team_number, event_key, match_key, target_team, scout_id, data, created_at, scout_mode, form_version_id, profiles(display_name)')
      .eq('team_number', teamNumber)
      .order('created_at', { ascending: false })
    if (eventKey) q = q.eq('event_key', eventKey)
    if (targetTeam) q = q.eq('target_team', targetTeam)
    const { data, error: err } = await q
    if (err) { setError(err.message); setLoading(false); return }
    setEntries(await fillFormerAuthors((data ?? []) as unknown as ScoutingEntry[], 'scout_id' as keyof ScoutingEntry, 'profiles' as keyof ScoutingEntry))
    setLoading(false)
  }, [teamNumber, eventKey, targetTeam])

  return { entries, loading, error, reload }
}

export async function submitScoutingEntry(params: {
  teamNumber: number
  season: number
  eventKey: string
  matchKey: string
  targetTeam: number
  data: Record<string, unknown>
  scoutMode: ScoutMode
  /** The published match form version the scout filled in (migration 182); omit for the season-config form. */
  formVersionId?: string | null
}): Promise<{ error: string | null }> {
  // scout_entries_insert RLS policy requires scout_id = auth.uid() — resolve it
  // here rather than relying on every call site to pass it. Omitting it left
  // scout_id NULL on the new row, which the policy's WITH CHECK never
  // satisfies, surfacing as "new row violates row-level security policy."
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not signed in.' }

  const { error } = await supabase.from('scouting_entries').insert({
    team_number: params.teamNumber,
    season: params.season,
    event_key: params.eventKey,
    match_key: params.matchKey,
    target_team: params.targetTeam,
    scout_id: user.id,
    data: params.data,
    scout_mode: params.scoutMode,
    ...(params.formVersionId ? { form_version_id: params.formVersionId } : {}),
  })
  if (error) {
    // Unique constraint: already submitted for this match/team
    if (error.code === '23505') return { error: 'You already submitted an entry for this match and team.' }
    return { error: error.message }
  }
  return { error: null }
}

export type ScoutingLeaderRow = { user_id: string; display_name: string; matchCount: number }

// Mirrors useTeamSignins' shape (lib/useHours.ts) — leaderboard includes
// every team member, even 0-count ones, sorted by matchCount desc.
export function useScoutingLeaderboard(teamNumber: number | null, eventKey: string | null) {
  const [rows, setRows] = usePageState<ScoutingLeaderRow[]>(`scout:leaderboard:${eventKey}`, [])
  const [loading, setLoading] = usePageLoading(`scout:leaderboard:${eventKey}`)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!teamNumber || !eventKey) { setLoading(false); return }
    setLoading(true)
    setError(null)

    const [membersRes, entriesRes] = await Promise.all([
      supabase
        .from('team_members')
        .select('user_id, profiles!user_id(display_name)')
        .eq('team_number', teamNumber)
        .in('role', ['team_admin', 'mentor', 'student']),
      supabase
        .from('scouting_entries')
        .select('scout_id')
        .eq('team_number', teamNumber)
        .eq('event_key', eventKey),
    ])

    if (entriesRes.error) { setError(entriesRes.error.message); setLoading(false); return }

    const countMap = new Map<string, number>()
    for (const e of (entriesRes.data ?? []) as { scout_id: string | null }[]) {
      if (!e.scout_id) continue
      countMap.set(e.scout_id, (countMap.get(e.scout_id) ?? 0) + 1)
    }

    const members = (membersRes.data ?? []) as Array<{ user_id: string; profiles: unknown }>
    const sorted = members
      .map((m) => ({
        user_id: m.user_id,
        display_name: (m.profiles as unknown as { display_name: string } | null)?.display_name ?? 'Unknown',
        matchCount: countMap.get(m.user_id) ?? 0,
      }))
      .sort((a, b) => b.matchCount - a.matchCount)

    setRows(sorted)
    setLoading(false)
  }, [teamNumber, eventKey])

  useEffect(() => { load() }, [load])

  return { rows, loading, error, reload: load }
}

export type ScoutMatchRow = { match_key: string; target_team: number; created_at: string }

export async function fetchScoutMatches(userId: string, teamNumber: number, eventKey: string): Promise<ScoutMatchRow[]> {
  const { data } = await supabase
    .from('scouting_entries')
    .select('match_key, target_team, created_at')
    .eq('team_number', teamNumber)
    .eq('event_key', eventKey)
    .eq('scout_id', userId)
    .order('created_at', { ascending: false })
  return (data ?? []) as ScoutMatchRow[]
}

export type PicklistEntry = {
  team: number
  note: string
  crossed_off: boolean
  conviction: 'high' | 'medium' | 'low'
}

export function usePicklist(teamNumber: number | null, eventKey: string | null) {
  const [entries, setEntries] = usePageState<PicklistEntry[]>(`scout:picklist:${eventKey}`, [])
  const [picklistId, setPicklistId] = usePageState<string | null>(`scout:picklistId:${eventKey}`, null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    if (!teamNumber || !eventKey) return
    setLoading(true)
    setError(null)
    const { data, error: err } = await supabase
      .from('picklists')
      .select('id, entries')
      .eq('team_number', teamNumber)
      .eq('event_key', eventKey)
      .maybeSingle()
    if (err) { setError(err.message); setLoading(false); return }
    setPicklistId(data?.id ?? null)
    setEntries((data?.entries ?? []) as PicklistEntry[])
    setLoading(false)
  }, [teamNumber, eventKey])

  const save = useCallback(async (newEntries: PicklistEntry[]) => {
    if (!teamNumber || !eventKey) return
    const { error: err } = await supabase
      .from('picklists')
      .upsert(
        { team_number: teamNumber, event_key: eventKey, entries: newEntries, updated_at: new Date().toISOString() },
        { onConflict: 'team_number,event_key' },
      )
    if (!err) setEntries(newEntries)
    return err
  }, [teamNumber, eventKey])

  return { entries, picklistId, loading, error, reload, save }
}
