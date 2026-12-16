import { PasswordReveal, REVEAL_PAD } from '../../components/ui/PasswordReveal'
import { PageTitleHead } from '../../components/ui/PageTitleHead'
import { MONO_LABEL, SANS } from '../../lib/fonts'
import { WebFontPreloads } from '../../components/ui/WebFontPreloads'
import React, { useEffect, useRef, useState } from 'react'
import { View, Text, Pressable, TextInput, Platform, Animated, Easing } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { routeAfterSignIn } from '../../lib/postSignIn'
import { beginSignIn } from '../../lib/deviceSignOut'
import { StillSignedIn } from '../../components/ui/SignOutFlow'
import { EmailCodeStep } from '../../components/ui/EmailCodeStep'
import { theme } from '../../lib/theme'
import { Screen, Spinner } from '../../components/ui'
import { Captcha, CaptchaNotice, CAPTCHA_ENABLED, CAPTCHA_FAILED_MESSAGE, awaitCaptcha, type CaptchaHandle } from '../../components/ui/Captcha'
import { BLOCKED_REQUEST_MESSAGE, networkFailureMessage } from '../../lib/authError'
import { webFieldName } from '../../lib/webFieldName'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'
const BG          = '#0C0D0F'
const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const MUTED_50    = MUTED + '80'
const BORDER      = '#2C3540'
const PANEL_INSET = '#161A20'
// Pure zero-chroma grey (no hue at all) for the primary auth CTA border —
// unlike border-str, deliberately not routed through cv()/the --border-str
// token, which carries the palette's normal blue-grey lean.
const NEUTRAL_BORDER = '#4A4A4A'
const LIVE        = '#58A6FF'

// Exact reproduction of the sidebar's AUTON wordmark + glowing status dot
// (components/ui/BottomNav.tsx). Web reuses the same `.led-wordmark` CSS
// class (app/+html.tsx) for the box-shadow halo pulse; native re-implements
// the opacity breathing loop since RN has no box-shadow.
function useNativeGlow() {
  const glowAnim = useRef(new Animated.Value(1)).current
  useEffect(() => {
    if (IS_WEB) return
    Animated.loop(
      Animated.sequence([
        Animated.timing(glowAnim, { toValue: 0.6, duration: 1200, useNativeDriver: true, easing: Easing.inOut(Easing.ease) }),
        Animated.timing(glowAnim, { toValue: 1,    duration: 1200, useNativeDriver: true, easing: Easing.inOut(Easing.ease) }),
      ]),
    ).start()
  }, [glowAnim])
  return glowAnim
}

