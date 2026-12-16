import { applyReplay, replayTimes, MAX_GAP } from '../replaySchedule'

const day1 = 1_740_000_000
const m = (key: string, t: number | null, level = 'qm', n = 1) => ({
  key, comp_level: level, set_number: 1, match_number: n, time: t, actual_time: t, predicted_time: t,
  winning_alliance: 'red', alliances: { red: { score: 80, team_keys: ['frc1'] }, blue: { score: 60, team_keys: ['frc2'] } }, score_breakdown: { x: 1 },
})

describe('replayTimes', () => {
  it('starts the first match at the chosen time and keeps short gaps', () => {
    const t = replayTimes([m('q2', day1 + 420), m('q1', day1)], 1000)
    expect(t.get('q1')).toBe(1000)
    expect(t.get('q2')).toBe(1420)
  })
  it('shrinks overnight and lunch gaps so the event runs in one day', () => {
    const t = replayTimes([m('q1', day1), m('q2', day1 + 3600), m('q3', day1 + 18 * 3600)], 0)
    expect(t.get('q2')).toBe(MAX_GAP)
    expect(t.get('q3')).toBe(2 * MAX_GAP)
  })
  it('places matches with no time after the timed ones by level and number', () => {
    const t = replayTimes([m('f1', null, 'f', 1), m('q1', day1)], 0)
    expect(t.get('q1')).toBe(0)
    expect(t.get('f1')).toBe(7 * 60)
  })
})

describe('applyReplay', () => {
  const ms = [m('q1', day1), m('q2', day1 + 600)]
  it('shows past matches as played with their results', () => {
    const [a] = applyReplay(ms, 1000, 1200)
    expect(a.actual_time).toBe(1000)
    expect(a.alliances.red.score).toBe(80)
    expect(a.winning_alliance).toBe('red')
  })
  it('shows future matches as upcoming: no time played, no scores, no winner', () => {
    const [, b] = applyReplay(ms, 1000, 1200)
    expect(b.predicted_time).toBe(1600)
    expect(b.actual_time).toBeNull()
    expect(b.alliances.red.score).toBe(-1)
    expect(b.winning_alliance).toBe('')
    expect(b.score_breakdown).toBeNull()
    expect(b.alliances.red.team_keys).toEqual(['frc1'])
  })
  it('never changes the input', () => {
    applyReplay(ms, 1000, 1200)
    expect(ms[1].actual_time).toBe(day1 + 600)
  })
})
