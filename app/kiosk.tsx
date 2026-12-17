import { PasswordReveal, REVEAL_PAD } from '../components/ui/PasswordReveal'
// /kiosk: a shared device signing one meeting's students in and out
// (migration 160; lib/kiosk.ts has the model).
//
// The device has no Supabase session here. Everything goes through the kiosk
// token: kiosk_info (which meeting, whether the window is open), kiosk_search
// (2+ letters: that team's students as "First L.", at most 8) and kiosk_sign
// (one large Sign in / Sign out button, with the student's PIN when the team
// requires one). Leaving needs the starter's password (kiosk-exit), which signs
// the starter back in. KioskLock (app/_layout.tsx) keeps the device here.
//
// An open kiosk (migration 205) has no meeting: "Open hours" at its location,
// PIN always asked; outside the team's open window it says Closed and only
// signs people out. Any adult of the team exits or renews its 30-day key with
// their own email and password.
import { PageTitleHead } from '../components/ui/PageTitleHead'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Platform, Pressable, ScrollView, Text, TextInput as RNTextInput, View } from 'react-native'
import { useSsrSafeWindowDimensions } from '../lib/useHydrated'
import { router } from 'expo-router'
import { MONO_LABEL, SANS } from '../lib/fonts'
import { theme } from '../lib/theme'
import {
  clearKioskToken, exitKiosk, fmtTime, kioskInfo, kioskSearch, kioskSign, loadKioskToken,
  type KioskInfo, type KioskPerson, type KioskState,
} from '../lib/kiosk'
import type { KioskLocation } from '../lib/kiosk'
import { TextInput } from '../components/ui/TextInput'
import { Spinner } from '../components/ui/Spinner'
import { StatusLED } from '../components/ui/StatusLED'
import { ModalSheet, ModalBody, ModalError } from '../components/ui/ModalSheet'
import { ModalBtn } from '../components/ui/ModalBtn'
import { Captcha, CaptchaNotice, CAPTCHA_ENABLED, CAPTCHA_FAILED_MESSAGE, awaitCaptcha, type CaptchaHandle } from '../components/ui/Captcha'
import { cv } from '../lib/cv'
import { formatDurationMinutes } from '../supabase/functions/_shared/duration'

const IS_WEB = Platform.OS === 'web'

const BG         = theme.colors.bg
const PANEL      = theme.colors.surface
const BORDER     = theme.colors.border
const BORDER_STR = theme.colors.borderHighlight
const FG         = theme.colors.textHi
const MUTED      = theme.colors.textMid
const LOW        = theme.colors.textLow
const LIVE       = theme.colors.info
const OK         = theme.colors.ok
const DANGER     = theme.colors.danger

const IDLE_MS = 30_000        // a chosen name goes back to search after this
const DONE_MS = 2_500         // how long the confirmation stays up
const INFO_POLL_MS = 60_000   // re-check the window (expiry, a stop elsewhere)

type Mode =
  | { kind: 'search' }
  | { kind: 'confirm'; person: KioskPerson }
  // After the PIN, the student picks where they are (206). The PIN is kept for the second request.
  | { kind: 'location'; person: KioskPerson; locations: KioskLocation[] }
  | { kind: 'done'; text: string; sub: string }

const RENEW_WARN_DAYS = 5     // an open kiosk warns this long before its key runs out

const OPEN_ENDED_TEXT: Partial<Record<KioskState, { title: string; body: string }>> = {
  ended:   { title: 'This kiosk has ended', body: 'An adult stopped it, or Hours was turned off.' },
  expired: { title: 'This kiosk\u2019s key ran out', body: 'Open kiosk keys last 30 days unless an adult renews them. An adult can start a new one from Hours.' },
}

const ENDED_TEXT: Record<Exclude<KioskState, 'active' | 'not_yet' | 'closed'>, { title: string; body: string }> = {
  ended:         { title: 'This kiosk has ended', body: 'It was stopped, or someone signed out of kiosk mode on another tab.' },
  expired:       { title: 'This kiosk has closed', body: 'Kiosk sign-in closes 2 hours after the meeting ends.' },
  meeting_ended: { title: 'This meeting has ended', body: 'Everyone still signed in was signed out when the meeting ended.' },
  team_inactive: { title: 'This kiosk is closed', body: 'The team is read-only right now.' },
  invalid:       { title: 'This kiosk is not available', body: 'Its meeting may have been deleted.' },
}

