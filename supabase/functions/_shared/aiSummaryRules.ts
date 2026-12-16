// Limits for generate-ai-summary (security audit M2, 2026-11-08).
//
// event_key must be a TBA event key (for example 2026casj) or the app's
// preseason sentinel, or absent for a whole-season summary; anything else is
// refused before it can become a new cache key. The function also requires
// scouting data for that team and event before any Claude call, and makes at
// most AI_SUMMARIES_PER_TEAM_PER_DAY new summaries per team per 24 hours.
export const EVENT_KEY_RE = /^(preseason|[0-9]{4}[a-z0-9]{2,16})$/
export const AI_SUMMARIES_PER_TEAM_PER_DAY = 30

// undefined = no event (whole season); null = invalid.
export function parseEventKey(raw: unknown): string | undefined | null {
  if (raw === undefined || raw === null || raw === '') return undefined
  return typeof raw === 'string' && EVENT_KEY_RE.test(raw) ? raw : null
}

export function validSeason(season: number, now = new Date()): boolean {
  return Number.isInteger(season) && season >= 1992 && season <= now.getFullYear() + 1
}
