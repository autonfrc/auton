// The counts behind the Competition hub's card status lines (lib/scoutingProgress.ts).
import { useCallback, useState } from 'react'
import { useFocusEffect } from 'expo-router'
import { supabase } from './supabase'
import { PRESEASON_KEY } from './useScoutingData'
import type { ScoutingProgress } from './scoutingProgress'

/** The counts for one team, event (null: pre-season) and form season; refreshed on focus. */
export function useScoutingProgress(team: number | null, eventKey: string | null, season: number, userId: string | null): { progress: ScoutingProgress | null; reload: () => void } {
  const [progress, setProgress] = useState<ScoutingProgress | null>(null)
  const load = useCallback(async () => {
    if (!team) return
    const ek = eventKey || PRESEASON_KEY
    const [fv, asg, ent, pick, pit] = await Promise.all([
      supabase.from('match_form_versions').select('version, status').eq('team_number', team).eq('season', season),
      supabase.from('scouting_assignments').select('scout_id').eq('team_number', team).eq('event_key', ek).eq('status', 'active').limit(5000),
      supabase.from('scouting_entries').select('target_team, scout_id').eq('team_number', team).eq('event_key', ek).limit(10000),
      supabase.from('picklists').select('entries').eq('team_number', team).eq('event_key', ek).maybeSingle(),
      supabase.from('pit_scouting').select('target_team_number').eq('team_number', team).eq('event_key', ek).limit(2000),
    ])
    // A failed read leaves the last answer (or nothing) rather than showing zeros.
    if (fv.error || asg.error || ent.error || pick.error || pit.error) return
    const versions = (fv.data ?? []) as { version: number | null; status: string }[]
    const published = versions.filter((v) => v.status === 'published' && typeof v.version === 'number').map((v) => v.version as number)
    const rows = (ent.data ?? []) as { target_team: number; scout_id: string | null }[]
    const asgRows = (asg.data ?? []) as { scout_id: string | null }[]
    setProgress({
      formVersion: published.length ? Math.max(...published) : null,
      formDraft: versions.some((v) => v.status === 'draft'),
      assignments: asgRows.length,
      myAssignments: userId ? asgRows.filter((a) => a.scout_id === userId).length : 0,
      entries: rows.length,
      teamsScouted: new Set(rows.map((r) => r.target_team)).size,
      scouts: new Set(rows.map((r) => r.scout_id).filter(Boolean)).size,
      boardTeams: Array.isArray((pick.data as { entries?: unknown } | null)?.entries) ? ((pick.data as { entries: unknown[] }).entries.length) : 0,
      pitRobots: new Set(((pit.data ?? []) as { target_team_number: number }[]).map((r) => r.target_team_number)).size,
    })
  }, [team, eventKey, season, userId])
  useFocusEffect(useCallback(() => { void load() }, [load]))
  return { progress, reload: () => { void load() } }
}