export default function Login() {
  const { message } = useLocalSearchParams<{ message?: string }>()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [emailFocused, setEmailFocused] = useState(false)
  const [passwordFocused, setPasswordFocused] = useState(false)
  const [captchaToken, setCaptchaToken] = useState<string | null>(null)
  const captchaRef = useRef<CaptchaHandle>(null)
  const [verifying, setVerifying] = useState(false)
  const glowAnim = useNativeGlow()
  // Signing in to an account whose email is not confirmed opens the code step
  // (owner, 2026-11-16): closing the tab after sign-up never strands anyone.
  const [codeEmail, setCodeEmail] = useState('')

  async function handleLogin() {
    if (!email.trim() || !password) {
      setError('Please enter your email and password.')
      return
    }
    setLoading(true)
    setError('')
    // Turnstile starts when the form opens; a submit before its token arrives
    // waits for it (VERIFYING... on the button). The captcha is still required.
    const token = await awaitCaptcha(captchaRef, setVerifying)
    if (CAPTCHA_ENABLED && !token) {
      setLoading(false)
      setError(CAPTCHA_FAILED_MESSAGE)
      return
    }
    // supabase-js normally returns a network failure as `error`, but a thrown
    // one (a rejected fetch it does not wrap) must not escape as an unhandled
    // rejection that leaves the spinner on forever.
    await beginSignIn()
    let result: Awaited<ReturnType<typeof supabase.auth.signInWithPassword>>
    try {
      result = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
        options: { captchaToken: token ?? undefined },
      })
    } catch (thrown) {
      captchaRef.current?.reset()
      setLoading(false)
      setError(networkFailureMessage(thrown) ?? BLOCKED_REQUEST_MESSAGE)
      return
    }
    const { data, error: signInError } = result
    if (signInError) {
      // The token is single-use and now spent, so the user needs a fresh one.
      captchaRef.current?.reset()
      setLoading(false)
      // Offline, or refused by the WAF before reaching Supabase: never show the
      // browser's raw "Failed to fetch" (see lib/authError.ts).
      const net = networkFailureMessage(signInError)
      if (!net && ((signInError as { code?: string }).code === 'email_not_confirmed' || signInError.message === 'Email not confirmed')) {
        setCodeEmail(email.trim())
        return
      }
      setError(net ?? signInError.message)
      return
    }
    await routeAfterSignIn(data.user.id)
    setLoading(false)
  }

  if (codeEmail) {
    return (
      <Screen variant="auth" keyboard>
        <PageTitleHead title="Confirm your email · AUTON" />
        <View style={s.container}>
          <Text style={s.codeTitle}>Confirm Your Email</Text>
          <EmailCodeStep
            email={codeEmail}
            type="signup"
            sentNow={false}
            password={password}
            onEmailChanged={(next) => { setCodeEmail(next); setEmail(next) }}
            intro="Your email isn't confirmed yet. Enter the 6-digit code we emailed to this address, or press Resend Code for a new one:"
            onVerified={async () => {
              const { data } = await supabase.auth.getUser()
              if (data.user) await routeAfterSignIn(data.user.id)
            }}
            onStartAgain={() => { setCodeEmail(''); setPassword('') }}
          />
        </View>
      </Screen>
    )
  }

  return (
    <Screen variant="auth" keyboard>
      <PageTitleHead title="Sign in · AUTON" />
      {/* Group 5: only the four faces this page draws above the fold. */}
      <WebFontPreloads set="login" />
      <View style={s.container}>
        <View style={s.wordmarkRow}>
          <Text style={s.wordmark}>AUTON</Text>
          {IS_WEB
            ? React.createElement('div', { className: 'led-wordmark' })
            : <Animated.View style={{ width: 7, height: 7, backgroundColor: cv('var(--live)', theme.colors.info) as any, opacity: glowAnim }} />}
        </View>
        <Text style={s.sub}>Sign in to access your team's workspace.</Text>

        {!!message && <Text style={s.successMessage}>{message}</Text>}
        <StillSignedIn />

        <View style={s.field}>
          <Text style={s.fieldLabel}>Email</Text>
          <TextInput
            id="email"
            testID="login-email"
            ref={webFieldName('email')}
            style={[s.input, IS_WEB && ({ outline: 'none' } as any), emailFocused && s.inputFocused]}
            value={email}
            onChangeText={setEmail}
            onFocus={() => setEmailFocused(true)}
            onBlur={() => setEmailFocused(false)}
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            placeholder="you@example.com"
            placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
          />
        </View>

        <View style={s.field}>
          <Text style={s.fieldLabel}>Password</Text>
          <PasswordReveal>{(hidden) => (
          <TextInput
            id="password"
            testID="login-password"
            ref={webFieldName('password')}
            style={[s.input, { paddingRight: REVEAL_PAD }, IS_WEB && ({ outline: 'none' } as any), passwordFocused && s.inputFocused]}
            value={password}
            onChangeText={setPassword}
            onFocus={() => setPasswordFocused(true)}
            onBlur={() => setPasswordFocused(false)}
            secureTextEntry={hidden}
            autoComplete="current-password"
            placeholder="Password"
            placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
          />
          )}</PasswordReveal>
        </View>

        <Pressable onPress={() => router.push('/(auth)/forgot-password' as any)} style={s.forgotLink}>
          <Text style={s.forgotLinkLabel}>Forgot password?</Text>
        </Pressable>

        <Captcha ref={captchaRef} onToken={setCaptchaToken} />

        {error ? <Text style={s.error}>{error}</Text> : null}

        <Pressable
          onPress={handleLogin}
          testID="login-submit"
          disabled={loading}
          style={[s.btn, loading && s.btnDisabled]}
        >
          {verifying ? <Text style={s.btnLabel}>VERIFYING…</Text> : loading ? <Spinner size="small" /> : <Text style={s.btnLabel}>SIGN IN</Text>}
        </Pressable>
        <CaptchaNotice captchaRef={captchaRef} />

        <Pressable onPress={() => router.push('/(auth)/register')} style={s.link}>
          <Text style={s.linkLabel}>New here? Create an account</Text>
        </Pressable>
      </View>
    </Screen>
  )
}

