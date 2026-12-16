// Match form definitions (owner, 2026-11-24; migration 182, docs/plans/match-form-editor.md).
// The shape stored in match_form_versions.fields, the editor's helpers, and a
// client mirror of public.match_form_problem() so the editor shows a problem
// before the server refuses it. The server check is the authority.
import type { SeasonConfig, FieldDef as SeasonFieldDef } from './seasonTypes'

export type SectionId = 'auto' | 'teleop' | 'endgame' | 'after'
export type FieldType = 'counter' | 'toggle' | 'choice' | 'rating' | 'text' | 'auto_path'
export type ShowIn = { data?: boolean; pick_board?: boolean; ai?: boolean }
export type ChoiceOption = { id: string; label: string; points?: number }
export type FormField = {
  id: string
  label: string
  type: FieldType
  help?: string
  required?: boolean
  show_in?: ShowIn
  min?: number
  max?: number
  points?: number
  options?: ChoiceOption[]
  multi?: boolean
  multiline?: boolean
  max_points?: number
  image?: string
}
export type FormSection = { id: SectionId; fields: FormField[] }
export type FormDef = { sections: FormSection[] }

export const SECTIONS: { id: SectionId; label: string; short: string }[] = [
  { id: 'auto', label: 'Auto', short: 'AUTO' },
  { id: 'teleop', label: 'Teleop', short: 'TELEOP' },
  { id: 'endgame', label: 'Endgame', short: 'ENDGAME' },
  { id: 'after', label: 'After the Match', short: 'AFTER' },
]
export const FIELD_TYPES: { id: FieldType; label: string }[] = [
  { id: 'counter', label: 'COUNTER' }, { id: 'toggle', label: 'TOGGLE' }, { id: 'choice', label: 'CHOICE' },
  { id: 'rating', label: 'RATING' }, { id: 'text', label: 'TEXT' }, { id: 'auto_path', label: 'AUTO PATH' },
]
export const TYPE_LABEL: Record<FieldType, string> = Object.fromEntries(FIELD_TYPES.map((t) => [t.id, t.label])) as Record<FieldType, string>
export const MAX_FIELDS = 60
export const MAX_OPTIONS = 12
export const LABEL_MAX = 60
export const HELP_MAX = 200
/** The free-text helper every text field shows (scouting notes go to AI summaries). */
export const NO_NAMES_HELP = "Don't include names or personal info."

const ID_RE = /^[a-z][a-z0-9_]{0,39}$/
const IMAGE_RE = /^[a-z0-9_-]{1,40}$/

/** The season the editor works on: next season from September (build season starts in January). */
export function formSeason(now = new Date()): number {
  return now.getFullYear() + (now.getMonth() >= 8 ? 1 : 0)
}

/** A stable id from a label ("Coral scored, L4" -> "coral_scored_l4"). */
export function slugify(label: string): string {
  let s = label.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
  if (!/^[a-z]/.test(s)) s = 'f_' + s
  return s.slice(0, 40).replace(/_+$/, '') || 'field'
}

/** base, or base_2, base_3 ... not in `taken`, at most 40 characters. */
export function uniqueId(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base
  for (let n = 2; ; n++) {
    const suffix = '_' + n
    const id = base.slice(0, 40 - suffix.length).replace(/_+$/, '') + suffix
    if (!taken.has(id)) return id
  }
}

export function allIds(def: FormDef): Set<string> {
  return new Set(def.sections.flatMap((s) => s.fields.map((f) => f.id)))
}

export function fieldCount(def: FormDef): number {
  return def.sections.reduce((n, s) => n + s.fields.length, 0)
}

const scored = (t: FieldType) => t === 'counter' || t === 'toggle' || t === 'choice' || t === 'rating'

