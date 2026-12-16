import {
  accountStep, addDays, contractStep, DAY_MS, daysBetween, deleteAfterOnSend, validContractEndDate, wipeConfirmed,
  type ScheduleRow,
} from '../../supabase/functions/_shared/lifecycleRules'

const NOW = new Date('2026-11-01T15:30:00Z')
const at = (days: number) => new Date(NOW.getTime() + days * DAY_MS).toISOString()
const row = (over: Partial<ScheduleRow>): ScheduleRow => ({
  user_id: 'u', delete_after: at(30), notice_sent_at: null, reminder_sent_at: null, ...over,
})

describe('accountStep (an account on no team)', () => {
  test('the first email goes out first, whatever the date', () => {
    expect(accountStep(row({}), NOW)).toBe('notice')
    expect(accountStep(row({ delete_after: at(-5) }), NOW)).toBe('notice')
  })
  test('waits until 7 days before, then sends the reminder', () => {
    expect(accountStep(row({ notice_sent_at: at(-1), delete_after: at(29) }), NOW)).toBe('wait')
    expect(accountStep(row({ notice_sent_at: at(-23), delete_after: at(7) }), NOW)).toBe('reminder')
  })
  test('deletes only after both emails and the date', () => {
    expect(accountStep(row({ notice_sent_at: at(-23), reminder_sent_at: at(-1), delete_after: at(6) }), NOW)).toBe('wait')
    expect(accountStep(row({ notice_sent_at: at(-30), reminder_sent_at: at(-7), delete_after: at(0) }), NOW)).toBe('delete')
    expect(accountStep(row({ notice_sent_at: at(-40), reminder_sent_at: null, delete_after: at(-10) }), NOW)).toBe('reminder')
  })
})

describe('deleteAfterOnSend (late emails move the date, never earlier)', () => {
  test('on time: the date stays', () => {
    expect(deleteAfterOnSend('notice', row({ delete_after: at(30) }), NOW).toISOString()).toBe(at(30))
    expect(deleteAfterOnSend('reminder', row({ delete_after: at(7) }), NOW).toISOString()).toBe(at(7))
  })
  test('a late first email still gives 30 days, a late reminder 7', () => {
    expect(deleteAfterOnSend('notice', row({ delete_after: at(26) }), NOW).toISOString()).toBe(at(30))
    expect(deleteAfterOnSend('reminder', row({ delete_after: at(1) }), NOW).toISOString()).toBe(at(7))
  })
})

describe('date helpers', () => {
  test('daysBetween and addDays', () => {
    expect(daysBetween('2026-11-01', '2026-12-01')).toBe(30)
    expect(daysBetween('2026-12-01', '2026-11-01')).toBe(-30)
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDays('2026-03-08', 30)).toBe('2026-04-07')
  })
})

describe('contractStep', () => {
  const today = '2026-11-01'
  const none = new Set<string>()
  test('nothing more than 30 days out', () => {
    expect(contractStep('2026-12-15', today, none, null, NOW)).toBeNull()
  })
  test('reminder at 30 days, then at 7, each once', () => {
    expect(contractStep('2026-12-01', today, none, null, NOW)).toBe('reminder_30')
    expect(contractStep('2026-12-01', today, new Set(['reminder_30']), null, NOW)).toBeNull()
    expect(contractStep('2026-11-08', today, new Set(['reminder_30']), null, NOW)).toBe('reminder_7')
    expect(contractStep('2026-11-08', today, new Set(['reminder_30', 'reminder_7']), null, NOW)).toBeNull()
  })
  test('a date set less than 7 days out gets only the 7-day reminder', () => {
    expect(contractStep('2026-11-04', today, none, null, NOW)).toBe('reminder_7')
  })
  test('on the date: the export; then nothing until 30 days later', () => {
    expect(contractStep('2026-11-01', today, none, null, NOW)).toBe('export')
    expect(contractStep('2026-10-20', today, new Set(['export_ready']), at(18), NOW)).toBeNull()
  })
  test('the wipe comes 30 days after the date, never while the export is downloadable', () => {
    expect(contractStep('2026-10-02', today, new Set(['export_ready']), at(-1), NOW)).toBe('wipe')
    expect(contractStep('2026-10-02', today, new Set(['export_ready']), at(1), NOW)).toBeNull()
    expect(contractStep('2026-10-02', today, new Set(['export_ready']), null, NOW)).toBe('wipe')
  })
  test('no export recorded means no wipe, however late', () => {
    expect(contractStep('2026-01-01', today, new Set(['reminder_30', 'reminder_7']), null, NOW)).toBe('export')
  })
})

describe('validContractEndDate', () => {
  test('a real date after today, or null', () => {
    expect(validContractEndDate('2026-11-02', '2026-11-01')).toBe('2026-11-02')
    expect(validContractEndDate(null, '2026-11-01')).toBeNull()
  })
  test.each(['2026-11-01', '2026-10-01', '2026-02-30', '11/20/2026', '', 20261120, '2040-01-01'])('refuses %p', (v) => {
    expect(validContractEndDate(v, '2026-11-01')).toBe('invalid')
  })
})

describe('wipeConfirmed', () => {
  test('exactly the team number', () => {
    expect(wipeConfirmed('4456', 4456)).toBe(true)
    expect(wipeConfirmed(' 4456 ', 4456)).toBe(true)
    expect(wipeConfirmed(4456, 4456)).toBe(true)
  })
  test.each(['445', '44560', 'Team 4456', '', null, undefined, '4,456'])('refuses %p', (v) => {
    expect(wipeConfirmed(v, 4456)).toBe(false)
  })
})

describe('unconfirmed sign-ups (owner, 2026-12-07)', () => {
  const { unconfirmedSignupDue } = require('../../supabase/functions/_shared/lifecycleRules')
  const now = new Date('2026-12-07T12:00:00Z')
  it('deletes an unconfirmed account only after 30 days', () => {
    expect(unconfirmedSignupDue(null, '2026-11-06T12:00:00Z', now)).toBe(true)
    expect(unconfirmedSignupDue(null, '2026-11-08T12:00:00Z', now)).toBe(false)
  })
  it('never deletes a confirmed account', () => {
    expect(unconfirmedSignupDue('2026-10-01T00:00:00Z', '2026-09-01T00:00:00Z', now)).toBe(false)
  })
  it('ignores a bad date', () => {
    expect(unconfirmedSignupDue(null, 'not a date', now)).toBe(false)
  })
})
