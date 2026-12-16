import {
  placeField, dropIndex,
  addField, allIds, changeType, duplicateField, emptyForm, fieldProblem, findField, formProblem, formSeason,
  fromSeasonConfig, moveField, newField, NO_NAMES_HELP, removeField, scoreOf, slugify, uniqueId, type FormDef,
} from '../matchForm'

const base = (): FormDef => {
  let d = emptyForm()
  d = addField(d, 'auto', { id: 'auto_coral', label: 'Coral', type: 'counter', min: 0, max: 12, points: 7 })
  d = addField(d, 'teleop', { id: 'park', label: 'Parked', type: 'toggle', points: 2 })
  d = addField(d, 'endgame', { id: 'climb', label: 'Climb', type: 'choice', options: [{ id: 'none', label: 'None' }, { id: 'deep', label: 'Deep', points: 12 }] })
  return d
}

describe('match form model', () => {
  it('makes stable, valid ids', () => {
    expect(slugify('Coral scored, L4')).toBe('coral_scored_l4')
    expect(slugify('4 piece auto')).toBe('f_4_piece_auto')
    expect(slugify('!!!')).toBe('f')
    expect(uniqueId('park', new Set(['park', 'park_2']))).toBe('park_3')
    expect(uniqueId('x'.repeat(40), new Set(['x'.repeat(40)])).length).toBeLessThanOrEqual(40)
  })
  it('picks next season from September', () => {
    expect(formSeason(new Date(2026, 10, 24))).toBe(2027)
    expect(formSeason(new Date(2027, 0, 9))).toBe(2027)
    expect(formSeason(new Date(2027, 7, 31))).toBe(2027)
  })
  it('new fields of every type pass the check', () => {
    for (const t of ['counter', 'toggle', 'choice', 'rating', 'text', 'auto_path'] as const) {
      expect(fieldProblem(newField(t, new Set()))).toBeNull()
    }
    expect(newField('text', new Set()).help).toBe(NO_NAMES_HELP)
  })
  it('changing type keeps id and label and drops the old settings', () => {
    const c = changeType({ id: 'a', label: 'A', type: 'counter', min: 0, max: 5, points: 3 }, 'rating')
    expect(c).toMatchObject({ id: 'a', label: 'A', type: 'rating', max: 5 })
    expect(c.points).toBeUndefined()
    expect(fieldProblem(c)).toBeNull()
  })
  it('mirrors the server limits', () => {
    expect(fieldProblem({ id: 'a', label: 'A', type: 'counter', min: 5, max: 5 })).toMatch(/below/)
    expect(fieldProblem({ id: 'a', label: 'A', type: 'counter', max: 1.5 })).toMatch(/whole/)
    expect(fieldProblem({ id: 'a', label: 'A', type: 'rating', max: 11 })).toMatch(/3 to 10/)
    expect(fieldProblem({ id: 'a', label: 'x'.repeat(61), type: 'toggle' })).toMatch(/60/)
    expect(fieldProblem({ id: 'a', label: 'A', type: 'toggle', points: 101 })).toMatch(/-100/)
    expect(fieldProblem({ id: 'a', label: 'A', type: 'choice', options: [{ id: 'x', label: 'X' }] })).toMatch(/2 to 12/)
    const d = addField(base(), 'auto', { id: 'park', label: 'Again', type: 'toggle' })
    expect(formProblem(d)?.problem).toMatch(/same id/)
    expect(formProblem(base())).toBeNull()
  })
  it('moves within and across sections, duplicates and removes', () => {
    let d = base()
    d = moveField(d, 'park', -1)                       // first in teleop -> last in auto
    expect(findField(d, 'park')?.section).toBe('auto')
    d = moveField(d, 'park', 1)                        // back to teleop's start
    expect(findField(d, 'park')).toMatchObject({ section: 'teleop', index: 0 })
    const r = duplicateField(d, 'climb')
    expect(r.id).toBe('climb_copy')
    expect(allIds(r.def).size).toBe(4)
    expect(findField(removeField(r.def, 'climb'), 'climb')).toBeNull()
  })
  it('scores counters, toggles and choices', () => {
    expect(scoreOf(base(), { auto_coral: 2, park: true, climb: 'deep' })).toBe(2 * 7 + 2 + 12)
  })
  it('converts a season config into a valid starting form', () => {
    const def = fromSeasonConfig({
      game: 'X', scoring: { fuel: 2, moved: 3 },
      sections: {
        auto: [{ id: 'fuel', label: 'Fuel', type: 'counter', min: 0, max: 50 }, { id: 'moved', label: 'Moved', type: 'boolean' }],
        teleop: [{ id: 'Shot Spot', label: 'Shot spot', type: 'enum', options: ['Near', 'Far', 'Far'] }],
        endgame: [{ id: 'climb', label: 'Climb', type: 'rating', max: 20 }],
        meta: [{ id: 'notes', label: 'Notes', type: 'text', multiline: true }],
      },
    })
    expect(formProblem(def)).toBeNull()
    expect(findField(def, 'fuel')?.field.points).toBe(2)
    expect(findField(def, 'moved')?.field).toMatchObject({ type: 'toggle', points: 3 })
    expect(findField(def, 'shot_spot')?.field.options?.map((o) => o.id)).toEqual(['near', 'far', 'far_2'])
    expect(findField(def, 'climb')?.field.max).toBe(10)
    expect(findField(def, 'notes')?.section).toBe('after')
  })

  describe('drag-to-reorder', () => {
    const f = (id: string) => ({ id, label: id, type: 'counter' as const })
    const base: FormDef = { sections: [
      { id: 'auto' as const, fields: [f('a'), f('b'), f('c')] },
      { id: 'teleop' as const, fields: [f('t1')] },
      { id: 'endgame' as const, fields: [] as FormDef['sections'][number]['fields'] },
      { id: 'after' as const, fields: [] as FormDef['sections'][number]['fields'] },
    ] }
    const ids = (d: FormDef, s: number) => d.sections[s].fields.map((x) => x.id)

    it('moves within a section, counting without the moved field', () => {
      expect(ids(placeField(base, 'a', 'auto', 2), 0)).toEqual(['b', 'c', 'a'])
      expect(ids(placeField(base, 'c', 'auto', 0), 0)).toEqual(['c', 'a', 'b'])
      expect(ids(placeField(base, 'a', 'auto', 1), 0)).toEqual(['b', 'a', 'c'])
    })
    it('moves across sections, into an empty one too', () => {
      const d = placeField(base, 'b', 'teleop', 0)
      expect(ids(d, 0)).toEqual(['a', 'c'])
      expect(ids(d, 1)).toEqual(['b', 't1'])
      expect(ids(placeField(base, 't1', 'endgame', 0), 2)).toEqual(['t1'])
    })
    it('returns the same form when nothing moves or the field is unknown', () => {
      expect(placeField(base, 'b', 'auto', 1)).toBe(base)
      expect(placeField(base, 'zzz', 'auto', 0)).toBe(base)
    })
    it('clamps the index', () => {
      expect(ids(placeField(base, 'a', 'auto', 99), 0)).toEqual(['b', 'c', 'a'])
      expect(ids(placeField(base, 'c', 'auto', -5), 0)).toEqual(['c', 'a', 'b'])
    })
    it('drop index is the rows whose middle is above the pointer', () => {
      expect(dropIndex([10, 50, 90], 5)).toBe(0)
      expect(dropIndex([10, 50, 90], 60)).toBe(2)
      expect(dropIndex([10, 50, 90], 200)).toBe(3)
      expect(dropIndex([], 0)).toBe(0)
    })
  })
})
