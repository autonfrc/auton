// CSV for the team export. Same cell rule as lib/csv.ts and team-csv (Deno
// cannot import from lib/): a cell that starts with = + - @ or a tab / CR is
// prefixed with an apostrophe so a spreadsheet never runs it as a formula,
// plain numbers excepted. Keep the three copies in step.
const PLAIN_NUMBER = /^[+-]?\d+(\.\d+)?$/
const FORMULA_LEAD = /^[=+\-@\t\r]/

export function csvCell(value: unknown): string {
  let s = value === null || value === undefined
    ? ''
    : typeof value === 'object' ? JSON.stringify(value) : String(value)
  if (FORMULA_LEAD.test(s) && !PLAIN_NUMBER.test(s)) s = "'" + s
  return `"${s.replace(/"/g, '""')}"`
}

/** Rows of objects to CSV; the header is every key that appears, in first-seen order. */
export function toCsv(rows: Record<string, unknown>[]): string {
  const columns: string[] = []
  const seen = new Set<string>()
  for (const r of rows) for (const k of Object.keys(r)) if (!seen.has(k)) { seen.add(k); columns.push(k) }
  const lines = [columns.map(csvCell).join(',')]
  for (const r of rows) lines.push(columns.map((c) => csvCell(r[c])).join(','))
  return lines.join('\r\n') + '\r\n'
}
