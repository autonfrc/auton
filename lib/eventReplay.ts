import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { fetchTeamEvents } from './teamEvents'
import { applyReplay, dateIn } from './replaySchedule'

// Event replay for internal test teams (owner, 2026-11-20; migration 179).
// The setting is one row in event_replays, readable by the team's members and
// writable only through set_event_replay() / clear_event_replay() (support, on
// an internal team; the database refuses every other team). Here the app reads
// it and re-times the replayed event's public TBA matches when it loads them,
// so nothing is ever written anywhere but that one row. A failed read (or a
// database without migration 179) means no replay.

export type EventReplay = { team_number: number; event_key: string; as_team: number; starts_at: string }

const cache = new Map<number, { at: number; value: EventReplay | null }>()
const inflight = new Map<number, Promise<EventReplay | null>>()
const FRESH_MS = 30_000
const listeners = new Set<() => void>()

export function getEventReplay(teamNumber: number | null | undefined): Promise<EventReplay | null> {
  if (!teamNumber) return Promise.resolve(null)
  const hit = cache.get(teamNumber)
  if (hit && Date.now() - hit.at < FRESH_MS) return Promise.resolve(hit.value)
  const pending = inflight.get(teamNumber)
  if (pending) return pending
  const p = Promise.resolve(
    supabase.from('event_replays').select('team_number, event_key, as_team, starts_at').eq('team_number', teamNumber).maybeSingle(),
  ).then(({ data, error }) => {
    const value = error ? null : ((data as EventReplay | null) ?? null)
    cache.set(teamNumber, { at: Date.now(), value })
    return value
  }).catch(() => null).finally(() => { inflight.delete(teamNumber) })
  inflight.set(teamNumber, p)
  return p
}

/** After support starts, changes or stops a replay. */
export function invalidateEventReplay(teamNumber: number | null | undefined) {
  if (teamNumber) cache.delete(teamNumber)
  listeners.forEach((f) => f())
}

export function useEventReplay(teamNumber: number | null | undefined): EventReplay | null {
  const [value, setValue] = useState<EventReplay | null>(() => (teamNumber ? cache.get(teamNumber)?.value ?? null : null))
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const f = () => setTick((t) => t + 1)
    listeners.add(f)
    return () => { listeners.delete(f) }
  }, [])
  useEffect(() => {
    if (!teamNumber) { setValue(null); return }
    let live = true
    getEventReplay(teamNumber).then((v) => { if (live) setValue(v) })
    return () => { live = false }
  }, [teamNumber, tick])
  return value
}

/** The team whose matches count as "ours" on Match Day: the replay's stand-in. */
export function ourTeamFor(teamNumber: number | null | undefined, replay: EventReplay | null, eventKey?: string | null): number | null {
  if (replay && (!eventKey || eventKey === replay.event_key)) return replay.as_team
  return teamNumber ?? null
}

/** tba-event-matches, with the replayed event re-timed to run from its start. */
export async function fetchEventMatches(teamNumber: number, eventKey: string): Promise<{ data: any; error: { message?: string } | null }> {
  const [res, replay] = await Promise.all([
    supabase.functions.invoke('tba-event-matches', { body: { team_number: teamNumber, event_key: eventKey } }),
    getEventReplay(teamNumber),
  ])
  if (res.error || !replay || replay.event_key !== eventKey || !Array.isArray(res.data?.matches)) return res as any
  const start = Math.floor(Date.parse(replay.starts_at) / 1000)
  return { data: { ...res.data, matches: applyReplay(res.data.matches, start, Math.floor(Date.now() / 1000)) }, error: null }
}

export type ReplayEvent = {
  key: string; name: string; start_date: string; end_date: string; timezone?: string | null
  city?: string | null; state_prov?: string | null; country?: string | null; [k: string]: unknown
}

/** The replayed event from TBA, dated to the replay's day. */
export async function getReplayEvent(replay: EventReplay): Promise<ReplayEvent | null> {
  const year = Number(replay.event_key.slice(0, 4))
  if (!year) return null
  const r = await fetchTeamEvents<ReplayEvent>(replay.as_team, year)
  const e = r.events.find((x) => x.key === replay.event_key)
  if (!e) return null
  const day = dateIn(Date.parse(replay.starts_at), e.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone)
  return { ...e, start_date: day, end_date: day }
}

/** Support's controls. Each returns an error message or ''. */
export async function startEventReplay(teamNumber: number, eventKey: string, asTeam: number, startsAt: Date): Promise<string> {
  const { error } = await supabase.rpc('set_event_replay', {
    p_team: teamNumber, p_event_key: eventKey.trim().toLowerCase(), p_as_team: asTeam, p_starts_at: startsAt.toISOString(),
  })
  invalidateEventReplay(teamNumber)
  if (!error) return ''
  if (/event_key_fmt/.test(error.message)) return 'That is not an event key (for example 2025mdpas).'
  if (/today or tomorrow/.test(error.message)) return 'The start must be today or tomorrow.'
  if (/only support|internal/.test(error.message)) return 'Only support can replay an event, and only on a test team.'
  return 'Could not start the replay. Try again.'
}

export async function stopEventReplay(teamNumber: number): Promise<string> {
  const { error } = await supabase.rpc('clear_event_replay', { p_team: teamNumber })
  invalidateEventReplay(teamNumber)
  return error ? 'Could not turn the replay off. Try again.' : ''
}

export function useReplayAllowed(teamNumber: number | null | undefined): boolean {
  const [ok, setOk] = useState(false)
  useEffect(() => {
    if (!teamNumber) { setOk(false); return }
    let live = true
    Promise.resolve(supabase.rpc('event_replay_allowed', { p_team: teamNumber }))
      .then(({ data, error }) => { if (live) setOk(!error && data === true) })
      .catch(() => { if (live) setOk(false) })
    return () => { live = false }
  }, [teamNumber])
  return ok
}

