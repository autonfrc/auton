import { BUTTON_TEXT, SANS } from '../../lib/fonts'
import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { Platform, Pressable, Text, View } from 'react-native'
import { theme } from '../../lib/theme'
import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { reportEvent } from '../../lib/errorReporting'
import { errorLabel, timingBucket } from '../../lib/captchaTelemetry'
import { cv } from '../../lib/cv'
import { CaptchaWebView } from './CaptchaWebView'
import type { CaptchaMessage } from '../../lib/captchaBridge'

// Cloudflare Turnstile widget for the auth forms (sign in, sign up, reset, the
// email-code step) and the kiosk's exit dialog. On the web it renders into the
// page; in the native app it runs in a locked-down WebView (CaptchaWebView.native.tsx,
// lockdown in lib/captchaBridge.ts; native item 2, 2026-11-26) and this component keeps
// the same tokens, timers and Retry notice. Reset and retry remount the WebView.
//
// The site key is public by design (EXPO_PUBLIC_TURNSTILE_SITE_KEY). The SECRET key
// lives in Supabase (Authentication -> Attack Protection), which is what actually
// enforces the captcha; this component only produces the token for
// options.captchaToken. If the site key is unset the widget is skipped entirely.
// Order to roll out a new key: set the env var and deploy FIRST, then turn
// protection on in the Supabase dashboard - the other order locks everyone out.
//
// Slow school laptops and networks (owner, 2026-11-24):
// - It starts as soon as the form mounts (not on idle or on the first tap), so the
//   invisible check runs while the person types and a token is usually ready.
// - A token lasts 300 s; it is renewed after 270 s, so one is always ready.
// - A form waits for the token on submit (`awaitCaptcha`), showing VERIFYING...
//   on its button. With no token after 10 s this shows "Still verifying" with a
//   RETRY that re-runs the widget (reloading Turnstile's script if it never
//   arrived) and a note that school networks may need to allow
//   challenges.cloudflare.com.
// - Timing and outcome only go to the anonymous error reports (reportEvent):
//   "token in 2-5s", "no token after 10s", "error c<Turnstile code>", "script
//   failed to load", "retry pressed". Nothing a person typed, no account.
//
// Tokens are single-use. After any failed sign-in/sign-up call reset() the widget so
// a fresh one can run.
const SITE_KEY = process.env.EXPO_PUBLIC_TURNSTILE_SITE_KEY ?? ''
export const CAPTCHA_ENABLED = SITE_KEY.length > 0

/** How long a submit waits for a token before giving up. */
export const CAPTCHA_WAIT_MS = 90_000
const SLOW_MS = 10_000
const REFRESH_MS = 270_000
export const CAPTCHA_FAILED_MESSAGE = "We couldn't verify this browser. Press Retry below the button, or check your connection."

const IS_WEB = Platform.OS === 'web'

export type CaptchaHandle = {
  reset: () => void
  execute: () => void
  /** The current token, if one is ready. */
  token: () => string | null
  /** The current token, or the next one; null after timeoutMs. */
  waitForToken: (timeoutMs: number) => Promise<string | null>
  /** For CaptchaNotice: the widget's state, its changes, and RETRY. */
  phase: () => CaptchaPhase
  onPhase: (cb: (p: CaptchaPhase) => void) => () => void
  retry: () => void
}

/**
 * The token for a submit: at once if ready, else waits (the form shows
 * VERIFYING... while `setVerifying(true)`). null when the captcha is off
 * or no token came within CAPTCHA_WAIT_MS.
 */
export async function awaitCaptcha(
  ref: React.RefObject<CaptchaHandle | null>,
  setVerifying?: (v: boolean) => void,
): Promise<string | null> {
  if (!CAPTCHA_ENABLED || !ref.current) return null
  const ready = ref.current.token()
  if (ready) return ready
  setVerifying?.(true)
  try { return await ref.current.waitForToken(CAPTCHA_WAIT_MS) }
  finally { setVerifying?.(false) }
}

