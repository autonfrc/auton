// check-overdue-tasks sends each notice once per task and due date (owner, 2026-11-19).
import { assert } from 'https://deno.land/std@0.224.0/assert/mod.ts'
import { alreadySent } from '../_shared/taskReminders.ts'

Deno.test('a notice for the same due date counts as sent', () => {
  assert(alreadySent({ task_id: 'x', due_date: '2026-11-21' }, '2026-11-21'))
})
Deno.test('a changed due date gets a new notice', () => {
  assert(!alreadySent({ task_id: 'x', due_date: '2026-11-21' }, '2026-11-28'))
})
Deno.test('an old notice without a due date blocks a repeat', () => {
  assert(alreadySent({ task_id: 'x' }, '2026-11-28'))
})
Deno.test('no payload is not a notice for this task', () => {
  assert(!alreadySent(null, '2026-11-28'))
})
