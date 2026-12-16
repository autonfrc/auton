import { normalizeAuditorCode } from '../../lib/auditors'
import { PasswordReveal, REVEAL_PAD } from '../../components/ui/PasswordReveal'
import { PageTitleHead } from '../../components/ui/PageTitleHead'
import { MONO_LABEL, SANS } from '../../lib/fonts'
import React, { useEffect, useState, useRef } from 'react'
import {
  View, Text, Pressable, TextInput, ScrollView, Platform,
} from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { guardContent, guardContentError, checkTexts, isBlockedCategory } from '../../lib/contentGuard'
import { theme } from '../../lib/theme'
import { Screen, Spinner } from '../../components/ui'
import { Captcha, CaptchaNotice, CAPTCHA_ENABLED, CAPTCHA_FAILED_MESSAGE, awaitCaptcha, type CaptchaHandle } from '../../components/ui/Captcha'
import { BLOCKED_REQUEST_MESSAGE, networkFailureMessage } from '../../lib/authError'
import { webFieldName } from '../../lib/webFieldName'
import { ExternalLink } from '../../components/ui/ExternalLink'
import { LEGAL_URL } from '../../lib/origins'
import { EmailCodeStep } from '../../components/ui/EmailCodeStep'
import { routeAfterSignIn } from '../../lib/postSignIn'
import { CheckRow, checkStyles } from '../../components/ui/CheckRow'
import { canonJoinCode } from '../../lib/joinCode'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'
const BG          = '#0C0D0F'
const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const MUTED_50    = MUTED + '80'
const BORDER      = '#2C3540'
const BORDER_STR  = '#3B4652'
const PANEL_INSET = '#161A20'
const PANEL_RAISED = '#262E37'
// Pure zero-chroma grey (no hue) for CTA borders — deliberately bypasses
// cv()/--border-str, which carries the palette's normal blue-grey lean.
const NEUTRAL_BORDER = '#4A4A4A'

interface FieldProps {
  label: string
  value: string
  onChangeText: (v: string) => void
  containerStyle?: object
  [key: string]: unknown
}

function Field({ label, value, onChangeText, containerStyle, name, style, secureTextEntry, ...rest }: FieldProps) {
  const [focused, setFocused] = useState(false)
  // A password field gets the show / hide toggle (hidden by default).
  const input = (hidden?: boolean) => (
    <TextInput
      ref={typeof name === 'string' ? webFieldName(name) : undefined}
      style={[s.input, style as object, secureTextEntry ? { paddingRight: REVEAL_PAD } : null, IS_WEB && ({ outline: 'none' } as any), focused && s.inputFocused]}
      value={value}
      onChangeText={onChangeText}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
      secureTextEntry={secureTextEntry ? hidden : undefined}
      {...rest}
    />
  )
  return (
    <View style={[s.field, containerStyle]}>
      <Text style={s.fieldLabel}>{label}</Text>
      {secureTextEntry ? <PasswordReveal>{(h) => input(h)}</PasswordReveal> : input()}
    </View>
  )
}

// Three sign-up paths (CTO Phase 3). Every account is created already on a
// team, or with a pending team claim; there is no teamless sign-up.
//   team_admin  a teacher or staff member sets up their school's team. A person
//               reviews the claim (support inbox) before the team goes live.
//   mentor      an adult joins with the mentor code
//               and waits for the team admin's approval.
//   student     joins with the team's student code, 13 or older.
// The path's fields go to Supabase as sign-up metadata. handle_new_user()
// (migration 149) checks them in the same transaction as the account, so a
// wrong code means no account is created. Email confirmation and Turnstile
// apply to all three.
type SignupPath = 'team_admin' | 'mentor' | 'student' | 'auditor'
const PATHS: SignupPath[] = ['team_admin', 'mentor', 'student']
// Auditors (migration 192) are invited by a team admin with a one-time code; the
// path is a small link under the three cards, or ?as=auditor.
const ALL_PATHS: SignupPath[] = [...PATHS, 'auditor']

