// A season's scouting form config (season_configs.config). Shared by AUTON and AUTON Scout.

export type FieldType = 'counter' | 'boolean' | 'enum' | 'text' | 'rating'

export type FieldDef = {
  id: string
  label: string
} & (
  | { type: 'counter'; min?: number; max?: number }
  | { type: 'boolean' }
  | { type: 'enum'; options: string[] }
  | { type: 'text'; multiline?: boolean }
  | { type: 'rating'; min?: number; max?: number }
)

export type SeasonConfigSections = {
  auto: FieldDef[]
  teleop: FieldDef[]
  endgame: FieldDef[]
  meta: FieldDef[]
}

export type SeasonConfig = {
  game: string
  sections: SeasonConfigSections
  scoring: Record<string, number>
}
