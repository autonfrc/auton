// One CSV cell, safe to open in Excel / Google Sheets / Numbers.
//
// Spreadsheets evaluate a cell whose text starts with = + - @ (or a tab / CR,
// which some apps strip before deciding) as a formula — CWE-1236 "CSV
// injection". Exported cells here carry user-typed text (names, notes, scouting
// comments, meeting titles), and the file is opened by a mentor or lead, so a
// member entering `=HYPERLINK(...)` would execute in their spreadsheet.
//
// Two rules that are easy to get wrong:
//  * Wrapping a cell in quotes does NOT neutralise it — the CSV parser strips the
//    quotes before the spreadsheet decides whether it is a formula. The leading
//    apostrophe is what makes it inert text.
//  * Plain numbers ("-3", "+2.5") are exempt: they are not formulas, and
//    prefixing them would turn a real negative scouting value into text.
//
// Always quotes, matching the existing exporters (commas/newlines inside a cell
// stay in one cell). The Edge Function supabase/functions/team-csv has its own
// copy of the same rule (Deno can't import from lib/) — keep them in step.
const PLAIN_NUMBER = /^[+-]?\d+(\.\d+)?$/
const FORMULA_LEAD = /^[=+\-@\t\r]/

export function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? '' : String(value)
  if (FORMULA_LEAD.test(s) && !PLAIN_NUMBER.test(s)) s = "'" + s
  return `"${s.replace(/"/g, '""')}"`
}