/** The type's own settings with their defaults. */
function typeDefaults(type: FieldType): Partial<FormField> {
  switch (type) {
    case 'counter': return { min: 0, max: 20, points: 0 }
    case 'toggle': return { points: 0 }
    case 'choice': return { multi: false, options: [{ id: 'option_a', label: 'Option A', points: 0 }, { id: 'option_b', label: 'Option B', points: 0 }] }
    case 'rating': return { max: 5 }
    case 'text': return { multiline: true, help: NO_NAMES_HELP }
    case 'auto_path': return { max_points: 32 }
  }
}

export function newField(type: FieldType, taken: Set<string>, label = 'New field'): FormField {
  return {
    id: uniqueId(slugify(label), taken), label, type,
    show_in: { data: true, pick_board: scored(type), ai: type !== 'auto_path' },
    ...typeDefaults(type),
  }
}

/** Same id, label and shared settings; the new type's own settings. */
export function changeType(f: FormField, type: FieldType): FormField {
  if (f.type === type) return f
  const keep: FormField = { id: f.id, label: f.label, type }
  if (f.required !== undefined) keep.required = f.required
  if (f.show_in) keep.show_in = { ...f.show_in, pick_board: scored(type) ? f.show_in.pick_board : false }
  const d = typeDefaults(type)
  const out = { ...keep, ...d }
  // A text field always carries the "no names" helper; other types keep their own help.
  if (type !== 'text' && f.help && f.help !== NO_NAMES_HELP) out.help = f.help
  return out
}

/** All four sections, in order (missing ones empty). */
export function normalizeForm(def: FormDef | null | undefined): FormDef {
  const byId = new Map((def?.sections ?? []).map((s) => [s.id, s]))
  return { sections: SECTIONS.map(({ id }) => ({ id, fields: [...(byId.get(id)?.fields ?? [])] })) }
}

export function emptyForm(): FormDef { return normalizeForm(null) }

export function findField(def: FormDef, id: string): { section: SectionId; index: number; field: FormField } | null {
  for (const s of def.sections) {
    const index = s.fields.findIndex((f) => f.id === id)
    if (index >= 0) return { section: s.id, index, field: s.fields[index] }
  }
  return null
}

export function updateField(def: FormDef, id: string, next: FormField): FormDef {
  return { sections: def.sections.map((s) => ({ ...s, fields: s.fields.map((f) => (f.id === id ? next : f)) })) }
}

export function removeField(def: FormDef, id: string): FormDef {
  return { sections: def.sections.map((s) => ({ ...s, fields: s.fields.filter((f) => f.id !== id) })) }
}

export function addField(def: FormDef, section: SectionId, f: FormField, at?: number): FormDef {
  return {
    sections: def.sections.map((s) => {
      if (s.id !== section) return s
      const fields = [...s.fields]
      fields.splice(at ?? fields.length, 0, f)
      return { ...s, fields }
    }),
  }
}

/** Moves a field by `delta` places; across a section edge it moves into the next section. */
export function moveField(def: FormDef, id: string, delta: -1 | 1): FormDef {
  const at = findField(def, id)
  if (!at) return def
  const si = def.sections.findIndex((s) => s.id === at.section)
  const target = at.index + delta
  const sec = def.sections[si]
  if (target >= 0 && target < sec.fields.length) {
    const fields = [...sec.fields]
    ;[fields[at.index], fields[target]] = [fields[target], fields[at.index]]
    return { sections: def.sections.map((s, i) => (i === si ? { ...s, fields } : s)) }
  }
  const ni = si + delta
  if (ni < 0 || ni >= def.sections.length) return def
  const without = removeField(def, id)
  return addField(without, def.sections[ni].id, at.field, delta === 1 ? 0 : undefined)
}

/**
 * Drag-to-reorder: puts the field at position `index` of `section`, counting
 * that section's fields WITHOUT the moved one (so index 0 is first and
 * fields.length - 1 is last whichever section it came from). Unchanged when the
 * field is unknown or ends up where it was.
 */
