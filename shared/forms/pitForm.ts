// Pit scouting form definition — the 16 pages, their fields, and the
// per-team config layered on top.
//
// This is the single source of truth for BOTH surfaces: app/(app)/pit-scout.tsx
// renders it as an editable form, and app/(app)/pit-data.tsx renders the same
// definitions as a read-only summary. Keeping the page list in one module is
// what stops the two drifting — a field added here appears in both without
// either screen being touched.
//
// FIELD KEYS ARE A STORED CONTRACT. They are the keys of pit_scouting.data and
// of pit_form_config.questions[].key. Renaming one orphans every answer already
// recorded against it and silently un-hides it for every team that had hidden
// it. Add fields freely; never rename or reuse a key.

export type PitFieldType = 'text' | 'multiline' | 'yesno' | 'slider' | 'chips' | 'multichips' | 'readonly'

export type PitField = {
  key: string
  label: string
  type: PitFieldType
  placeholder?: string
  /** chips / multichips only. */
  options?: string[]
  /** chips only: selecting this option reveals `otherKey` as a free-text field. */
  otherOption?: string
  otherKey?: string
}

export type PitPage = {
  page: number
  title: string
  fields: PitField[]
}

/** A custom question added by a team through EDIT PAGE. */
export type PitCustomQuestion = {
  key: string
  label: string
  type: 'text' | 'yesno' | 'slider'
}

/** One row of pit_form_config, as stored. */
export type PitPageConfig = {
  page_number: number
  page_title: string
  questions: { key: string; label: string; type: string; hidden: boolean; custom: boolean }[]
}

export const PIT_PAGE_COUNT = 16
export const MAX_CUSTOM_PER_PAGE = 5

// Climb positions are deliberately generic rather than season-specific —
// CLAUDE.md's non-negotiable 7 keeps game-specific vocabulary in
// season_configs, and this table is not season-scoped at all.
const CLIMB_POSITIONS = ['NONE', 'LOW', 'MID', 'HIGH', 'TRAVERSAL']

const DRIVE_TYPES = ['SWERVE', 'TANK', 'MECANUM', 'WEST COAST', 'OTHER']

export const PIT_PAGES: PitPage[] = [
  {
    page: 1,
    title: 'Team Identification',
    fields: [
      // Rendered from the route param and the TBA lookup, not typed by the
      // scout — 'readonly' fields are displayed and never written to data.
      { key: 'team_number_display', label: 'Team Number', type: 'readonly' },
      { key: 'team_name_display',   label: 'Team Name',   type: 'readonly' },
      { key: 'contact_phone',       label: 'Contact Phone', type: 'text', placeholder: 'Optional' },
    ],
  },
  {
    page: 2,
    title: 'Robot Photos',
    // Photos live in pit_scouting.photos (text[]), not in data — the page
    // renders the uploader rather than a field list.
    fields: [],
  },
  {
    page: 3,
    title: 'Physical Dimensions',
    fields: [
      { key: 'width',      label: 'Width',  type: 'text', placeholder: 'in' },
      { key: 'length',     label: 'Length', type: 'text', placeholder: 'in' },
      { key: 'height',     label: 'Height', type: 'text', placeholder: 'in' },
      { key: 'weight',     label: 'Weight', type: 'text', placeholder: 'lb' },
      { key: 'dims_notes', label: 'Notes',  type: 'multiline' },
    ],
  },
  {
    page: 4,
    title: 'Drivetrain',
    fields: [
      {
        key: 'drive_type', label: 'Drive Type', type: 'chips',
        options: DRIVE_TYPES, otherOption: 'OTHER', otherKey: 'drive_type_other',
      },
      { key: 'motor_type',       label: 'Motor Type', type: 'text' },
      { key: 'drivetrain_notes', label: 'Notes',      type: 'multiline' },
    ],
  },
  {
    page: 5,
    title: 'Intake',
    fields: [
      { key: 'intake_type',  label: 'Intake Type', type: 'text' },
      { key: 'intake_notes', label: 'Notes',       type: 'multiline' },
    ],
  },
  {
    page: 6,
    title: 'Game-Piece Handling',
    fields: [
      { key: 'storage_capacity', label: 'Storage Capacity', type: 'text' },
      { key: 'storage_type',     label: 'Storage Type',     type: 'text' },
      { key: 'handling_notes',   label: 'Notes',            type: 'multiline' },
    ],
  },
  {
    page: 7,
    title: 'Scoring Mechanism',
    fields: [
      { key: 'mechanism_type',    label: 'Mechanism Type',            type: 'text' },
      { key: 'scoring_positions', label: 'Scoring Positions',         type: 'text' },
      { key: 'scoring_speed',     label: 'Estimated Scoring Speed',   type: 'text' },
      { key: 'cycle_time',        label: 'Estimated Cycle Time',      type: 'text' },
      { key: 'accuracy',          label: 'Accuracy',                  type: 'text' },
      { key: 'preferred_location', label: 'Preferred Scoring Location', type: 'text' },
      { key: 'scoring_notes',     label: 'Notes',                     type: 'multiline' },
    ],
  },
  {
    page: 8,
    title: 'Climb / Endgame',
    fields: [
      { key: 'climb_present',   label: 'Climb Present',   type: 'yesno' },
      { key: 'climb_positions', label: 'Climb Positions', type: 'multichips', options: CLIMB_POSITIONS },
      { key: 'climb_speed',     label: 'Climb Speed',     type: 'text' },
      { key: 'climb_notes',     label: 'Notes',           type: 'multiline' },
      { key: 'endgame_notes',   label: 'Additional Endgame Notes', type: 'multiline' },
    ],
  },
  {
    page: 9,
    title: 'Autonomous',
    fields: [
      { key: 'auto_present',  label: 'Autonomous Present',        type: 'yesno' },
      { key: 'auto_routines', label: 'Number of Routines',        type: 'text' },
      { key: 'auto_routes',   label: 'Route / Position Descriptions', type: 'multiline' },
      { key: 'auto_notes',    label: 'Notes',                     type: 'multiline' },
    ],
  },
  {
    page: 10,
    title: 'Vision / Sensors',
    fields: [
      { key: 'apriltags',     label: 'AprilTags',     type: 'yesno' },
      { key: 'vision_method', label: 'Vision Method', type: 'text' },
      { key: 'gyroscope',     label: 'Gyroscope',     type: 'text' },
      { key: 'vision_notes',  label: 'Notes',         type: 'multiline' },
    ],
  },
  {
    page: 11,
    title: 'Software / Control',
    fields: [
      { key: 'software_notes', label: 'Notes', type: 'multiline' },
    ],
  },
  {
    page: 12,
    title: 'Reliability',
    fields: [
      { key: 'reliability_mechanical', label: 'Mechanical Reliability', type: 'slider' },
      { key: 'reliability_electrical', label: 'Electrical Reliability', type: 'slider' },
      { key: 'reliability_software',   label: 'Software Reliability',   type: 'slider' },
      { key: 'reliability_overall',    label: 'Overall Reliability',    type: 'slider' },
      { key: 'reliability_notes',      label: 'Notes',                  type: 'multiline' },
    ],
  },
  {
    page: 13,
    title: 'Driver / Human Factors',
    fields: [
      { key: 'driver_experience', label: 'Driver Experience', type: 'slider' },
      { key: 'driver_notes',      label: 'Notes',             type: 'multiline' },
    ],
  },
  {
    page: 14,
    title: 'Robot Role',
    fields: [
      { key: 'primary_role',   label: 'Primary Role',   type: 'text' },
      { key: 'secondary_role', label: 'Secondary Role', type: 'text' },
      { key: 'role_notes',     label: 'Notes',          type: 'multiline' },
    ],
  },
  {
    page: 15,
    title: "Team's Own Assessment",
    fields: [
      { key: 'own_primary_strength',   label: 'Primary Strength',   type: 'text' },
      { key: 'own_secondary_strength', label: 'Secondary Strength', type: 'text' },
      { key: 'own_primary_weakness',   label: 'Primary Weakness',   type: 'text' },
      { key: 'own_secondary_weakness', label: 'Secondary Weakness', type: 'text' },
      { key: 'own_assessment_notes',   label: 'Notes',              type: 'multiline' },
    ],
  },
  {
    page: 16,
    // Rendered by components/ui/StrategicPage.tsx, which owns its own load,
    // save and edit mode against team_strategic_notes (093). It is NOT part of
    // pit_scouting.data — see the note in pit-scout.tsx.
    title: 'Strategic Summary',
    fields: [],
  },
]

