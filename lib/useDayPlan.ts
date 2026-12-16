// Data for the Match Day plan (migration 176): the event's blocks with their
// people, the team's current members (for names and the people picker), the
// event's scouting assignments, and the event's dates and time zone. Every
// query is RLS-protected; writes are refused server-side for anyone without
// Projects & Scouting. Logic lives in lib/dayPlan.ts.
import { useCallback, useEffect, useRef, useState } from 'react'
import { getEventReplay, getReplayEvent } from './eventReplay'
import { supabase } from './supabase'
import { fetchTeamEvents } from './teamEvents'
import { daysBetween, zonedToIso, minutesInZone, type AssignmentLite, type PlanBlock, type PlanGroup } from './dayPlan'
import { FORMER_MEMBER } from './formerMember'
import { guardContent, guardContentError } from './contentGuard'
import { usePageLoading, usePageState } from './pageState'

/** save() returned this: the keyword check refused the text and has already shown its notice. */
export const CONTENT_BLOCKED = '__content_blocked__'

export type Member = { id: string; name: string; role: string }
export type EventInfo = { tz: string; start: string | null; end: string | null; name: string | null }

const deviceTz = (): string => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' } catch { return 'UTC' }
}

export function useDayPlan(teamNumber: number | null, eventKey: string | null) {
  // Remembered in memory per user, team and event (lib/pageState.ts): reopening
  // the Day Plan paints at once; the load refreshes it (owner, 2026-11-27).
  const k = `dayPlan:${eventKey ?? '-'}`
  const [blocks, setBlocks] = usePageState<PlanBlock[]>(`${k}:blocks`, [])
  const [members, setMembers] = usePageState<Member[]>(`${k}:members`, [])
  const [assignments, setAssignments] = usePageState<AssignmentLite[]>(`${k}:assignments`, [])
  const [event, setEvent] = usePageState<EventInfo>(`${k}:event`, () => ({ tz: deviceTz(), start: null, end: null, name: null }))
  const [loading, setLoading] = usePageLoading(k)
  const [error, setError] = useState('')
  const live = useRef(true)
  useEffect(() => () => { live.current = false }, [])

  const load = useCallback(async () => {
    if (!teamNumber || !eventKey) return
    setError('')
    const [bRes, pRes, mRes, aRes] = await Promise.all([
      supabase.from('day_plan_blocks')
        .select('id, team_number, event_key, day, starts_at, ends_at, grp, title, location, note')
        .eq('team_number', teamNumber).eq('event_key', eventKey).order('starts_at'),
      supabase.from('day_plan_people').select('block_id, user_id').eq('team_number', teamNumber),
      supabase.from('team_members').select('user_id, role, profiles!user_id(display_name)')
        .eq('team_number', teamNumber).neq('role', 'pending_mentor'),
      supabase.from('scouting_assignments').select('match_key, scout_id, target_team')
        .eq('team_number', teamNumber).eq('event_key', eventKey),
    ])
    if (!live.current) return
    if (bRes.error || pRes.error) { setError('Could not load the plan. Pull to refresh or try again shortly.'); setLoading(false); return }
    const byBlock = new Map<string, string[]>()
    for (const r of (pRes.data ?? []) as { block_id: string; user_id: string }[]) {
      byBlock.set(r.block_id, [...(byBlock.get(r.block_id) ?? []), r.user_id])
    }
    setBlocks(((bRes.data ?? []) as Omit<PlanBlock, 'people'>[]).map((b) => ({ ...b, grp: b.grp as PlanGroup, people: byBlock.get(b.id) ?? [] })))
    const ms = ((mRes.data ?? []) as unknown as { user_id: string; role: string; profiles: { display_name: string | null } | null }[])
      .map((m) => ({ id: m.user_id, role: m.role, name: m.profiles?.display_name?.trim() || FORMER_MEMBER }))
      .sort((a, b) => a.name.localeCompare(b.name))
    setMembers(ms)
    setAssignments((aRes.data ?? []) as AssignmentLite[])
    setLoading(false)
  }, [teamNumber, eventKey])

  // The event's dates and time zone, from the team's TBA event list. A team
  // not registered for the event (or not in TBA) uses this device's zone.
  useEffect(() => {
    if (!teamNumber || !eventKey) return
    const year = Number(eventKey.slice(0, 4))
    if (!year) return
    // A replayed event (test teams, migration 179) runs on the replay's day.
    getEventReplay(teamNumber).then(async (replay) => {
      if (replay && replay.event_key === eventKey) {
        const e = await getReplayEvent(replay).catch(() => null)
        if (e && live.current) { setEvent({ tz: e.timezone || deviceTz(), start: e.start_date, end: e.end_date, name: e.name }); return }
      }
      const r = await fetchTeamEvents<{ key: string; name: string; start_date: string; end_date: string; timezone?: string | null }>(teamNumber, year)
      if (!live.current) return
      const e = r.events.find((x) => x.key === eventKey)
      if (e) setEvent({ tz: e.timezone || deviceTz(), start: e.start_date, end: e.end_date, name: e.name })
    }).catch(() => {})
  }, [teamNumber, eventKey])

  useEffect(() => { load() }, [load])

  const nameOf = useCallback((id: string) => members.find((m) => m.id === id)?.name ?? FORMER_MEMBER, [members])

  /** Create or update a block and set its people. Returns an error message or ''. */
  const save = useCallback(async (input: {
    id: string | null; day: string; startMin: number; endMin: number; grp: PlanGroup
    title: string; location: string; note: string; people: string[]
  }): Promise<string> => {
    if (!teamNumber || !eventKey) return 'No team or event.'
    // The same keyword check as every other text field (the notice is shown here).
    if (!(await guardContent(input.title, input.location, input.note))) return CONTENT_BLOCKED
    const starts_at = zonedToIso(input.day, input.startMin, event.tz)
    const ends_at = zonedToIso(input.day, input.endMin, event.tz)
    const row = {
      day: input.day, starts_at, ends_at, grp: input.grp,
      title: input.title.trim(), location: input.location.trim() || null, note: input.note.trim() || null,
    }
    let id = input.id
    if (id) {
      const { error: e } = await supabase.from('day_plan_blocks').update({ ...row, updated_at: new Date().toISOString() }).eq('id', id).select('id')
      if (e) return guardContentError(e) ? CONTENT_BLOCKED : friendly(e.message)
    } else {
      const { data: { user } } = await supabase.auth.getUser()
      const { data, error: e } = await supabase.from('day_plan_blocks')
        .insert({ ...row, team_number: teamNumber, event_key: eventKey, created_by: user?.id ?? null }).select('id').single()
      if (e && guardContentError(e)) return CONTENT_BLOCKED
      if (e || !data) return friendly(e?.message ?? '')
      id = (data as { id: string }).id
    }
    const before = blocks.find((b) => b.id === id)?.people ?? []
    const add = input.people.filter((p) => !before.includes(p))
    const remove = before.filter((p) => !input.people.includes(p))
    if (remove.length) {
      const { error: e } = await supabase.from('day_plan_people').delete().eq('block_id', id).in('user_id', remove).select('user_id')
      if (e) return friendly(e.message)
    }
    if (add.length) {
      const { error: e } = await supabase.from('day_plan_people').insert(add.map((user_id) => ({ block_id: id, user_id, team_number: teamNumber })))
      if (e) return friendly(e.message)
    }
    await load()
    return ''
  }, [teamNumber, eventKey, event.tz, blocks, load])

  const remove = useCallback(async (id: string): Promise<string> => {
    const { data, error: e } = await supabase.from('day_plan_blocks').delete().eq('id', id).select('id')
    if (e) return friendly(e.message)
    if (!data?.length) return 'That block could not be deleted. It may already be gone.'
    await load()
    return ''
  }, [load])

  /** Copy every block (and its people) from one day to another, same local times. */
  const copyDay = useCallback(async (from: string, to: string): Promise<string> => {
    const src = blocks.filter((b) => b.day === from)
    for (const b of src) {
      const err = await save({
        id: null, day: to, startMin: minutesInZone(b.starts_at, event.tz), endMin: minutesInZone(b.ends_at, event.tz),
        grp: b.grp, title: b.title, location: b.location ?? '', note: b.note ?? '', people: b.people,
      })
      if (err) return err
    }
    return ''
  }, [blocks, save, event.tz])

  const days = event.start && event.end ? daysBetween(event.start, event.end) : []
  const allDays = Array.from(new Set([...days, ...blocks.map((b) => b.day)])).sort()

  return { teamNumber, blocks, members, assignments, event, days: allDays, loading, error, reload: load, save, remove, copyDay, nameOf }
}

function friendly(msg: string): string {
  if (/AUTON_DAY_PLAN: only current/.test(msg)) return 'Only current team members can be added.'
  if (/Content not allowed|AUTON_CONTENT/i.test(msg)) return 'That text is not allowed. Please reword it.'
  if (/day_plan_blocks_time/.test(msg)) return 'The end time must be after the start time (and within 16 hours).'
  if (/_len/.test(msg)) return 'A field is too long. Titles and places are up to 80 characters, notes up to 500.'
  if (/row-level security|permission denied|42501/i.test(msg)) return 'You do not have permission to change the plan.'
  if (/read-only|AUTON_TEAM_READ_ONLY/i.test(msg)) return 'This team is read-only.'
  return 'Could not save. Check your connection and try again.'
}
