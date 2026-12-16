import { activeVersion, csvColumns, csvValue, seasonForEvent, viewOfEntry, viewOfVersioned, type VersionMap } from '../formEntry'
import { computeSectionScore, computeTeamStatsFor, summarize } from '../scoutingScoring'
import type { FormDef } from '../matchForm'

const v1: FormDef = { sections: [
  { id: 'auto', fields: [{ id: 'coral', label: 'Coral', type: 'counter', min: 0, max: 12, points: 7 }, { id: 'path', label: 'Auto path', type: 'auto_path' }] },
  { id: 'teleop', fields: [{ id: 'park', label: 'Parked', type: 'toggle', points: 2 }, { id: 'zones', label: 'Zones', type: 'choice', multi: true, options: [{ id: 'near', label: 'Near', points: 1 }, { id: 'far', label: 'Far', points: 4 }] }] },
  { id: 'endgame', fields: [{ id: 'climb', label: 'Climb', type: 'choice', options: [{ id: 'none', label: 'None' }, { id: 'deep', label: 'Deep', points: 12 }] }] },
  { id: 'after', fields: [{ id: 'driver', label: 'Driver skill', type: 'rating', max: 5 }] },
] }
const v2: FormDef = JSON.parse(JSON.stringify(v1))
v2.sections[0].fields[0].label = 'Coral scored'
v2.sections[0].fields[0].points = 5
const versions: VersionMap = new Map([
  ['a', { id: 'a', version: 1, season: 2027, fields: v1 }],
  ['b', { id: 'b', version: 2, season: 2027, fields: v2 }],
])

describe('reading entries with their own form', () => {
  const data = { coral: 2, park: true, zones: ['near', 'far'], climb: 'deep', driver: 4, path: { points: [[0.1, 0.8], [0.4, 0.2]] } }
  it('scores with the version\'s points, multi-choice summed', () => {
    const v = viewOfVersioned(v1, data, 1)
    expect(computeSectionScore(v.sections.auto, v.data, v.scoring)).toBe(14)
    expect(computeSectionScore(v.sections.teleop, v.data, v.scoring)).toBe(2 + 5)
    expect(computeSectionScore(v.sections.endgame, v.data, v.scoring)).toBe(12)
    expect(v.data.zones).toBe('Near, Far')
    expect(v.data.path).toBe('Drawn, 2 points')
    expect(v.paths.path.points).toHaveLength(2)
    const s = summarize(v.sections, v.scoring, v.data)
    expect(s).toMatchObject({ autoScore: 14, teleopScore: 7, endgameResult: 'Deep', notableLabel: 'Driver skill', notableValue: '4/5' })
  })
  it('each entry uses the version it was saved with', () => {
    const a = viewOfEntry({ data: { coral: 2 }, form_version_id: 'a' }, versions, null, {})!
    const b = viewOfEntry({ data: { coral: 2 }, form_version_id: 'b' }, versions, null, {})!
    expect(computeTeamStatsFor([a, b]).avgAuto).toBe((14 + 10) / 2)
  })
  it('older entries read through the season config; unknown versions wait', () => {
    const legacy = { auto: [{ id: 'fuel', label: 'Fuel', type: 'counter' as const }], teleop: [], endgame: [], meta: [] }
    const l = viewOfEntry({ data: { fuel: 3 } }, versions, legacy, { fuel: 2 })!
    expect(computeSectionScore(l.sections.auto, l.data, l.scoring)).toBe(6)
    expect(viewOfEntry({ data: {}, form_version_id: 'zzz' }, versions, legacy, {})).toBeNull()
  })
  it('CSV: one column per field id, newest label, paths as coordinates', () => {
    const a = viewOfEntry({ data, form_version_id: 'a' }, versions, null, {})!
    const b = viewOfEntry({ data, form_version_id: 'b' }, versions, null, {})!
    const cols = csvColumns([a, b], (k) => k)
    expect(cols.find((c) => c.id === 'coral')?.header).toBe('Coral scored')
    expect(cols.filter((c) => c.id === 'coral')).toHaveLength(1)
    expect(csvValue(a, 'path')).toBe('0.1,0.8 0.4,0.2')
    expect(csvValue(a, 'zones')).toBe('Near, Far')
  })
  it('the active version is the newest of the season; seasons come from event keys', () => {
    expect(activeVersion(versions, 2027)?.id).toBe('b')
    expect(activeVersion(versions, 2026)).toBeNull()
    expect(seasonForEvent('2027vabla', 2026)).toBe(2027)
    expect(seasonForEvent('preseason', 2027)).toBe(2027)
  })
})
