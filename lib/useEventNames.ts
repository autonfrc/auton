import { useEffect, useState } from 'react'
import { supabase } from './supabase'
import { PRESEASON_KEY } from './useScoutingData'

/**
 * Maps TBA event_key -> full human-readable event name.
 *
 * Extracted from the copy that lived in assignments/index.tsx, which was the
 * only place doing this correctly. Raw keys ("2026vabla") were leaking into
 * page subtitles, filter dropdowns and empty-state copy across six screens;
 * this is the single implementation they all now share.
 *
 * event_keys are year-prefixed, and tba-team-events is per-team-per-year, so
 * we group by the distinct years actually present and issue one call each
 * rather than one per event.
 *
 * Always fall back to the raw key at the call site (`names[k] || k`): the
 * fetch is async, can fail, and a key is a poor label but an empty string is
 * a broken one. PRESEASON_KEY is a local sentinel with no TBA event behind
 * it, so it is filtered out here and callers keep handling it themselves.
 */
export function useEventNames(
  teamNumber: number | null | undefined,
  eventKeys: (string | null | undefined)[],
): Record<string, string> {
  const [names, setNames] = useState<Record<string, string>>({})

  // Joined into a primitive so the effect compares by value; the caller
  // almost always passes a freshly-built array each render.
  const keySignature = eventKeys.filter(Boolean).sort().join(',')

  useEffect(() => {
    if (!teamNumber) return

    const years = Array.from(new Set(
      keySignature
        .split(',')
        .filter((ek) => ek && ek !== PRESEASON_KEY)
        .map((ek) => parseInt(ek.slice(0, 4), 10))
        .filter((y) => !isNaN(y)),
    ))
    if (years.length === 0) return

    const wanted = keySignature.split(',').filter((ek) => ek && ek !== PRESEASON_KEY)

    let cancelled = false
    Promise.all(
      years.map((year) =>
        supabase.functions.invoke('tba-team-events', { body: { team_number: teamNumber, year } }),
      ),
    ).then(async (results) => {
      const map: Record<string, string> = {}
      for (const r of results) {
        for (const e of (r.data?.events ?? []) as Array<{ key: string; name: string; short_name: string | null }>) {
          map[e.key] = e.name || e.short_name || e.key
        }
      }

      // Second pass, carried over from the copy this replaced in scout.tsx:
      // tba-team-events only returns events the TEAM is registered for, so a
      // key referencing any other event resolves to nothing. Fall back to the
      // team-independent full-season list for whatever is still missing.
      const missingYears = Array.from(new Set(
        wanted
          .filter((ek) => !map[ek])
          .map((ek) => parseInt(ek.slice(0, 4), 10))
          .filter((y) => !isNaN(y)),
      ))
      if (missingYears.length > 0) {
        const seasonResults = await Promise.all(
          missingYears.map((year) =>
            supabase.functions.invoke('tba-season-events', { body: { team_number: teamNumber, year } }),
          ),
        ).catch(() => [])
        for (const r of seasonResults) {
          for (const e of (r.data?.events ?? []) as Array<{ key: string; name: string; short_name: string | null }>) {
            if (!map[e.key]) map[e.key] = e.name || e.short_name || e.key
          }
        }
      }

      if (cancelled) return
      setNames(map)
    }).catch(() => {})

    return () => { cancelled = true }
  }, [teamNumber, keySignature])

  return names
}
