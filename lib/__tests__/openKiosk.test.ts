// lib/openKiosk.ts: the wording and time helpers of the open kiosk (migration 205).
jest.mock('../supabase', () => ({ supabase: {} }))

import {
  OPEN_KIOSK_DEFAULTS, clockLabel, correctedTimes, forgotSentence, isOpenAutoClose, localClock,
  maxLabel, openAutoCloseLabel, parseClock, windowSentence,
} from '../openKiosk'

describe('parseClock', () => {
  it.each([
    ['22:00', '22:00'], ['7:05', '07:05'], ['10 PM', '22:00'], ['10:30 pm', '22:30'],
    ['12 AM', '00:00'], ['12:15 PM', '12:15'], [' 3:00PM ', '15:00'], ['0:00', '00:00'],
  ])('%s -> %s', (raw, want) => expect(parseClock(raw)).toBe(want))

  it.each(['', '7', '24:00', '13 PM', '0 AM', '10:60', 'noon', '22:00:00'])('refuses %p', (raw) =>
    expect(parseClock(raw)).toBeNull())
})

describe('labels', () => {
  it('clockLabel', () => {
    expect(clockLabel('22:00')).toBe('10:00 PM')
    expect(clockLabel('00:05:00')).toBe('12:05 AM')
    expect(clockLabel('12:00')).toBe('12:00 PM')
    expect(clockLabel(null)).toBe('')
  })

  it('maxLabel', () => {
    expect(maxLabel(60)).toBe('1 hour')
    expect(maxLabel(360)).toBe('6 hours')
    expect(maxLabel(90)).toBe('1.5 hours')
  })

  it('forgotSentence says what a forgotten sign-out counts', () => {
    expect(forgotSentence(OPEN_KIOSK_DEFAULTS)).toBe(
      'Anyone who forgets to sign out is signed out at 10:00 PM or after 6 hours, whichever comes first. That session counts no time until an adult fixes it.')
    expect(forgotSentence({ ...OPEN_KIOSK_DEFAULTS, policy: 'count' })).toContain('and that time counts')
  })

  it('windowSentence', () => {
    expect(windowSentence(OPEN_KIOSK_DEFAULTS)).toBe('Any time')
    const w = { ...OPEN_KIOSK_DEFAULTS, windowFrom: '15:00', windowUntil: '21:00' }
    expect(windowSentence({ ...w, windowDays: [5, 1, 2, 3, 4] })).toBe('Mon-Fri, 3:00 PM to 9:00 PM')
    expect(windowSentence({ ...w, windowDays: [0, 1, 2, 3, 4, 5, 6] })).toBe('Every day, 3:00 PM to 9:00 PM')
    expect(windowSentence({ ...w, windowDays: [6, 0] })).toBe('Sun, Sat, 3:00 PM to 9:00 PM')
    expect(windowSentence({ ...w, windowDays: [1, 3, 5] })).toBe('Mon, Wed, Fri, 3:00 PM to 9:00 PM')
  })

  it('auto-close sources', () => {
    expect(isOpenAutoClose('open_cutoff')).toBe(true)
    expect(isOpenAutoClose('open_max')).toBe(true)
    expect(isOpenAutoClose('meeting_end')).toBe(false)
    expect(openAutoCloseLabel('open_cutoff')).toContain('cutoff')
    expect(openAutoCloseLabel('open_max')).toContain('longest')
    expect(openAutoCloseLabel('self')).toContain('own phone')
    expect(openAutoCloseLabel('kiosk')).toBeNull()
  })
})

describe('correctedTimes', () => {
  const clockIn = new Date(2026, 11, 16, 15, 12).toISOString()

  it('keeps the day of the sign-in', () => {
    const t = correctedTimes(clockIn, '15:00', '18:30')!
    expect(localClock(t.clock_in_at)).toBe('15:00')
    expect(localClock(t.clock_out_at)).toBe('18:30')
    expect(Date.parse(t.clock_out_at) - Date.parse(t.clock_in_at)).toBe(3.5 * 3600_000)
    expect(new Date(t.clock_in_at).getDate()).toBe(16)
  })

  it('an earlier sign-out is the next day', () => {
    const t = correctedTimes(clockIn, '22:00', '01:00')!
    expect(new Date(t.clock_out_at).getDate()).toBe(17)
    expect(Date.parse(t.clock_out_at) - Date.parse(t.clock_in_at)).toBe(3 * 3600_000)
  })

  it('the same time is the next day, and a bad date is refused', () => {
    const t = correctedTimes(clockIn, '15:00', '15:00')!
    expect(Date.parse(t.clock_out_at) - Date.parse(t.clock_in_at)).toBe(24 * 3600_000)
    expect(correctedTimes('not a date', '15:00', '16:00')).toBeNull()
  })
})