const PATH_COPY: Record<SignupPath, { chip: string; title: string; body: string }> = {
  team_admin: {
    chip: 'TEAM ADMIN',
    title: "Set up your school's team",
    body: 'For a teacher or staff member of the school or organization the team belongs to. You must be an adult (18+) and authorized by the school. We review every team before it goes live.',
  },
  mentor: {
    chip: 'MENTOR',
    title: 'Join your team as a mentor',
    body: "For adults (18+). Enter the mentor code from your team admin. You'll have access once the team admin approves you.",
  },
  student: {
    chip: 'STUDENT',
    title: 'Join your team as a student',
    body: 'Enter the student code from your mentor or team admin. You must be 13 or older.',
  },
  auditor: {
    chip: 'AUDITOR',
    title: "Read a team's chat as an auditor",
    body: "For adults (18+) a team admin invited, for example a district or school official. You can read the team's chat and its unsent and edited messages, and nothing else. You can't post.",
  },
}

const NO_CODE_MESSAGE = "Ask your mentor or team admin for your team's student code."
const MAX_NOTE = 500

// Same rule as claim-team-start: accept a bare domain and add https://.
const DOMAIN_LIKE_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,24}(\/\S*)?$/i
function normalizeVerificationLink(raw: string): string | null {
  const stripped = raw.trim().replace(/^https?:\/\//i, '')
  if (!stripped || /\s/.test(stripped) || !DOMAIN_LIKE_RE.test(stripped)) return null
  return `https://${stripped}`
}

const normCode = (v: string) => v.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 12)

type TeamCheck = { status: 'idle' | 'checking' | 'ok' | 'taken' | 'missing'; name?: string }

// The tab and search title for each sign-up path (owner, 2026-11-16).
const REGISTER_TITLES: Record<string, string> = {
  student: 'Join as a student · AUTON',
  mentor: 'Join as a mentor · AUTON',
  team_admin: 'Set up your team · AUTON',
  auditor: 'Join as an auditor · AUTON',
  none: 'Create an account · AUTON',
}

