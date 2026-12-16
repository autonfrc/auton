// Open kiosk (migration 205, owner's decisions 2026-12-16; docs/plans/open-kiosk.md).
//
// An adult turns a device at a location into a kiosk that is not tied to a
// meeting. Sign-ins go to the day's hidden "Open hours" record (meetings.kind =
// 'open', never listed with meetings). Nobody is ever left signed in: the
// hourly close ends a session at the day's cutoff or after the longest session,
// whichever comes first, and flags it for an adult. By default such a session
// counts nothing until an adult fixes its times (`zero`); a team can choose to
// count it up to that point instead (`count`). Optional open window: outside
// it the kiosk says Closed and only signs people out.
//
// The database decides everything (adults only, Hours switch, the limits);
// this file is the app's wording and the small time helpers it needs.
import { useCallback, useEffect, useState } from 'react'
import { supabase } from './supabase'

export type ForgotPolicy = 'zero' | 'count'

export type OpenKioskSettings = {
  cutoff: string          // 'HH:MM', the team's time zone
  maxMinutes: number      // 60-960
  policy: ForgotPolicy
  windowDays: number[] | null   // 0 = Sunday ... 6 = Saturday
  windowFrom: string | null     // 'HH:MM'
  windowUntil: string | null    // 'HH:MM'; earlier than from = runs past midnight
}

export const OPEN_KIOSK_DEFAULTS: OpenKioskSettings = {
  cutoff: '22:00', maxMinutes: 360, policy: 'zero', windowDays: null, windowFrom: null, windowUntil: null,
}

export const MAX_MINUTES_MIN = 60
export const MAX_MINUTES_MAX = 960
export const DAY_LABELS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as const

/** 'HH:MM' (24-hour) or 'H:MM AM/PM' -> 'HH:MM', or null. */
export function parseClock(raw: string): string | null {
  const s = raw.trim().toUpperCase().replace(/\s+/g, ' ')
  const m = /^(\d{1,2})(?::(\d{2}))?\s?(AM|PM)?$/.exec(s)
  if (!m) return null
  let h = Number(m[1])
  const min = m[2] === undefined ? 0 : Number(m[2])
  if (min > 59) return null
  if (m[3]) {
    if (h < 1 || h > 12) return null
    if (m[3] === 'AM') h = h === 12 ? 0 : h
    else h = h === 12 ? 12 : h + 12
  } else if (m[2] === undefined || h > 23) {
    return null // a bare "7" is ambiguous; ask for 7:00 or 7 PM
  }
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`
}

/** 'HH:MM' -> '10:00 PM'. */
export function clockLabel(hhmm: string | null | undefined): string {
  if (!hhmm) return ''
  const [h, m] = hhmm.slice(0, 5).split(':').map(Number)
  if (Number.isNaN(h) || Number.isNaN(m)) return ''
  const ap = h < 12 ? 'AM' : 'PM'
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}:${String(m).padStart(2, '0')} ${ap}`
}

/** 360 -> '6 hours', 90 -> '1.5 hours'. */
export function maxLabel(minutes: number): string {
  const h = minutes / 60
  const n = Number.isInteger(h) ? String(h) : h.toFixed(1).replace(/\.0$/, '')
  return `${n} ${h === 1 ? 'hour' : 'hours'}`
}

/** One sentence on what happens to someone who forgets to sign out. */
export function forgotSentence(s: OpenKioskSettings): string {
  const when = `at ${clockLabel(s.cutoff)} or after ${maxLabel(s.maxMinutes)}, whichever comes first`
  return s.policy === 'count'
    ? `Anyone who forgets to sign out is signed out ${when}, and that time counts. An adult can still fix it.`
    : `Anyone who forgets to sign out is signed out ${when}. That session counts no time until an adult fixes it.`
}

/** 'Mon-Fri, 3:00 PM to 9:00 PM' or 'Any time'. */
export function windowSentence(s: OpenKioskSettings): string {
  if (!s.windowDays || !s.windowFrom || !s.windowUntil) return 'Any time'
  const days = [...s.windowDays].sort((a, b) => a - b)
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  let dayText: string
  if (days.length === 7) dayText = 'Every day'
  else if (days.length > 2 && days.every((d, i) => i === 0 || d === days[i - 1] + 1)) dayText = `${names[days[0]]}-${names[days[days.length - 1]]}`
  else dayText = days.map((d) => names[d]).join(', ')
  return `${dayText}, ${clockLabel(s.windowFrom)} to ${clockLabel(s.windowUntil)}`
}

