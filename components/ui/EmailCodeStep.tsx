import React, { useEffect, useRef, useState } from 'react'
import { View, Text, Pressable, Platform, TextInput as RNTextInput } from 'react-native'
import { supabase } from '../../lib/supabase'
import { beginSignIn } from '../../lib/deviceSignOut'
import { theme } from '../../lib/theme'
import { SANS, MONO_DATA, BUTTON_TEXT, FIELD_LABEL_TEXT } from '../../lib/fonts'
import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { OTP_LENGTH, OTP_MAX_LENGTH, RESEND_COOLDOWN_S, normalizeOtp, isCompleteOtp, isAcceptableOtp, otpErrorMessage } from '../../lib/otp'
import { Spinner } from './Spinner'
import { Captcha, CaptchaNotice, CAPTCHA_ENABLED, CAPTCHA_FAILED_MESSAGE, awaitCaptcha, type CaptchaHandle } from './Captcha'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'

export type EmailCodeType = 'signup' | 'recovery' | 'email_change'

/**
 * Enter the 6-digit code from an AUTON email (owner, 2026-11-16; lib/otp.ts).
 * Used after sign-up, by sign-in for an unconfirmed account, by Forgot
 * Password, and by Settings > Change Email (2026-11-19). A correct code signs
 * the person in (verifyOtp); the caller decides where to go next. Resend asks
 * Auth for a new code (60 s apart; it needs a captcha token like every other
 * email-sending call).
 *
 * Change Email: `email` is the new address. When Auth also sends a code to the
 * current address (secure email change), `altEmail` is that address: a code
 * that does not match the new address is tried against it, and the first of
 * the two codes calls `onPartial` with the address it confirmed (no session
 * yet); the second calls `onVerified`.
 */
