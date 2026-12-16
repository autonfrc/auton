// Page titles stay on one line (owner, 2026-11-15): a long meeting, project,
// sub-team or channel name ends with "…" in the header. The full title must
// stay available, so PageTitle reports here when its title is cut, and
// PageContainer shows the full title as the first line of the page content
// for that route (on desktop the header also shows it on hover).
import { useSyncExternalStore } from 'react'

type Entry = { title: string; cut: boolean }
const byRoute = new Map<string, Entry>()
const listeners = new Set<() => void>()

export function reportTitle(route: string, title: string, cut: boolean) {
  const prev = byRoute.get(route)
  if (prev && prev.title === title && prev.cut === cut) return
  byRoute.set(route, { title, cut })
  listeners.forEach((l) => l())
}

export function clearTitle(route: string) {
  if (!byRoute.has(route)) return
  byRoute.delete(route)
  listeners.forEach((l) => l())
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => { listeners.delete(l) }
}

/** The full title to show in the content for this route, or null when the
 *  header shows it whole. Null on the server and in the first render. */
export function useCutTitle(route: string): string | null {
  return useSyncExternalStore(
    subscribe,
    () => { const e = byRoute.get(route); return e && e.cut ? e.title : null },
    () => null,
  )
}
