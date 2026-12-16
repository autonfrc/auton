import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { getSubTeamColor } from './theme'

// One colour per sub-team, the same on every screen (owner, 2026-11-10: the
// sub-team dot wherever a sub-team is named). A sub-team's stored colour wins;
// one with none gets getSubTeamColor()'s ramp colour by its place in the
// team's list, General first and then by name, which is the order Projects
// uses. Screens that only have one sub-team in hand (project detail, the
// sub-team hub, Roster's chips) ask this hook instead of reading the raw
// colour, so a colour-less sub-team never shows grey on one screen and blue
// on the next.
const cache = new Map<number, Record<string, string>>()
const fetchedAt = new Map<number, number>()
const inflight = new Map<number, Promise<Record<string, string>>>()
const FRESH_MS = 30_000

// One request per team at a time, reused for 30s, so a list of rows can each
// call the hook without a query apiece.
function load(teamNumber: number): Promise<Record<string, string>> {
  const pending = inflight.get(teamNumber)
  if (pending) return pending
  const p = Promise.resolve(
    supabase
      .from('sub_teams')
      .select('id, color')
      .eq('team_number', teamNumber)
      .order('is_general', { ascending: false })
      .order('name', { ascending: true }),
  ).then(({ data }) => {
    const m: Record<string, string> = {}
    ;(data ?? []).forEach((st, i) => { m[st.id as string] = getSubTeamColor(st as { color: string | null }, i) })
    if (data) { cache.set(teamNumber, m); fetchedAt.set(teamNumber, Date.now()) }
    return cache.get(teamNumber) ?? m
  }).finally(() => { inflight.delete(teamNumber) })
  inflight.set(teamNumber, p)
  return p
}

export function useSubTeamColors(teamNumber: number | null | undefined): Record<string, string> {
  const [map, setMap] = useState<Record<string, string>>(() => (teamNumber ? cache.get(teamNumber) : undefined) ?? {})
  useEffect(() => {
    if (!teamNumber) return
    const hit = cache.get(teamNumber)
    if (hit) setMap(hit)
    if (hit && Date.now() - (fetchedAt.get(teamNumber) ?? 0) < FRESH_MS) return
    let live = true
    load(teamNumber).then(m => { if (live) setMap(m) })
    return () => { live = false }
  }, [teamNumber])
  return map
}

/** After a sub-team is added, recoloured, renamed or deleted. */
export function invalidateSubTeamColors(teamNumber: number | null | undefined) {
  if (teamNumber) { cache.delete(teamNumber); fetchedAt.delete(teamNumber) }
}
