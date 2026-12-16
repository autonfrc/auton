import { formatDateInput, formatTimeInput, isValidDateString, isValidTimeString } from '../dateTimeInput'

describe('formatTimeInput', () => {
  test('inserts the colon as the user types', () => {
    expect(formatTimeInput('1800')).toBe('18:00')
    expect(formatTimeInput('18')).toBe('18')
  })

  test('refuses an impossible hour at the keystroke', () => {
    // 25 is not an hour: the 5 is dropped, so the field stops at "2".
    expect(formatTimeInput('2590')).toBe('2')
    expect(formatTimeInput('24')).toBe('2')
  })

  test('refuses an impossible minute at the keystroke', () => {
    // 9 and 6 are not a tens digit of minutes, so the field stops at the hour.
    expect(formatTimeInput('1890')).toBe('18')
    expect(formatTimeInput('1860')).toBe('18')
    expect(formatTimeInput('1855')).toBe('18:55')
  })

  test('accepts the largest valid time', () => {
    expect(formatTimeInput('2359')).toBe('23:59')
  })
})

describe('formatDateInput', () => {
  test('inserts separators as the user types', () => {
    expect(formatDateInput('20260115')).toBe('2026-01-15')
    expect(formatDateInput('202601')).toBe('2026-01')
  })

  test('refuses month 14 at the keystroke, the 2000/14/35 case', () => {
    // Slashes are ignored; the 4 that would make month 14 is dropped.
    expect(formatDateInput('2000/14/35')).toBe('2000-1')
  })

  test('refuses a day past the end of the month', () => {
    expect(formatDateInput('20260230')).toBe('2026-02-3')
  })

  test('keeps February 29 in a leap year and refuses it otherwise', () => {
    expect(formatDateInput('20280229')).toBe('2028-02-29')
    expect(formatDateInput('20270229')).toBe('2027-02-2')
  })

  test('refuses a year outside 1900 through 2099', () => {
    expect(formatDateInput('3026')).toBe('')
  })
})

describe('isValidDateString', () => {
  test.each([
    ['2026-01-15', true],
    ['2028-02-29', true],
    ['2026-02-29', false],
    ['2000-14-35', false],
    ['2026-00-10', false],
    ['2026-01-00', false],
    ['2026-1-5', false],
    ['2026-01', false],
    ['', false],
  ])('%s is valid: %s', (value, expected) => {
    expect(isValidDateString(value)).toBe(expected)
  })
})

describe('isValidTimeString', () => {
  test.each([
    ['18:00', true],
    ['00:00', true],
    ['23:59', true],
    ['25:90', false],
    ['24:00', false],
    ['12:60', false],
    ['1:30', false],
    ['', false],
  ])('%s is valid: %s', (value, expected) => {
    expect(isValidTimeString(value)).toBe(expected)
  })
})
