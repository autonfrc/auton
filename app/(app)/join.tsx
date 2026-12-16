import { canonJoinCode } from '../../lib/joinCode'
import { H1 } from '../../lib/a11y'
import { MONO_DATA, MONO_LABEL, SANS } from '../../lib/fonts'
import { useState } from 'react'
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
import { useTeam } from '../../lib/useTeam'
import { theme } from '../../lib/theme'
import { readFnPayload } from '../../lib/fnError'
import { PAGE_TITLE, titleInset } from '../../lib/pageHeader'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'
const BG          = '#1A1D23'
const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const MUTED_50    = MUTED + '80'
const BORDER      = '#2C3540'
const BORDER_STR  = '#3B4652'
const PANEL_INSET = '#161A20'
const SURFACE_ALT = '#262E37'
const TEXT_LOW    = '#636C78'
const LIVE        = '#58A6FF'
const LIVE_10     = LIVE + '1A'
const LIVE_40     = LIVE + '66'

type JoinResult =
  | { status: 'joined'; role: string }
  | { status: 'pending_mentor' }
  | { status: 'already_member'; role: string }

// Route wrapper. The form itself lives in JoinFlow so /entry can mount it
// alongside ClaimFlow and keep both alive across a switch; this route stays
// so existing deep links and the teamless guard's /join allowance still work.
export default function JoinTeam() {
  const { width } = useSsrSafeWindowDimensions()
  const styles = makeStyles()
  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
      <View style={styles.header}>
        <Text {...H1} style={[styles.headerTitle, { paddingLeft: titleInset(width) }]}>Enter Team Code</Text>
      </View>
      <JoinFlow />
    </View>
  )
}

