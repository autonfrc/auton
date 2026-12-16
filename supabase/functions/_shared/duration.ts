// One way to show a length of time to people (owner, 2026-12-16): tight units,
// "6h 14m", "45m", "6h", with no space between a number and its unit. Used by
// the app (Hours, Home, leaderboards, the kiosk, meeting pages, the Day Plan,
// season archives) and by team-csv's `time` column. Shared with the app (the
// EAS build allowlists this file); keep it free of Deno and React imports.

/** Whole minutes as "6h 14m" / "6h" / "45m" / "0m". Negative counts as 0. */
export function formatDurationMinutes(totalMinutes: number): string {
  const m = Number.isFinite(totalMinutes) ? Math.max(0, Math.floor(totalMinutes)) : 0
  const h = Math.floor(m / 60)
  const rest = m % 60
  if (h === 0) return `${rest}m`
  return rest === 0 ? `${h}h` : `${h}h ${rest}m`
}

/** Decimal hours as "6h 14m" (rounded down to the minute). */
export function formatDurationHours(hours: number): string {
  return formatDurationMinutes(Number.isFinite(hours) ? hours * 60 : 0)
}

/** Signed minutes for an adjustment: "+1h 30m", "−45m". */
export function formatSignedMinutes(minutes: number): string {
  return (minutes >= 0 ? '+' : '−') + formatDurationMinutes(Math.abs(minutes))
}
