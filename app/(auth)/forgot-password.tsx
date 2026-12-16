import { PageTitleHead } from '../../components/ui/PageTitleHead'
import { MONO_LABEL, SANS } from '../../lib/fonts'
import React, { useRef, useState } from 'react'
import { View, Text, Pressable, Platform } from 'react-native'
import { router } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { EmailCodeStep } from '../../components/ui/EmailCodeStep'
import { PasswordReveal, REVEAL_PAD } from '../../components/ui/PasswordReveal'
import { routeAfterSignIn } from '../../lib/postSignIn'
import { deviceSignOut } from '../../lib/deviceSignOut'
import { otpErrorMessage } from '../../lib/otp'
import { theme } from '../../lib/theme'
import { Screen, Spinner, TextInput } from '../../components/ui'
import { Captcha, CaptchaNotice, CAPTCHA_ENABLED, CAPTCHA_FAILED_MESSAGE, awaitCaptcha, type CaptchaHandle } from '../../components/ui/Captcha'
import { webFieldName } from '../../lib/webFieldName'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'
const BG      = '#0C0D0F'
const FG      = '#E7ECF2'
const MUTED   = '#8A9099'
const BORDER  = '#2C3540'
// Zero-chroma grey for the primary CTA border — matches login.tsx's SIGN IN
// button. Primary actions are neutral bordered mono chips, never a blue
// fill (see CLAUDE.md's --live binding rule) — SEND CODE is a submit
// action, not a live/status signal.
const NEUTRAL_BORDER = '#4A4A4A'

// Password reset by email code (owner, 2026-11-16; lib/otp.ts): enter the
// email, then the 6-digit code from the email, then the new password, all on
// this screen. The email carries no link, so a school link scanner cannot use
// it up. A correct code signs the person in for the reset (verifyOtp
// type recovery); updateUser then sets the password.
type Step = 'email' | 'code' | 'password'

