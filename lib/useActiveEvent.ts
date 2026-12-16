import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { deviceUserId } from './offline/session'
import { fetchTeamEvents } from './teamEvents'
import { getEventReplay, getReplayEvent } from './eventReplay'
import { keep, offlineKey, recall } from './offline/store'

export type TBAEvent = {
  key: string
  name: string
  short_name: string | null
  start_date: string
  end_date: string
  city: string | null
  state_prov: string | null
  country: string | null
}

export type EventRanking = {
  rank: number | null
  numTeams: number | null
  matchesPlayed: number | null
  rankingPoints: number | null
}

export type ActiveEventResult = {
  state: 'live' | 'next' | 'none'
  event: TBAEvent | null
  ranking: EventRanking
  daysUntil: number
  loading: boolean
  /** True when the event list could not be fetched; `state: 'none'` then means "unknown", not "no events". */
  unavailable: boolean
  /** When there is no live or next event: this season's most recent past event,
   *  for Home's event row only. Never a default for scouting or assignments. */
  previous: TBAEvent | null
}

const EMPTY_RANKING: EventRanking = {
  rank: null, numTeams: null, matchesPlayed: null, rankingPoints: null,
}

export function useActiveEvent(teamNumber: number | null): ActiveEventResult {
  const [result, setResult] = useState<ActiveEventResult>({
    state: 'none', event: null, ranking: EMPTY_RANKING, daysUntil: 0, loading: true, unavailable: false, previous: null,
  })

  useEffect(() => {
    if (!teamNumber) { setResult(r => ({ ...r, loading: false })); return }
    let active = true
    const year = new Date().getFullYear()
    // To test State A: temporarily replace `year` below with a past season year
    // and set `today` to a date inside one of that season's events, e.g.:
    //   const today = '2026-03-14'

    ;(async () => {
      // Event replay on a test team (migration 179): the replayed event is the
      // live event, dated today. No ranking: the real one is from the past.
      const replay = await getEventReplay(teamNumber)
      if (replay) {
        const ev = await getReplayEvent(replay).catch(() => null)
        if (ev) {
          if (active) setResult({ state: 'live', event: ev as unknown as TBAEvent, ranking: EMPTY_RANKING, daysUntil: 0, loading: false, unavailable: false, previous: null })
          return
        }
      }
      const fetched = await fetchTeamEvents<TBAEvent>(teamNumber, year)
      // Offline scouting (lib/offline/store.ts): the last event found online.
      const uid = await deviceUserId()
      const keptKey = uid ? offlineKey(uid, teamNumber, 'active_event') : null
      if (fetched.unavailable && keptKey) {
        const kept = await recall<ActiveEventResult>(keptKey)
        if (kept) { if (active) setResult({ ...kept.v, loading: false }); return }
      }
      if (fetched.unavailable) {
        if (active) {
          setResult({ state: 'none', event: null, ranking: EMPTY_RANKING, daysUntil: 0, loading: false, unavailable: true, previous: null })
        }
        return
      }

      const events = fetched.events
        .sort((a, b) => a.start_date.localeCompare(b.start_date))

      // YYYY-MM-DD in local time (matches TBA date strings)
      const today = new Date().toLocaleDateString('en-CA') // en-CA gives YYYY-MM-DD

      const liveEvent = events.find(e => e.start_date <= today && e.end_date >= today) ?? null
      const nextEvent = liveEvent ? null : events.find(e => e.start_date > today) ?? null

      const state: ActiveEventResult['state'] = liveEvent ? 'live' : nextEvent ? 'next' : 'none'
      const activeEvent = liveEvent ?? nextEvent ?? null
      const previous = activeEvent ? null : [...events].reverse().find(e => e.end_date < today) ?? null

      if (!active) return

      if (keptKey) void keep(keptKey, { state, event: activeEvent, ranking: EMPTY_RANKING, daysUntil: 0, loading: false, unavailable: false, previous } satisfies ActiveEventResult)

      if (state !== 'live') {
        const daysUntil = nextEvent
          ? Math.ceil(
              (new Date(nextEvent.start_date + 'T12:00:00').getTime() - Date.now()) / 86_400_000,
            )
          : 0
        setResult({ state, event: activeEvent, ranking: EMPTY_RANKING, daysUntil, loading: false, unavailable: false, previous })
        return
      }

      // Live event: fetch team ranking (5-min cached in api_cache).
      // If tba-team-event-status isn't deployed yet, catch and default to '—'.
      if (!liveEvent) return  // satisfies TS; state==='live' guarantees liveEvent is set
      const { data: statusData } = await supabase.functions
        .invoke('tba-team-event-status', {
          body: { team_number: teamNumber, event_key: liveEvent.key },
        })
        .catch(() => ({ data: null }))

      const qual = statusData?.qual
      const ranking: EventRanking = qual?.ranking
        ? {
            rank: qual.ranking.rank ?? null,
            numTeams: qual.num_teams ?? null,
            matchesPlayed: qual.ranking.matches_played ?? null,
            rankingPoints:
              qual.ranking.sort_orders?.[0] != null
                ? Math.round(qual.ranking.sort_orders[0])
                : null,
          }
        : EMPTY_RANKING

      if (active) setResult({ state: 'live', event: liveEvent!, ranking, daysUntil: 0, loading: false, unavailable: false, previous: null })
    })()

    return () => { active = false }
  }, [teamNumber])

  return result
}