function fmtMinutes(min: number | undefined): string {
  if (min === undefined || min < 1) return ''
  return formatDurationMinutes(min)
}

function Chip({ label, onPress, testID }: { label: string; onPress: () => void; testID?: string }) {
  return (
    <Pressable
      onPress={onPress}
      testID={testID}
      accessibilityRole="button"
      style={({ pressed }) => ({
        minHeight: 40, justifyContent: 'center', paddingHorizontal: 14,
        borderWidth: 1, borderColor: cv('var(--border-str)', BORDER_STR) as any, borderRadius: theme.radius.control,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--fg)', FG) as any }}>
        {label}
      </Text>
    </Pressable>
  )
}

export default function Kiosk() {
  const { width } = useSsrSafeWindowDimensions()
  const pad = width <= 390 ? 16 : width < 768 ? 20 : 32
  const big = width >= 768
  // Header (owner, 2026-12-16): room above the label and below the title, the
  // top safe-area inset on the web (the Home Screen app draws under the status
  // bar, viewport-fit=cover), and a title sized for a device across the room.
  const headPad = width < 768 ? 16 : 24
  const titleSize = width < 768 ? 22 : width < 1200 ? 26 : 28

  const [token, setToken] = useState<string | null | undefined>(undefined)
  const [info, setInfo] = useState<KioskInfo | null>(null)
  const [mode, setMode] = useState<Mode>({ kind: 'search' })
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<KioskPerson[]>([])
  const [searching, setSearching] = useState(false)
  const [offline, setOffline] = useState(false)
  // More than 60 searches a minute on this kiosk (migration 161): the epoch ms
  // when searching may resume, and a tick that re-runs the search then.
  const [slowUntil, setSlowUntil] = useState<number | null>(null)
  const [retryTick, setRetryTick] = useState(0)
  const [pin, setPin] = useState('')
  const [signing, setSigning] = useState(false)
  const [error, setError] = useState('')

  const [exitOpen, setExitOpen] = useState(false)
  // Open kiosks: the same form renews the key instead of exiting.
  const [exitAction, setExitAction] = useState<'exit' | 'renew'>('exit')
  const [email, setEmail] = useState('')
  const [renewedNote, setRenewedNote] = useState('')
  const [password, setPassword] = useState('')
  const [captchaToken, setCaptchaToken] = useState<string | null>(null)
  const captchaRef = useRef<CaptchaHandle>(null)
  const [verifying, setVerifying] = useState(false)
  const [exiting, setExiting] = useState(false)
  const [exitError, setExitError] = useState('')

  const searchSeq = useRef(0)
  const searchRef = useRef<React.ComponentRef<typeof RNTextInput>>(null)

  // ── Token and window ─────────────────────────────────────────────────────
  useEffect(() => { loadKioskToken().then(setToken) }, [])

  const refreshInfo = useCallback(async () => {
    if (!token) return
    const i = await kioskInfo(token)
    if (i) { setInfo(i); setOffline(false) } else setOffline(true)
  }, [token])

  useEffect(() => {
    if (!token) return
    refreshInfo()
    const id = setInterval(refreshInfo, INFO_POLL_MS)
    return () => clearInterval(id)
  }, [token, refreshInfo])

  // Waiting for the window: check again at the opening time.
  useEffect(() => {
    if (info?.state !== 'not_yet' || !info.opens_at) return
    const ms = Math.max(1_000, Math.min(Date.parse(info.opens_at) - Date.now() + 1_000, INFO_POLL_MS))
    const id = setTimeout(refreshInfo, ms)
    return () => clearTimeout(id)
  }, [info, refreshInfo])

  function noLongerActive(state: KioskState) {
    setInfo((prev) => ({ ...(prev ?? {}), state }))
    setMode({ kind: 'search' })
  }

  const isOpen = info?.mode === 'open'
  // Outside an open kiosk's window people can still find themselves to sign out.
  const canSearch = info?.state === 'active' || (isOpen && info?.state === 'closed')

  // ── Search ───────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!token || !canSearch) return
    const q = query.trim()
    const seq = ++searchSeq.current
    if (q.length < 2) { setResults([]); setSearching(false); return }
    setSearching(true)
    const t = setTimeout(async () => {
      const r = await kioskSearch(token, q)
      if (seq !== searchSeq.current) return
      setSearching(false)
      if (!r) { setOffline(true); return }
      setOffline(false)
      if ('slowDown' in r) { setSlowUntil(Date.now() + r.slowDown * 1000); return }
      setSlowUntil(null)
      if ('state' in r) { noLongerActive(r.state); return }
      setResults(r.results)
    }, 250)
    return () => clearTimeout(t)
  }, [query, token, canSearch, retryTick])

  // Slowed down: try the same search again once the wait is over.
  useEffect(() => {
    if (slowUntil === null) return
    const id = setTimeout(() => setRetryTick((n) => n + 1), Math.max(500, slowUntil - Date.now()))
    return () => clearTimeout(id)
  }, [slowUntil])

  function backToSearch() {
    setMode({ kind: 'search' })
    setQuery('')
    setResults([])
    setPin('')
    setError('')
    setTimeout(() => searchRef.current?.focus(), 50)
  }

  // A chosen name left alone goes back to search, so the next person never
  // finds someone else's name waiting.
  useEffect(() => {
    if (mode.kind !== 'confirm') return
    const id = setTimeout(backToSearch, IDLE_MS)
    return () => clearTimeout(id)
  }, [mode, pin])

  useEffect(() => {
    if (mode.kind !== 'done') return
    const id = setTimeout(backToSearch, DONE_MS)
    return () => clearTimeout(id)
  }, [mode])

  // ── Sign in / out ────────────────────────────────────────────────────────
  async function sign(location: string | null = null) {
    if ((mode.kind !== 'confirm' && mode.kind !== 'location') || !token) return
    const person = mode.person
    const requirePin = !!info?.require_pin
    if (requirePin && !/^\d{4}$/.test(pin)) { setError('Enter your 4-digit attendance PIN.'); return }
    setSigning(true)
    setError('')
    const r = await kioskSign(token, person.user_id, person.signed_in ? 'out' : 'in', requirePin ? pin : null, location)
    setSigning(false)
    if (!r) { setError('Could not reach the server. Check the connection and try again.'); return }
    if (r.ok) {
      const first = r.first_name || person.label
      setMode(r.action === 'signed_in'
        ? { kind: 'done', text: 'Signed in', sub: `Welcome, ${first}.` }
        : { kind: 'done', text: 'Signed out', sub: [`See you next time, ${first}.`, fmtMinutes(r.minutes)].filter(Boolean).join(' ') })
      return
    }
    if (r.state) {
      if (r.state === 'closed') {
        setInfo((prev) => ({ ...(prev ?? {}), state: 'closed' }))
        setError('Signing in is closed right now. Come back during open hours.')
        return
      }
      noLongerActive(r.state); return
    }
    // The PIN was right; now the student picks a location (206). Keep the PIN.
    if ((r.error === 'location_required' || r.error === 'bad_location') && (r.locations?.length ?? 0) > 0) {
      setMode({ kind: 'location', person, locations: r.locations ?? [] })
      if (r.error === 'bad_location') setError('That location is no longer in use. Pick another.')
      return
    }
    setPin('')
    switch (r.error) {
      case 'already_in':
      case 'not_in':
        // Someone signed this person in or out elsewhere: show the right button.
        setMode({ kind: 'confirm', person: { ...person, signed_in: !!r.signed_in } })
        setError(r.signed_in ? 'Already signed in. Tap Sign Out to leave.' : 'Already signed out. Tap Sign In to start.')
        return
      case 'pin_wrong':
        setError(`Wrong PIN. ${r.attempts_left} ${r.attempts_left === 1 ? 'try' : 'tries'} left.`)
        return
      case 'pin_locked':
        setError(`Too many wrong PINs. Try again after ${fmtTime(r.locked_until)}, or ask a mentor.`)
        return
      case 'pin_not_set':
        // A14: a kiosk a student started always asks for PINs, whatever the
        // team setting, so say "this kiosk", and name the exact place to set one.
        setError(isOpen
          ? 'This kiosk asks for an attendance PIN, and you have not set one yet. On your own phone, open Settings > Hours & Attendance and set a 4-digit PIN, then try again.'
          : 'This kiosk asks for an attendance PIN, and you have not set one yet. On your own phone, open Settings > Hours & Attendance and set a 4-digit PIN, then try again. You can also sign in with the meeting code.')
        return
      case 'in_meeting':
        setError('You are signed in to a meeting right now. Sign out of it first.')
        return
      case 'in_open_hours':
        setError('You are signed in at an open kiosk. Sign out there first.')
        return
      case 'auto_closed':
        setMode({ kind: 'confirm', person: { ...person, signed_in: false } })
        setError('You were already signed out automatically (the day\u2019s cutoff or the longest session passed). An adult will check your time.')
        return
      case 'slow_down':
        setError('Lots of sign-ins on this kiosk right now. Wait a few seconds and try again.')
        return
      case 'not_member':
        setError('This name is not on the team any more.')
        return
      default:
        setError('Something went wrong. Try again.')
    }
  }

  // ── Leaving ──────────────────────────────────────────────────────────────
  async function finishEnded() {
    await clearKioskToken()
    router.replace('/(auth)/login')
  }

  function openExit(action: 'exit' | 'renew') {
    setExitAction(action); setExitError(''); setPassword(''); setEmail(''); setExitOpen(true)
  }

  async function submitExit() {
    if (!token) return
    if (isOpen && !email.trim()) { setExitError('Enter your email.'); return }
    if (!password) { setExitError('Enter the password.'); return }
    setExiting(true)
    setExitError('')
    // Turnstile starts when the form opens; a submit before its token arrives
    // waits for it (VERIFYING... on the button). The captcha is still required.
    const ctoken = await awaitCaptcha(captchaRef, setVerifying)
    if (CAPTCHA_ENABLED && !ctoken) { setExiting(false); setExitError(CAPTCHA_FAILED_MESSAGE); return }
    const r = await exitKiosk(token, password, ctoken, isOpen ? { email: email.trim(), action: exitAction } : {})
    setExiting(false)
    if (r.ok && r.renewedUntil) {
      setExitOpen(false); setPassword(''); setEmail('')
      setRenewedNote(`Renewed. This kiosk now runs until ${new Date(r.renewedUntil).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}.`)
      refreshInfo()
      return
    }
    if (r.ok) {
      setExitOpen(false)
      router.replace('/')
      return
    }
    captchaRef.current?.reset()
    setPassword('')
    setExitError(r.error)
  }

  // ── Render ───────────────────────────────────────────────────────────────
  const state = info?.state
  const endedCopy = state && state !== 'active' && state !== 'not_yet' && state !== 'closed'
    ? (isOpen ? OPEN_ENDED_TEXT[state] : undefined) ?? ENDED_TEXT[state] : null
  const keyDaysLeft = isOpen && info?.expires_at ? Math.ceil((Date.parse(info.expires_at) - Date.now()) / 86_400_000) : null

  let body: React.ReactNode
  if (token === undefined || (token && !info && !offline)) {
    body = <View style={{ paddingTop: 64, alignItems: 'center' }}><Spinner size="large" /></View>
  } else if (!token || endedCopy) {
    const copy = endedCopy ?? ENDED_TEXT.invalid
    body = (
      <View style={{ gap: 16, paddingTop: 32 }}>
        <Text style={{ fontFamily: SANS, fontSize: big ? 28 : 22, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>{copy.title}</Text>
        <Text style={{ fontFamily: SANS, fontSize: 15, lineHeight: 22, color: cv('var(--muted)', MUTED) as any }}>{copy.body}</Text>
        <View style={{ flexDirection: 'row' }}>
          <Chip label="DONE" onPress={finishEnded} testID="kiosk-done" />
        </View>
      </View>
    )
  } else if (state === 'not_yet') {
    body = (
      <View style={{ gap: 12, paddingTop: 32 }}>
        <Text style={{ fontFamily: SANS, fontSize: big ? 28 : 22, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>
          Sign-in opens at {fmtTime(info?.opens_at)}
        </Text>
        <Text style={{ fontFamily: SANS, fontSize: 15, lineHeight: 22, color: cv('var(--muted)', MUTED) as any }}>
          The kiosk opens 30 minutes before the meeting starts. Leave this screen on; it opens by itself.
        </Text>
      </View>
    )
  } else if (mode.kind === 'done') {
    body = (
      <View style={{ alignItems: 'center', paddingTop: big ? 72 : 48, gap: 12 }} testID="kiosk-confirmation">
        <Text style={{ fontFamily: SANS, fontSize: big ? 44 : 34, fontWeight: '700', color: cv('var(--ok)', OK) as any }}>{mode.text}</Text>
        <Text style={{ fontFamily: SANS, fontSize: big ? 20 : 17, color: cv('var(--fg)', FG) as any, textAlign: 'center' }}>{mode.sub}</Text>
      </View>
    )
  } else if (mode.kind === 'location') {
    const p = mode.person
    body = (
      <View style={{ gap: 20, paddingTop: 24 }} testID="kiosk-location-pick">
        <Text style={{ fontFamily: SANS, fontSize: big ? 36 : 28, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>{p.label}</Text>
        <Text style={{ fontFamily: SANS, fontSize: big ? 22 : 18, color: cv('var(--fg)', FG) as any }}>Where are you working?</Text>
        {!!error && (
          <Text style={{ fontFamily: SANS, fontSize: 15, lineHeight: 21, color: cv('var(--danger)', DANGER) as any }}>{error}</Text>
        )}
        <View style={{ gap: 12 }}>
          {mode.locations.map((l) => (
            <Pressable
              key={l.id}
              onPress={() => void sign(l.id)}
              disabled={signing}
              testID={`kiosk-location-${l.id}`}
              accessibilityRole="button"
              style={({ pressed }) => ({
                minHeight: big ? 80 : 68, justifyContent: 'center', paddingHorizontal: 20,
                borderWidth: 2, borderRadius: theme.radius.control,
                borderColor: cv('var(--border-str)', BORDER_STR) as any,
                backgroundColor: cv('var(--panel-raised)', theme.colors.surfaceAlt) as any,
                opacity: pressed || signing ? 0.7 : 1,
              })}
            >
              <Text numberOfLines={2} style={{ fontFamily: SANS, fontSize: big ? 26 : 22, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>{l.name}</Text>
            </Pressable>
          ))}
        </View>
        <View style={{ flexDirection: 'row' }}>
          <Chip label="NOT ME" onPress={backToSearch} testID="kiosk-cancel" />
        </View>
      </View>
    )
  } else if (mode.kind === 'confirm') {
    const p = mode.person
    body = (
      <View style={{ gap: 20, paddingTop: 24 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          {p.signed_in && <StatusLED on color={cv('var(--live)', LIVE)} offColor={MUTED} size={10} pulse />}
          <Text style={{ fontFamily: SANS, fontSize: big ? 36 : 28, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>{p.label}</Text>
        </View>
        {!!info?.require_pin && (
          <View style={{ gap: 8 }}>
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>ATTENDANCE PIN</Text>
            <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 18, color: cv('var(--muted)', MUTED) as any }}>
              {'No PIN yet? Set one on your own phone in Settings > Hours & Attendance.'}
            </Text>
            <TextInput
              value={pin}
              onChangeText={(t) => { setPin(t.replace(/\D/g, '').slice(0, 4)); setError('') }}
              keyboardType="number-pad"
              secureTextEntry
              maxLength={4}
              autoFocus
              placeholder="••••"
              onSubmitEditing={() => void sign()}
              testID="kiosk-pin"
              style={{ fontSize: 28, letterSpacing: 12, textAlign: 'center', maxWidth: 220 }}
              // Deliberately large: keep it out of the 16px touch-screen field rule.
              {...({ dataSet: { bigInput: true } } as object)}
            />
          </View>
        )}
        {!!error && (
          <Text style={{ fontFamily: SANS, fontSize: 15, lineHeight: 21, color: cv('var(--danger)', DANGER) as any }}>{error}</Text>
        )}
        {state === 'closed' && !p.signed_in ? (
          <Text testID="kiosk-closed-note" style={{ fontFamily: SANS, fontSize: 17, lineHeight: 24, color: cv('var(--muted)', MUTED) as any }}>
            Signing in is closed right now. Come back during open hours.
          </Text>
        ) : (
        <Pressable
          onPress={() => void sign()}
          disabled={signing}
          testID="kiosk-sign-button"
          accessibilityRole="button"
          style={({ pressed }) => ({
            minHeight: big ? 104 : 88, alignItems: 'center', justifyContent: 'center',
            borderWidth: 2, borderRadius: theme.radius.control,
            borderColor: cv('var(--border-str)', BORDER_STR) as any,
            backgroundColor: cv('var(--panel-raised)', theme.colors.surfaceAlt) as any,
            opacity: pressed || signing ? 0.7 : 1,
          })}
        >
          <Text style={{ fontFamily: MONO_LABEL, fontSize: big ? 30 : 26, fontWeight: '700', letterSpacing: 3, color: cv('var(--fg)', FG) as any }}>
            {signing ? '…' : p.signed_in ? 'SIGN OUT' : 'SIGN IN'}
          </Text>
        </Pressable>
        )}
        <View style={{ flexDirection: 'row' }}>
          <Chip label="NOT ME" onPress={backToSearch} testID="kiosk-cancel" />
        </View>
      </View>
    )
  } else {
    const q = query.trim()
    body = (
      <View style={{ gap: 16, paddingTop: 24 }}>
        {state === 'closed' && (
          <View testID="kiosk-closed" style={{ gap: 6 }}>
            <Text style={{ fontFamily: SANS, fontSize: big ? 28 : 22, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>Closed</Text>
            <Text style={{ fontFamily: SANS, fontSize: 15, lineHeight: 22, color: cv('var(--muted)', MUTED) as any }}>
              Signing in is closed outside the team&rsquo;s open hours. If you are still signed in, find your name to sign out.
            </Text>
          </View>
        )}
        <TextInput
          ref={searchRef}
          value={query}
          onChangeText={setQuery}
          autoFocus
          autoCorrect={false}
          autoCapitalize="words"
          autoComplete="off"
          placeholder="Type your name"
          testID="kiosk-search"
          style={{ fontSize: big ? 26 : 22, minHeight: big ? 68 : 60, paddingHorizontal: 16 }}
        />
        {q.length < 2 ? (
          <Text style={{ fontFamily: SANS, fontSize: 15, color: cv('var(--muted)', MUTED) as any }}>
            Type at least 2 letters of your first or last name.
          </Text>
        ) : searching && results.length === 0 ? (
          <Spinner />
        ) : results.length === 0 ? (
          <Text style={{ fontFamily: SANS, fontSize: 15, color: cv('var(--muted)', MUTED) as any }}>
            No one on the team matches "{q}".
          </Text>
        ) : (
          <View style={{ gap: 10 }}>
            {results.map((p) => (
              <Pressable
                key={p.user_id}
                onPress={() => { setError(''); setPin(''); setMode({ kind: 'confirm', person: p }) }}
                accessibilityRole="button"
                style={({ pressed }) => ({
                  flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
                  minHeight: big ? 72 : 64, paddingHorizontal: 18,
                  borderWidth: 1, borderRadius: theme.radius.control,
                  borderColor: cv('var(--border)', BORDER) as any,
                  backgroundColor: cv('var(--panel)', PANEL) as any,
                  opacity: pressed ? 0.7 : 1,
                })}
              >
                <Text style={{ fontFamily: SANS, fontSize: big ? 24 : 20, fontWeight: '500', color: cv('var(--fg)', FG) as any }}>{p.label}</Text>
                {p.signed_in && (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <StatusLED on color={cv('var(--live)', LIVE)} offColor={MUTED} size={8} pulse />
                    <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--live)', LIVE) as any }}>SIGNED IN</Text>
                  </View>
                )}
              </Pressable>
            ))}
          </View>
        )}
      </View>
    )
  }

  return (
    <View style={{ flex: 1, backgroundColor: cv('var(--bg)', BG) as any }}>
      <PageTitleHead title="Sign-in kiosk · AUTON" />
      <View testID="kiosk-header" style={{
        minHeight: 64, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12,
        paddingHorizontal: pad, paddingBottom: headPad,
        paddingTop: (IS_WEB ? `calc(${headPad}px + env(safe-area-inset-top, 0px))` : headPad) as any,
        borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
      }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, lineHeight: 16, color: cv('var(--muted)', MUTED) as any }}>AUTON · SIGN-IN KIOSK</Text>
          {!!info?.meeting_title && (
            <Text numberOfLines={1} style={{ fontFamily: SANS, fontSize: titleSize, lineHeight: Math.round(titleSize * 1.25), fontWeight: '600', color: cv('var(--fg)', FG) as any, marginTop: 6 }}>
              {info.meeting_title}
            </Text>
          )}
          {!!info?.location_name && (
            <Text testID="kiosk-location" numberOfLines={1} style={{ fontFamily: SANS, fontSize: width < 768 ? 15 : 17, color: cv('var(--muted)', MUTED) as any, marginTop: 4 }}>
              {info.location_name}
            </Text>
          )}
        </View>
        {!!token && !endedCopy && (
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {isOpen && <Chip label="RENEW" onPress={() => openExit('renew')} testID="kiosk-renew" />}
            <Chip label="EXIT" onPress={() => openExit('exit')} testID="kiosk-exit" />
          </View>
        )}
      </View>

      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: pad, paddingBottom: 48 }}>
        <View style={{ width: '100%', maxWidth: 640, alignSelf: 'center' }}>
          {slowUntil !== null && mode.kind === 'search' && (
            <Text testID="kiosk-slow-down" style={{ fontFamily: SANS, fontSize: 15, color: cv('var(--warn)', theme.colors.warn) as any, paddingTop: 16 }}>
              Lots of searching on this kiosk right now. Wait a few seconds; it will search again by itself.
            </Text>
          )}
          {!endedCopy && keyDaysLeft !== null && keyDaysLeft <= RENEW_WARN_DAYS && (
            <Text testID="kiosk-key-warning" style={{ fontFamily: SANS, fontSize: 15, lineHeight: 21, color: cv('var(--warn)', theme.colors.warn) as any, paddingTop: 16 }}>
              {`This kiosk stops working in ${keyDaysLeft <= 1 ? 'less than a day' : `${keyDaysLeft} days`}. An adult on the team can tap RENEW and sign in to keep it running.`}
            </Text>
          )}
          {!!renewedNote && (
            <Text style={{ fontFamily: SANS, fontSize: 15, color: cv('var(--ok)', OK) as any, paddingTop: 16 }}>{renewedNote}</Text>
          )}
          {offline && (
            <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--warn)', theme.colors.warn) as any, paddingTop: 16 }}>
              Can't reach the server. Check the Wi-Fi; this screen keeps trying.
            </Text>
          )}
          {body}
        </View>
      </ScrollView>

      <ModalSheet
        visible={exitOpen}
        onClose={() => setExitOpen(false)}
        busy={exiting}
        title={exitAction === 'renew' ? 'Renew Kiosk' : 'Exit Kiosk'}
        footer={(
          <>
            <ModalBtn label="CANCEL" variant="secondary" onPress={() => setExitOpen(false)} disabled={exiting} />
            <ModalBtn label={verifying ? 'VERIFYING…' : exiting ? 'CHECKING…' : exitAction === 'renew' ? 'RENEW FOR 30 DAYS' : 'EXIT KIOSK'} variant="neutral" onPress={submitExit} disabled={exiting} loading={exiting && !verifying} />
          </>
        )}
      >
        <ModalBody>{!isOpen
          ? 'Enter the password of the person who started this kiosk. They will be signed in on this device again.'
          : exitAction === 'renew'
            ? 'An adult on the team (the team admin or a mentor) signs in to keep this kiosk running for 30 more days. Nobody stays signed in on this device.'
            : 'Any adult on the team (the team admin or a mentor) can exit with their own email and password. They will be signed in on this device.'}</ModalBody>
        {isOpen && (
          <TextInput
            value={email}
            onChangeText={setEmail}
            autoComplete="email"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="you@example.com"
            testID="kiosk-exit-email"
            style={{ marginTop: 12 }}
          />
        )}
        <PasswordReveal>{(hidden) => (
        <TextInput
          value={password}
          onChangeText={setPassword}
          secureTextEntry={hidden}
          autoComplete="current-password"
          placeholder="Password"
          onSubmitEditing={submitExit}
          testID="kiosk-exit-password"
          style={{ paddingRight: REVEAL_PAD,  marginTop: 12, marginBottom: 12 }}
        />
        )}</PasswordReveal>
        <Captcha ref={captchaRef} onToken={setCaptchaToken} />
        {!!exitError && <ModalError>{exitError}</ModalError>}
        <Text style={{ fontFamily: SANS, fontSize: 12, lineHeight: 18, color: cv('var(--muted)', theme.colors.textMid) as any, marginTop: 8 }}>
          {isOpen
            ? 'Forgot it? An adult can stop this kiosk from Hours on their own phone.'
            : 'Forgot it? A mentor can stop this kiosk from the meeting page on their own phone, and it closes by itself 2 hours after the meeting ends.'}
        </Text>
        <CaptchaNotice captchaRef={captchaRef} />
      </ModalSheet>
    </View>
  )
}
