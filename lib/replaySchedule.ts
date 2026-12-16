// Event replay (owner, 2026-11-20; migration 179): pure schedule shifting, so
// it is unit-tested. A past event's matches are re-timed to run from a chosen
// start: the first match starts then, and each next match keeps its original
// gap, except that any gap over MAX_GAP (overnight, lunch) shrinks to MAX_GAP,
// so the whole event runs in one day. Matches whose new time has passed look
// played (their real results); the rest look upcoming (no scores, no winner).

export const MAX_GAP = 30 * 60 // seconds
const FALLBACK_GAP = 7 * 60

export type MatchLike = {
  key: string
  comp_level?: string
  set_number?: number
  match_number?: number
  time?: number | null
  predicted_time?: number | null
  actual_time?: number | null
  post_result_time?: number | null
  winning_alliance?: string
  alliances?: { red: { score?: number } & Record<string, unknown>; blue: { score?: number } & Record<string, unknown> }
  score_breakdown?: unknown
}

const LEVEL: Record<string, number> = { qm: 0, ef: 1, qf: 2, sf: 3, f: 4 }
const orig = (m: MatchLike) => m.time ?? m.actual_time ?? m.predicted_time ?? null

/** New start time (unix seconds) for every match key. */
export function replayTimes(matches: MatchLike[], startsAt: number): Map<string, number> {
  const sorted = [...matches].sort((a, b) => {
    const ta = orig(a), tb = orig(b)
    if (ta !== null && tb !== null && ta !== tb) return ta - tb
    return ((LEVEL[a.comp_level ?? ''] ?? 9) - (LEVEL[b.comp_level ?? ''] ?? 9))
      || ((a.set_number ?? 0) - (b.set_number ?? 0)) || ((a.match_number ?? 0) - (b.match_number ?? 0))
  })
  const out = new Map<string, number>()
  let prevOrig: number | null = null
  let prevNew = startsAt
  sorted.forEach((m, i) => {
    const o = orig(m)
    let t = startsAt
    if (i > 0) {
      const gap = o !== null && prevOrig !== null ? Math.max(0, o - prevOrig) : FALLBACK_GAP
      t = prevNew + Math.min(gap, MAX_GAP)
    }
    out.set(m.key, t)
    prevNew = t
    if (o !== null) prevOrig = o
  })
  return out
}

/** The matches as they would look at `now` if the event had started at `startsAt`. */
export function applyReplay<T extends MatchLike>(matches: T[], startsAt: number, now: number): T[] {
  const times = replayTimes(matches, startsAt)
  return matches.map((m) => {
    const t = times.get(m.key) ?? startsAt
    if (t <= now) return { ...m, time: t, predicted_time: t, actual_time: t, post_result_time: t + 5 * 60 }
    return {
      ...m, time: t, predicted_time: t, actual_time: null, post_result_time: null, winning_alliance: '', score_breakdown: null,
      ...(m.alliances ? { alliances: { red: { ...m.alliances.red, score: -1 }, blue: { ...m.alliances.blue, score: -1 } } } : null),
    }
  })
}

/** YYYY-MM-DD of a moment in a time zone (the replay's "today"). */
export function dateIn(ms: number, tz: string): string {
  try { return new Date(ms).toLocaleDateString('en-CA', { timeZone: tz }) } catch { return new Date(ms).toLocaleDateString('en-CA') }
}