const s = {
  // Was a bare '#1A1D23' — bypassed cv() entirely, so it never picked up the
  // --bg token's move to #0C0D0F and stayed on the old pre-restore value
  // while Screen's own outer wrapper (colors.bg / var(--bg)) correctly
  // followed the token. That's the exact mismatch this was reported as: the
  // center panel reading lighter than the page around it.
  container: { flex: 1 as const, padding: theme.space.s24, justifyContent: 'center' as const, backgroundColor: cv('var(--bg)', BG) as any },
  codeTitle: {
    fontFamily: SANS, fontSize: 24, fontWeight: '700' as const, letterSpacing: -0.4,
    color: cv('var(--fg)', FG) as any, marginBottom: theme.space.s12,
  },
  wordmarkRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8 },
  wordmark: {
    fontFamily: MONO_LABEL,
    fontSize: 32,
    fontWeight: '700' as const,
    letterSpacing: 10.2,
    color: cv('var(--fg)', FG) as any,
  },
  sub: {
    fontFamily: SANS,
    fontSize: 15,
    color: cv('var(--muted)', MUTED) as any,
    marginTop: theme.space.s12,
    marginBottom: theme.space.s32,
  },
  field: { marginBottom: theme.space.s16 },
  fieldLabel: {
    fontFamily: MONO_LABEL,
    fontSize: 11,
    fontWeight: '600' as const,
    letterSpacing: 0.5,
    textTransform: 'uppercase' as const,
    color: cv('var(--muted)', MUTED) as any,
    marginBottom: 8,
  },
  input: {
    fontFamily: SANS,
    fontSize: 15,
    height: 44,
    paddingHorizontal: 12,
    color: cv('var(--fg)', FG) as any,
    backgroundColor: cv('var(--panel-inset)', PANEL_INSET) as any,
    borderWidth: 1,
    borderColor: cv('var(--border-str)', theme.colors.borderHighlight) as any,
    borderRadius: theme.radius.control,
  },
  inputFocused: {
    borderColor: cv('var(--fg)', FG) as any,
  },
  successMessage: {
    fontFamily: MONO_LABEL,
    fontSize: 11,
    color: cv('var(--live)', LIVE) as any,
    marginBottom: theme.space.s16,
  },
  forgotLink: {
    alignSelf: 'flex-end' as const,
    marginTop: -theme.space.s8,
    marginBottom: theme.space.s16,
    minHeight: 32, justifyContent: 'center' as const,
  },
  forgotLinkLabel: { textTransform: 'uppercase' as const,
    fontFamily: MONO_LABEL,
    fontSize: 11,
    color: cv('var(--muted)', MUTED) as any,
  },
  error: {
    fontFamily: MONO_LABEL,
    fontSize: 11,
    color: cv('var(--danger)', theme.colors.danger) as any,
    marginBottom: theme.space.s8,
  },
  btn: {
    marginTop: theme.space.s8,
    height: 48,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    borderWidth: 1, borderRadius: theme.radius.control,
    borderColor: NEUTRAL_BORDER,
    backgroundColor: 'transparent',
  },
  btnDisabled: { opacity: 0.6 },
  btnLabel: {
    fontFamily: MONO_LABEL,
    fontSize: 14,
    fontWeight: '600' as const,
    letterSpacing: 1.5,
    color: cv('var(--fg)', FG) as any,
  },
  link: {
    marginTop: theme.space.s24, alignItems: 'center' as const,
    minHeight: 44, justifyContent: 'center' as const, paddingHorizontal: theme.space.s16,
  },
  linkLabel: {
    fontFamily: SANS,
    fontSize: 13,
    color: cv('var(--muted)', MUTED) as any,
  },
}
