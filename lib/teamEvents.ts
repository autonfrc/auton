import { supabase } from './supabase'

// One place to call the `tba-team-events` Edge Function and tell "this team has no
// events" apart from "we could not find out".
//
// The function answers 200 in three shapes:
//   { events: [...] }                    the team's events for the year (possibly none;
//                                        a team number TBA does not know is an empty list)
//   { events: [], unavailable: true }    TBA is down or rate-limiting and nothing is cached
// Anything else (a non-2xx, a dropped connection, a thrown invoke) is also "unavailable"
// from the user's point of view. supabase-js describes those only as "Edge Function
// returned a non-2xx status code", which must never be shown: callers show
// EVENTS_UNAVAILABLE_MESSAGE instead, and never an empty state, because "no events" would
// be a false statement.

export const EVENTS_UNAVAILABLE_MESSAGE = 'Event data is temporarily unavailable. Try again shortly.'

export type TeamEventsResult<T> = { events: T[]; unavailable: boolean }

export function parseTeamEventsResponse<T>(data: unknown, error: unknown): TeamEventsResult<T> {
  if (error) return { events: [], unavailable: true }
  const body = (data ?? null) as { events?: unknown; unavailable?: unknown } | null
  if (!body || body.unavailable === true || !Array.isArray(body.events)) {
    return { events: [], unavailable: true }
  }
  return { events: body.events as T[], unavailable: false }
}

export async function fetchTeamEvents<T>(teamNumber: number, year: number): Promise<TeamEventsResult<T>> {
  try {
    const { data, error } = await supabase.functions.invoke('tba-team-events', {
      body: { team_number: teamNumber, year },
    })
    return parseTeamEventsResponse<T>(data, error)
  } catch {
    return { events: [], unavailable: true }
  }
}