export function placeField(def: FormDef, id: string, section: SectionId, index: number): FormDef {
  const at = findField(def, id)
  if (!at || !def.sections.some((s) => s.id === section)) return def
  const without = removeField(def, id)
  const len = without.sections.find((s) => s.id === section)!.fields.length
  const to = Math.max(0, Math.min(len, Math.round(index)))
  if (at.section === section && at.index === to) return def
  return addField(without, section, at.field, to)
}

/** Where a drop lands: the number of rows whose middle is above the pointer. */
export function dropIndex(rowMiddles: number[], y: number): number {
  let n = 0
  for (const m of rowMiddles) if (m < y) n++
  return n
}

export function duplicateField(def: FormDef, id: string): { def: FormDef; id: string } {
  const at = findField(def, id)
  if (!at) return { def, id }
  const copy: FormField = JSON.parse(JSON.stringify(at.field))
  copy.label = (at.field.label + ' (copy)').slice(0, LABEL_MAX)
  copy.id = uniqueId(at.field.id.slice(0, 35) + '_copy', allIds(def))
  return { def: addField(def, at.section, copy, at.index + 1), id: copy.id }
}

const isInt = (n: unknown) => typeof n === 'number' && Number.isInteger(n)
const inRange = (n: unknown, lo: number, hi: number) => typeof n === 'number' && n >= lo && n <= hi
const COMMON = ['id', 'label', 'type', 'help', 'required', 'show_in']
const TYPE_KEYS: Record<FieldType, string[]> = {
  counter: ['min', 'max', 'points'], toggle: ['points'], choice: ['options', 'multi'],
  rating: ['max'], text: ['multiline'], auto_path: ['max_points', 'image'],
}

/** The first problem with one field, or null (mirrors the server check). */
export function fieldProblem(f: FormField): string | null {
  if (typeof f.id !== 'string' || !ID_RE.test(f.id)) return 'Bad field id'
  const label = typeof f.label === 'string' ? f.label.trim() : ''
  if (label.length < 1) return 'Give the field a label'
  if (label.length > LABEL_MAX) return `Labels are at most ${LABEL_MAX} characters`
  const own = TYPE_KEYS[f.type]
  if (!own) return 'Unknown field type'
  for (const k of Object.keys(f)) if ((f as Record<string, unknown>)[k] !== undefined && !COMMON.includes(k) && !own.includes(k)) return `Unknown setting ${k}`
  if (f.help !== undefined && (typeof f.help !== 'string' || f.help.length > HELP_MAX)) return `Help is at most ${HELP_MAX} characters`
  if (f.points !== undefined && !inRange(f.points, -100, 100)) return 'Points must be -100 to 100'
  if (f.type === 'counter') {
    if (f.min !== undefined && !(isInt(f.min) && inRange(f.min, 0, 999))) return 'Min must be a whole number 0 to 999'
    if (f.max !== undefined && !(isInt(f.max) && inRange(f.max, 1, 999))) return 'Max must be a whole number 1 to 999'
    if ((f.min ?? 0) >= (f.max ?? 999)) return 'Min must be below max'
  } else if (f.type === 'choice') {
    const o = f.options ?? []
    if (o.length < 2 || o.length > MAX_OPTIONS) return `A choice needs 2 to ${MAX_OPTIONS} options`
    const seen = new Set<string>()
    for (const x of o) {
      if (!ID_RE.test(x.id ?? '')) return 'Bad option id'
      if (seen.has(x.id)) return 'Two options have the same id'
      seen.add(x.id)
      const l = (x.label ?? '').trim()
      if (l.length < 1 || l.length > LABEL_MAX) return `Option labels are 1 to ${LABEL_MAX} characters`
      if (x.points !== undefined && !inRange(x.points, -100, 100)) return 'Points must be -100 to 100'
    }
  } else if (f.type === 'rating') {
    if (!(isInt(f.max) && inRange(f.max, 3, 10))) return 'A rating goes up to 3 to 10'
  } else if (f.type === 'auto_path') {
    if (f.max_points !== undefined && ![8, 16, 32, 64].includes(f.max_points)) return 'Points must be 8, 16, 32 or 64'
    if (f.image !== undefined && !IMAGE_RE.test(f.image)) return 'Bad image'
  }
  return null
}

