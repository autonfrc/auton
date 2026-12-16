import { MONO_DATA, MONO_LABEL, SANS } from '../../lib/fonts'
import { H1 } from '../../lib/a11y'
// Team claim for an account that already exists and has no team (a new person
// claims at sign-up, on the team admin path). The same fields and the same two
// confirmations: a team is set up by an authorized adult representative of its
// school or organization, with the administration's knowledge. Every claim is
// manual_review + pending, and a person reviews it.
import React, { useState } from 'react'
import {
  View,
  Text,
  Pressable,
  Platform,
  TextInput,
} from 'react-native'
import { useSsrSafeWindowDimensions } from '../../lib/useHydrated'
import { router } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { readFnPayload } from '../../lib/fnError'
import { guardContent } from '../../lib/contentGuard'
import { theme } from '../../lib/theme'
import { PageContainer, Spinner } from '../../components/ui'
import { PAGE_TITLE, titleInset } from '../../lib/pageHeader'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'
const BG          = '#1A1D23'
const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const BORDER      = '#2C3540'
const BORDER_STR  = '#3B4652'
const SURFACE_ALT = '#262E37'
const TEXT_LOW    = '#636C78'

const MAX_NOTE = 500

// Claimers paste a link with no scheme almost every time ("instagram.com/1234frc",
// not "https://instagram.com/1234frc") — requiring http(s):// up front just produces
// submit-button confusion for zero benefit, since we can add the scheme ourselves.
// Still reject anything that isn't domain-shaped (must end in a dot + letters-only
// TLD) so this can't become a "type anything" field.
const DOMAIN_LIKE_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,24}(\/\S*)?$/i

function normalizeVerificationLink(raw: string): string | null {
  const stripped = raw.trim().replace(/^https?:\/\//i, '')
  if (!stripped || /\s/.test(stripped) || !DOMAIN_LIKE_RE.test(stripped)) return null
  return `https://${stripped}`
}

type TeamResult = {
  team_number: number
  name: string
  city: string | null
  state_prov: string | null
  country: string | null
}

// Standard text-entry treatment: surfaceAlt fill, grey border at rest, white
// border on focus, outline suppressed on web so the browser default never
// shows through. See CLAUDE.md.
function Field({
  label, value, onChangeText, placeholder, multiline, hint, ...rest
}: {
  label: string
  value: string
  onChangeText: (v: string) => void
  placeholder?: string
  multiline?: boolean
  hint?: string
  [key: string]: unknown
}) {
  const [focused, setFocused] = useState(false)
  const styles = makeStyles()
  return (
    <View>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholder={placeholder}
        placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
        multiline={multiline}
        style={[
          styles.input,
          multiline && styles.inputMultiline,
          IS_WEB && ({ outline: 'none' } as any),
          focused && styles.inputFocused,
        ]}
        {...rest}
      />
      {!!hint && <Text style={styles.hint}>{hint}</Text>}
    </View>
  )
}

// The claim's two confirmations. Neutral bordered box, never a blue fill.
function ConfirmRow({ checked, onToggle, children, testID }: {
  checked: boolean; onToggle: () => void; children: React.ReactNode; testID?: string
}) {
  const styles = makeStyles()
  return (
    <Pressable
      testID={testID}
      onPress={onToggle}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space.s12 }}
    >
      <View style={[styles.checkBox, checked && styles.checkBoxOn]}>
        {checked ? <Text style={styles.checkMark}>✓</Text> : null}
      </View>
      <Text style={styles.checkText}>{children}</Text>
    </Pressable>
  )
}

export default function ClaimTeam() {
  const { width: headerWidth } = useSsrSafeWindowDimensions()
  const styles = makeStyles()

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
      <View style={styles.header}>
        <Text {...H1} style={[styles.headerTitle, { paddingLeft: titleInset(headerWidth) }]}>Claim a Team</Text>
      </View>
      <ClaimFlow />
    </View>
  )
}