export function EmailCodeStep({
  email, type, sentNow, intro, onVerified, onStartAgain, altEmail, onPartial, startAgainLabel, password, onEmailChanged,
}: {
  email: string
  type: EmailCodeType
  /** signup only: the password just typed. It proves the sign-up is this
   *  person's, so the screen can check delivery (bounced / delayed) and offer
   *  "Wrong email?" to move it to a corrected address (signup-email). */
  password?: string
  /** signup only: the account moved to `next`; a fresh code went there. */
  onEmailChanged?: (next: string) => void
  /** email_change only: the current address, which may get its own code. */
  altEmail?: string
  /** email_change only: one of two codes was accepted; `confirmed` is its address. */
  onPartial?: (confirmed: string) => void
  /** Replaces "Wrong email? Start again". */
  startAgainLabel?: string
  /** A code was just sent: start Resend's cooldown at once. */
  sentNow: boolean
  /** Replaces the default "Enter the 6-digit code we emailed to …" line. */
  intro?: string
  onVerified: () => void | Promise<void>
  onStartAgain: () => void
}) {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [cooldown, setCooldown] = useState(sentNow ? RESEND_COOLDOWN_S : 0)
  const [resending, setResending] = useState(false)
  const [focused, setFocused] = useState(false)
  const [captchaToken, setCaptchaToken] = useState<string | null>(null)
  const captchaRef = useRef<CaptchaHandle>(null)
  const [verifying, setVerifying] = useState(false)
  const inputRef = useRef<React.ComponentRef<typeof RNTextInput>>(null)
  const lastTried = useRef('')
  // Delivery (signup with a password only, owner 2026-11-19): what Resend
  // reported for this address, and the "Wrong email?" panel.
  const canFix = type === 'signup' && !!password
  const [delivery, setDelivery] = useState<'sent' | 'delivered' | 'delayed' | 'bounced' | 'suppressed'>('sent')
  const [fixOpen, setFixOpen] = useState(false)
  const [newEmail, setNewEmail] = useState('')
  const [fixing, setFixing] = useState(false)
  const [sentAt, setSentAt] = useState(() => (sentNow ? Date.now() : 0))

  useEffect(() => {
    if (cooldown <= 0) return
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000)
    return () => clearTimeout(t)
  }, [cooldown])

  // Web: the field carries autocomplete="one-time-code" so a phone offers the
  // code from the email, and inputmode numeric for the number pad.
  useEffect(() => {
    if (!IS_WEB) return
    const el = inputRef.current as unknown as HTMLInputElement | null
    if (el && typeof el.setAttribute === 'function') {
      el.setAttribute('autocomplete', 'one-time-code')
      el.setAttribute('inputmode', 'numeric')
      el.setAttribute('name', 'one-time-code')
    }
  }, [])

  // Ask how the code email went: about 25 s and 75 s after each send.
  async function signupEmail(body: Record<string, unknown>): Promise<Record<string, unknown> | null> {
    const token = CAPTCHA_ENABLED ? await captchaRef.current?.waitForToken(15000) ?? null : null
    if (CAPTCHA_ENABLED && !token) return null
    try {
      const { data, error } = await supabase.functions.invoke('signup-email', { body: { ...body, email: email.trim(), password, captcha_token: token ?? undefined } })
      if (error) {
        const ctx = (error as { context?: Response }).context
        const j = ctx && typeof ctx.json === 'function' ? await ctx.json().catch(() => null) : null
        return j ?? { error: 'server' }
      }
      return data as Record<string, unknown>
    } catch { return { error: 'server' } } finally {
      captchaRef.current?.reset()
      setCaptchaToken(null)
    }
  }
  useEffect(() => {
    if (!canFix) return
    let alive = true
    const check = async () => {
      const r = await signupEmail({ action: 'status' })
      const st = r?.status
      if (alive && (st === 'bounced' || st === 'suppressed' || st === 'delayed' || st === 'delivered')) {
        setDelivery(st)
        if (st === 'bounced' || st === 'suppressed') setFixOpen(true)
      }
    }
    const t1 = setTimeout(check, 25_000)
    const t2 = setTimeout(check, 75_000)
    return () => { alive = false; clearTimeout(t1); clearTimeout(t2) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canFix, email, sentAt])

  async function changeEmail() {
    const next = newEmail.trim()
    if (fixing) return
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(next)) { setError('Enter a valid email address.'); return }
    if (next.toLowerCase() === email.trim().toLowerCase()) { setError('That is the address the code already went to.'); return }
    setFixing(true); setError(''); setNotice('')
    const r = await signupEmail({ action: 'change', new_email: next })
    setFixing(false)
    if (r?.ok) {
      setDelivery('sent'); setFixOpen(false); setNewEmail('')
      setCode(''); lastTried.current = ''
      setCooldown(RESEND_COOLDOWN_S); setSentAt(Date.now())
      setNotice(`A new code is on its way to ${next}.`)
      onEmailChanged?.(next)
      return
    }
    const e = r?.error
    setError(e === 'email_in_use' ? 'That email already has an AUTON account. Sign in with it instead.'
      : e === 'too_soon' ? 'Please wait a minute before asking for another code.'
      : e === 'invalid_new_email' ? 'Enter a valid email address.'
      : e === 'captcha' ? CAPTCHA_FAILED_MESSAGE
      : r?.confirmed ? 'This email is already confirmed. Sign in instead.'
      : "Couldn't change the email. Try again, or start over.")
  }

  async function startOver() {
    // Not while a code is being checked: it may be signing the person in right now.
    if (fixing || busy) return
    if (!canFix) { onStartAgain(); return }
    setFixing(true); setError('')
    // Removes the unconfirmed account (and any pending claim with it) so the
    // username is free to sign up again; the form keeps everything else.
    await signupEmail({ action: 'restart' })
    setFixing(false)
    onStartAgain()
  }

  async function verify(value: string) {
    if (busy) return
    if (!isAcceptableOtp(value)) { setError(`Enter all ${OTP_LENGTH} digits of the code.`); return }
    lastTried.current = value
    setBusy(true); setError(''); setNotice('')
    let err: unknown = null
    let partial: string | null = null
    try {
      // A code is checked against the address it was sent to, so for a change
      // of email try the new address, then the current one.
      const targets = type === 'email_change' && altEmail ? [email.trim(), altEmail.trim()] : [email.trim()]
      if (type !== 'email_change') await beginSignIn()
      for (const target of targets) {
        const res = await supabase.auth.verifyOtp({ email: target, token: value, type })
        err = res.error
        if (!err) {
          // Secure email change: the first of two codes returns no session.
          if (type === 'email_change' && !res.data.session) partial = target
          break
        }
      }
    } catch (thrown) { err = thrown }
    if (err) {
      setBusy(false)
      setError(otpErrorMessage(err))
      return
    }
    if (partial !== null) {
      setBusy(false)
      setCode(''); lastTried.current = ''
      onPartial?.(partial)
      return
    }
    try { await onVerified() } finally { setBusy(false) }
  }

  function onChange(raw: string) {
    const next = normalizeOtp(raw)
    setCode(next)
    setError('')
    // A full code (typed or pasted) submits itself, once per distinct code.
    if (isCompleteOtp(next) && next !== lastTried.current) verify(next)
  }

  async function resend() {
    if (cooldown > 0 || resending) return
    setResending(true); setError(''); setNotice('')
    const token = await awaitCaptcha(captchaRef, setVerifying)
    if (CAPTCHA_ENABLED && !token) { setResending(false); setError(CAPTCHA_FAILED_MESSAGE); return }
    let err: unknown = null
    try {
      ({ error: err } = type === 'recovery'
        ? await supabase.auth.resetPasswordForEmail(email.trim(), { captchaToken: token ?? undefined })
        : await supabase.auth.resend({ type, email: email.trim(), options: { captchaToken: token ?? undefined } }))
    } catch (thrown) { err = thrown }
    // The captcha token is single-use.
    captchaRef.current?.reset()
    setCaptchaToken(null)
    setResending(false)
    if (err) { setError(otpErrorMessage(err)); return }
    setCooldown(RESEND_COOLDOWN_S)
    setCode(''); lastTried.current = ''
    setSentAt(Date.now())
    setNotice('A new code is on its way. Codes from earlier emails no longer work.')
  }

  return (
    <View testID="email-code-step">
      <Text style={s.sub} testID="email-code-intro">
        {intro ?? `Enter the ${OTP_LENGTH}-digit code we emailed to:`}
      </Text>
      {/* The address the code went to, always shown on its own line. */}
      <View style={s.addressRow}>
        <Text style={s.address} testID="email-code-address" selectable>{email}</Text>
      </View>

      {delivery === 'bounced' && (
        <View style={s.alert} testID="email-code-bounced" accessibilityRole="alert">
          <Text style={s.alertText}>{`We couldn't deliver to ${email}. Check it for typos or use a different email.`}</Text>
        </View>
      )}
      {delivery === 'suppressed' && (
        <View style={s.alert} testID="email-code-suppressed" accessibilityRole="alert">
          <Text style={s.alertText}>{`${email} can't receive mail from AUTON. Use a different email.`}</Text>
        </View>
      )}
      {delivery === 'delayed' && (
        <View style={s.note} testID="email-code-delayed">
          <Text style={s.noteText}>Your email provider is holding the message for now. It usually arrives within a few minutes.</Text>
        </View>
      )}

      <View style={s.field}>
        <Text style={s.fieldLabel} nativeID="email-code-label">{OTP_LENGTH}-Digit Code</Text>
        <RNTextInput
          ref={inputRef}
          testID="email-code-input"
          accessibilityLabel={`${OTP_LENGTH}-digit code`}
          value={code}
          onChangeText={onChange}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          keyboardType="number-pad"
          inputMode="numeric"
          textContentType="oneTimeCode"
          autoComplete={Platform.OS === 'android' ? 'sms-otp' : 'one-time-code'}
          autoCorrect={false}
          autoFocus
          // Room for a pasted code with spaces; onChange keeps only the digits.
          maxLength={OTP_MAX_LENGTH + 8}
          placeholder={'0'.repeat(OTP_LENGTH)}
          placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
          returnKeyType="go"
          onSubmitEditing={() => verify(code)}
          // Deliberately large: keep it out of the 16px touch-screen field rule.
          {...({ dataSet: { bigInput: true } } as object)}
          style={[s.input, focused && s.inputFocused, IS_WEB && ({ outline: 'none' } as any)]}
        />
      </View>

      <Captcha ref={captchaRef} onToken={setCaptchaToken} />

      {!!error && <Text style={s.error} testID="email-code-error" accessibilityLiveRegion="polite">{error}</Text>}
      {!!notice && <Text style={s.notice} testID="email-code-notice" accessibilityLiveRegion="polite">{notice}</Text>}

      <Pressable onPress={() => verify(code)} disabled={busy} style={[s.btn, busy && s.btnDisabled]}
        accessibilityRole="button" testID="email-code-verify">
        {busy ? <Spinner size="small" /> : <Text style={s.btnLabel}>VERIFY</Text>}
      </Pressable>

      <Pressable onPress={resend} disabled={cooldown > 0 || resending} style={[s.btn, s.btnSecondary, (cooldown > 0 || resending) && s.btnDisabled]}
        accessibilityRole="button" accessibilityState={{ disabled: cooldown > 0 || resending }} testID="email-code-resend">
        {verifying ? <Text style={s.btnLabel}>VERIFYING…</Text> : resending ? <Spinner size="small" /> : (
          <Text style={s.btnLabel}>{cooldown > 0 ? `RESEND CODE (${cooldown}s)` : 'RESEND CODE'}</Text>
        )}
      </Pressable>
      <CaptchaNotice captchaRef={captchaRef} />

      <Text style={s.hint}>Codes can take a few minutes to reach school email. Check junk or quarantine before resending. The code works for 1 hour.</Text>

      {canFix && fixOpen ? (
        <View style={s.fix} testID="email-code-fix">
          <Text style={s.fieldLabel}>Use a Different Email</Text>
          <Text style={s.helper}>{`We'll send a new code to this address instead of ${email}.`}</Text>
          <RNTextInput
            testID="email-code-new-email"
            value={newEmail}
            onChangeText={(v) => { setNewEmail(v); setError('') }}
            autoCapitalize="none" autoCorrect={false} keyboardType="email-address" inputMode="email"
            placeholder="you@example.com"
            placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
            onSubmitEditing={changeEmail}
            style={[s.textInput, IS_WEB && ({ outline: 'none' } as any)]}
          />
          <Pressable onPress={changeEmail} disabled={fixing} style={[s.btn, s.btnSecondary, fixing && s.btnDisabled]} accessibilityRole="button" testID="email-code-change">
            {fixing ? <Spinner size="small" /> : <Text style={s.btnLabel}>SEND CODE TO THIS EMAIL</Text>}
          </Pressable>
          <View style={s.fixLinks}>
            <Pressable onPress={() => { setFixOpen(false); setError('') }} style={s.link} accessibilityRole="button" testID="email-code-fix-cancel">
              <Text style={s.linkLabel}>Cancel</Text>
            </Pressable>
            <Pressable onPress={startOver} style={s.link} accessibilityRole="button" testID="email-code-start-again">
              <Text style={s.linkLabel}>Start over</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <Pressable onPress={() => (canFix ? setFixOpen(true) : onStartAgain())} style={s.link} accessibilityRole="button" testID={canFix ? 'email-code-wrong-email' : 'email-code-start-again'}>
          <Text style={s.linkLabel}>{canFix ? 'Wrong email?' : (startAgainLabel ?? 'Wrong email? Start again')}</Text>
        </Pressable>
      )}
    </View>
  )
}