export default function Register() {
  const { as: asParam } = useLocalSearchParams<{ as?: string }>()
  // ?as= picks a path from the landing site's buttons; otherwise the visitor chooses.
  const initialPath: SignupPath | null = (ALL_PATHS as string[]).includes(asParam ?? '') ? asParam as SignupPath : null
  const [path, setPath] = useState<SignupPath | null>(initialPath)

  const [firstName, setFirstName] = useState('')
  const [lastName, setLastName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [agreed, setAgreed] = useState(false)
  // student / mentor
  const [code, setCode] = useState('')
  const [adultConfirmed, setAdultConfirmed] = useState(false)
  // team admin
  const [teamNumber, setTeamNumber] = useState('')
  const [teamCheck, setTeamCheck] = useState<TeamCheck>({ status: 'idle' })
  const [organization, setOrganization] = useState('')
  const [title, setTitle] = useState('')
  const [schoolEmail, setSchoolEmail] = useState('')
  const [verificationLink, setVerificationLink] = useState('')
  const [note, setNote] = useState('')
  const [authorized, setAuthorized] = useState(false)
  const [administrationAware, setAdministrationAware] = useState(false)

  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const [registeredEmail, setRegisteredEmail] = useState('')
  const [captchaToken, setCaptchaToken] = useState<string | null>(null)
  const captchaRef = useRef<CaptchaHandle>(null)
  const [verifying, setVerifying] = useState(false)

  function choosePath(next: SignupPath | null) {
    setPath(next)
    setError('')
  }

  // Team admin: look the team up as the number is typed, so a team that is
  // already on Auton is caught before the form is filled in. teams is public
  // reference data (teams_public_read). The database checks again at sign-up.
  useEffect(() => {
    if (path !== 'team_admin') return
    const n = parseInt(teamNumber, 10)
    if (!n) { setTeamCheck({ status: 'idle' }); return }
    let live = true
    setTeamCheck({ status: 'checking' })
    const t = setTimeout(async () => {
      const { data } = await supabase.from('teams').select('name, status').eq('team_number', n).maybeSingle()
      if (!live) return
      if (!data) setTeamCheck({ status: 'missing' })
      else setTeamCheck({ status: data.status === 'active' ? 'taken' : 'ok', name: data.name })
    }, 350)
    return () => { live = false; clearTimeout(t) }
  }, [teamNumber, path])

  function validate(): string | null {
    if (!firstName.trim()) return 'First name is required.'
    if (!lastName.trim()) return 'Last name is required.'
    if (!email.trim()) return 'Email is required.'
    if (password.length < 8) return 'Password must be at least 8 characters.'
    if (password !== confirmPassword) return 'Passwords do not match.'
    if (path === 'student') {
      if (!code.trim()) return NO_CODE_MESSAGE
      if (!agreed) return 'You must be 13 or older to use AUTON. Tick the box to confirm your age and accept the policies.'
    }
    if (path === 'mentor') {
      if (!code.trim()) return 'Enter the mentor code from your team admin.'
      if (!adultConfirmed) return 'Mentors must be adults. Confirm that you are 18 or older.'
      if (!agreed) return 'Accept the policies to create an account.'
    }
    if (path === 'auditor') {
      if (normalizeAuditorCode(code).length !== 10) return 'Enter the 10-character auditor code from the team admin.'
      if (!adultConfirmed) return 'Auditors must be adults. Confirm that you are 18 or older.'
      if (!agreed) return 'Accept the policies to create an account.'
    }
    if (path === 'team_admin') {
      if (!parseInt(teamNumber, 10)) return 'Enter your FRC team number.'
      if (teamCheck.status === 'missing') return `Team ${teamNumber} was not found. Check the number.`
      if (teamCheck.status === 'taken') return `Team ${teamNumber} is already on AUTON. Ask your team admin for the student or mentor code.`
      if (!organization.trim()) return 'Enter your school or organization name.'
      if (!title.trim()) return 'Enter your title or role there.'
      if (schoolEmail.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(schoolEmail.trim())) return 'Enter a valid school email, or leave it empty.'
      if (!normalizeVerificationLink(verificationLink)) return 'Enter a link that includes a domain, like yourteam.org or instagram.com/yourteam.'
      if (!note.trim()) return 'Add a brief note for the reviewer.'
      if (note.length > MAX_NOTE) return `The note must be ${MAX_NOTE} characters or fewer.`
      if (!authorized || !administrationAware) return 'Both confirmations are required to set up a team.'
      if (!agreed) return 'Accept the policies to create an account.'
    }
    return null
  }

  function pathMetadata(): Record<string, string> {
    if (path === 'student') return { signup_kind: 'student', join_code: canonJoinCode(code) }
    if (path === 'mentor') return { signup_kind: 'mentor', mentor_code: canonJoinCode(code), adult_confirmed: 'true' }
    if (path === 'auditor') return { signup_kind: 'auditor', auditor_code: normalizeAuditorCode(code), adult_confirmed: 'true' }
    return {
      signup_kind: 'team_admin',
      team_number: String(parseInt(teamNumber, 10)),
      organization: organization.trim(),
      title: title.trim(),
      school_email: schoolEmail.trim().toLowerCase(),
      verification_link: normalizeVerificationLink(verificationLink) ?? '',
      note: note.trim(),
      adult_confirmed: 'true',
      administration_aware: 'true',
    }
  }

  // What a rejected sign-up most likely means, by path. GoTrue reports every
  // error raised in handle_new_user() as the same generic "Database error
  // saving new user", and the name filter was already checked on this device.
  function pathFailureMessage(): string {
    if (path === 'student') return `That student code isn't valid. ${NO_CODE_MESSAGE}`
    if (path === 'mentor') return "That mentor code isn't valid. Ask your team admin for the mentor code."
    if (path === 'auditor') return "That auditor code isn't valid or has expired. Ask the team admin for a new one."
    return `Team ${teamNumber} can't be claimed: it may already be set up on Auton, or a detail is missing. Contact support@autonfrc.com if this is your team.`
  }

  async function handleRegister() {
    const problem = validate()
    if (problem) { setError(problem); return }
    const trimFirst = firstName.trim()
    const trimLast  = lastName.trim()
    const displayName = `${trimFirst} ${trimLast}`

    // First and last name become the display name shown to the team. The joined
    // name is checked too ("Kill" + "Yourself" passes each field alone).
    const extra = path === 'team_admin' ? [organization, title, note] : []
    if (!(await guardContent(firstName, lastName, displayName, ...extra))) return

    setLoading(true)
    setError('')
    // Turnstile starts when the form opens; a submit before its token arrives
    // waits for it (VERIFYING... on the button). The captcha is still required.
    const token = await awaitCaptcha(captchaRef, setVerifying)
    if (CAPTCHA_ENABLED && !token) { setLoading(false); setError(CAPTCHA_FAILED_MESSAGE); return }

    let signUpError: Awaited<ReturnType<typeof supabase.auth.signUp>>['error']
    try {
      ({ error: signUpError } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          captchaToken: token ?? undefined,
          data: {
            first_name: trimFirst,
            last_name: trimLast,
            display_name: displayName,
            // The age attestation timestamp (13+ for everyone; mentors and team
            // admins also confirm 18+ above). handle_new_user() validates it.
            age_verified_at: new Date().toISOString(),
            ...pathMetadata(),
          },
        },
      }))
    } catch (thrown) {
      captchaRef.current?.reset()
      setLoading(false)
      setError(networkFailureMessage(thrown) ?? BLOCKED_REQUEST_MESSAGE)
      return
    }

    setLoading(false)

    if (signUpError) {
      // The captcha token is single-use and now spent.
      captchaRef.current?.reset()
      const networkMessage = networkFailureMessage(signUpError)
      if (networkMessage) { setError(networkMessage); return }
      if (/Database error saving new user/i.test(signUpError.message)) {
        const category = await checkTexts([displayName], { flag: false })
        if (isBlockedCategory(category)) { guardContentError({ category }); return }
        setError(pathFailureMessage())
        return
      }
      setError(guardContentError(signUpError) ? '' : signUpError.message)
      return
    }

    setRegisteredEmail(email.trim())
    setDone(true)
  }

  if (done) {
    return (
      <Screen variant="auth" keyboard>
        <PageTitleHead title="Enter your code · AUTON" />
        <ScrollView style={s.scroll} contentContainerStyle={s.container} keyboardShouldPersistTaps="handled">
          <View style={s.column}>
            <Text style={s.title}>Check Your Email</Text>
            <EmailCodeStep
              email={registeredEmail}
              type="signup"
              sentNow
              password={password}
              onEmailChanged={(next) => { setRegisteredEmail(next); setEmail(next) }}
              onVerified={async () => {
                const { data } = await supabase.auth.getUser()
                if (data.user) await routeAfterSignIn(data.user.id)
              }}
              onStartAgain={() => { setDone(false); setRegisteredEmail(''); captchaRef.current?.reset() }}
            />
            <Text style={s.hint} testID="signup-done-next">
              {path === 'student'
                ? "That's the last step: you're on your team as soon as your code is accepted."
                : path === 'mentor'
                  ? "Then your team admin approves you (mentors must be adults). There's nothing else for you to do; you'll have access as soon as they approve."
                  : path === 'auditor'
                    ? "That's the last step: you can read the team's chat as soon as your code is accepted."
                    : `Once your code is accepted, your claim for Team ${teamNumber} goes to our review team. There's nothing else for you to do: we usually review within 1-2 business days, you become the team admin when it's approved, and we email you.`}
            </Text>
          </View>
        </ScrollView>
      </Screen>
    )
  }

  const signInHref = '/(auth)/login' as never

  // ── Step 1: choose a path ─────────────────────────────────────────────────
  if (!path) {
    return (
      <Screen keyboard>
        <PageTitleHead title={REGISTER_TITLES.none} />
        <ScrollView style={s.scroll} contentContainerStyle={s.container} keyboardShouldPersistTaps="handled">
          <Pressable onPress={goBack} style={s.backBtn} testID="register-back" accessibilityRole="button" accessibilityLabel="Back">
            <View style={s.backChip}>
              <Text style={s.backLabel}>‹ Back</Text>
            </View>
          </Pressable>
          <View style={s.column}>
          <Text style={s.title}>Create Account</Text>
          <Text style={s.sub}>Every Auton account belongs to a team. Choose how you're joining.</Text>
          {PATHS.map((p) => (
            <Pressable
              key={p}
              testID={`signup-path-${p}`}
              accessibilityRole="button"
              onPress={() => choosePath(p)}
              style={({ pressed }) => [s.pathCard, pressed && { opacity: 0.75 }]}
            >
              <Text style={s.pathChip}>{PATH_COPY[p].chip}</Text>
              <Text style={s.pathTitle}>{PATH_COPY[p].title}</Text>
              <Text style={s.pathBody}>{PATH_COPY[p].body}</Text>
            </Pressable>
          ))}
          <Pressable onPress={() => choosePath('auditor')} style={s.link} testID="signup-path-auditor" accessibilityRole="button">
            <Text style={s.linkLabel}>I have an auditor code</Text>
          </Pressable>
          <Pressable onPress={() => router.replace(signInHref)} style={s.link}>
            <Text style={s.linkLabel}>Already have an account? Sign in</Text>
          </Pressable>
          </View>
        </ScrollView>
      </Screen>
    )
  }

  // ── Step 2: the path's form ───────────────────────────────────────────────
  const copy = PATH_COPY[path]
  return (
    <Screen keyboard>
      <PageTitleHead title={REGISTER_TITLES[path ?? 'none']} />
      <ScrollView style={s.scroll} contentContainerStyle={s.container} keyboardShouldPersistTaps="handled">
        <Pressable
          onPress={() => (initialPath ? goBack() : choosePath(null))}
          style={s.backBtn}
          testID="register-back"
          accessibilityRole="button"
          accessibilityLabel="Back"
        >
          <View style={s.backChip}>
            <Text style={s.backLabel}>‹ Back</Text>
          </View>
        </Pressable>
        <View style={s.column}>
        <Text style={s.pathChip} testID="signup-form-path">{copy.chip}</Text>
        <Text style={s.title}>{copy.title}</Text>
        <Text style={s.sub}>{copy.body}</Text>

        {path === 'mentor' && (
          <View style={s.notice} testID="signup-mentor-adult-notice">
            <Text style={s.noticeText}>
              Mentors must be adults (18 or older), approved by the team admin. Your account stays pending until the team admin approves you.
            </Text>
          </View>
        )}

        <View style={s.nameRow}>
          <Field id="first-name" name="first-name" label="First Name" value={firstName} onChangeText={setFirstName}
            autoCapitalize="words" autoComplete="given-name" placeholder="First" maxLength={100} containerStyle={s.nameField} />
          <Field id="last-name" name="last-name" label="Last Name" value={lastName} onChangeText={setLastName}
            autoCapitalize="words" autoComplete="family-name" placeholder="Last" maxLength={100} containerStyle={s.nameField} />
        </View>
        <Text style={s.hint}>Use the name your teammates know you by. This is visible to your whole team.</Text>

        <Field id="email" name="email" label="Email" value={email} onChangeText={setEmail}
          autoCapitalize="none" autoComplete="email" keyboardType="email-address" placeholder="you@example.com" />
        <Field id="new-password" name="new-password" label="Password" value={password} onChangeText={setPassword}
          secureTextEntry autoComplete="new-password" placeholder="At least 8 characters" />
        <Field id="confirm-password" name="confirm-password" label="Confirm Password" value={confirmPassword} onChangeText={setConfirmPassword}
          secureTextEntry autoComplete="new-password" placeholder="Re-enter your password" />

        {path === 'student' && (
          <>
            <Field id="join-code" name="join-code" testID="signup-join-code" label="Student Code" value={code}
              onChangeText={(v: string) => setCode(normCode(v))} autoCapitalize="characters" autoCorrect={false}
              placeholder="e.g. KD7PXH3RW" />
            <Text style={s.hint} testID="signup-no-code-hint">No code? {NO_CODE_MESSAGE}</Text>
          </>
        )}

        {path === 'mentor' && (
          <Field id="mentor-code" name="mentor-code" testID="signup-mentor-code" label="Mentor Code" value={code}
            onChangeText={(v: string) => setCode(normCode(v))} autoCapitalize="characters" autoCorrect={false}
            placeholder="From your team admin" />
        )}

        {path === 'auditor' && (
          <Field id="auditor-code" name="auditor-code" testID="signup-auditor-code" label="Auditor Code" value={code}
            onChangeText={(v: string) => setCode(normCode(v))} autoCapitalize="characters" autoCorrect={false}
            placeholder="From the team admin" />
        )}

        {path === 'team_admin' && (
          <>
            <Field id="team-number" name="team-number" testID="signup-team-number" label="FRC Team Number" value={teamNumber}
              onChangeText={(v: string) => setTeamNumber(v.replace(/[^0-9]/g, '').slice(0, 6))}
              keyboardType="number-pad" inputMode="numeric" placeholder="e.g. 4456" />
            {teamCheck.status !== 'idle' && (
              <Text testID="signup-team-check" style={[s.hint, (teamCheck.status === 'taken' || teamCheck.status === 'missing') && { color: cv('var(--danger)', theme.colors.danger) as any }]}>
                {teamCheck.status === 'checking' ? 'Looking up the team…'
                  : teamCheck.status === 'ok' ? `Team ${teamNumber}: ${teamCheck.name}`
                  : teamCheck.status === 'taken' ? `Team ${teamNumber} is already on AUTON. Ask your team admin for the student or mentor code.`
                  : `Team ${teamNumber} was not found.`}
              </Text>
            )}
            <Field id="organization" name="organization" testID="signup-organization" label="School or Organization" value={organization}
              onChangeText={setOrganization} autoCapitalize="words" placeholder="e.g. Lincoln High School" maxLength={120} />
            <Field id="org-title" name="org-title" testID="signup-title" label="Your Title or Role There" value={title}
              onChangeText={setTitle} autoCapitalize="words" placeholder="e.g. Engineering Teacher, Robotics Coach" maxLength={80} />
            <Field id="school-email" name="school-email" testID="signup-school-email" label="School Email (If Different)" value={schoolEmail}
              onChangeText={setSchoolEmail} autoCapitalize="none" keyboardType="email-address" placeholder="you@school.edu" />
            <Field id="verification-link" name="verification-link" testID="signup-verification-link" label="Verification Link" value={verificationLink}
              onChangeText={setVerificationLink} autoCapitalize="none" keyboardType="url" placeholder="school.edu/staff or yourteam.org/about" />
            <Text style={s.hint}>A page that shows your name alongside the school or the team: a staff directory, a team page, or the team's social account.</Text>
            <Field id="note" name="note" testID="signup-note" label="Note for the Reviewer" value={note} onChangeText={setNote}
              placeholder="Anything that helps us confirm you represent this team." multiline
              containerStyle={{ marginBottom: 4 }} style={s.inputMultiline} />
            <Text style={[s.counter, note.length > MAX_NOTE && { color: cv('var(--danger)', theme.colors.danger) as any }]}>{note.length}/{MAX_NOTE}</Text>
          </>
        )}

        <View style={s.checkboxSection}>
          {(path === 'mentor' || path === 'auditor') && (
            <CheckRow testID="signup-adult-check" checked={adultConfirmed} onToggle={() => setAdultConfirmed((v) => !v)}>
              I am 18 or older.
            </CheckRow>
          )}
          {path === 'team_admin' && (
            <>
              <CheckRow testID="signup-admin-authorized" checked={authorized} onToggle={() => setAuthorized((v) => !v)}>
                I am an adult (18+) and an authorized administrator or representative of {organization.trim() || 'the school or organization above'}.
              </CheckRow>
              <CheckRow testID="signup-admin-aware" checked={administrationAware} onToggle={() => setAdministrationAware((v) => !v)}>
                The school or organization's administration knows this team is using AUTON.
              </CheckRow>
            </>
          )}
          <CheckRow testID="signup-terms" checked={agreed} onToggle={() => setAgreed((v) => !v)}>
            {path === 'student' ? 'I confirm that I am 13 years of age or older, and I agree to ' : 'I agree to '}
            Auton's{' '}
            <ExternalLink href={LEGAL_URL.terms} style={checkStyles.link}>Terms of Service</ExternalLink>
            {', '}
            <ExternalLink href={LEGAL_URL.privacy} style={checkStyles.link}>Privacy Policy</ExternalLink>
            {', and '}
            <ExternalLink href={LEGAL_URL.guidelines} style={checkStyles.link}>Community Guidelines</ExternalLink>
            .
          </CheckRow>
        </View>

        <Captcha ref={captchaRef} onToken={setCaptchaToken} />

        {error ? <Text style={s.error} testID="signup-error">{error}</Text> : null}

        <Pressable
          onPress={handleRegister}
          disabled={loading}
          testID="signup-submit"
          style={[s.btn, loading && s.btnDisabled]}
        >
          {verifying ? <Text style={s.btnLabel}>VERIFYING…</Text> : loading ? <Spinner size="small" /> : <Text style={s.btnLabel}>{path === 'team_admin' ? 'CREATE ACCOUNT AND SUBMIT CLAIM' : 'CREATE ACCOUNT'}</Text>}
        </Pressable>
        <CaptchaNotice captchaRef={captchaRef} />

        <Pressable onPress={() => router.replace(signInHref)} style={s.link}>
          <Text style={s.linkLabel}>Already have an account? Sign in</Text>
        </Pressable>
        </View>
      </ScrollView>
    </Screen>
  )
}

