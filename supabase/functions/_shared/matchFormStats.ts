// Every count and average an AI scouting summary may quote, computed in code
// (owner, 2026-11-24: the model miscounted "one High climb" when there were
// two). The prompt (_shared/aiSummaryPrompt.ts) passes these lines and tells
// the model to state only numbers that appear in its input, never to count or
// calculate. Each entry is read with its OWN form: a team's match form version
// (migration 182) or, for older entries, the season config turned into the
// same shape (legacyFormDef). A field renamed between versions stays one field
// (grouped by its id, named by its newest label, older names listed). Auto
// paths, free-text answers and fields hidden from AI are left out, as in
// _shared/matchFormAi.ts.

export type StatOption = { id: string; label: string; points?: number }
export type StatField = {
  id: string; label: string; type: string
  min?: number; max?: number; points?: number; multi?: boolean
  options?: StatOption[]; show_in?: { ai?: boolean }
}
export type StatDef = { sections: { id: string; fields: StatField[] }[] }
export type StatEntry = { match_key: string; def: StatDef | null; data: Record<string, unknown> }

const SECTION_NAME: Record<string, string> = { auto: 'Auto', teleop: 'Teleop', endgame: 'Endgame', after: 'After the match' }
const SCORED = ['auto', 'teleop', 'endgame']

/** A one-decimal number without a trailing ".0" (4.5, 3, 6.3). */
export function num(n: number): string {
  const r = Math.round(n * 10) / 10
  return Number.isInteger(r) ? String(r) : r.toFixed(1)
}

/** A season config (season_configs.config) as a form, for entries saved before match form versions. */
export function legacyFormDef(cfg: unknown): StatDef | null {
  const c = cfg as { sections?: Record<string, unknown[]>; scoring?: Record<string, number> } | null
  if (!c?.sections) return null
  const scoring = c.scoring ?? {}
  const pts = (k: string) => (typeof scoring[k] === 'number' ? scoring[k] : undefined)
  const map: Record<string, string> = { auto: 'auto', teleop: 'teleop', endgame: 'endgame', meta: 'after' }
  const sections: StatDef['sections'] = []
  for (const [key, id] of Object.entries(map)) {
    const fields: StatField[] = []
    for (const raw of (c.sections[key] ?? []) as Record<string, unknown>[]) {
      const fid = String(raw.id ?? ''), label = String(raw.label ?? fid), t = String(raw.type ?? '')
      if (!fid) continue
      if (t === 'counter') fields.push({ id: fid, label, type: 'counter', min: Number(raw.min ?? 0) || 0, points: pts(fid) })
      else if (t === 'boolean') fields.push({ id: fid, label, type: 'toggle', points: pts(fid) })
      else if (t === 'enum' && Array.isArray(raw.options)) {
        // Older entries store the option text itself; scoring keys as in lib/scoutingScoring.ts.
        const prefix = fid.split('_')[0]
        fields.push({ id: fid, label, type: 'choice', options: (raw.options as unknown[]).map((o) => String(o)).map((o) => ({ id: o, label: o, points: pts(`${fid}_${o}`) ?? pts(`${prefix}_${o}`) })) })
      } else if (t === 'rating') fields.push({ id: fid, label, type: 'rating', max: Number(raw.max ?? 5) || 5 })
      else fields.push({ id: fid, label, type: t || 'text' })
    }
    sections.push({ id, fields })
  }
  return { sections }
}

function picked(v: unknown): string[] {
  return (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === 'string' && x !== '')
}

/** Points for one section of one entry, from that entry's own form. */
function sectionPoints(fields: StatField[], data: Record<string, unknown>): number {
  let total = 0
  for (const f of fields) {
    const v = data?.[f.id]
    if (f.type === 'counter' && typeof v === 'number') total += v * (f.points ?? 0)
    else if (f.type === 'toggle' && v === true) total += f.points ?? 0
    else if (f.type === 'choice') for (const o of f.options ?? []) if (picked(v).includes(o.id)) total += o.points ?? 0
  }
  return total
}

type Acc = { section: string; label: string; older: string[]; type: string; max?: number; multi?: boolean; options: Map<string, string>; values: unknown[]; min?: number }