/** The first problem with the whole form, or null. */
export function formProblem(def: FormDef): { problem: string; fieldId?: string } | null {
  const sections = def.sections
  if (sections.length < 1 || sections.length > 4) return { problem: 'One to four sections' }
  if (fieldCount(def) > MAX_FIELDS) return { problem: `At most ${MAX_FIELDS} fields` }
  const ids = new Set<string>()
  for (const s of sections) for (const f of s.fields) {
    if (ids.has(f.id)) return { problem: 'Two fields have the same id', fieldId: f.id }
    ids.add(f.id)
    const p = fieldProblem(f)
    if (p) return { problem: p, fieldId: f.id }
  }
  if (JSON.stringify(def).length > 65536) return { problem: 'The form is too large' }
  return null
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))

/** A season config (2026 and earlier) as a starting form: "Copy the 2026 sample". */
export function fromSeasonConfig(cfg: SeasonConfig): FormDef {
  const taken = new Set<string>()
  const map: Record<string, SectionId> = { auto: 'auto', teleop: 'teleop', endgame: 'endgame', meta: 'after' }
  const def = emptyForm()
  let n = 0
  for (const [key, sec] of Object.entries(map)) {
    for (const f of ((cfg.sections as unknown as Record<string, SeasonFieldDef[]>)[key] ?? [])) {
      if (n >= MAX_FIELDS) break
      const id = uniqueId(ID_RE.test(f.id) ? f.id : slugify(f.id || f.label), taken)
      const label = (f.label || id).slice(0, LABEL_MAX)
      const pts = cfg.scoring?.[f.id]
      const points = typeof pts === 'number' ? clamp(pts, -100, 100) : undefined
      let out: FormField | null = null
      if (f.type === 'counter') {
        const min = clamp(Math.round(f.min ?? 0), 0, 998)
        out = { id, label, type: 'counter', min, max: clamp(Math.round(f.max ?? 99), min + 1, 999), ...(points !== undefined ? { points } : {}) }
      } else if (f.type === 'boolean') {
        out = { id, label, type: 'toggle', ...(points !== undefined ? { points } : {}) }
      } else if (f.type === 'enum' && f.options.length >= 2) {
        const seen = new Set<string>()
        const options = f.options.slice(0, MAX_OPTIONS).map((o) => {
          const oid = uniqueId(slugify(o), seen); seen.add(oid)
          return { id: oid, label: o.slice(0, LABEL_MAX) }
        })
        out = { id, label, type: 'choice', multi: false, options }
      } else if (f.type === 'rating') {
        out = { id, label, type: 'rating', max: clamp(Math.round(f.max ?? 5), 3, 10) }
      } else if (f.type === 'text') {
        out = { id, label, type: 'text', multiline: f.multiline ?? true, help: NO_NAMES_HELP }
      }
      if (!out) continue
      out.show_in = { data: true, pick_board: scored(out.type), ai: true }
      taken.add(id)
      def.sections.find((s) => s.id === sec)!.fields.push(out)
      n++
    }
  }
  return def
}

/** Points a scout's answers would score (preview and, later, Pick Board). Ratings and text are not scored. */
export function scoreOf(def: FormDef, values: Record<string, unknown>): number {
  let total = 0
  for (const s of def.sections) for (const f of s.fields) {
    const v = values[f.id]
    if (f.type === 'counter' && typeof v === 'number') total += v * (f.points ?? 0)
    else if (f.type === 'toggle' && v === true) total += f.points ?? 0
    else if (f.type === 'choice') {
      const picked = Array.isArray(v) ? v : typeof v === 'string' ? [v] : []
      for (const o of f.options ?? []) if (picked.includes(o.id)) total += o.points ?? 0
    }
  }
  return total
}
