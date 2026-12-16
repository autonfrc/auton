// eslint-disable-next-line @typescript-eslint/no-var-requires
const { pendingClaimLines } = require('../pendingClaims')

describe('pendingClaimLines (ops report safety net)', () => {
  it('lists claims pending over 12 hours by team and age, oldest first', () => {
    expect(pendingClaimLines([{ team: 7000, hours: 29.4 }, { team: 5000, hours: 13 }, { team: 6000, hours: 75 }])).toEqual([
      'claim pending over 12 h: team 6000, 3 d 3 h',
      'claim pending over 12 h: team 7000, 29 h',
      'claim pending over 12 h: team 5000, 13 h',
    ])
  })
  it('leaves out claims 12 hours old or newer, and handles no rows', () => {
    expect(pendingClaimLines([{ team: 1, hours: 12 }, { team: 2, hours: 3 }])).toEqual([])
    expect(pendingClaimLines(null)).toEqual([])
  })
  it('prints only the team number and the age', () => {
    const [line] = pendingClaimLines([{ team: 42, hours: 20, email: 'x@example.com', name: 'X' }])
    expect(line).toBe('claim pending over 12 h: team 42, 20 h')
  })
})

describe('deliveryLines (ops report)', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { deliveryLines } = require('../pendingClaims')
  it('lists bounced and delayed unconfirmed sign-ups by team or "member sign-up" and age', () => {
    expect(deliveryLines([
      { label: 'team 7000', status: 'bounced', hours: 30 },
      { label: 'member sign-up', status: 'delayed', hours: 2.5 },
      { label: 'member sign-up', status: 'delivered', hours: 1 },
    ])).toEqual([
      'sign-up code email bounced, not confirmed: team 7000, 30 h',
      'sign-up code email delayed, not confirmed: member sign-up, 2 h',
    ])
  })
  it('never prints anything but a team number or "member sign-up"', () => {
    expect(deliveryLines([{ label: 'kid@school.org', status: 'bounced', hours: 5 }])).toEqual([
      'sign-up code email bounced, not confirmed: member sign-up, 5 h',
    ])
  })
})