const s = {
  sub: { fontFamily: SANS, fontSize: 15, color: cv('var(--muted)', theme.colors.textMid) as any, marginBottom: theme.space.s8, lineHeight: 21 },
  addressRow: { marginBottom: theme.space.s24 },
  address: { fontFamily: SANS, fontSize: 16, fontWeight: '600' as const, color: cv('var(--fg)', theme.colors.textHi) as any },
  alert: {
    borderWidth: 1, borderRadius: theme.radius.control, padding: theme.space.s12, marginBottom: theme.space.s16,
    borderColor: cv('var(--danger)', theme.colors.danger) as any, backgroundColor: cv('var(--danger-10)', 'rgba(229,57,53,0.10)') as any,
  },
  alertText: { fontFamily: SANS, fontSize: 14, lineHeight: 20, color: cv('var(--fg)', theme.colors.textHi) as any },
  note: {
    borderWidth: 1, borderRadius: theme.radius.control, padding: theme.space.s12, marginBottom: theme.space.s16,
    borderColor: cv('var(--warn)', theme.colors.warn) as any, backgroundColor: cv('var(--warn-10)', 'rgba(232,146,10,0.10)') as any,
  },
  noteText: { fontFamily: SANS, fontSize: 14, lineHeight: 20, color: cv('var(--fg)', theme.colors.textHi) as any },
  fix: { marginTop: theme.space.s16, paddingTop: theme.space.s16, borderTopWidth: 1, borderTopColor: cv('var(--border)', theme.colors.border) as any },
  helper: { fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', theme.colors.textMid) as any, marginBottom: 8 },
  fixLinks: { flexDirection: 'row' as const, justifyContent: 'space-between' as const },
  textInput: {
    fontFamily: SANS, fontSize: 16, height: 48, paddingHorizontal: 12,
    color: cv('var(--fg)', theme.colors.textHi) as any,
    backgroundColor: cv('var(--panel-inset)', theme.colors.inputBg) as any,
    borderWidth: 1, borderRadius: theme.radius.control,
    borderColor: cv('var(--border)', theme.colors.border) as any,
  },
  field: { marginBottom: theme.space.s16 },
  fieldLabel: { ...FIELD_LABEL_TEXT, color: cv('var(--muted)', theme.colors.textMid) as any, marginBottom: 6 },
  input: {
    fontFamily: MONO_DATA, fontVariant: ['tabular-nums' as const], fontSize: 28, letterSpacing: 8,
    textAlign: 'center' as const, height: 60, paddingHorizontal: 12,
    color: cv('var(--fg)', theme.colors.textHi) as any,
    backgroundColor: cv('var(--panel-inset)', theme.colors.inputBg) as any,
    borderWidth: 1, borderRadius: theme.radius.control,
    borderColor: cv('var(--border-str)', theme.colors.borderHighlight) as any,
  },
  inputFocused: { borderColor: cv('var(--fg)', theme.colors.textHi) as any },
  error: { fontFamily: SANS, fontSize: 13, color: cv('var(--danger)', theme.colors.danger) as any, marginBottom: theme.space.s12 },
  notice: { fontFamily: SANS, fontSize: 13, color: cv('var(--fg)', theme.colors.textHi) as any, marginBottom: theme.space.s12 },
  btn: {
    height: 48, alignItems: 'center' as const, justifyContent: 'center' as const,
    borderWidth: 1, borderRadius: theme.radius.control, borderColor: BUTTON_EDGE, backgroundColor: BUTTON_FILL,
  },
  btnSecondary: { marginTop: theme.space.s12 },
  btnDisabled: { opacity: 0.6 },
  btnLabel: { ...BUTTON_TEXT, color: cv('var(--fg)', theme.colors.textHi) as any },
  hint: { fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', theme.colors.textMid) as any, marginTop: theme.space.s16 },
  link: { marginTop: theme.space.s16, alignItems: 'center' as const, minHeight: 44, justifyContent: 'center' as const, paddingHorizontal: theme.space.s16 },
  linkLabel: { fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', theme.colors.textMid) as any, textDecorationLine: 'underline' as const },
}
