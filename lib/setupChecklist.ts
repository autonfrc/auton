// "Set up your team" checklist on the team admin's Home (owner, 2026-11-24).
// Pure, so it is unit-tested: five steps, each ticked off from real counts.
// The safety contact is optional (owner, 2026-12-16): the team admin always gets
// safety alerts, so it is labelled Optional and left out of the done count.

export type SetupCounts = {
  mentors: number          // approved mentors (role 'mentor')
  pendingMentors: number   // waiting for the team admin's approval
  students: number
  safetyContacts: number   // listed mentors plus outside addresses
  backupAdmin: boolean
  meetings: number
}

export type StepState = 'done' | 'progress' | 'todo'
export type SetupStep = { key: string; title: string; detail: string; state: StepState; status: string; action: string | null; route: string; optional?: boolean }

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export function setupSteps(c: SetupCounts): SetupStep[] {
  const mentor: StepState = c.mentors > 0 ? 'done' : c.pendingMentors > 0 ? 'progress' : 'todo'
  return [
    {
      key: 'mentors', title: 'Mentors', detail: 'Share the mentor code. You approve each mentor before they join.',
      state: mentor,
      status: mentor === 'done' ? `Done · ${plural(c.mentors, 'mentor', 'mentors')}` : mentor === 'progress' ? `${c.pendingMentors} waiting for your approval` : 'Not started',
      action: mentor === 'done' ? null : mentor === 'progress' ? 'REVIEW IN ROSTER' : 'SHARE MENTOR CODE',
      route: '/roster',
    },
    {
      key: 'students', title: 'Students', detail: 'Share the student code. Students join as soon as they confirm their email.',
      state: c.students > 0 ? 'done' : 'todo',
      status: c.students > 0 ? `Done · ${plural(c.students, 'student', 'students')}` : 'Not started',
      action: c.students > 0 ? null : 'SHARE STUDENT CODE',
      route: '/roster',
    },
    {
      key: 'safety', title: 'Safety contact', detail: 'A mentor or school counselor alerted with you if AUTON flags a message.',
      state: c.safetyContacts > 0 ? 'done' : 'todo', optional: true,
      status: c.safetyContacts > 0 ? `Done · ${plural(c.safetyContacts, 'contact', 'contacts')}` : 'Optional · not started',
      action: c.safetyContacts > 0 ? null : 'ADD A CONTACT',
      route: '/settings/safety',
    },
    {
      key: 'backup', title: 'Backup admin', detail: 'A mentor who takes over if you leave. Needs an approved mentor.',
      state: c.backupAdmin ? 'done' : 'todo',
      status: c.backupAdmin ? 'Done' : c.mentors > 0 ? 'Not started' : 'Needs a mentor first',
      action: c.backupAdmin ? null : 'CHOOSE IN ROSTER',
      route: '/roster',
    },
    {
      key: 'meeting', title: 'First meeting', detail: 'Students clock in with its code or at the sign-in kiosk.',
      state: c.meetings > 0 ? 'done' : 'todo',
      status: c.meetings > 0 ? 'Done' : 'Not started',
      action: c.meetings > 0 ? null : 'NEW MEETING',
      route: '/schedule',
    },
  ]
}

/** The steps that count: "N of 4 done", and the card goes when all are done. */
export function requiredProgress(steps: SetupStep[]): { done: number; total: number } {
  const req = steps.filter((s) => !s.optional)
  return { done: req.filter((s) => s.state === 'done').length, total: req.length }
}

