// "Top X%" from a Statbotics percentile (CLAUDE.md: rank percentiles always read
// "Top X%"). Never below Top 1% (owner, 2026-12-03): the very best teams rounded
// to "Top 0%".
export function topPercent(percentile: number): string {
  return `Top ${Math.max(1, Math.round((1 - percentile) * 100))}%`
}
