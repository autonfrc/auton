// check-overdue-tasks: one due-soon and one overdue notice per task and due date
// (owner, 2026-11-19).
/** True when an existing notification covers this task's current due date. A
 *  notification from before payloads carried due_date covers every date. */
export function alreadySent(payload: Record<string, unknown> | null, dueDate: string): boolean {
  if (!payload) return false
  const d = payload.due_date
  return typeof d !== 'string' || d === dueDate
}
