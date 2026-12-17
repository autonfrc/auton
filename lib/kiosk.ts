// Kiosk sign-in (migration 160).
//
// A member with manage_schedule (or the team admin) turns a shared device into a
// sign-in kiosk for ONE meeting. Starting it signs the starter out on that
// device, so the device holds no Supabase session at all: only a 64-hex kiosk
// token, which reaches exactly three database functions (kiosk_info,
// kiosk_search, kiosk_sign), all bound to that token's team and meeting. Every
// other screen, table and function is closed to it, as it is to any signed-out
// visitor. The app also keeps a kiosk device on /kiosk (KioskLock in
// app/_layout.tsx) until the starter's password ends it (kiosk-exit).
//
// Open kiosks (migration 205): not tied to a meeting, started by an adult at a
// location, PIN always asked, key valid 30 days; any adult of the team ends or
// renews it on the device with their own email and password.
import AsyncStorage from '@react-native-async-storage/async-storage'
import { Platform } from 'react-native'
import { supabase } from './supabase'
import { deviceSignOut, revokeOnServer, storedSessionNow } from './deviceSignOut'
import { queuedFor } from './offline/queue'
import { readFnPayload } from './fnError'
import { SUPABASE_ANON_KEY, SUPABASE_URL } from './supabase'

const KEY = 'auton:kiosk'
const IS_WEB = Platform.OS === 'web'
const TOKEN_RE = /^[0-9a-f]{64}$/

export async function loadKioskToken(): Promise<string | null> {
  try {
    const v = IS_WEB
      ? (typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null)
      : await AsyncStorage.getItem(KEY)
    return v && TOKEN_RE.test(v) ? v : null
  } catch {
    return null
  }
}

async function saveKioskToken(token: string): Promise<void> {
  if (IS_WEB) localStorage.setItem(KEY, token)
  else await AsyncStorage.setItem(KEY, token)
}

export async function clearKioskToken(): Promise<void> {
  try {
    if (IS_WEB) localStorage.removeItem(KEY)
    else await AsyncStorage.removeItem(KEY)
  } catch { /* nothing stored */ }
}

const START_ERRORS: Record<string, string> = {
  forbidden: 'Starting a kiosk needs the schedule permission.',
  team_read_only: 'Your team is read-only right now.',
  meeting_ended: 'This meeting has ended.',
  too_late: 'The kiosk window for this meeting has passed. It closes 2 hours after the scheduled end.',
  too_many: 'This meeting already has 5 kiosks running. Stop one first.',
  not_signed_in: 'Sign in again first.',
  location_required: 'Pick the location this kiosk is at.',
  bad_location: 'That location is no longer in use. Pick another.',
  hours_off: 'Hours is turned off for your team.',
}
const OPEN_START_ERRORS: Record<string, string> = {
  forbidden: 'Only the team admin and mentors can start an open kiosk.',
  too_many: 'Your team already has 5 open kiosks running. Stop one first.',
}

// Starts the kiosk and signs this device out; the caller then goes to /kiosk. Owner,
// 2026-12-01: the starter is fully signed out, or the kiosk does not start. So the session
// is ended on the server first (no answer: the kiosk is stopped and nothing changes here),
// then cleared from the device, and the kiosk key is stored only once no session is left.
const NOT_SIGNED_OUT = 'Could not sign you out on this device, so the kiosk was not started. Check the connection and try again.'

type StartResult = { ok: true } | { ok: false; error: string }

export function startKiosk(meetingId: string, locationId: string | null = null): Promise<StartResult> {
  // Every sign-in on this kiosk gets this location (migration 204).
  return startWith('kiosk_start', { p_meeting: meetingId, p_location: locationId }, START_ERRORS)
}

/** An open kiosk (migration 205): adults only, at a location, not tied to a meeting. */
export function startOpenKiosk(teamNumber: number, locationId: string | null = null): Promise<StartResult> {
  return startWith('kiosk_start_open', { p_team: teamNumber, p_location: locationId }, { ...START_ERRORS, ...OPEN_START_ERRORS })
}

async function startWith(fn: 'kiosk_start' | 'kiosk_start_open', args: Record<string, unknown>,
                         errors: Record<string, string>): Promise<StartResult> {
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) return { ok: false, error: errors.not_signed_in }
  // Signing out deletes what this device keeps for the starter: never unsent entries.
  if ((await queuedFor(session.user.id)).length) return { ok: false, error: WAITING }
  try { await saveKioskToken('0'); await clearKioskToken() } catch { return { ok: false, error: NO_STORAGE } }
  const { data, error } = await supabase.rpc(fn, args)
  if (error) return { ok: false, error: 'Could not start the kiosk. Try again.' }
  const r = data as { ok: boolean; token?: string; kiosk_id?: string; error?: string }
  if (!r?.ok || !r.token || !TOKEN_RE.test(r.token)) {
    return { ok: false, error: errors[r?.error ?? ''] ?? 'Could not start the kiosk. Try again.' }
  }
  // Nothing may be waiting that the sign-out would strand (another tab may have saved one since).
  const s = storedSessionNow()
  // The access token still works for a moment after the session is ended: enough to stop it.
  const stop = () => stopKiosk(r.kiosk_id, s?.access_token ?? session.access_token)
  if ((await queuedFor(session.user.id)).length) { await stop(); return { ok: false, error: WAITING } }
  if (!s || s.user?.id !== session.user.id || !(await revokeOnServer(s, 'local'))) { await stop(); return { ok: false, error: NOT_SIGNED_OUT } }
  if (!(await deviceSignOut({ scope: 'local', revoked: true, keepWaiting: true }))) { await stop(); return { ok: false, error: NOT_SIGNED_OUT } }
  try {
    await saveKioskToken(r.token)
  } catch {
    await stop()
    return { ok: false, error: NO_STORAGE }
  }
  return { ok: true }
}