let apiPromise: Promise<any> | null = null

/** Loads Turnstile's api.js once and resolves with window.turnstile when it is ready. */
function loadTurnstile(fresh = false): Promise<any> {
  const w = window as any
  if (w.turnstile?.render) return Promise.resolve(w.turnstile)
  if (fresh) {
    // A retry while the script never arrived: drop the stuck request and ask again.
    apiPromise = null
    document.querySelectorAll('script[data-auton-turnstile]').forEach((el) => el.remove())
  }
  if (!apiPromise) {
    apiPromise = new Promise((resolve, reject) => {
      w.__onTurnstileReady = () => resolve(w.turnstile)
      const s = document.createElement('script')
      s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=__onTurnstileReady'
      s.async = true
      s.defer = true
      s.setAttribute('data-auton-turnstile', '')
      s.onerror = () => { apiPromise = null; reject(new Error('Turnstile script failed to load')) }
      document.head.appendChild(s)
    })
  }
  return apiPromise
}

export type CaptchaPhase = 'running' | 'slow' | 'error' | 'ready'
type Phase = CaptchaPhase

export const Captcha = forwardRef<CaptchaHandle, { onToken: (token: string | null) => void }>(
  function Captcha({ onToken }, ref) {
    const hostRef = useRef<HTMLElement | null>(null)
    const widgetId = useRef<string | null>(null)
    const onTokenRef = useRef(onToken)
    onTokenRef.current = onToken
    const [phase, setPhase] = useState<Phase>('running')
    const tokenRef = useRef<string | null>(null)
    const waiters = useRef<Array<(t: string | null) => void>>([])
    const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
    const retryRef = useRef<() => void>(() => {})
    const phaseRef = useRef<Phase>('running')
    const phaseListeners = useRef(new Set<(p: Phase) => void>())
    useEffect(() => { phaseRef.current = phase; for (const l of phaseListeners.current) l(phase) }, [phase])
    // Native only: each run is one WebView mount; bumping `gen` remounts it.
    const [nativeRun, setNativeRun] = useState({ gen: 0, retry: false })
    const nativeT0 = useRef(0)
    const nativeReported = useRef(false)
    const nativeSlow = useRef<ReturnType<typeof setTimeout> | null>(null)
    const restartNative = (retry: boolean) => setNativeRun((r) => ({ gen: r.gen + 1, retry }))
    const setToken = (t: string | null) => {
      tokenRef.current = t
      onTokenRef.current(t)
      if (t) { const w = waiters.current; waiters.current = []; for (const r of w) r(t) }
    }
    const clearRefresh = () => { if (refreshTimer.current) { clearTimeout(refreshTimer.current); refreshTimer.current = null } }

    useImperativeHandle(ref, () => ({
      reset() {
        clearRefresh()
        tokenRef.current = null
        onTokenRef.current(null)
        if (!IS_WEB) { restartNative(false); return }
        const w = window as any
        if (widgetId.current !== null && w.turnstile) w.turnstile.reset(widgetId.current)
      },
      execute() {
        if (!IS_WEB) { if (!tokenRef.current) restartNative(false); return }
        const w = window as any
        if (widgetId.current !== null && w.turnstile) w.turnstile.execute(widgetId.current)
      },
      token: () => tokenRef.current,
      phase: () => phaseRef.current,
      onPhase(cb) { phaseListeners.current.add(cb); return () => { phaseListeners.current.delete(cb) } },
      retry: () => retryRef.current(),
      waitForToken(timeoutMs: number) {
        if (!CAPTCHA_ENABLED) return Promise.resolve(null)
        if (tokenRef.current) return Promise.resolve(tokenRef.current)
        return new Promise<string | null>((resolve) => {
          const done = (t: string | null) => { clearTimeout(timer); resolve(t) }
          const timer = setTimeout(() => {
            waiters.current = waiters.current.filter(r => r !== done)
            resolve(null)
          }, timeoutMs)
          waiters.current.push(done)
        })
      },
    }), [])

    useEffect(() => {
      if (!CAPTCHA_ENABLED || !IS_WEB) return
      let cancelled = false
      let gen = 0
      let reported = false
      let slowTimer: ReturnType<typeof setTimeout> | null = null
      const w = window as any

      const run = (isRetry: boolean) => {
        const my = ++gen
        if (slowTimer) clearTimeout(slowTimer)
        clearRefresh()
        if (widgetId.current !== null && w.turnstile) { try { w.turnstile.remove(widgetId.current) } catch { /* already gone */ } }
        widgetId.current = null
        setPhase('running')
        const t0 = performance.now()
        slowTimer = setTimeout(() => {
          if (cancelled || my !== gen || tokenRef.current) return
          setPhase('slow')
          if (!isRetry) reportEvent('Captcha', 'no token after 10s')
        }, SLOW_MS)
        loadTurnstile(isRetry)
          .then((turnstile) => {
            if (cancelled || my !== gen || !hostRef.current) return
            widgetId.current = turnstile.render(hostRef.current, {
              sitekey: SITE_KEY,
              theme: 'dark',
              // No `size`: Turnstile accepts only normal / flexible / compact there.
              // Invisible mode is the widget's type, chosen for this site key in the
              // Cloudflare dashboard, not a render parameter. Turnstile retries on its
              // own after an error; a token arriving clears the notice.
              callback: (token: string) => {
                if (cancelled || my !== gen) return
                if (slowTimer) clearTimeout(slowTimer)
                setPhase('ready')
                setToken(token)
                if (!reported) {
                  reported = true
                  reportEvent('Captcha', `${isRetry ? 'after retry, ' : ''}token in ${timingBucket(performance.now() - t0)}`)
                }
                // Renew before the 300 s expiry so a token is always ready.
                clearRefresh()
                refreshTimer.current = setTimeout(() => {
                  if (cancelled || my !== gen) return
                  tokenRef.current = null
                  onTokenRef.current(null)
                  if (widgetId.current !== null && w.turnstile) w.turnstile.reset(widgetId.current)
                }, REFRESH_MS)
              },
              'expired-callback': () => setToken(null),
              'timeout-callback': () => { setToken(null); setPhase('error'); reportEvent('Captcha', 'challenge timed out') },
              'error-callback': (code: unknown) => { setToken(null); setPhase('error'); reportEvent('Captcha', errorLabel(code)) },
            })
          })
          .catch(() => {
            if (cancelled || my !== gen) return
            setPhase('error')
            reportEvent('Captcha', 'script failed to load')
          })
      }
      retryRef.current = () => { reportEvent('Captcha', 'retry pressed'); run(true) }
      run(false)
      return () => {
        cancelled = true
        if (slowTimer) clearTimeout(slowTimer)
        clearRefresh()
        if (widgetId.current !== null && w.turnstile) { try { w.turnstile.remove(widgetId.current) } catch { /* already gone */ } }
        widgetId.current = null
      }
    }, [])

    // Native: each WebView mount is one run, with the same 10 s "slow" notice.
    useEffect(() => {
      if (!CAPTCHA_ENABLED || IS_WEB) return
      const { retry } = nativeRun
      setPhase('running')
      nativeT0.current = Date.now()
      nativeReported.current = false
      retryRef.current = () => { reportEvent('Captcha', 'retry pressed'); restartNative(true) }
      nativeSlow.current = setTimeout(() => {
        if (tokenRef.current) return
        setPhase('slow')
        if (!retry) reportEvent('Captcha', 'no token after 10s')
      }, SLOW_MS)
      return () => {
        if (nativeSlow.current) { clearTimeout(nativeSlow.current); nativeSlow.current = null }
        clearRefresh()
      }
    }, [nativeRun])

    const onNativeMessage = (m: CaptchaMessage) => {
      const stopSlow = () => { if (nativeSlow.current) { clearTimeout(nativeSlow.current); nativeSlow.current = null } }
      switch (m.type) {
        case 'token':
          stopSlow()
          setPhase('ready')
          setToken(m.token)
          if (!nativeReported.current) {
            nativeReported.current = true
            reportEvent('Captcha', `${nativeRun.retry ? 'after retry, ' : ''}token in ${timingBucket(Date.now() - nativeT0.current)}`)
          }
          clearRefresh()
          refreshTimer.current = setTimeout(() => {
            tokenRef.current = null
            onTokenRef.current(null)
            restartNative(false)
          }, REFRESH_MS)
          break
        case 'expired': setToken(null); break
        case 'timeout': setToken(null); setPhase('error'); reportEvent('Captcha', 'challenge timed out'); break
        case 'error': setToken(null); setPhase('error'); reportEvent('Captcha', errorLabel(m.code)); break
        case 'loadfail': stopSlow(); setPhase('error'); reportEvent('Captcha', 'script failed to load'); break
      }
    }

    if (!CAPTCHA_ENABLED) return null
    // The widget only; its "Still verifying" / Retry notice is CaptchaNotice, placed
    // below the form's button in a space it always keeps (owner, 2026-11-27).
    return (
      <View style={{ alignItems: 'flex-start' }}>
        {IS_WEB
          ? React.createElement('div', { ref: (el: HTMLElement | null) => { hostRef.current = el } })
          : <CaptchaWebView key={nativeRun.gen} siteKey={SITE_KEY} onMessage={onNativeMessage} />}
      </View>
    )
  },
)