export function JoinFlow() {
  const { memberships, reload } = useTeam()
  const [code, setCode] = useState('')
  // Only needed for a mentor code: mentors are adults (join-team refuses a
  // mentor code without it).
  const [adultConfirmed, setAdultConfirmed] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const styles = makeStyles()

  async function callJoinTeam(params: { code: string; adult_confirmed: boolean }) {
    // Was a raw fetch() with no try/catch anywhere in the call chain — per
    // CLAUDE.md's own learned rule, raw fetch to an Edge Function can fail
    // outright on web ("Failed to fetch", CORS warm-up), and an uncaught
    // rejection here left handleSubmit's setLoading(false) never reached
    // (UI stuck loading) with no error ever shown. supabase.functions.invoke()
    // uses the client's built-in handling and matches every other Edge
    // Function call site in the app; readFnPayload recovers the JSON body
    // Supabase's own non-2xx wrapping otherwise discards.
    const { data, error } = await supabase.functions.invoke('join-team', { body: params })
    return readFnPayload(data, error) as Promise<(JoinResult & { error?: string }) | null>
  }

  async function handleSubmit() {
    // Canonical form: either form of a look-alike (O/0, I/L/1, S/5, B/8) matches (lib/joinCode.ts).
    const trimmed = canonJoinCode(code)
    if (!trimmed) { setError('Enter a code first.'); return }
    // Single-team enforcement, defense-in-depth: the route guard in
    // app/(app)/_layout.tsx already redirects a user with a team away from
    // this screen, but memberships can change while it's still mounted.
    if (memberships.length > 0) { setError("You're already on a team. Leave your current team first."); return }
    setError('')
    setLoading(true)

    // try/finally so a thrown error (network failure, anything callJoinTeam
    // doesn't itself catch) can never leave the button stuck on "loading"
    // with no message shown — the exact stuck-silent state a raw fetch()
    // with no surrounding try/catch used to produce here.
    try {
      const result = await callJoinTeam({ code: trimmed, adult_confirmed: adultConfirmed })

      if (!result) { setError('Something went wrong. Try again.'); return }
      if ('error' in result && result.error) {
        setError(result.error)
        return
      }
      // A mentor code: the account waits for the team admin's approval; /entry
      // shows that state.
      if (result.status === 'pending_mentor') {
        await reload()
        router.replace('/entry')
        return
      }

      // Awaited before navigating: useTeam() is a shared Context now (see
      // lib/useTeam.ts), so this reload() updates the same state
      // app/(app)/_layout.tsx's teamless-lockdown guard reads. Without
      // awaiting it here, router.replace('/home') changes the pathname while
      // the guard's copy of `memberships` is still empty, and it bounces the
      // new member straight back to /entry before the reload resolves.
      await reload()
      router.replace('/home')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Try again.')
    } finally {
      setLoading(false)
    }
  }

  return (
      <View style={styles.container}>
        <Text style={styles.subtitle}>
          Students: enter your team's student code. Mentors: enter the mentor code from your team admin.
        </Text>

        <TextInput
          value={code}
          onChangeText={(t) => setCode(t.toUpperCase())}
          autoCapitalize="characters"
          autoCorrect={false}
          placeholder="e.g. ABCDE2FG"
          placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
          maxLength={12}
          onSubmitEditing={handleSubmit}
          style={[styles.codeInput, IS_WEB && ({ outline: 'none' } as any)]}
        />
        <Text style={[styles.subtitleHint, { marginTop: theme.space.s8 }]}>
          No code? Ask your mentor or team admin for your team's student code.
        </Text>

        <Pressable
          testID="join-adult-check"
          onPress={() => setAdultConfirmed((v) => !v)}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: adultConfirmed }}
          style={{ flexDirection: 'row', alignItems: 'center', gap: theme.space.s12, marginTop: theme.space.s16 }}
        >
          <View style={{
            width: 20, height: 20, borderWidth: 1, borderRadius: theme.radius.tag,
            borderColor: (adultConfirmed ? cv('var(--border-str)', BORDER_STR) : cv('var(--border)', BORDER)) as any,
            alignItems: 'center', justifyContent: 'center',
          }}>
            {adultConfirmed ? <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', color: cv('var(--fg)', FG) as any }}>✓</Text> : null}
          </View>
          <Text style={{ flex: 1, fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', MUTED) as any }}>
            I'm joining as a mentor and I am 18 or older. (Mentors must be adults, approved by the team admin.)
          </Text>
        </Pressable>

        {error ? <Text style={styles.error}>{error}</Text> : null}

        <Pressable
          onPress={handleSubmit}
          disabled={loading}
          style={[styles.btn, loading && { opacity: 0.6 }]}
        >
          <Text style={styles.btnLabel}>{loading ? 'JOINING…' : 'JOIN TEAM'}</Text>
        </Pressable>
      </View>
  )
}

function makeStyles() {
  return {
    header: {
      minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10,
      flexDirection: 'row' as const, alignItems: 'center' as const,
      borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
    },
    headerTitle: { ...PAGE_TITLE },
    container: {
      flex: 1, padding: theme.space.s24, paddingTop: 40, justifyContent: 'center' as const,
      maxWidth: 480, width: '100%' as const, alignSelf: 'flex-start' as const,
    },
    subtitle: { fontFamily: SANS, fontSize: 15, color: cv('var(--muted)', MUTED) as any, marginBottom: theme.space.s24, lineHeight: 22 },
    subtitleHint: { fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any },
    codeInput: {
      textAlign: 'center' as const, letterSpacing: 3, fontSize: 20, fontFamily: MONO_DATA,
      backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
      borderWidth: 1, borderColor: cv('var(--border-str)', theme.colors.borderHighlight) as any,
      borderRadius: theme.radius.control,
      height: 56, color: cv('var(--fg)', FG) as any,
    },
    error: { fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any, marginTop: theme.space.s8 },
    btn: {
      marginTop: theme.space.s16, paddingVertical: 14, alignItems: 'center' as const,
      borderWidth: 1, borderRadius: theme.radius.control, borderColor: cv('var(--border-str)', BORDER_STR) as any,
      backgroundColor: 'transparent',
    },
    btnLabel: { fontFamily: MONO_LABEL, fontSize: 14, fontWeight: '600' as const, letterSpacing: 1.5, color: cv('var(--fg)', FG) as any },
  }
}
