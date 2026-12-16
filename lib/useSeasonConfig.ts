import { useState, useEffect } from 'react'
import { fetchSeasonConfig } from './offline/queries'
import { deviceUserId } from './offline/session'
import { offlineKey, rememberQuery } from './offline/store'

export type { FieldType, FieldDef, SeasonConfigSections, SeasonConfig } from '../shared/forms/seasonTypes'
import type { FieldDef, SeasonConfig, SeasonConfigSections } from '../shared/forms/seasonTypes'

export type SeasonConfigRow = {
  season: number
  config: SeasonConfig
  published_at: string | null
}

export function useSeasonConfig(season?: number) {
  const [config, setConfig] = useState<SeasonConfigRow | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    async function load() {
      setLoading(true)
      setError(null)

      // Kept on the device for offline scouting (lib/offline/store.ts).
      const uid = await deviceUserId()
      const { data, error: err } = await rememberQuery(uid ? offlineKey(uid, null, `season_config:${season ?? 'latest'}`) : null,
        () => fetchSeasonConfig(season))

      if (!active) return
      if (err) { setError(String((err as { message?: string }).message ?? err)); setLoading(false); return }
      setConfig(data as SeasonConfigRow | null)
      setLoading(false)
    }
    load()
    return () => { active = false }
  }, [season])

  return { config, loading, error }
}

export function defaultFormValues(sections: SeasonConfigSections): Record<string, number | boolean | string> {
  const values: Record<string, number | boolean | string> = {}
  for (const fields of Object.values(sections)) {
    for (const f of fields) {
      if (f.type === 'counter') values[f.id] = f.min ?? 0
      else if (f.type === 'boolean') values[f.id] = false
      // Left unselected (not pre-picked to the first option) so a scout must
      // make a deliberate choice — this is what makes "required field"
      // validation on the Next/Submit chip meaningful.
      else if (f.type === 'enum') values[f.id] = ''
      else if (f.type === 'text') values[f.id] = ''
      else if (f.type === 'rating') values[f.id] = (f as { type: 'rating'; min?: number }).min ?? 1
    }
  }
  return values
}

// A section is complete when every enum field has a selection. Counter,
// boolean, and rating fields always carry a valid default (0 pieces, false,
// min rating are all legitimate real answers, not "incomplete" states).
// Text fields are freeform notes — never required.
export function isSectionComplete(fields: FieldDef[], values: Record<string, number | boolean | string>): boolean {
  return fields.every((f) => f.type !== 'enum' || !!values[f.id])
}
