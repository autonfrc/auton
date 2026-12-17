// Locations (migration 204, owner 2026-12-16; docs/plans/locations.md).
// A team's places where people sign in. The team admin and mentors manage
// them (Settings > Hours & Attendance); once a team has any, every new sign-in
// names one. The server enforces every rule (clock_in_with_code, kiosk_start);
// these helpers only shape the screens.
import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'

export type TeamLocation = { id: string; name: string; sort: number; archived_at: string | null }

export const NO_LOCATION = 'No location'
export const LOCATION_NAME_MAX = 60

/** Active locations first by their order, then by name. */
export function sortLocations<T extends { sort: number; name: string }>(list: T[]): T[] {
  return [...list].sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name))
}

/**
 * The location to preselect: the one the person last signed in at when it is
 * still in use, else the first. With exactly one location it is the only choice.
 */
export function defaultLocationId(active: { id: string }[], lastUsedId: string | null | undefined): string | null {
  if (active.length === 0) return null
  if (lastUsedId && active.some((l) => l.id === lastUsedId)) return lastUsedId
  return active[0].id
}

/** Group sign-ins by the location name they were made at ("No location" for none). */
export function groupByLocation<T extends { location_name?: string | null }>(rows: T[]): Map<string, T[]> {
  const out = new Map<string, T[]>()
  for (const r of rows) {
    const key = (r.location_name ?? '').trim() || NO_LOCATION
    const list = out.get(key)
    if (list) list.push(r)
    else out.set(key, [r])
  }
  return out
}

/** A name a person typed, trimmed; null when it cannot be saved. */
export function cleanLocationName(raw: string): string | null {
  const t = raw.replace(/\s+/g, ' ').trim()
  return t.length >= 1 && t.length <= LOCATION_NAME_MAX ? t : null
}

/** Moves one item up (-1) or down (+1) and renumbers sort 0..n-1. */
export function moveLocation<T extends { id: string; sort: number }>(list: T[], id: string, dir: -1 | 1): T[] {
  const i = list.findIndex((l) => l.id === id)
  const j = i + dir
  if (i < 0 || j < 0 || j >= list.length) return list
  const next = [...list]
  ;[next[i], next[j]] = [next[j], next[i]]
  return next.map((l, k) => ({ ...l, sort: k }))
}

/** A team's locations (RLS: current members read; Hours off hides them). */
export function useTeamLocations(teamNumber: number | null | undefined) {
  const [all, setAll] = useState<TeamLocation[]>([])
  const [loaded, setLoaded] = useState(false)
  const reload = useCallback(async () => {
    if (!teamNumber) { setAll([]); setLoaded(true); return }
    const { data, error } = await supabase
      .from('team_locations')
      .select('id, name, sort, archived_at')
      .eq('team_number', teamNumber)
    if (!error) setAll(sortLocations((data ?? []) as TeamLocation[]))
    setLoaded(true)
  }, [teamNumber])
  useEffect(() => { void reload() }, [reload])
  return {
    active: all.filter((l) => !l.archived_at),
    archived: all.filter((l) => !!l.archived_at),
    loaded,
    reload,
  }
}

/** Friendly text for the location errors the server returns. */
export function locationErrorText(code: string | undefined): string | null {
  if (code === 'location_required') return 'Pick a location.'
  if (code === 'bad_location') return 'That location is no longer in use. Pick another.'
  return null
}

/**
 * Location at kiosks (migration 206, owner 2026-12-16): "set by the kiosk"
 * (default) or "student picks when signing in". Members read it (the start
 * dialogs); only the team admin changes it, through set_kiosk_location_pick.
 */
export function useKioskLocationPick(teamNumber: number | null | undefined) {
  const [pick, setPick] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const reload = useCallback(async () => {
    if (!teamNumber) { setPick(false); setLoaded(true); return }
    const { data, error } = await supabase
      .from('team_kiosk_settings')
      .select('location_pick')
      .eq('team_number', teamNumber)
      .maybeSingle()
    if (!error) setPick(!!(data as { location_pick?: boolean } | null)?.location_pick)
    setLoaded(true)
  }, [teamNumber])
  useEffect(() => { void reload() }, [reload])
  return { pick, loaded, reload }
}

/** Team admin only; answers '' or a message to show. */
export async function saveKioskLocationPick(teamNumber: number, on: boolean): Promise<string> {
  const { data, error } = await supabase.rpc('set_kiosk_location_pick', { p_team: teamNumber, p_on: on })
  const r = data as { ok?: boolean; error?: string } | null
  if (error || !r?.ok) {
    if (r?.error === 'read_only') return 'This team is read-only.'
    if (r?.error === 'forbidden') return 'Only the team admin can change this.'
    return 'Could not save. Try again.'
  }
  return ''
}