const WAITING = 'Scouting entries on this device haven’t uploaded. Upload them on the Scouting page first.'
const NO_STORAGE = 'This browser would not store the kiosk. Turn off private browsing and try again.'

/** Stops a kiosk with a token in hand (the device's own session may be gone by now). */
async function stopKiosk(kioskId: string | undefined, token: string): Promise<void> {
  if (!kioskId) return
  const limit = new AbortController()
  const timer = setTimeout(() => limit.abort(), 8000)
  await fetch(`${SUPABASE_URL}/rest/v1/rpc/kiosk_stop`, {
    method: 'POST', signal: limit.signal, headers: { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_kiosk: kioskId }),
  }).catch(() => {})
  clearTimeout(timer)
}

/** A device holding a kiosk key never keeps a session beside it. */
export async function dropSessionOnKiosk(): Promise<void> {
  if (storedSessionNow()) await deviceSignOut({ scope: 'local', keepWaiting: true })
}

export type KioskState = 'active' | 'not_yet' | 'ended' | 'expired' | 'meeting_ended' | 'team_inactive' | 'closed' | 'invalid'

export type KioskInfo = {
  state: KioskState
  meeting_title?: string
  opens_at?: string
  closes_at?: string
  require_pin?: boolean
  location_name?: string | null
  /** 'open': not tied to a meeting (205); its key runs out at expires_at. */
  mode?: 'meeting' | 'open'
  expires_at?: string | null
  /** Students pick their location after the PIN (206): the team's locations in use. */
  location_pick?: boolean
  locations?: KioskLocation[]
}

export type KioskLocation = { id: string; name: string }

export async function kioskInfo(token: string): Promise<KioskInfo | null> {
  const { data, error } = await supabase.rpc('kiosk_info', { p_token: token })
  if (error || !data) return null
  return data as KioskInfo
}

export type KioskPerson = { user_id: string; label: string; signed_in: boolean }

// null = the request failed (offline). { state } = the kiosk is no longer active.
// { slowDown } = more than 60 searches this minute on this kiosk (migration
// 161): wait that many seconds; the kiosk is still active.
export async function kioskSearch(token: string, query: string):
  Promise<{ results: KioskPerson[] } | { state: KioskState } | { slowDown: number } | null> {
  const { data, error } = await supabase.rpc('kiosk_search', { p_token: token, p_query: query })
  if (error || !data) return null
  const r = data as { ok: boolean; results?: KioskPerson[]; state?: KioskState; error?: string; retry_after?: number }
  if (!r.ok && r.error === 'slow_down') return { slowDown: Math.min(60, Math.max(1, Math.ceil(r.retry_after ?? 5))) }
  if (!r.ok) return { state: r.state ?? 'invalid' }
  return { results: r.results ?? [] }
}

export type KioskSignResult =
  | { ok: true; action: 'signed_in' | 'signed_out'; first_name: string; minutes?: number }
  | { ok: false; state?: KioskState; error?: string; attempts_left?: number; locked_until?: string; signed_in?: boolean; locations?: KioskLocation[] }

// location: the student's pick (206); the server answers location_required with
// the team's locations when the kiosk asks for one and none (or a wrong one) came.
export async function kioskSign(token: string, userId: string, action: 'in' | 'out', pin: string | null, location: string | null = null): Promise<KioskSignResult | null> {
  const { data, error } = await supabase.rpc('kiosk_sign', { p_token: token, p_user: userId, p_action: action, p_pin: pin, p_location: location })
  if (error || !data) return null
  return data as KioskSignResult
}

// Leaves kiosk mode with the starter's password (an open kiosk: any adult's
// email and password). On success that person is signed in again on this
// device (the function hands back their new session). action 'renew' (open
// kiosks) extends the key by 30 days instead and keeps the kiosk running.
export async function exitKiosk(token: string, password: string, captchaToken: string | null,
                                opts: { email?: string; action?: 'exit' | 'renew' } = {}):
  Promise<{ ok: true; renewedUntil?: string } | { ok: false; error: string }> {
  const { data, error } = await supabase.functions.invoke('kiosk-exit', {
    body: { token, password, captcha_token: captchaToken ?? undefined, email: opts.email, action: opts.action ?? 'exit' },
  })
  const payload = await readFnPayload(data, error)
  if (payload?.renewed) return { ok: true, renewedUntil: payload.expires_at as string }
  if (payload?.ended) {
    await clearKioskToken()
    const s = payload.session as { access_token: string; refresh_token: string } | null
    if (s?.access_token && s?.refresh_token) {
      await supabase.auth.setSession({ access_token: s.access_token, refresh_token: s.refresh_token })
    }
    return { ok: true }
  }
  switch (payload?.error) {
    case 'wrong_password': return { ok: false, error: opts.email !== undefined
      ? "That isn't the email and password of an adult on this team."
      : "That isn't the password of the person who started this kiosk." }
    case 'locked': return { ok: false, error: `Too many wrong passwords. Try again after ${fmtTime(payload.locked_until)}.` }
    case 'captcha': return { ok: false, error: 'Please complete the captcha.' }
    case 'rate_limited': return { ok: false, error: 'Too many attempts. Wait a minute and try again.' }
    case 'invalid': {
      // The kiosk no longer exists (its meeting was deleted): nothing to protect.
      await clearKioskToken()
      return { ok: true }
    }
    default: return { ok: false, error: 'Could not reach the server. Check the connection and try again.' }
  }
}

export function fmtTime(iso: string | null | undefined): string {
  if (!iso) return ''
  return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
}
