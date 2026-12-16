// Counts and averages for AI summaries are computed in code (owner, 2026-11-24).
// The example is the 900040 end-to-end test: v1 and v2 of a form, the teleop
// counter renamed in v2, two High climbs in four matches.
import { assert, assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { computeSummaryStats, legacyFormDef, num, type StatDef } from '../_shared/matchFormStats.ts'
import { buildSummaryPrompt } from '../_shared/aiSummaryPrompt.ts'

const climb = { id: 'climb', label: 'Climb', type: 'choice', options: [{ id: 'none', label: 'None', points: 0 }, { id: 'low', label: 'Low', points: 4 }, { id: 'high', label: 'High', points: 10 }] }
const V1: StatDef = { sections: [
  { id: 'auto', fields: [
    { id: 'auto_route', label: 'Auto Route', type: 'auto_path' },
    { id: 'left_start', label: 'Left Start Zone', type: 'toggle', points: 3 },
    { id: 'auto_scored', label: 'Auto Scored', type: 'counter', min: 0, points: 4 }] },
  { id: 'teleop', fields: [{ id: 'teleop_scored', label: 'Teleop Scored', type: 'counter', min: 0, points: 2 }] },
  { id: 'endgame', fields: [climb] },
  { id: 'after', fields: [{ id: 'driver', label: 'Driver Skill', type: 'rating', max: 5 }, { id: 'notes', label: 'Match Notes', type: 'text' }] },
] }
const V2: StatDef = structuredClone(V1)
V2.sections[1].fields[0].label = 'Teleop Cycles'
V2.sections[1].fields.push({ id: 'amp_scored', label: 'Amp Scored', type: 'counter', min: 0, points: 1 })
const path = { points: [[0.1, 0.8], [0.5, 0.5]] }
const entries = [
  { match_key: '2026caven_qm1', def: V1, data: { auto_route: path, left_start: true, auto_scored: 2, teleop_scored: 5, climb: 'high', driver: 4, notes: 'Quick cycler.' } },
  { match_key: '2026caven_qm8', def: V1, data: { auto_route: path, auto_scored: 1, teleop_scored: 3, climb: 'low', driver: 3, notes: 'Slow start.' } },
  { match_key: '2026caven_qm15', def: V2, data: { auto_route: path, left_start: true, auto_scored: 3, teleop_scored: 4, amp_scored: 2, climb: 'high', driver: 5 } },
  { match_key: '2026caven_qm19', def: V2, data: { auto_route: path, auto_scored: 0, teleop_scored: 6, climb: 'none', driver: 2 } },
]

Deno.test('the 900040 example: two High climbs, one renamed field, points by hand', () => {
  const lines = computeSummaryStats(entries)
  const text = lines.join('\n')
  assert(text.includes('Endgame: Climb: High 2 of 4, None 1 of 4, Low 1 of 4.'), text)
  assert(text.includes('Teleop: Teleop Cycles (called "Teleop Scored" in earlier matches): average 4.5, lowest 3, highest 6, by match 5, 3, 4, 6 (4 of 4 matches had this field).'), text)
  assert(text.includes('Teleop: Amp Scored: average 1, lowest 0, highest 2, by match 2, 0 (2 of 4 matches had this field).'), text)
  assert(text.includes('Auto: Left Start Zone: yes in 2 of 4 matches, no in 2 of 4.'), text)
  assert(text.includes('After the match: Driver Skill: average 3.5 out of 5, lowest 2, highest 5 (rated in 4 of 4 matches).'), text)
  // Auto 11, 4, 15, 0 -> 7.5; teleop 10, 6, 10, 12 -> 9.5; endgame 10, 4, 10, 0 -> 6.
  assert(text.includes('auto 7.5, teleop 9.5, endgame 6.'), text)
  assert(text.includes('2026caven_qm1 11 + 10 + 10 = 31'), text)
  assert(text.includes('2026caven_qm19 0 + 12 + 0 = 12'), text)
  assert(!/Auto Route|Match Notes|Quick cycler/.test(text), 'no path, no free text')
})

Deno.test('fields hidden from AI are not counted', () => {
  const def = { sections: [{ id: 'teleop', fields: [{ id: 'x', label: 'Secret', type: 'counter', show_in: { ai: false } }] }] }
  assertEquals(computeSummaryStats([{ match_key: 'm', def, data: { x: 3 } }]).join(' ').includes('Secret'), false)
})

Deno.test('older entries are counted with the season config, scoring keys as on Pick Board', () => {
  const legacy = legacyFormDef({
    sections: { auto: [{ id: 'auto_coral', label: 'Coral', type: 'counter' }], teleop: [], endgame: [{ id: 'endgame_position', label: 'Endgame', type: 'enum', options: ['Parked', 'Deep'] }], meta: [] },
    scoring: { auto_coral: 7, endgame_Deep: 12 },
  })!
  const text = computeSummaryStats([
    { match_key: 'a', def: legacy, data: { auto_coral: 2, endgame_position: 'Deep' } },
    { match_key: 'b', def: legacy, data: { auto_coral: 1, endgame_position: 'Parked' } },
  ]).join('\n')
  assert(text.includes('Endgame: Endgame: Parked 1 of 2, Deep 1 of 2.'), text)
  assert(text.includes('auto 10.5, teleop 0, endgame 6.'), text)
})

Deno.test('no forms at all: no statistics', () => {
  assertEquals(computeSummaryStats([{ match_key: 'm', def: null, data: { a: 1 } }]), [])
  assertEquals(num(9.5), '9.5'); assertEquals(num(6.04), '6')
})

Deno.test('the prompt carries the statistics and the never-calculate rule', () => {
  const p = buildSummaryPrompt(192, [], null, null, ['Endgame: Climb: High 2 of 4, Low 1 of 4, None 1 of 4.'])
  assert(p.includes('- Endgame: Climb: High 2 of 4, Low 1 of 4, None 1 of 4.'))
  assert(p.includes('never count, add, average or otherwise calculate anything yourself'))
})
