// Match form versions in AI summaries (migration 182): labels, AI-only fields, no paths.
import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { labeledEntryData } from '../_shared/matchFormAi.ts'

const def = { sections: [
  { id: 'auto', fields: [
    { id: 'coral', label: 'Coral', type: 'counter', show_in: { ai: true } },
    { id: 'path', label: 'Auto path', type: 'auto_path', show_in: { ai: true } },
  ] },
  { id: 'teleop', fields: [{ id: 'secret', label: 'Hidden from AI', type: 'toggle', show_in: { ai: false } }] },
  { id: 'endgame', fields: [{ id: 'climb', label: 'Climb', type: 'choice', options: [{ id: 'deep', label: 'Deep' }, { id: 'none', label: 'None' }] }] },
  { id: 'after', fields: [{ id: 'driver', label: 'Driver skill', type: 'rating', max: 5 }, { id: 'notes', label: 'Notes', type: 'text' }] },
] }

Deno.test('versioned entries reach the prompt with labels, AI fields only, no paths', () => {
  const out = labeledEntryData(def, { coral: 3, path: { points: [[0.1, 0.2]] }, secret: true, climb: 'deep', driver: 4, notes: 'fast cycles', stray: 1 })
  assertEquals(out, { 'Auto: Coral': 3, 'Endgame: Climb': 'Deep', 'After the match: Driver skill': '4/5', 'After the match: Notes': 'fast cycles' })
})

Deno.test('unknown option ids and empty answers are left out', () => {
  assertEquals(labeledEntryData(def, { climb: 'gone', notes: '' }), {})
})