/** The one page whose content comes from another table entirely. */
export const STRATEGIC_PAGE = 16
/** The one page backed by pit_scouting.photos rather than .data. */
export const PHOTOS_PAGE = 2
export const MAX_PHOTOS = 5

export function pageDef(page: number): PitPage {
  return PIT_PAGES[page - 1] ?? PIT_PAGES[0]
}

/**
 * The fields a scout actually sees on a page: presets minus anything the team
 * hid, plus that page's custom questions. Config is keyed by page number, and
 * a page with no config row behaves exactly as the defaults define it.
 */
export function visibleFields(page: number, cfg: PitPageConfig | undefined): PitField[] {
  const def = pageDef(page)
  if (!cfg) return def.fields

  const hidden = new Set(cfg.questions.filter(q => q.hidden && !q.custom).map(q => q.key))
  const presets = def.fields.filter(f => !hidden.has(f.key))

  const custom: PitField[] = cfg.questions
    .filter(q => q.custom && !q.hidden)
    .map(q => ({
      key: q.key,
      label: q.label,
      // 'chips' is storable but not offerable as a custom type — a custom chip
      // question would need an options editor, which EDIT PAGE does not have.
      type: (q.type === 'yesno' || q.type === 'slider' ? q.type : 'text') as PitFieldType,
    }))

  return [...presets, ...custom]
}

/**
 * Merge a stored config row into the editable draft EDIT PAGE works on: every
 * preset listed with its current hidden flag, then the custom questions.
 * Presets absent from the stored row default to visible, so a config written
 * before a new preset was added does not hide it.
 */
export function configDraft(page: number, cfg: PitPageConfig | undefined) {
  const def = pageDef(page)
  const stored = new Map((cfg?.questions ?? []).map(q => [q.key, q]))
  return {
    presets: def.fields.map(f => ({
      key: f.key,
      label: f.label,
      hidden: stored.get(f.key)?.hidden ?? false,
    })),
    custom: (cfg?.questions ?? [])
      .filter(q => q.custom)
      .map(q => ({
        key: q.key,
        label: q.label,
        type: (q.type === 'yesno' || q.type === 'slider' ? q.type : 'text') as PitCustomQuestion['type'],
      })),
  }
}

/** Ids are generated once and never derived from the label — data is keyed by
 *  them, so deriving would orphan every answer the moment a question is
 *  renamed. Same rule as StrategicPage's custom questions. */
export function newCustomKey(): string {
  return `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
}
