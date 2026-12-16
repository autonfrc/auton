import { eventTiming, hubStatus, type ScoutingProgress } from '../scoutingProgress'

const p = (o: Partial<ScoutingProgress>): ScoutingProgress => ({
  formVersion: null, formDraft: false, assignments: 0, myAssignments: 0, entries: 0, teamsScouted: 0, scouts: 0, boardTeams: 0, pitRobots: 0, ...o,
})

describe('hub status lines', () => {
  it('words each card', () => {
    expect(hubStatus('form', p({}))).toBe('Sample form in use')
    expect(hubStatus('form', p({ formVersion: 3, formDraft: true }))).toBe('Version 3 in use · draft open')
    expect(hubStatus('assign', p({}))).toBe('No assignments yet')
    expect(hubStatus('scout', p({}))).toBe('No entries yet')
    expect(hubStatus('scout', p({ entries: 1, myAssignments: 2 }))).toBe('2 to scout · 1 entry')
    expect(hubStatus('scout', p({ myAssignments: 2 }), { waitingOnPhone: 3 })).toBe('2 to scout · 3 to upload')
    expect(hubStatus('scout', p({}), { waitingOnPhone: 1 })).toBe('1 to upload')
    expect(hubStatus('pick', p({ boardTeams: 6 }))).toBe('6 teams ranked')
    expect(hubStatus('data', p({ teamsScouted: 1 }))).toBe('1 team scouted')
    expect(hubStatus('pitscout', p({ pitRobots: 4 }))).toBe('4 robots done')
    expect(hubStatus('leaderboard', p({ scouts: 1 }))).toBe('1 scout so far')
    expect(hubStatus('pitdata', p({ pitRobots: 2 }))).toBe('2 robots on file')
    expect(hubStatus('lookup', p({}))).toBe('Any team, any year')
    expect(hubStatus('matchday', p({}))).toBe('No event selected')
  })
  it('keeps every line to at most two facts', () => {
    const keys = ['scout', 'matchday', 'pick', 'data', 'pitscout', 'pitdata', 'lookup', 'leaderboard', 'form', 'assign'] as const
    const full = p({ formVersion: 2, formDraft: true, assignments: 9, myAssignments: 3, entries: 40, teamsScouted: 20, scouts: 8, boardTeams: 12, pitRobots: 30 })
    for (const k of keys) expect((hubStatus(k, full, { waitingOnPhone: 4 }) ?? '').split(' · ').length).toBeLessThanOrEqual(2)
  })
  it('words the event timing', () => {
    const ev = { start_date: '2026-03-12', end_date: '2026-03-14' }
    expect(eventTiming(null)).toBe('No event selected')
    expect(eventTiming(ev, new Date(2026, 2, 9, 15))).toBe('Starts in 3 days')
    expect(eventTiming(ev, new Date(2026, 2, 11, 9))).toBe('Starts tomorrow')
    expect(eventTiming(ev, new Date(2026, 2, 13, 23))).toBe('Event day 2 of 3')
    expect(eventTiming(ev, new Date(2026, 2, 15, 1))).toBe('Event ended')
  })
})
