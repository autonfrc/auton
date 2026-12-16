// Every published match form version of the team (all seasons), by id
// (migration 182). Scouting Data, Pick Board and the scout form read entries
// through these; the table is small (a few versions a season).
import { useCallback, useEffect, useState } from 'react'
import { fetchFormVersions } from './offline/queries'
import { deviceUserId } from './offline/session'
import { normalizeForm } from './matchForm'
import { offlineKey, rememberQuery } from './offline/store'
import type { VersionMap } from './formEntry'

export function useTeamFormVersions(team: number | null): { versions: VersionMap; loaded: boolean; reload: () => Promise<void> } {
  const [versions, setVersions] = useState<VersionMap>(new Map())
  const [loaded, setLoaded] = useState(false)
  const reload = useCallback(async () => {
    if (!team) return
    // Kept on the device for offline scouting (lib/offline/store.ts).
    const uid = await deviceUserId()
    const { data, error } = await rememberQuery(uid ? offlineKey(uid, team, 'form_versions') : null, () => fetchFormVersions(team))
    if (!error) {
      const m: VersionMap = new Map()
      for (const r of (data ?? []) as { id: string; version: number; season: number; fields: unknown }[]) {
        m.set(r.id, { id: r.id, version: r.version, season: r.season, fields: normalizeForm(r.fields as never) })
      }
      setVersions(m)
    }
    setLoaded(true)
  }, [team])
  useEffect(() => { setLoaded(false); reload() }, [reload])
  return { versions, loaded, reload }
}
