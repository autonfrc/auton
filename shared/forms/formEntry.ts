// Reading a scouting entry with the form it was saved with (match form editor
// phase 2, migration 182). An entry with form_version_id is read through THAT
// version's fields and points; an older entry through the season config, as
// before. Either way the screens get the same shape the season-config helpers
// in scoutingScoring.ts already take (sections, scoring, data), so summaries,
// filters, readouts and team stats work unchanged and points always come from
// the entry's own form.
import type { FieldDef, SeasonConfigSections } from './seasonTypes'
import type { FormDef, FormField } from './matchForm'

export type PathValue = { points: [number, number][] }
export type VersionInfo = { id: string; version: number; season: number; fields: FormDef }
export type VersionMap = Map<string, VersionInfo>

export type EntryView = {
  sections: SeasonConfigSections
  scoring: Record<string, number>
  /** Display-ready values: choice labels, path summaries; legacy data unchanged. */
  data: Record<string, unknown>
  /** Auto paths drawn by the scout, by field id. */
  paths: Record<string, PathValue>
  /** The form version this entry was saved with (null: the season config). */
  version: number | null
  /** The version's own fields, for editing an entry in its own form. */
  def: FormDef | null
}

const SECTION_OF: Record<string, keyof SeasonConfigSections> = { auto: 'auto', teleop: 'teleop', endgame: 'endgame', after: 'meta' }

export function isPath(v: unknown): v is PathValue {
  return !!v && typeof v === 'object' && Array.isArray((v as PathValue).points)
}

/** A version field as the season-config field type the existing helpers read. */
function asLegacyField(f: FormField): FieldDef {
  switch (f.type) {
    case 'counter': return { id: f.id, label: f.label, type: 'counter', min: f.min, max: f.max }
    case 'toggle': return { id: f.id, label: f.label, type: 'boolean' }
    case 'choice': return { id: f.id, label: f.label, type: 'enum', options: (f.options ?? []).map((o) => o.label) }
    case 'rating': return { id: f.id, label: f.label, type: 'rating', min: 1, max: f.max }
    case 'text': return { id: f.id, label: f.label, type: 'text', multiline: f.multiline }
    case 'auto_path': return { id: f.id, label: f.label, type: 'text' }
  }
}

const shapeCache = new WeakMap<FormDef, { sections: SeasonConfigSections; scoring: Record<string, number> }>()

/** The version's sections and its fixed points (counters, toggles), cached per version. */
function shapeOf(def: FormDef) {
  const hit = shapeCache.get(def)
  if (hit) return hit
  const sections: SeasonConfigSections = { auto: [], teleop: [], endgame: [], meta: [] }
  const scoring: Record<string, number> = {}
  for (const s of def.sections) {
    const key = SECTION_OF[s.id]
    if (!key) continue
    for (const f of s.fields) {
      sections[key].push(asLegacyField(f))
      if ((f.type === 'counter' || f.type === 'toggle') && typeof f.points === 'number') scoring[f.id] = f.points
    }
  }
  const out = { sections, scoring }
  shapeCache.set(def, out)
  return out
}

/** One versioned entry in the season-config shape. */
export function viewOfVersioned(def: FormDef, raw: Record<string, unknown>, version: number | null = null): EntryView {
  const shape = shapeOf(def)
  const scoring = { ...shape.scoring }
  const data: Record<string, unknown> = {}
  const paths: Record<string, PathValue> = {}
  for (const s of def.sections) for (const f of s.fields) {
    const v = raw[f.id]
    if (v === undefined || v === null) continue
    if (f.type === 'choice') {
      const picked = (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === 'string')
      const opts = (f.options ?? []).filter((o) => picked.includes(o.id))
      if (!opts.length) continue
      const label = opts.map((o) => o.label).join(', ')
      data[f.id] = label
      // computeFieldScore reads `${field id}_${value}`: this entry's picks, summed.
      scoring[`${f.id}_${label}`] = opts.reduce((n, o) => n + (o.points ?? 0), 0)
    } else if (f.type === 'auto_path') {
      if (isPath(v) && v.points.length) {
        paths[f.id] = v
        data[f.id] = `Drawn, ${v.points.length} points`
      }
    } else {
      data[f.id] = v
    }
  }
  return { sections: shape.sections, scoring, data, paths, version, def }
}

/** Any entry: its own version when it has one, else the season config (null when neither is loaded). */
export function viewOfEntry(
  e: { data: Record<string, unknown>; form_version_id?: string | null },
  versions: VersionMap,
  legacySections: SeasonConfigSections | null,
  legacyScoring: Record<string, number>,
): EntryView | null {
  if (e.form_version_id) {
    const v = versions.get(e.form_version_id)
    return v ? viewOfVersioned(v.fields, e.data, v.version) : null
  }
  if (!legacySections) return null
  return { sections: legacySections, scoring: legacyScoring, data: e.data, paths: {}, version: null, def: null }
}

/** A path as CSV text: "x,y x,y ..." with coordinates 0..1. */
export function pathCsv(p: PathValue): string {
  return p.points.map(([x, y]) => `${x},${y}`).join(' ')
}

/**
 * CSV columns across entries saved with different forms: one per field id;
 * the header is the label from the newest version that has the field (or the
 * season config's), so a renamed field keeps one column.
 */
export function csvColumns(views: EntryView[], legacyLabel: (id: string) => string): { id: string; header: string }[] {
  const best = new Map<string, { label: string; rank: number }>()
  const order: string[] = []
  for (const v of views) {
    const fields = [...v.sections.auto, ...v.sections.teleop, ...v.sections.endgame, ...v.sections.meta]
    const rank = v.version ?? 0
    for (const f of fields) {
      if (!best.has(f.id)) order.push(f.id)
      const cur = best.get(f.id)
      if (!cur || rank > cur.rank) best.set(f.id, { label: v.version === null ? legacyLabel(f.id) : f.label, rank })
    }
    for (const k of Object.keys(v.data)) if (!best.has(k)) { order.push(k); best.set(k, { label: legacyLabel(k), rank: -1 }) }
  }
  return order.map((id) => ({ id, header: best.get(id)!.label }))
}

export function csvValue(v: EntryView, id: string): string {
  if (v.paths[id]) return pathCsv(v.paths[id])
  const x = v.data[id]
  return x === undefined || x === null ? '' : String(x)
}

/** The published version scouts fill in for a season: the highest version number. */
export function activeVersion(versions: VersionMap, season: number): VersionInfo | null {
  let best: VersionInfo | null = null
  for (const v of versions.values()) if (v.season === season && (!best || v.version > best.version)) best = v
  return best
}

/** The season an entry belongs to: its event's year, else the editor's season. */
export function seasonForEvent(eventKey: string | null | undefined, fallback: number): number {
  const y = Number((eventKey ?? '').slice(0, 4))
  return /^\d{4}/.test(eventKey ?? '') && y > 2000 ? y : fallback
}
