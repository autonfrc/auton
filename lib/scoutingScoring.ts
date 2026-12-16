// Season-config-driven scoring helpers shared by Our Data (scouting-data.tsx)
// and Pick Board (picklist.tsx) — a field/section's score comes entirely from
// season_configs, never a hardcoded game. See CLAUDE.md "Season-specific
// logic comes from season_configs JSON."
import type { FieldDef, SeasonConfigSections } from './useSeasonConfig'

export function titleCaseKey(key: string): string {
  return key.split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')
}

export function buildFieldMap(sections: SeasonConfigSections): Record<string, FieldDef> {
  const map: Record<string, FieldDef> = {}
  for (const fields of Object.values(sections)) for (const f of fields) map[f.id] = f
  return map
}

// Fallback to a mechanical title-case of the raw key only for data whose
// field isn't in the current config (e.g. season config changed since this
// entry was submitted) — the primary source is always the field's real
// configured label, which is what the scout actually saw on the form.
export function fieldLabelFor(fieldMap: Record<string, FieldDef>, key: string): string {
  return fieldMap[key]?.label ?? titleCaseKey(key)
}

export function formatFieldValue(field: FieldDef | undefined, value: unknown): string {
  if (value === undefined || value === null || value === '') return '—'
  if (field?.type === 'boolean') return value ? 'Yes' : 'No'
  if (field?.type === 'rating') return `${value}/${field.max ?? 5}`
  return String(value)
}

export function computeFieldScore(field: FieldDef, value: unknown, scoring: Record<string, number>): number {
  if (field.type === 'counter') return (Number(value) || 0) * (scoring[field.id] ?? 0)
  if (field.type === 'boolean') return value ? (scoring[field.id] ?? 0) : 0
  if (field.type === 'enum' && typeof value === 'string' && value) {
    // Prefer the full-field-id convention (`${field.id}_${value}`), but the
    // 2026 config's endgame scoring keys were authored as a section-level
    // shorthand (`endgame_Parked`, not `endgame_position_Parked`) — fall
    // back to `${first segment of field.id}_${value}` so existing data
    // scores correctly without a migration. New configs should prefer the
    // full-id form; this fallback just keeps old data working.
    const fullKey = `${field.id}_${value}`
    if (fullKey in scoring) return scoring[fullKey]
    const shortPrefix = field.id.split('_')[0]
    return scoring[`${shortPrefix}_${value}`] ?? 0
  }
  return 0
}

export function computeSectionScore(fields: FieldDef[], data: Record<string, unknown>, scoring: Record<string, number>): number {
  return fields.reduce((sum, f) => sum + computeFieldScore(f, data[f.id], scoring), 0)
}

export type Summary = {
  autoScore: number
  teleopScore: number
  endgameResult: string
  notableLabel: string
  notableValue: string
}

export function summarize(sections: SeasonConfigSections, scoring: Record<string, number>, data: Record<string, unknown>): Summary {
  const autoScore = computeSectionScore(sections.auto, data, scoring)
  const teleopScore = computeSectionScore(sections.teleop, data, scoring)

  const endgameField = sections.endgame.find((f) => f.type === 'enum')
  const endgameResult = endgameField ? String(data[endgameField.id] ?? '—') : '—'

  const defenseField = sections.meta.find((f) => f.id === 'defense')
  const defenseVal = defenseField ? (data[defenseField.id] as string | undefined) : undefined
  let notableLabel: string
  let notableValue: string
  if (defenseVal && defenseVal !== 'None') {
    notableLabel = defenseField!.label
    notableValue = defenseVal
  } else {
    const driverField = sections.meta.find((f) => f.type === 'rating')
    notableLabel = driverField?.label ?? 'Driver Skill'
    notableValue = driverField ? formatFieldValue(driverField, data[driverField.id]) : '—'
  }

  return { autoScore, teleopScore, endgameResult, notableLabel, notableValue }
}

export type TeamStats = {
  matchesScouted: number
  avgAuto: number
  avgTeleop: number
  avgTotal: number
  topEndgame: string | null
}

// Aggregate hard numbers across every entry we have on a target team — the
// concrete stat grid that sits alongside (not instead of) the AI blurb on
// Pick Board. Never returns undefined fields so callers can render 0s
// directly without an extra null-check.
export function computeTeamStats(
  entries: Array<{ data: Record<string, unknown> }>,
  sections: SeasonConfigSections,
  scoring: Record<string, number>,
): TeamStats {
  return computeTeamStatsFor(entries.map((e) => ({ sections, scoring, data: e.data })))
}

// The same, where each entry brings its own form (match form versions,
// lib/formEntry.ts): points always come from the form the entry was saved with.
export function computeTeamStatsFor(
  items: Array<{ sections: SeasonConfigSections; scoring: Record<string, number>; data: Record<string, unknown> }>,
): TeamStats {
  if (items.length === 0) {
    return { matchesScouted: 0, avgAuto: 0, avgTeleop: 0, avgTotal: 0, topEndgame: null }
  }
  const endgameCounts = new Map<string, number>()
  let autoSum = 0
  let teleopSum = 0
  for (const it of items) {
    autoSum += computeSectionScore(it.sections.auto, it.data, it.scoring)
    teleopSum += computeSectionScore(it.sections.teleop, it.data, it.scoring)
    const endgameField = it.sections.endgame.find((f) => f.type === 'enum')
    if (endgameField) {
      const val = String(it.data[endgameField.id] ?? '—')
      endgameCounts.set(val, (endgameCounts.get(val) ?? 0) + 1)
    }
  }
  let topEndgame: string | null = null
  let topCount = 0
  for (const [val, count] of endgameCounts) {
    if (count > topCount) { topCount = count; topEndgame = val }
  }
  const n = items.length
  return {
    matchesScouted: n,
    avgAuto: autoSum / n,
    avgTeleop: teleopSum / n,
    avgTotal: (autoSum + teleopSum) / n,
    topEndgame: topEndgame ? `${topEndgame} (${topCount}/${n})` : null,
  }
}
