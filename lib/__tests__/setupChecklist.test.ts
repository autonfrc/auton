import { setupSteps, requiredProgress } from '../setupChecklist'

const none = { mentors: 0, pendingMentors: 0, students: 0, safetyContacts: 0, backupAdmin: false, meetings: 0 }

describe('setupSteps', () => {
  it('starts with nothing done, in the approved order and titles', () => {
    const s = setupSteps(none)
    expect(s.map((x) => x.title)).toEqual(['Mentors', 'Students', 'Safety contact', 'Backup admin', 'First meeting'])
    expect(s.every((x) => x.state === 'todo')).toBe(true)
    expect(s[3].status).toBe('Needs a mentor first')
  })
  it('a mentor waiting for approval is in progress; an approved one is done', () => {
    expect(setupSteps({ ...none, pendingMentors: 1 })[0]).toMatchObject({ state: 'progress', status: '1 waiting for your approval', action: 'REVIEW IN ROSTER' })
    expect(setupSteps({ ...none, mentors: 2, pendingMentors: 1 })[0]).toMatchObject({ state: 'done', status: 'Done · 2 mentors', action: null })
  })
  it('ticks each step off from real counts', () => {
    const s = setupSteps({ mentors: 1, pendingMentors: 0, students: 12, safetyContacts: 1, backupAdmin: true, meetings: 3 })
    expect(s.every((x) => x.state === 'done' && x.action === null)).toBe(true)
    expect(s[1].status).toBe('Done · 12 students')
  })
  it('links each step to where it is done', () => {
    expect(setupSteps(none).map((x) => x.route)).toEqual(['/roster', '/roster', '/settings/safety', '/roster', '/schedule'])
  })
  it('the safety contact is optional and not counted', () => {
    const s = setupSteps(none)
    expect(s.filter((x) => x.optional).map((x) => x.key)).toEqual(['safety'])
    expect(s[2].status).toBe('Optional · not started')
    expect(requiredProgress(s)).toEqual({ done: 0, total: 4 })
    const allButSafety = setupSteps({ mentors: 1, pendingMentors: 0, students: 3, safetyContacts: 0, backupAdmin: true, meetings: 1 })
    expect(requiredProgress(allButSafety)).toEqual({ done: 4, total: 4 })
  })
})
