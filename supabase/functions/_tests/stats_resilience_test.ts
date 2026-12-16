import { assert, assertAlmostEquals, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { componentValue, eventOpr, MIN_MATCHES, type TbaMatch } from '../_shared/opr.ts'
import { backoffDelayMs, isBackedOff, isNotFoundAnswer, nextBackoff, NO_BACKOFF } from '../_shared/statbotics.ts'
import { parseComponents } from '../_shared/eventOpr.ts'
import { buildOverviewPrompt, NO_RATING_FACT, NO_RATING_SENTENCE, withRatingNote } from '../_shared/teamOverview.ts'

// Twelve teams with known contributions and a seeded random schedule; every
// alliance score is exactly their sum, so least squares must recover them.
const TEAMS = Array.from({ length: 12 }, (_, i) => i + 1)
const TRUE: Record<number, number> = Object.fromEntries(TEAMS.map((t) => [t, 5 + 3 * t]))
const AUTO: Record<number, number> = Object.fromEntries(TEAMS.map((t) => [t, t % 4]))
function schedule(): number[][][] {
  let seed = 7
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
  const out: number[][][] = []
  for (let m = 0; m < 36; m++) {
    const pool = [...TEAMS].sort(() => rnd() - 0.5).slice(0, 6)
    out.push([pool.slice(0, 3), pool.slice(3)])
  }
  return out
}
const SCHEDULE = schedule()
function alliance(teams: number[]) {
  const score = teams.reduce((s, t) => s + TRUE[t], 0)
  const auto = teams.reduce((s, t) => s + AUTO[t], 0)
  return {
    al: { score, team_keys: teams.map((t) => `frc${t}`) },
    bd: { autoPoints: auto, teleopPoints: score - auto, endGamePoints: 3 },
  }
}
function matches(): TbaMatch[] {
  return SCHEDULE.map(([r, b]) => {
    const red = alliance(r), blue = alliance(b)
    return {
      comp_level: 'qm',
      winning_alliance: red.al.score > blue.al.score ? 'red' : blue.al.score > red.al.score ? 'blue' : '',
      alliances: { red: red.al, blue: blue.al },
      score_breakdown: { red: red.bd, blue: blue.bd },
    }
  })
}

Deno.test('OPR recovers exact contributions, and components add up', () => {
  const r = eventOpr(matches(), { auto: ['autoPoints'], teleop: ['teleopPoints', '-endGamePoints'], endgame: ['endGamePoints'] })
  assertEquals(r.quals, 36)
  assert(r.components)
  for (const t of TEAMS) {
    const o = r.teams[String(t)]
    assertAlmostEquals(o.opr, TRUE[t], 0.01)
    assertAlmostEquals(o.components!.auto!, AUTO[t], 0.01)
    assertAlmostEquals(o.components!.auto! + o.components!.teleop! + o.components!.endgame!, o.opr, 0.02)
    assertEquals(o.matches, SCHEDULE.filter(([a, b]) => a.includes(t) || b.includes(t)).length)
  }
})

Deno.test('unplayed matches, too few matches and second robots ("B" teams) give no result', () => {
  const ms = matches()
  ms.push({ comp_level: 'qm', alliances: { red: { score: -1, team_keys: ['frc1', 'frc2', 'frc3'] }, blue: { score: -1, team_keys: ['frc4', 'frc5', 'frc6'] } } })
  ms.push({ comp_level: 'qm', winning_alliance: 'red', alliances: { red: { score: 50, team_keys: ['frc77', 'frc1B', 'frc2'] }, blue: { score: 40, team_keys: ['frc3', 'frc4', 'frc5'] } } })
  const r = eventOpr(ms)
  assertEquals(r.quals, 37)
  assertEquals(r.teams['77'], undefined)       // one match < MIN_MATCHES
  assert(MIN_MATCHES > 1)
  assert(!Object.keys(r.teams).some((k) => /B$/.test(k)))
  assertEquals(r.components, false)
})

Deno.test('a component is left out when a match lacks its field', () => {
  const ms = matches()
  delete (ms[2].score_breakdown!.red as Record<string, unknown>).autoPoints
  const r = eventOpr(ms, { auto: ['autoPoints'], endgame: ['endGamePoints'] })
  assertEquals(Object.keys(r.teams['1'].components ?? {}), ['endgame'])
})

Deno.test('win-loss-tie counts every played match, playoffs included', () => {
  const ms = matches()
  ms.push({ comp_level: 'sf', winning_alliance: 'blue', alliances: { red: { score: 10, team_keys: ['frc1', 'frc2', 'frc3'] }, blue: { score: 90, team_keys: ['frc4', 'frc5', 'frc6'] } } })
  const r = eventOpr(ms)
  const rec = r.teams['1'].record
  const quals1 = r.teams['1'].matches
  assertEquals(rec.wins + rec.losses + rec.ties, quals1 + 1)
})

Deno.test('componentValue adds and subtracts fields, null when one is missing', () => {
  assertEquals(componentValue({ a: 5, b: 2 }, ['a', '-b']), 3)
  assertEquals(componentValue({ a: 5 }, ['a', 'b']), null)
  assertEquals(componentValue(null, ['a']), null)
})

Deno.test('season config components are checked', () => {
  assertEquals(parseComponents({ auto: ['totalAutoPoints'], teleop: ['totalTeleopPoints', '-endGameTowerPoints'] }),
    { auto: ['totalAutoPoints'], teleop: ['totalTeleopPoints', '-endGameTowerPoints'] })
  assertEquals(parseComponents({ auto: ['x; drop table'] }), null)
  assertEquals(parseComponents({ auto: 'autoPoints' }), null)
  assertEquals(parseComponents(null), null)
})

Deno.test('back-off: one failure forgiven, then 2 min doubling to 6 h', () => {
  assertEquals(backoffDelayMs(1), 0)
  assertEquals(backoffDelayMs(2), 2 * 60 * 1000)
  assertEquals(backoffDelayMs(3), 4 * 60 * 1000)
  assertEquals(backoffDelayMs(30), 6 * 60 * 60 * 1000)
  const now = Date.parse('2026-12-08T12:00:00Z')
  const one = nextBackoff(NO_BACKOFF, now)
  assertEquals(one, { failures: 1, until: null })
  assert(!isBackedOff(one, now))
  const two = nextBackoff(one, now)
  assert(isBackedOff(two, now + 60 * 1000))
  assert(!isBackedOff(two, now + 3 * 60 * 1000))
})

Deno.test('an overview with no rating says so', () => {
  const facts = { team_number: 9999, name: 'Test', city: null, state_prov: null, country: null, rookie_year: 2026 }
  const prompt = buildOverviewPrompt(facts)
  assert(prompt.includes(NO_RATING_FACT))
  assert(prompt.includes(NO_RATING_SENTENCE))
  assertEquals(withRatingNote('A FIRST Robotics Competition team.', facts), `A FIRST Robotics Competition team. ${NO_RATING_SENTENCE}`)
  assertEquals(withRatingNote(`Team. ${NO_RATING_SENTENCE}`, facts), `Team. ${NO_RATING_SENTENCE}`)
  const rated = { ...facts, season: 2026, epa: 30, rank: 100, team_count: 3000 }
  assert(!buildOverviewPrompt(rated).includes(NO_RATING_FACT))
  assertEquals(withRatingNote('Team.', rated), 'Team.')
})

Deno.test("Statbotics' empty 500 for a missing team-event is 'no data', other errors are failures", () => {
  assert(isNotFoundAnswer(404, ''))
  assert(isNotFoundAnswer(500, '{}'))
  assert(isNotFoundAnswer(500, ' {}\n'))
  assert(!isNotFoundAnswer(500, '<html>Internal Server Error</html>'))
  assert(!isNotFoundAnswer(503, '{}'))
  assert(!isNotFoundAnswer(500, null))
  assert(!isNotFoundAnswer(200, '{}'))
})