// Exported so /entry can mount it alongside JoinFlow and keep both alive
// across a switch. This route stays for deep links and the teamless guard.
export function ClaimFlow() {
  const styles = makeStyles()
  const { width: screenWidth } = useSsrSafeWindowDimensions()
  const compactBack = screenWidth <= 390

  const [query, setQuery] = useState('')
  const [queryFocused, setQueryFocused] = useState(false)
  const [results, setResults] = useState<TeamResult[]>([])
  const [searched, setSearched] = useState(false)
  const [searching, setSearching] = useState(false)
  const [selected, setSelected] = useState<TeamResult | null>(null)

  const [organization, setOrganization] = useState('')
  const [title, setTitle] = useState('')
  const [schoolEmail, setSchoolEmail] = useState('')
  const [verificationLink, setVerificationLink] = useState('')
  const [note, setNote] = useState('')
  const [authorized, setAuthorized] = useState(false)
  const [administrationAware, setAdministrationAware] = useState(false)

  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [doneEmail, setDoneEmail] = useState('')

  async function search() {
    const q = query.trim()
    if (!q) return
    setSearching(true)
    setResults([])

    const numQuery = parseInt(q, 10)
    let qb = supabase
      .from('teams')
      .select('team_number, name, city, state_prov, country')
      .order('team_number')
      .limit(20)

    if (!isNaN(numQuery)) qb = qb.eq('team_number', numQuery)
    else qb = qb.ilike('name', `%${q}%`)

    const { data } = await qb
    setResults((data as TeamResult[]) ?? [])
    setSearched(true)
    setSearching(false)
  }

  async function submitClaim() {
    if (!selected) return
    if (!organization.trim()) { setError('Enter your school or organization name.'); return }
    if (!title.trim()) { setError('Enter your title or role there.'); return }
    if (schoolEmail.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(schoolEmail.trim())) {
      setError('Enter a valid school email, or leave it empty.')
      return
    }
    const normalizedLink = normalizeVerificationLink(verificationLink)
    if (!normalizedLink) {
      setError('Enter a link that includes a domain, like yourteam.org or instagram.com/yourteam.')
      return
    }
    if (!note.trim()) { setError('Add a brief note.'); return }
    if (note.length > MAX_NOTE) { setError(`Note must be ${MAX_NOTE} characters or fewer.`); return }
    if (!authorized || !administrationAware) { setError('Both confirmations are required to set up a team.'); return }
    if (!(await guardContent(organization, title, note))) return

    setError('')
    setSubmitting(true)

    const { data, error: fnErr } = await supabase.functions.invoke('claim-team-start', {
      body: {
        team_number: selected.team_number,
        organization: organization.trim(),
        title: title.trim(),
        school_email: schoolEmail.trim(),
        verification_link: normalizedLink,
        note: note.trim(),
        adult_confirmed: true,
        administration_aware: true,
      },
    })
    setSubmitting(false)

    // Every rejection from claim-team-start is a 4xx, and invoke() leaves
    // `data` null for those; readFnPayload recovers the server's message.
    const payload = await readFnPayload(data, fnErr)

    if (payload?.status === 'pending') {
      setDoneEmail('the email address on your account')
      return
    }
    setError(payload?.error ?? 'Could not submit your claim. Try again.')
  }

  if (doneEmail) {
    return (
      <PageContainer readable>
        <Text style={styles.sectionTitle}>Claim Submitted</Text>
        <Text style={styles.bodyText}>
          Your claim has been submitted. We'll review and respond to{' '}
          <Text style={styles.bold}>{doneEmail}</Text> within 1-2 business days.
        </Text>
        <Text style={styles.bodyText}>
          Once approved, we'll email you a link to finish setup and become the team admin. Then share your team's student code and mentor code from the Roster page.
        </Text>
        <View style={styles.btnRow}>
          <Pressable onPress={() => router.replace('/home')} style={styles.btn}>
            <Text style={styles.btnLabel}>GO TO HOME</Text>
          </Pressable>
        </View>
      </PageContainer>
    )
  }

  if (selected) {
    const overLimit = note.length > MAX_NOTE
    return (
      <PageContainer readable>
        <Pressable onPress={() => setSelected(null)} style={styles.backInlineOuter}>
          <View style={[styles.backInline, compactBack && styles.backInlineCompact]}>
            <Text style={[styles.backInlineText, compactBack && styles.backInlineTextCompact]}>
              ‹ Back to search
            </Text>
          </View>
        </Pressable>

        <View>
          <Text style={styles.sectionTitle}>Claim Team {selected.team_number}</Text>
          <Text style={styles.teamName}>{selected.name}</Text>
          {selected.city ? (
            <Text style={styles.teamLoc}>
              {[selected.city, selected.state_prov, selected.country].filter(Boolean).join(', ')}
            </Text>
          ) : null}
        </View>

        <Field
          label="School or Organization"
          value={organization}
          onChangeText={setOrganization}
          placeholder="e.g. Lincoln High School"
          autoCapitalize="words"
          maxLength={120}
        />

        <Field
          label="Your Title or Role There"
          value={title}
          onChangeText={setTitle}
          placeholder="e.g. Engineering Teacher, Robotics Coach"
          autoCapitalize="words"
          maxLength={80}
        />

        <Field
          label="School Email (If Different)"
          value={schoolEmail}
          onChangeText={setSchoolEmail}
          placeholder="you@school.edu"
          autoCapitalize="none"
          keyboardType="email-address"
        />

        <Field
          label="Verification Link"
          value={verificationLink}
          onChangeText={setVerificationLink}
          placeholder="yourteam.org/about"
          autoCapitalize="none"
          keyboardType="url"
          hint="A page that shows your name alongside the school or the team: a staff directory, a team page, or the team's social account."
        />

        <View>
          <Field
            label="Brief Note"
            value={note}
            onChangeText={setNote}
            placeholder="Anything that helps us confirm you represent this team."
            multiline
          />
          <Text style={[styles.counter, overLimit && styles.counterOver]}>
            {note.length}/{MAX_NOTE}
          </Text>
        </View>

        <ConfirmRow testID="claim-admin-authorized" checked={authorized} onToggle={() => setAuthorized((v) => !v)}>
          I am an adult (18+) and an authorized administrator or representative of {organization.trim() || 'the school or organization above'}.
        </ConfirmRow>
        <ConfirmRow testID="claim-admin-aware" checked={administrationAware} onToggle={() => setAdministrationAware((v) => !v)}>
          The school or organization's administration knows this team is using AUTON.
        </ConfirmRow>

        {!!error && <Text style={styles.error}>{error}</Text>}

        <View style={styles.btnRow}>
          <Pressable
            onPress={submitClaim}
            disabled={submitting}
            style={[styles.btn, submitting && { opacity: 0.6 }]}
          >
            {submitting
              ? <Spinner size="small" />
              : <Text style={styles.btnLabel}>SUBMIT CLAIM</Text>}
          </Pressable>
        </View>
      </PageContainer>
    )
  }

  return (
    <PageContainer readable>
      <Text style={styles.sectionTitle}>Find Your Team</Text>
      <Text style={styles.bodyText}>
        For a teacher or staff member of the school or organization the team belongs to. Every team is set up by an authorized adult representative of its school, with the administration's knowledge. We review every claim before the team goes live.
      </Text>
      <Text style={styles.hint}>
        One person claims the team and becomes its team admin. Mentors and students join afterwards with the team's codes.
      </Text>
      <View style={styles.searchRow}>
        <TextInput
          value={query}
          onChangeText={setQuery}
          onFocus={() => setQueryFocused(true)}
          onBlur={() => setQueryFocused(false)}
          placeholder="Team number or name"
          placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
          onSubmitEditing={search}
          style={[
            styles.input,
            styles.searchInput,
            IS_WEB && ({ outline: 'none' } as any),
            queryFocused && styles.inputFocused,
          ]}
        />
        <Pressable style={styles.searchBtn} onPress={search} disabled={searching}>
          {searching
            ? <Spinner size="small" />
            : <Text style={styles.searchBtnText}>SEARCH</Text>}
        </Pressable>
      </View>

      {/* Plain map, not a FlatList: this sits inside PageContainer's
          ScrollView, and a nested VirtualizedList applies touch-action:none
          on web, which swallows the scroll gesture. See CLAUDE.md. */}
      <View>
        {results.map((item, i) => (
          <View key={item.team_number}>
            {i > 0 && <View style={styles.separator} />}
            <Pressable
              style={({ pressed }) => [styles.resultRow, pressed && styles.resultRowPressed]}
              onPress={() => setSelected(item)}
            >
              <Text style={styles.resultNum}>{item.team_number}</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.resultName}>{item.name}</Text>
                {item.city ? (
                  <Text style={styles.resultLoc}>
                    {[item.city, item.state_prov].filter(Boolean).join(', ')}
                  </Text>
                ) : null}
              </View>
            </Pressable>
          </View>
        ))}
        {!searching && searched && results.length === 0 && (
          <Text style={styles.emptyText}>No teams found.</Text>
        )}
      </View>
    </PageContainer>
  )
}