function hhmm(t: string | null): string | null {
  return t ? t.slice(0, 5) : null
}

type SettingsRow = {
  cutoff_local: string; max_minutes: number; forgot_policy: ForgotPolicy
  window_days: number[] | null; window_from: string | null; window_until: string | null
}

/** The team's settings, defaults when none are saved (RLS: adults read). */
export function useOpenKioskSettings(teamNumber: number | null | undefined) {
  const [settings, setSettings] = useState<OpenKioskSettings>(OPEN_KIOSK_DEFAULTS)
  const [loaded, setLoaded] = useState(false)
  const reload = useCallback(async () => {
    if (!teamNumber) { setLoaded(true); return }
    const { data, error } = await supabase
      .from('team_open_kiosk_settings')
      .select('cutoff_local, max_minutes, forgot_policy, window_days, window_from, window_until')
      .eq('team_number', teamNumber)
      .maybeSingle()
    if (!error) {
      const r = data as SettingsRow | null
      setSettings(r ? {
        cutoff: hhmm(r.cutoff_local) ?? OPEN_KIOSK_DEFAULTS.cutoff,
        maxMinutes: r.max_minutes,
        policy: r.forgot_policy,
        windowDays: r.window_days,
        windowFrom: hhmm(r.window_from),
        windowUntil: hhmm(r.window_until),
      } : OPEN_KIOSK_DEFAULTS)
    }
    setLoaded(true)
  }, [teamNumber])
  useEffect(() => { void reload() }, [reload])
  return { settings, loaded, reload }
}

const SAVE_ERRORS: Record<string, string> = {
  forbidden: 'Only the team admin can change these settings.',
  read_only: 'Your team is read-only right now.',
  bad_settings: `The longest session is ${MAX_MINUTES_MIN / 60} to ${MAX_MINUTES_MAX / 60} hours.`,
  bad_window: 'Pick at least one day, and a start and end time that differ.',
}

export async function saveOpenKioskSettings(teamNumber: number, s: OpenKioskSettings): Promise<string | null> {
  const windowOn = !!(s.windowDays && s.windowDays.length && s.windowFrom && s.windowUntil)
  const { data, error } = await supabase.rpc('set_open_kiosk_settings', {
    p_team: teamNumber,
    p_cutoff: s.cutoff,
    p_max_minutes: s.maxMinutes,
    p_policy: s.policy,
    p_window_days: windowOn ? s.windowDays : null,
    p_window_from: windowOn ? s.windowFrom : null,
    p_window_until: windowOn ? s.windowUntil : null,
  })
  if (error) return 'Could not save. Try again.'
  const r = data as { ok?: boolean; error?: string } | null
  if (!r?.ok) return SAVE_ERRORS[r?.error ?? ''] ?? 'Could not save. Try again.'
  return null
}

/** clock_out_source of a session the open-hours close ended (205). */
export function isOpenAutoClose(source: string | null | undefined): boolean {
  return source === 'open_cutoff' || source === 'open_max'
}

/** Short label for the review list: why an open-hours session needs a check. */
export function openAutoCloseLabel(source: string | null | undefined): string | null {
  if (source === 'open_cutoff') return 'Signed out at the day’s cutoff'
  if (source === 'open_max') return 'Signed out after the longest session'
  // A phone clock-out of open hours (205): the kiosk never saw them leave.
  if (source === 'self') return 'Signed out on their own phone'
  return null
}

/**
 * A corrected time for a review: the date of the original clock-in in this
 * device's time zone, at `clock` ('HH:MM'). A sign-out earlier than the
 * sign-in is taken as the next day (a session past midnight).
 */
export function correctedTimes(clockInIso: string, inClock: string, outClock: string):
  { clock_in_at: string; clock_out_at: string } | null {
  const base = new Date(clockInIso)
  if (Number.isNaN(base.getTime())) return null
  const at = (c: string, addDays: number) => {
    const [h, m] = c.split(':').map(Number)
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + addDays, h, m, 0, 0)
    return d
  }
  const inAt = at(inClock, 0)
  let outAt = at(outClock, 0)
  if (outAt.getTime() <= inAt.getTime()) outAt = at(outClock, 1)
  if (outAt.getTime() - inAt.getTime() > 24 * 3600_000) return null
  return { clock_in_at: inAt.toISOString(), clock_out_at: outAt.toISOString() }
}

/** 'HH:MM' of an instant in this device's time zone. */
export function localClock(iso: string): string {
  const d = new Date(iso)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
