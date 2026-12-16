// Shared by projects.tsx, project/[id].tsx, and sub-team/[id].tsx — every
// project/task due-date render site in the app — so the overdue/due-soon
// thresholds and wording can't drift between them.
//
// Colors come back as {varName, hex} pairs, not a resolved string: this file
// has no IS_WEB/cv() of its own (each screen defines its own local cv(), per
// this app's convention — see CLAUDE.md), so callers apply their own
// cv(varName, hex).
export type DueDateLabel = {
  text: string
  varName: string
  hex: string
}

const MUTED_HEX  = '#8A9099'
const DANGER_HEX = '#CC3333'
const WARN_HEX   = '#CC8012'

// Bare YYYY-MM-DD (a Postgres `date`) parsed as local date components, never
// `new Date(string)` directly — the latter treats a bare date as UTC
// midnight and can land on the previous day west of Greenwich. Same trap
// this app's per-screen fmtShortDate/fmtPreviewDue/parseDateOnly functions
// already parse around (see projects.tsx, project/[id].tsx,
// sub-team/[id].tsx, components/ui/GanttChart.tsx).
function parseDateOnly(d: string): Date {
  const [y, m, day] = d.split('-').map(Number)
  return new Date(y || 1970, (m || 1) - 1, day || 1)
}

function fmtDate(d: string): string {
  return parseDateOnly(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

/**
 * A due date's display text and color, given whether the item it belongs to
 * is already complete.
 *
 *  - complete            -> formatted date, muted (it's done, overdue doesn't apply)
 *  - overdue, incomplete -> "Overdue by N days", danger
 *  - due today           -> "Due today", warn
 *  - due tomorrow        -> "Due tomorrow", warn
 *  - due within 7 days   -> "Due in N days", warn
 *  - due later           -> formatted date, muted
 */
export function dueDateLabel(dueDate: string, isComplete: boolean): DueDateLabel {
  if (isComplete) return { text: fmtDate(dueDate), varName: 'var(--muted)', hex: MUTED_HEX }

  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const due = parseDateOnly(dueDate)
  due.setHours(0, 0, 0, 0)
  const diffDays = Math.round((due.getTime() - today.getTime()) / 86400000)

  if (diffDays < 0) {
    const n = Math.abs(diffDays)
    return { text: `Overdue by ${n} day${n === 1 ? '' : 's'}`, varName: 'var(--danger)', hex: DANGER_HEX }
  }
  if (diffDays === 0) {
    return { text: 'Due today', varName: 'var(--warn)', hex: WARN_HEX }
  }
  if (diffDays === 1) {
    return { text: 'Due tomorrow', varName: 'var(--warn)', hex: WARN_HEX }
  }
  if (diffDays <= 7) {
    return { text: `Due in ${diffDays} days`, varName: 'var(--warn)', hex: WARN_HEX }
  }
  return { text: fmtDate(dueDate), varName: 'var(--muted)', hex: MUTED_HEX }
}

/** Days from today to a bare YYYY-MM-DD date (negative when it has passed). */
export function daysFromToday(dueDate: string): number {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const due = parseDateOnly(dueDate)
  due.setHours(0, 0, 0, 0)
  return Math.round((due.getTime() - today.getTime()) / 86400000)
}

/** Lower-case wording for a sentence: "due today", "due tomorrow", "due in 3 days",
 *  "overdue by 2 days". The notifications use it after the task's title. */
export function dueWords(dueDate: string): string {
  const d = daysFromToday(dueDate)
  if (d < 0) return `overdue by ${-d} day${d === -1 ? '' : 's'}`
  if (d === 0) return 'due today'
  if (d === 1) return 'due tomorrow'
  return `due in ${d} days`
}
