jest.mock('../supabase', () => ({ supabase: { functions: { invoke: jest.fn() } } }))

import { supabase } from '../supabase'
import { EVENTS_UNAVAILABLE_MESSAGE, fetchTeamEvents, parseTeamEventsResponse } from '../teamEvents'

const invoke = supabase.functions.invoke as unknown as jest.Mock

describe('parseTeamEventsResponse', () => {
  it('passes a real event list through', () => {
    const events = [{ key: '2026casj' }]
    expect(parseTeamEventsResponse({ events, source: 'tba' }, null)).toEqual({ events, unavailable: false })
  })

  it('treats an empty list as a real answer, not an outage', () => {
    expect(parseTeamEventsResponse({ events: [], source: 'tba_not_found' }, null)).toEqual({ events: [], unavailable: false })
  })

  it('reports unavailable when the function says so', () => {
    expect(parseTeamEventsResponse({ events: [], unavailable: true }, null)).toEqual({ events: [], unavailable: true })
  })

  it('reports unavailable for any invoke error, without exposing its text', () => {
    const result = parseTeamEventsResponse(null, new Error('Edge Function returned a non-2xx status code'))
    expect(result).toEqual({ events: [], unavailable: true })
    expect(JSON.stringify(result)).not.toContain('non-2xx')
  })

  it('reports unavailable for a missing or malformed body', () => {
    expect(parseTeamEventsResponse(null, null).unavailable).toBe(true)
    expect(parseTeamEventsResponse({}, null).unavailable).toBe(true)
    expect(parseTeamEventsResponse({ events: 'nope' }, null).unavailable).toBe(true)
  })
})

describe('fetchTeamEvents', () => {
  beforeEach(() => invoke.mockReset())

  it('calls tba-team-events with the team and year', async () => {
    invoke.mockResolvedValue({ data: { events: [] }, error: null })
    await fetchTeamEvents(25, 2026)
    expect(invoke).toHaveBeenCalledWith('tba-team-events', { body: { team_number: 25, year: 2026 } })
  })

  it('reports unavailable when invoke throws', async () => {
    invoke.mockRejectedValue(new TypeError('Failed to fetch'))
    await expect(fetchTeamEvents(25, 2026)).resolves.toEqual({ events: [], unavailable: true })
  })
})

describe('EVENTS_UNAVAILABLE_MESSAGE', () => {
  it('is the agreed sentence', () => {
    expect(EVENTS_UNAVAILABLE_MESSAGE).toBe('Event data is temporarily unavailable. Try again shortly.')
  })
})