// Back from sign-up. A visitor can arrive from the landing site (browser
// history, not the app's router) or from the sign-in screen, so on web the
// browser's own history is the source of truth. With no history at all (a
// pasted link), fall back to the sign-in screen.
function goBack() {
  if (IS_WEB && typeof window !== 'undefined' && window.history.length > 1) {
    window.history.back()
    return
  }
  if (!IS_WEB && router.canGoBack()) {
    router.back()
    return
  }
  router.replace('/(auth)/login')
}

const s = {
  // The scroll area spans the whole window (its scrollbar sits at the window's
  // edge and the Back button at the page's left); the form itself is a
  // centred column, wide enough for desktop and full width on a phone.
  scroll: { flex: 1 as const, width: '100%' as const },
  container: {
    padding: theme.space.s24, paddingTop: theme.space.s24, paddingBottom: 40, backgroundColor: cv('var(--bg)', BG) as any,
  },
  column: { width: '100%' as const, maxWidth: 640, alignSelf: 'center' as const, paddingTop: theme.space.s16 },
  // Real 44px touch target; the visible chip inside is smaller (same shape
  // as CompBackButton).
  backBtn: {
    minHeight: 44, minWidth: 44, justifyContent: 'center' as const, alignItems: 'flex-start' as const,
    alignSelf: 'flex-start' as const, marginBottom: theme.space.s16,
  },
  backChip: {
    paddingVertical: 5, paddingHorizontal: 10, borderWidth: 1, borderRadius: theme.radius.control,
    borderColor: cv('var(--border-str)', BORDER_STR) as any,
  },
  backLabel: { textTransform: 'uppercase' as const,
    fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600' as const, letterSpacing: 0.5,
    color: cv('var(--muted)', MUTED) as any,
  },
  title: {
    fontFamily: SANS, fontSize: 28, fontWeight: '700' as const, letterSpacing: -0.5,
    color: cv('var(--fg)', FG) as any, marginBottom: theme.space.s8,
  },
  sub: {
    fontFamily: SANS, fontSize: 15, color: cv('var(--muted)', MUTED) as any, marginBottom: theme.space.s24,
  },
  hint: {
    fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any, marginBottom: theme.space.s16,
  },
  nameRow: { flexDirection: 'row' as const, gap: theme.space.s16 },
  nameField: { flex: 1, minWidth: 0 },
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
  checkboxSection: { marginTop: theme.space.s8, marginBottom: theme.space.s16, gap: theme.space.s12 },
  pathCard: {
    borderWidth: 1, borderColor: cv('var(--border-str)', BORDER_STR) as any, borderRadius: theme.radius.panel,
    padding: theme.space.s16, marginBottom: theme.space.s12, gap: 6,
  },
  pathChip: {
    fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600' as const, letterSpacing: 0.5,
    color: cv('var(--muted)', MUTED) as any,
  },
  pathTitle: { fontFamily: SANS, fontSize: 17, fontWeight: '600' as const, color: cv('var(--fg)', FG) as any },
  pathBody: { fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', MUTED) as any },
  notice: {
    borderWidth: 1, borderColor: cv('var(--border-str)', BORDER_STR) as any, borderRadius: theme.radius.panel,
    padding: theme.space.s12, marginBottom: theme.space.s16,
  },
  noticeText: { fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--fg)', FG) as any },
  inputMultiline: {
    height: 110, paddingTop: theme.space.s12, paddingBottom: theme.space.s12,
    textAlignVertical: 'top' as const,
    ...(IS_WEB ? { resize: 'vertical' as any } : null),
  },
  counter: {
    fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any,
    textAlign: 'right' as const, marginBottom: theme.space.s16,
  },
  error: { fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any, marginBottom: theme.space.s12 },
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
  linkLabel: { fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any },
}
