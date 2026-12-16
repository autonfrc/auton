import { dueWords, dueDateLabel } from '../dueDateLabel'

function isoInDays(n: number): string {
  const d = new Date()
  d.setHours(12, 0, 0, 0)
  d.setDate(d.getDate() + n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

describe('dueWords', () => {
  it('says today, tomorrow, in N days and overdue by N days', () => {
    expect(dueWords(isoInDays(0))).toBe('due today')
    expect(dueWords(isoInDays(1))).toBe('due tomorrow')
    expect(dueWords(isoInDays(3))).toBe('due in 3 days')
    expect(dueWords(isoInDays(-1))).toBe('overdue by 1 day')
    expect(dueWords(isoInDays(-4))).toBe('overdue by 4 days')
  })
  it('never says "in 0 days" or "in 1 days"', () => {
    for (const n of [0, 1]) expect(dueWords(isoInDays(n))).not.toMatch(/in [01] day/)
  })
})

describe('dueDateLabel', () => {
  it('uses Due tomorrow for one day out', () => {
    expect(dueDateLabel(isoInDays(1), false).text).toBe('Due tomorrow')
    expect(dueDateLabel(isoInDays(0), false).text).toBe('Due today')
  })
})