/**
 * Space the captcha notice reserves below a form's button (owner, 2026-11-27): it is
 * always this tall, so "Still verifying. Slow connection?" or the error appearing
 * never moves the fields, the button or anything below it (typing included, and
 * the Test Lab runs where the notice shifted the sign-in form). Fits the notice at
 * phone width: the RETRY row (32) + gap (8) + the two-line network note (34).
 */
export const CAPTCHA_NOTICE_SPACE = 76

/** The captcha's slow/error notice with RETRY, in a fixed space below the button. */
export function CaptchaNotice({ captchaRef }: { captchaRef: React.RefObject<CaptchaHandle | null> }) {
  const [phase, setPhase] = useState<CaptchaPhase>('running')
  useEffect(() => {
    const h = captchaRef.current
    if (!h) return
    setPhase(h.phase())
    return h.onPhase(setPhase)
  }, [captchaRef])
  if (!CAPTCHA_ENABLED) return null
  const notice = phase === 'slow' || phase === 'error'
  return (
    <View accessibilityLiveRegion="polite" style={{ minHeight: CAPTCHA_NOTICE_SPACE, marginTop: theme.space.s12, alignSelf: 'stretch' }}>
      {notice && (
        <View testID="captcha-notice" style={{ gap: 8, alignSelf: 'stretch' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 18, flexShrink: 1,
              color: (phase === 'error' ? cv('var(--danger)', theme.colors.danger) : cv('var(--fg)', theme.colors.textHi)) as any }}>
              {phase === 'error' ? "Verification didn't finish." : 'Still verifying. Slow connection?'}
            </Text>
            <Pressable onPress={() => captchaRef.current?.retry()} accessibilityRole="button" testID="captcha-retry"
              style={{ minHeight: 32, paddingHorizontal: 12, justifyContent: 'center', borderWidth: 1, borderColor: BUTTON_EDGE,
                backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control }}>
              <Text style={[BUTTON_TEXT as any, { color: cv('var(--fg)', theme.colors.textHi) as any }]}>RETRY</Text>
            </Pressable>
          </View>
          <Text style={{ fontFamily: SANS, fontSize: 12, lineHeight: 17, color: cv('var(--muted)', theme.colors.textMid) as any }}>
            On a school network, IT may need to allow challenges.cloudflare.com.
          </Text>
        </View>
      )}
    </View>
  )
}
