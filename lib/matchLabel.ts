/** Returns the match number as a plain integer string from a TBA match key.
 *  e.g. "2026vabla_qm12" → "12",  "sf1m2" → "2",  "f1m1" → "1"
 */
export function matchLabel(matchKey: string): string {
  const suffix = matchKey.includes('_') ? (matchKey.split('_').pop() ?? matchKey) : matchKey
  return suffix.match(/\d+$/)?.[0] ?? suffix
}

/** A match as a title: "Match 12", "Semifinal 3", "Final 2", "Free Scout". */
export function matchTitle(matchKey: string): string {
  if (/^free_/.test(matchKey)) return 'Free Scout'
  const suffix = matchKey.includes('_') ? (matchKey.split('_').pop() ?? matchKey) : matchKey
  let m = /^qm(\d+)$/.exec(suffix); if (m) return `Match ${m[1]}`
  m = /^sf(\d+)m\d+$/.exec(suffix); if (m) return `Semifinal ${m[1]}`
  m = /^f\d+m(\d+)$/.exec(suffix); if (m) return `Final ${m[1]}`
  m = /^qf(\d+)m(\d+)$/.exec(suffix); if (m) return `Quarterfinal ${m[1]}-${m[2]}`
  return `Match ${matchLabel(matchKey)}`
}
