// What an AI summary sees of an entry saved with a team's own match form
// (migration 182; docs/plans/match-form-editor.md, "AI summaries"): the
// answers keyed by "Section: label" from the entry's OWN version, only fields
// whose show_in.ai is not false, and never an auto path (coordinates mean
// nothing to the model). Choices become their option labels, ratings "n/max".
// The same data the prompt already carried, with readable names instead of ids.

type Opt = { id: string; label: string }
type Field = { id: string; label: string; type: string; options?: Opt[]; max?: number; show_in?: { ai?: boolean } }
export type FormDefLite = { sections: { id: string; fields: Field[] }[] }

const SECTION_NAME: Record<string, string> = { auto: 'Auto', teleop: 'Teleop', endgame: 'Endgame', after: 'After the match' }

export function labeledEntryData(def: FormDefLite, data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const s of def.sections ?? []) for (const f of s.fields ?? []) {
    if (f.type === 'auto_path' || f.show_in?.ai === false) continue
    const v = data?.[f.id]
    if (v === undefined || v === null || v === '') continue
    let value: unknown = v
    if (f.type === 'choice') {
      const ids = (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === 'string')
      const labels = (f.options ?? []).filter((o) => ids.includes(o.id)).map((o) => o.label)
      if (!labels.length) continue
      value = labels.join(', ')
    } else if (f.type === 'rating' && typeof v === 'number') {
      value = `${v}/${f.max ?? 5}`
    } else if (typeof v === 'object') {
      continue
    }
    let key = `${SECTION_NAME[s.id] ?? s.id}: ${f.label}`
    for (let n = 2; key in out; n++) key = `${SECTION_NAME[s.id] ?? s.id}: ${f.label} (${n})`
    out[key] = value
  }
  return out
}
