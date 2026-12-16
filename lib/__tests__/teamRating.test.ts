import { asOfText, ratingOf } from '../teamRating'

const now = new Date(2026, 11, 8, 12, 0)

describe('ratingOf', () => {
  it('labels live Statbotics values EPA with no note', () => {
    const r = ratingOf({ source: 'statbotics', stale: false, stats: { epa: { total_points: 38.24, ranks: { total: { percentile: 0.88 } } }, record: { winrate: 0.712 } } }, now)
    expect(r).toMatchObject({ kind: 'EPA', value: '38.2', worldRank: 'Top 12%', winRate: '71%', note: null, empty: null })
  })

  it('says "as of" the stored date when Statbotics failed', () => {
    const r = ratingOf({ source: 'cache_stale', stale: true, down: true, as_of: new Date(2026, 11, 6, 15, 40).toISOString(), stats: { epa: { total_points: 31 } } }, now)
    expect(r.kind).toBe('EPA')
    expect(r.note).toBe("Statbotics, as of Dec 6, 3:40 PM. Statbotics isn't responding.")
    expect(r.short).toBe('AS OF DEC 6')
  })

  it('labels our OPR as OPR, never EPA, with its event and components', () => {
    const r = ratingOf({
      source: 'opr', down: false, stats: null,
      opr: { event_key: '2026mdpas', event_name: 'Chesapeake', opr: 27.44, components: { auto: 6.1, teleop: 15.8, endgame: 5.5 }, matches: 12, record: { wins: 7, losses: 5, ties: 0 }, as_of: '' },
    }, now)
    expect(r.kind).toBe('OPR')
    expect(r.value).toBe('27.4')
    expect(r.worldRank).toBeNull()
    expect(r.winRate).toBe('58%')
    expect(r.components.map((c) => c.label)).toEqual(['AUTO', 'TELEOP', 'ENDGAME'])
    expect(r.record).toBe('7-5-0')
    expect(r.short).toBe('12 MATCHES')
    expect(r.note).toBe('OPR from TBA match results at Chesapeake (2026mdpas), 12 matches. Not EPA. Statbotics has no data.')
  })

  it('says why there is nothing', () => {
    expect(ratingOf({ source: 'unavailable', stats: null }, now).empty).toMatch(/isn't responding/)
    expect(ratingOf({ source: 'none', stats: null }, now).empty).toMatch(/No Statbotics data or match results/)
    expect(ratingOf(null, now).empty).toBeNull()
  })

  it('names the fallback seasons', () => {
    expect(ratingOf({ source: 'year_fallback', stats: { epa: { total_points: 20 } } }, now).note).toBe('Season-long EPA: no event-specific data yet.')
    expect(ratingOf({ source: 'career_fallback', stats: { year: 2025, epa: { total_points: 20 } } }, now).note).toBe('2025 EPA: the last season with data.')
  })
})

describe('asOfText', () => {
  it('adds the year only when it differs', () => {
    expect(asOfText(new Date(2026, 0, 2, 0, 5).toISOString(), now)).toBe('Jan 2, 12:05 AM')
    expect(asOfText(new Date(2025, 11, 31, 13, 0).toISOString(), now)).toBe('Dec 31, 2025, 1:00 PM')
  })
})
