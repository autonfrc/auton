import { buildLeaderboard, itemLabel, matchName } from '../scoutLeaderboard'

const members = [{ user_id: 'a', display_name: 'Ava' }, { user_id: 'b', display_name: 'Ben' }, { user_id: 'c', display_name: 'Cal' }]
const ev = (k: string) => (k === 'preseason' ? 'Preseason' : k)

describe('matchName / itemLabel', () => {
  it('labels qualification, practice, playoff and final matches', () => {
    expect(matchName('2026vabla_qm34')).toBe('Qual 34')
    expect(matchName('2026vabla_pm2')).toBe('Practice 2')
    expect(matchName('2026vabla_sf3m1')).toBe('Playoff 3')
    expect(matchName('2026vabla_f1m2')).toBe('Final 2')
  })
  it('builds "Qual 34 · Team 12104 · Preseason · Nov 14"', () => {
    expect(itemLabel('preseason_qm34', 12104, 'Preseason', '2026-11-14T15:00:00Z')).toBe('Qual 34 · Team 12104 · Preseason · Nov 14')
    expect(itemLabel('x_qm2', 1111, '2025mdpas')).toBe('Qual 2 · Team 1111 · 2025mdpas')
  })
})

describe('buildLeaderboard', () => {
  const entries = [
    { id: 'e1', scout_id: 'a', event_key: 'ev1', match_key: 'ev1_qm1', target_team: 10, created_at: '2026-11-14T10:00:00Z' },
    { id: 'e2', scout_id: 'a', event_key: 'ev1', match_key: 'ev1_qm2', target_team: 11, created_at: '2026-11-14T11:00:00Z' },
    { id: 'e3', scout_id: 'b', event_key: 'ev2', match_key: 'ev2_qm1', target_team: 12, created_at: '2026-11-15T10:00:00Z' },
  ]
  const assignments = [
    { scout_id: 'a', event_key: 'ev1', match_key: 'ev1_qm1', target_team: 10 },
    { scout_id: 'a', event_key: 'ev1', match_key: 'ev1_qm3', target_team: 13 },
    { scout_id: 'c', event_key: 'ev1', match_key: 'ev1_qm4', target_team: 14 },
  ]
  const pits = [{ created_by: 'b', event_key: 'ev1', target_team_number: 10, created_at: '2026-11-14T09:00:00Z' }]

  it('counts matches, assigned, done and missed per scout, ranked by matches', () => {
    const { rows } = buildLeaderboard(members, entries, assignments, pits, 'all', ev)
    expect(rows.map((r) => [r.name, r.rank, r.matches, r.assigned, r.done, r.missed, r.pit])).toEqual([
      ['Ava', 1, 2, 2, 1, 1, 0],
      ['Ben', 2, 1, 0, 0, 0, 1],
      ['Cal', 3, 0, 1, 0, 1, 0],
    ])
  })
  it('lists missed assignments as their own rows, and scouted entries with their id for the deep link', () => {
    const { rows } = buildLeaderboard(members, entries, assignments, pits, 'all', ev)
    const ava = rows[0]
    expect(ava.items.filter((i) => i.kind === 'missed').map((i) => i.label)).toEqual(['Qual 3 · Team 13 · ev1'])
    expect(ava.items.filter((i) => i.kind === 'entry').map((i) => (i as { id: string }).id)).toEqual(['e2', 'e1'])
  })
  it('filters by event and summarises completion and pit coverage', () => {
    const { rows, summary } = buildLeaderboard(members, entries, assignments, pits, 'ev1', ev)
    expect(rows.find((r) => r.name === 'Ben')!.matches).toBe(0)
    expect(summary).toEqual({ matches: 2, expected: 3, completion: 33, pitTeams: 1, teamsSeen: 2, topScouts: [{ name: 'Ava', matches: 2 }] })
  })
  it('has no completion figure when nothing was assigned', () => {
    expect(buildLeaderboard(members, entries, [], [], 'all', ev).summary.completion).toBeNull()
  })
})