/** The statistics lines for the prompt; empty when there is nothing to count. */
export function computeSummaryStats(entries: StatEntry[]): string[] {
  const usable = entries.filter((e) => e.def)
  if (!usable.length) return []
  const n = usable.length
  const lines: string[] = [`Matches scouted: ${n}.`]

  // Points, when any form gives points.
  const hasPoints = usable.some((e) => e.def!.sections.some((s) => SCORED.includes(s.id) && s.fields.some((f) =>
    (f.points ?? 0) !== 0 || (f.options ?? []).some((o) => (o.points ?? 0) !== 0))))
  if (hasPoints) {
    const per = usable.map((e) => {
      const p: Record<string, number> = {}
      for (const s of e.def!.sections) if (SCORED.includes(s.id)) p[s.id] = sectionPoints(s.fields, e.data)
      return { key: e.match_key, auto: p.auto ?? 0, teleop: p.teleop ?? 0, endgame: p.endgame ?? 0 }
    })
    const avg = (k: 'auto' | 'teleop' | 'endgame') => num(per.reduce((a, x) => a + x[k], 0) / n)
    lines.push(`Average points per match (each match scored with the form it was saved with): auto ${avg('auto')}, teleop ${avg('teleop')}, endgame ${avg('endgame')}.`)
    lines.push(`Points by match, in order (auto + teleop + endgame = total): ${per.map((x) => `${x.key} ${num(x.auto)} + ${num(x.teleop)} + ${num(x.endgame)} = ${num(x.auto + x.teleop + x.endgame)}`).join('; ')}.`)
  }

  // Per field, grouped by id across forms.
  const acc = new Map<string, Acc>()
  for (const e of usable) {
    for (const s of e.def!.sections) for (const f of s.fields) {
      if (f.type === 'auto_path' || f.type === 'text' || f.show_in?.ai === false) continue
      const key = `${s.id}|${f.id}`
      let a = acc.get(key)
      if (!a) { a = { section: s.id, label: f.label, older: [], type: f.type, options: new Map(), values: [] }; acc.set(key, a) }
      if (a.label !== f.label) { if (!a.older.includes(a.label)) a.older.push(a.label); a.label = f.label }
      a.type = f.type; a.max = f.max; a.multi = f.multi; a.min = f.min
      for (const o of f.options ?? []) a.options.set(o.id, o.label)
      a.values.push(e.data?.[f.id])
    }
  }
  for (const a of acc.values()) {
    const name = `${SECTION_NAME[a.section] ?? a.section}: ${a.label}${a.older.length ? ` (called ${a.older.map((x) => `"${x}"`).join(', ')} in earlier matches)` : ''}`
    const m = a.values.length
    if (a.type === 'counter') {
      const xs = a.values.map((v) => (typeof v === 'number' ? v : a.min ?? 0))
      lines.push(`${name}: average ${num(xs.reduce((x, y) => x + y, 0) / m)}, lowest ${num(Math.min(...xs))}, highest ${num(Math.max(...xs))}, by match ${xs.map(num).join(', ')} (${m} of ${n} matches had this field).`)
    } else if (a.type === 'toggle') {
      const yes = a.values.filter((v) => v === true).length
      lines.push(`${name}: yes in ${yes} of ${m} matches, no in ${m - yes} of ${m}.`)
    } else if (a.type === 'choice') {
      const counts = new Map<string, number>()
      let none = 0
      for (const v of a.values) {
        const ids = picked(v)
        if (!ids.length) none++
        for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1)
      }
      const parts = [...a.options.entries()].filter(([id]) => counts.has(id)).sort((x, y) => (counts.get(y[0])! - counts.get(x[0])!))
        .map(([id, label]) => `${label} ${counts.get(id)} of ${m}`)
      for (const [id, c] of counts) if (!a.options.has(id)) parts.push(`${id} ${c} of ${m}`)
      if (none) parts.push(`no answer ${none} of ${m}`)
      lines.push(`${name}${a.multi ? ' (more than one may be picked)' : ''}: ${parts.join(', ')}.`)
    } else if (a.type === 'rating') {
      const xs = a.values.map((v) => (typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : null)).filter((x): x is number => x !== null)
      if (xs.length) lines.push(`${name}: average ${num(xs.reduce((x, y) => x + y, 0) / xs.length)} out of ${a.max ?? 5}, lowest ${xs.length ? Math.min(...xs) : '-'}, highest ${Math.max(...xs)} (rated in ${xs.length} of ${m} matches).`)
      else lines.push(`${name}: not rated in any of ${m} matches.`)
    }
  }
  return lines
}
