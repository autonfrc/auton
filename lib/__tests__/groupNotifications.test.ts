import { groupIdentical } from '../groupNotifications'

const base = { kind: 'task_due_soon', title: 'Count drill bits due in 2 days', detail: '', route: '/(app)/project/p1' }

describe('groupIdentical', () => {
  it('folds identical notifications into one row with a count', () => {
    const rows = groupIdentical([
      { ...base, id: 'a', createdAt: '2026-11-19T10:00:00Z', readAt: '2026-11-19T11:00:00Z' },
      { ...base, id: 'b', createdAt: '2026-11-19T12:00:00Z', readAt: null },
      { ...base, id: 'c', createdAt: '2026-11-18T12:00:00Z', readAt: '2026-11-19T11:00:00Z' },
    ])
    expect(rows).toHaveLength(1)
    expect(rows[0].count).toBe(3)
    expect(rows[0].id).toBe('b')
    expect(rows[0].ids.sort()).toEqual(['a', 'b', 'c'])
    expect(rows[0].readAt).toBeNull()
  })

  it('keeps different tasks and kinds apart', () => {
    const rows = groupIdentical([
      { ...base, id: 'a', createdAt: '2026-11-19T10:00:00Z', readAt: null },
      { ...base, id: 'b', route: '/(app)/project/p2', createdAt: '2026-11-19T09:00:00Z', readAt: null },
      { ...base, id: 'c', kind: 'task_overdue', createdAt: '2026-11-19T08:00:00Z', readAt: null },
    ])
    expect(rows.map((r) => r.count)).toEqual([1, 1, 1])
  })

  it('never groups meeting reminders', () => {
    const m = { kind: 'meeting_soon', title: 'Meeting Starting Soon', detail: 'Build', route: '/(app)/meeting/x', readAt: null }
    const rows = groupIdentical([
      { ...m, id: 'meeting-1', createdAt: '2026-11-20T10:00:00Z' },
      { ...m, id: 'meeting-2', createdAt: '2026-11-20T10:00:00Z' },
    ])
    expect(rows).toHaveLength(2)
  })
})
