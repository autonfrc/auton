import { useCallback, useEffect, useRef, useState } from 'react'
import { usePageLoading, usePageState } from './pageState'
import { AppState, Platform } from 'react-native'
import { supabase } from './supabase'
import { teamTopic, useTopic } from './realtimeTopics'

export type Meeting = {
  id: string
  team_number: number
  title: string
  starts_at: string
  ends_at: string | null
  recurrence_rule: string | null
  season: number
  closed_at: string | null
  // When true, the close-ended-meetings job closes the meeting at ends_at. That
  // job runs on an hourly GitHub Actions cron, so a meeting can sit "open" for up
  // to an hour past ends_at. Already returned by the select('*') below.
  auto_close_at_end: boolean
  // migration 111. Set once, by a mentor pressing "Start Meeting" on an
  // upcoming meeting — lets a meeting open ahead of its scheduled starts_at
  // without changing starts_at itself. Null on every meeting until then.
  started_at: string | null
  // 'open': a day's hidden "Open hours" record (migration 205), made only by
  // the open kiosk and never listed with meetings (every list filters kind).
  kind?: 'meeting' | 'open'
  created_by: string | null
  created_at: string
  // migration 084. Present on every row already — useMeetings selects '*' —
  // these were simply missing from the type. rsvp_enabled defaults to true, so
  // meetings created before 084 are RSVP-enabled too. rsvp_closes_at is null
  // in practice (no UI sets it); isRsvpOpen falls back to starts_at.
  rsvp_enabled: boolean
  rsvp_closes_at: string | null
}

export type MeetingCode = {
  id: string
  meeting_id: string
  code: string
  active: boolean
  generated_by: string | null
  generated_at: string
}

export type MeetingStatus = 'open' | 'upcoming' | 'closed'

export function getMeetingStatus(m: Pick<Meeting, 'closed_at' | 'starts_at' | 'started_at'>): MeetingStatus {
  if (m.closed_at) return 'closed'
  if (m.started_at || new Date(m.starts_at) <= new Date()) return 'open'
  return 'upcoming'
}

/** When an open meeting actually opened: Start Meeting before its time sets
 *  started_at (earlier than starts_at); otherwise it opened at starts_at. */
export function meetingOpenedAt(m: Pick<Meeting, 'starts_at' | 'started_at'>): string {
  return m.started_at && new Date(m.started_at) < new Date(m.starts_at) ? m.started_at : m.starts_at
}

/** Keeps a team's meeting list current: the team's private realtime topic
 *  (migration 168: every create, edit, start, end and delete of a meeting
 *  arrives on team:<n> as an id and change type, and only current members can
 *  join it) and a reload whenever the app comes back to the foreground.
 *  Changes arriving together cause one reload. A delete reloads only when the
 *  deleted meeting is one the screen shows (`isKnown`); without `isKnown`,
 *  every change reloads. */
export function useLiveMeetings(teamNumber: number | null, reload: () => void, isKnown?: (id: string) => boolean) {
  const reloadRef = useRef(reload)
  reloadRef.current = reload
  const knownRef = useRef(isKnown)
  knownRef.current = isKnown
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const soon = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => { timer.current = null; reloadRef.current() }, 250)
  }, [])
  useTopic(teamNumber ? teamTopic(teamNumber) : null, (e) => {
    if (e.table !== 'meetings') return
    if (e.op === 'DELETE' && knownRef.current && !knownRef.current(e.id)) return
    soon()
  })
  useEffect(() => {
    if (!teamNumber) return
    // Back in the foreground: tab shown again (web) or app active (native).
    const onVisible = () => { if (typeof document === 'undefined' || document.visibilityState === 'visible') soon() }
    let appSub: { remove: () => void } | null = null
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisible)
      window.addEventListener('focus', onVisible)
    } else {
      appSub = AppState.addEventListener('change', (st) => { if (st === 'active') soon() })
    }
    return () => {
      if (timer.current) { clearTimeout(timer.current); timer.current = null }
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisible)
        window.removeEventListener('focus', onVisible)
      }
      appSub?.remove()
    }
  }, [teamNumber, soon])
}

export function useMeetings(teamNumber: number | null) {
  const [meetings, setMeetings] = useState<Meeting[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (quiet = false) => {
    if (!teamNumber) { setLoading(false); return }
    if (!quiet) setLoading(true)
    setError(null)

    const { data, error: err } = await supabase
      .from('meetings')
      .select('*')
      .eq('team_number', teamNumber)
      .eq('kind', 'meeting')
      .order('starts_at', { ascending: false })

    if (err) setError(err.message)
    else setMeetings((data as Meeting[]) ?? [])
    setLoading(false)
  }, [teamNumber])

  useEffect(() => { load() }, [load])
  const shown = useRef<Meeting[]>([])
  shown.current = meetings
  useLiveMeetings(teamNumber, () => { load(true) }, (id) => shown.current.some(m => m.id === id))

  return { meetings, loading, error, reload: load }
}

export function useActiveMeeting(teamNumber: number | null) {
  // Remembered in memory per user and team (lib/pageState.ts), so Overview
  // paints the last state at once; the fetch below refreshes it.
  const [openMeeting, setOpenMeeting] = usePageState<Meeting | null>('meetings:open', null)
  const [nextMeeting, setNextMeeting] = usePageState<Meeting | null>('meetings:next', null)
  const [futureMeetings, setFutureMeetings] = usePageState<Meeting[]>('meetings:future', [])
  const [loading, setLoading] = usePageLoading('meetings:active')

  const load = useCallback(async (quiet = false) => {
    if (!teamNumber) { setLoading(false); return }
    if (!quiet) setLoading(true)

    const now = new Date().toISOString()

    // Open = not closed, and started (Start Meeting sets started_at, which can
    // be before starts_at) or past its scheduled start. Same rule as
    // getMeetingStatus. Upcoming = not closed, not started, start still ahead.
    const [{ data: open, error: openErr }, { data: upcoming, error: upErr }] = await Promise.all([
      supabase
        .from('meetings')
        .select('*')
        .eq('team_number', teamNumber)
        .eq('kind', 'meeting')
        .is('closed_at', null)
        .or(`started_at.not.is.null,starts_at.lte.${now}`)
        .order('starts_at', { ascending: false })
        .limit(1),
      supabase
        .from('meetings')
        .select('*')
        .eq('team_number', teamNumber)
        .eq('kind', 'meeting')
        .is('closed_at', null)
        .is('started_at', null)
        .gt('starts_at', now)
        .order('starts_at', { ascending: true })
        .limit(10),
    ])

    if (!openErr && !upErr) {
      const future = (upcoming as Meeting[]) ?? []
      setOpenMeeting((open as Meeting[])?.[0] ?? null)
      setFutureMeetings(future)
      setNextMeeting(future[0] ?? null)
    }
    setLoading(false)
  }, [teamNumber])

  useEffect(() => { load() }, [load])
  const shown = useRef<Meeting[]>([])
  shown.current = openMeeting ? [openMeeting, ...futureMeetings] : futureMeetings
  useLiveMeetings(teamNumber, () => { load(true) }, (id) => shown.current.some(m => m.id === id))

  return { openMeeting, nextMeeting, futureMeetings, loading, reload: load }
}