function makeStyles() {
  return {
    header: {
      minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10,
      borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
      flexDirection: 'row' as const, alignItems: 'center' as const,
    },
    headerTitle: { ...PAGE_TITLE },
    sectionTitle: { fontFamily: SANS, fontSize: 18, fontWeight: '600' as const, color: cv('var(--fg)', FG) as any },
    bodyText: { fontFamily: SANS, fontSize: 15, color: cv('var(--muted)', MUTED) as any, lineHeight: 22 },
    bold: { color: cv('var(--fg)', FG) as any, fontWeight: '600' as const },
    teamName: { fontFamily: SANS, fontSize: 18, fontWeight: '600' as const, color: cv('var(--fg)', FG) as any, marginTop: theme.space.s4 },
    teamLoc: { fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any, marginTop: 2 },
    fieldLabel: {
      fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600' as const, letterSpacing: 0.5,
      color: cv('var(--muted)', MUTED) as any, marginBottom: 6,
    },
    input: {
      fontFamily: SANS, fontSize: 15,
      backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
      borderWidth: 1, borderColor: cv('var(--border-str)', theme.colors.borderHighlight) as any,
      borderRadius: theme.radius.control,
      color: cv('var(--fg)', FG) as any,
      paddingHorizontal: theme.space.s12, height: 44,
    },
    inputFocused: { borderColor: cv('var(--fg)', FG) as any },
    inputMultiline: {
      height: 120, paddingTop: theme.space.s12, paddingBottom: theme.space.s12,
      textAlignVertical: 'top' as const,
      ...(IS_WEB ? { resize: 'vertical' as any } : null),
    },
    counter: {
      fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any,
      textAlign: 'right' as const, marginTop: 6,
    },
    counterOver: { color: cv('var(--danger)', theme.colors.danger) as any },
    hint: { fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any, lineHeight: 18, marginTop: theme.space.s8 },
    checkBox: {
      width: 20, height: 20, borderWidth: 1, borderRadius: theme.radius.tag,
      borderColor: cv('var(--border)', BORDER) as any,
      alignItems: 'center' as const, justifyContent: 'center' as const,
    },
    checkBoxOn: { borderColor: cv('var(--border-str)', BORDER_STR) as any },
    checkMark: { fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, color: cv('var(--fg)', FG) as any },
    checkText: { flex: 1, fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', MUTED) as any },
    searchRow: { flexDirection: 'row' as const, gap: theme.space.s8, alignItems: 'center' as const },
    searchInput: { flex: 1 },
    searchBtn: {
      borderWidth: 1, borderRadius: theme.radius.control, borderColor: cv('var(--border-str)', BORDER_STR) as any,
      backgroundColor: 'transparent',
      paddingHorizontal: theme.space.s16, height: 48, justifyContent: 'center' as const,
    },
    searchBtnText: { fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, letterSpacing: 0.5, color: cv('var(--fg)', FG) as any },
    resultRow: {
      paddingVertical: theme.space.s12, paddingHorizontal: theme.space.s4,
      flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.space.s12,
    },
    resultRowPressed: { opacity: 0.7 },
    resultNum: { fontFamily: MONO_DATA, fontSize: 15, fontWeight: '600' as const, color: cv('var(--fg)', FG) as any, width: 52 },
    resultName: { fontFamily: SANS, fontSize: 15, color: cv('var(--fg)', FG) as any, fontWeight: '500' as const },
    resultLoc: { fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any, marginTop: 2 },
    separator: { height: 1, backgroundColor: cv('var(--border)', BORDER) as any },
    emptyText: { fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any, textAlign: 'center' as const, marginTop: theme.space.s24 },
    error: { fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any },
    btnRow: { flexDirection: 'row' as const },
    btn: {
      paddingVertical: 14, paddingHorizontal: theme.space.s24, alignItems: 'center' as const,
      borderWidth: 1, borderRadius: theme.radius.control, borderColor: cv('var(--border-str)', BORDER_STR) as any,
      backgroundColor: 'transparent',
    },
    btnLabel: { fontFamily: MONO_LABEL, fontSize: 14, fontWeight: '600' as const, letterSpacing: 1.5, color: cv('var(--fg)', FG) as any },
    backInlineOuter: {
      alignSelf: 'flex-start' as const,
      minHeight: 44, minWidth: 44, justifyContent: 'center' as const,
    },
    backInline: {
      justifyContent: 'center' as const,
      paddingVertical: 5, paddingHorizontal: 10,
      borderWidth: 1, borderRadius: theme.radius.control, borderColor: cv('var(--border)', BORDER) as any,
    },
    backInlineCompact: { height: 28, paddingVertical: 0, paddingHorizontal: 8 },
    backInlineText: { textTransform: 'uppercase' as const, fontFamily: MONO_LABEL, fontSize: 10, color: cv('var(--muted)', MUTED) as any },
    backInlineTextCompact: { fontSize: 11 },
  }
}