export default function ForgotPassword() {
  const [email, setEmail] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [step, setStep] = useState<Step>('email')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [captchaToken, setCaptchaToken] = useState<string | null>(null)
  const captchaRef = useRef<CaptchaHandle>(null)
  const [verifying, setVerifying] = useState(false)

  async function sendResetCode() {
    if (!email.trim()) { setError('Enter your email address.'); return }
    setLoading(true)
    setError('')
    // Turnstile starts when the form opens; a submit before its token arrives
    // waits for it (VERIFYING... on the button). The captcha is still required.
    const token = await awaitCaptcha(captchaRef, setVerifying)
    if (CAPTCHA_ENABLED && !token) { setLoading(false); setError(CAPTCHA_FAILED_MESSAGE); return }
    let err: unknown = null
    try {
      ({ error: err } = await supabase.auth.resetPasswordForEmail(email.trim(), { captchaToken: token ?? undefined }))
    } catch (thrown) { err = thrown }
    setLoading(false)
    // The captcha token is single-use and now spent.
    captchaRef.current?.reset()
    setCaptchaToken(null)
    if (err) { setError(otpErrorMessage(err)); return }
    setStep('code')
  }

  async function updatePassword() {
    if (password.length < 8) { setError('Password must be at least 8 characters.'); return }
    if (password !== confirmPassword) { setError('Passwords do not match.'); return }
    setLoading(true)
    setError('')
    const { data, error: err } = await supabase.auth.updateUser({ password })
    if (err || !data.user) {
      setLoading(false)
      setError(err?.message ?? 'Something went wrong. Please try again.')
      return
    }
    await routeAfterSignIn(data.user.id)
    setLoading(false)
  }

  function startAgain() {
    // A recovery session may exist after a correct code; drop it on this device.
    void deviceSignOut({ scope: 'local', keepWaiting: true })
    setStep('email'); setError(''); setPassword(''); setConfirmPassword('')
  }

  return (
    <Screen variant="auth" keyboard>
      <PageTitleHead title="Reset your password · AUTON" />
      <View style={s.container}>
        <Text style={s.title}>Reset Password</Text>

        {step === 'code' ? (
          <EmailCodeStep
            email={email.trim()}
            type="recovery"
            sentNow
            intro={`If an AUTON account uses ${email.trim()}, we emailed it a 6-digit code. Enter it here.`}
            onVerified={() => { setError(''); setStep('password') }}
            onStartAgain={startAgain}
          />
        ) : step === 'password' ? (
          <>
            <Text style={s.sub}>Code accepted. Choose a new password for your account.</Text>
            <View style={s.field}>
              <Text style={s.fieldLabel}>New Password</Text>
              <PasswordReveal>{(hidden) => (
                <TextInput id="new-password" ref={webFieldName('new-password')} value={password} onChangeText={setPassword}
                  secureTextEntry={hidden} style={{ paddingRight: REVEAL_PAD }} autoComplete="new-password"
                  autoFocus placeholder="At least 8 characters" testID="reset-new-password" />
              )}</PasswordReveal>
            </View>
            <View style={s.field}>
              <Text style={s.fieldLabel}>Confirm Password</Text>
              <PasswordReveal>{(hidden) => (
                <TextInput id="confirm-password" ref={webFieldName('confirm-password')} value={confirmPassword} onChangeText={setConfirmPassword}
                  secureTextEntry={hidden} style={{ paddingRight: REVEAL_PAD }} autoComplete="new-password"
                  placeholder="Re-enter your password" testID="reset-confirm-password" />
              )}</PasswordReveal>
            </View>
            {!!error && <Text style={s.error}>{error}</Text>}
            <Pressable onPress={updatePassword} disabled={loading} style={[s.btn, loading && s.btnDisabled]}
              accessibilityRole="button" testID="reset-update-password">
              {loading ? <Spinner size="small" /> : <Text style={s.btnLabel}>UPDATE PASSWORD</Text>}
            </Pressable>
          </>
        ) : (
          <>
            <Text style={s.sub}>Enter your account email and we'll send you a 6-digit code to reset your password.</Text>

            <View style={s.field}>
              <Text style={s.fieldLabel}>Email</Text>
              <TextInput
                id="email"
                ref={webFieldName('email')}
                value={email}
                onChangeText={setEmail}
                autoCapitalize="none"
                autoComplete="email"
                keyboardType="email-address"
                placeholder="you@example.com"
                testID="reset-email"
              />
            </View>

            <Captcha ref={captchaRef} onToken={setCaptchaToken} />

            {!!error && <Text style={s.error}>{error}</Text>}

            <View style={s.actionsRow}>
              <Pressable onPress={() => router.replace('/(auth)/login')} style={s.cancelBtn}>
                <Text style={s.cancelBtnLabel}>CANCEL</Text>
              </Pressable>
              <Pressable
                onPress={sendResetCode}
                disabled={loading}
                style={[s.btn, s.btnFlex, loading && s.btnDisabled]}
                testID="reset-send-code"
              >
                {verifying ? <Text style={s.btnLabel}>VERIFYING…</Text> : loading ? <Spinner size="small" /> : <Text style={s.btnLabel}>SEND CODE</Text>}
              </Pressable>
            </View>
            <CaptchaNotice captchaRef={captchaRef} />
          </>
        )}
      </View>
    </Screen>
  )
}

const s = {
  container: { flex: 1 as const, padding: theme.space.s24, justifyContent: 'center' as const, backgroundColor: cv('var(--bg)', BG) as any },
  title: {
    fontFamily: SANS, fontSize: 24, fontWeight: '700' as const, letterSpacing: -0.4,
    color: cv('var(--fg)', FG) as any, marginBottom: theme.space.s12,
  },
  sub: {
    fontFamily: SANS, fontSize: 15, color: cv('var(--muted)', MUTED) as any,
    marginBottom: theme.space.s24, lineHeight: 21,
  },
  field: { marginBottom: theme.space.s16 },
  fieldLabel: {
    fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600' as const, letterSpacing: 0.5,
    textTransform: 'uppercase' as const, color: cv('var(--muted)', MUTED) as any, marginBottom: 8,
  },
  error: { fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any, marginBottom: theme.space.s8 },
  actionsRow: { flexDirection: 'row' as const, gap: theme.space.s12, marginTop: theme.space.s8 },
  cancelBtn: {
    height: 48, paddingHorizontal: theme.space.s16, alignItems: 'center' as const, justifyContent: 'center' as const,
    borderWidth: 1, borderRadius: theme.radius.control, borderColor: cv('var(--border)', BORDER) as any,
  },
  cancelBtnLabel: { fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any },
  btn: {
    height: 48, alignItems: 'center' as const, justifyContent: 'center' as const,
    borderWidth: 1, borderRadius: theme.radius.control, borderColor: NEUTRAL_BORDER, backgroundColor: 'transparent',
  },
  btnFlex: { flex: 1 },
  btnDisabled: { opacity: 0.6 },
  btnLabel: { fontFamily: MONO_LABEL, fontSize: 14, fontWeight: '600' as const, letterSpacing: 1.5, color: cv('var(--fg)', FG) as any },
}
