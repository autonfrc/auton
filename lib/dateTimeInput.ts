// Shared rules for typed date and time entry, used by every text field that
// takes a date (YYYY-MM-DD) or a time (HH:MM, 24h).
//
// The formatters only keep a digit if the value it leads to can still become
// a real date or time. Typing 25 for the hour, 14 for the month, or 35 for the
// day is refused at the keystroke, so an impossible value never reaches the
// field. The validators are the same rule applied to a complete string, for
// submit-time checks.
//
// Years run 1900 through 2099. Anything outside that is not a plausible
// meeting or deadline date.

// Whether a complete (4 + 2 + 2 digit) date string names a real calendar day.
function isRealDay(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1) return false
  // Day 0 of the next month is the last day of this one.
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return day <= daysInMonth
}

// Whether `digits` (0 to 8 digits of YYYYMMDD) can still grow into a real date.
function dateDigitsAreValid(digits: string): boolean {
  if (digits.length >= 1 && (digits[0] < '1' || digits[0] > '2')) return false
  if (digits.length >= 2 && (digits.slice(0, 2) !== '19' && digits.slice(0, 2) !== '20')) return false
  if (digits.length >= 5 && digits[4] > '1') return false
  if (digits.length >= 6 && (digits.slice(4, 6) < '01' || digits.slice(4, 6) > '12')) return false
  if (digits.length >= 7 && digits[6] > '3') return false
  if (digits.length === 8) {
    const year = Number(digits.slice(0, 4))
    const month = Number(digits.slice(4, 6))
    const day = Number(digits.slice(6, 8))
    if (year < 1900 || year > 2099) return false
    if (!isRealDay(year, month, day)) return false
  }
  return true
}

// Whether `digits` (0 to 4 digits of HHMM) can still grow into a real time.
function timeDigitsAreValid(digits: string): boolean {
  if (digits.length >= 1 && digits[0] > '2') return false
  if (digits.length >= 2 && digits.slice(0, 2) > '23') return false
  if (digits.length >= 3 && digits[2] > '5') return false
  return true
}

// Takes the typed text's digits in order, stopping at the first digit that
// would make the value impossible or run past the field's length.
function acceptDigits(text: string, maxLength: number, valid: (digits: string) => boolean): string {
  let digits = ''
  for (const ch of text) {
    if (ch < '0' || ch > '9') continue
    if (digits.length >= maxLength) break
    if (!valid(digits + ch)) break
    digits += ch
  }
  return digits
}

// Digits only, with the YYYY-MM-DD separators inserted as the user types.
export function formatDateInput(text: string): string {
  const d = acceptDigits(text, 8, dateDigitsAreValid)
  if (d.length <= 4) return d
  if (d.length <= 6) return `${d.slice(0, 4)}-${d.slice(4)}`
  return `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`
}

// Digits only, with the HH:MM colon inserted as the user types.
export function formatTimeInput(text: string): string {
  const d = acceptDigits(text, 4, timeDigitsAreValid)
  if (d.length <= 2) return d
  return `${d.slice(0, 2)}:${d.slice(2)}`
}

// True only for a complete YYYY-MM-DD that names a real day.
export function isValidDateString(value: string): boolean {
  const v = value.trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  return dateDigitsAreValid(v.replace(/-/g, ''))
}

// True only for a complete HH:MM on a 24-hour clock.
export function isValidTimeString(value: string): boolean {
  const v = value.trim()
  if (!/^\d{2}:\d{2}$/.test(v)) return false
  return timeDigitsAreValid(v.replace(':', ''))
}
