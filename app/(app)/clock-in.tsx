import { BUTTON_EDGE, BUTTON_FILL, BUTTON_FILL_ACTIVE } from '../../lib/buttonStyles'
import { MONO_DATA, MONO_LABEL, SANS } from '../../lib/fonts'
import { useCallback, useEffect, useState } from 'react'
import {
  Platform,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native'
import { useSsrSafeWindowDimensions } from '../../lib/useHydrated'
import { router, useFocusEffect } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { useTeam } from '../../lib/useTeam'
import { accessOf, accessPending } from '../../lib/access'
import { theme } from '../../lib/theme'
import { ClockInFlash, SectionLabel, Spinner } from '../../components/ui'
import { PAGE_TITLE, titleInset } from '../../lib/pageHeader'
import { PageTitle } from '../../components/ui/PageTitle'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'
const BG          = '#1A1D23'
const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const MUTED_50    = MUTED + '80'
const BORDER      = '#2C3540'
const BORDER_STR  = '#3B4652'
const LIVE        = '#58A6FF'
const LIVE_10     = LIVE + '1A'
const LIVE_40     = LIVE + '66'
const PANEL_INSET = '#161A20'
const SURFACE_ALT = '#262E37'
const TEXT_LOW    = '#636C78'

type SubTeamOption = { id: string; name: string; color: string | null }

export default function ClockIn() {
  const { width } = useSsrSafeWindowDimensions()
  const { currentTeamNumber, currentMembership, loading: teamLoading } = useTeam()
  const accessUnknown = accessPending(currentMembership, teamLoading)
  const [code, setCode] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [showFlash, setShowFlash] = useState(false)
  // Adults (team admin, mentors) do not clock in; students do.
  const isMentor = accessOf(currentMembership).isAdult

  // Sub-team picker — options are the MEMBER'S OWN sub-teams on this team
  // only, never the full team roster of sub-teams (a member picking a lane
  // they don't belong to would make the hours breakdown lie). "General"
  // (null) is always available as an implicit option, not fetched.
  const [subTeamOptions, setSubTeamOptions] = useState<SubTeamOption[]>([])
  const [selectedSubTeamId, setSelectedSubTeamId] = useState<string | null>(null)

  // Reset entry state when the screen re-focuses
  useFocusEffect(useCallback(() => {
    setCode('')
    setError('')
  }, []))

  // Fetch the member's own sub-team memberships + their primary_sub_team_id
  // default. Both scoped to currentTeamNumber, so selectedSubTeamId can never
  // hold an id belonging to a different team by construction — 098's insert
  // check is redundant here rather than load-bearing, but it's the real gate.
  useEffect(() => {
    setSubTeamOptions([])
    setSelectedSubTeamId(null)
    if (!currentTeamNumber) return
    let cancelled = false
    ;(async () => {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user || cancelled) return

      const [subTeamsRes, profileRes] = await Promise.all([
        supabase
          .from('sub_team_members')
          .select('sub_team_id, sub_teams(id, name, color, is_general)')
          .eq('team_number', currentTeamNumber)
          .eq('user_id', user.id),
        supabase
          .from('profiles')
          .select('primary_sub_team_id')
          .eq('id', user.id)
          .maybeSingle(),
      ])
      if (cancelled) return

      // Supabase types a join relation as an array even for a single row —
      // cast at the call site rather than reshaping the query (CLAUDE.md).
      // is_general is excluded here, not just left unfetched: migration 108
      // auto-enrolls every member into the "General" sub-team via
      // sub_team_members, so this query returns it like any other real
      // membership. Without this filter it showed up as a second, real
      // "General" option (sub_team_id = its actual uuid) alongside the
      // always-present implicit "General" chip below (sub_team_id = null) —
      // same label, two different underlying values. It also silently broke
      // the "exactly one sub-team → default to it" tier (count was always
      // inflated by 1) and the "hide the picker with no real memberships"
      // case (count was never 0).
      const options = ((subTeamsRes.data ?? []) as any[])
        .map((r) => r.sub_teams as unknown as (SubTeamOption & { is_general: boolean }) | null)
        .filter((s): s is SubTeamOption & { is_general: boolean } => !!s && !s.is_general)
        .map(({ id, name, color }) => ({ id, name, color }))
        .sort((a, b) => a.name.localeCompare(b.name))
      setSubTeamOptions(options)

      // Default tiers: (1) primary_sub_team_id, if set AND the member still
      // belongs to it on this team; (2) if not, and the member is on exactly
      // ONE sub-team, default to that one — makes single-sub-team members
      // default correctly without anyone ever touching "Set as Primary";
      // (3) otherwise General. A dangling primary (member later removed from
      // that sub-team) just falls through to tier 2/3 here at read time —
      // no trigger or cleanup needed, since this recomputes on every visit.
      const primaryId = (profileRes.data as { primary_sub_team_id: string | null } | null)?.primary_sub_team_id ?? null
      const validPrimary = primaryId && options.some((o) => o.id === primaryId) ? primaryId : null
      const defaultId = validPrimary ?? (options.length === 1 ? options[0].id : null)
      setSelectedSubTeamId(defaultId)
    })()
    return () => { cancelled = true }
  }, [currentTeamNumber])

  const styles = makeStyles()

  async function submit(rawCode: string) {
    const trimmed = rawCode.trim().toUpperCase()
    if (!trimmed || trimmed.length !== 6) {
      setError('Enter the 6-digit meeting code.')
      return
    }
    if (!currentTeamNumber) { setError('No team selected.'); return }

    setLoading(true)
    setError('')

    // The server checks the code (migration 190): students cannot read meeting
    // codes, and the database refuses a sign-in that did not come through here or
    // the kiosk. sub_team_id is set once, here, and nowhere else (098's
    // immutability trigger blocks any later change).
    const { data, error: rpcErr } = await supabase.rpc('clock_in_with_code', {
      p_code: trimmed,
      p_sub_team: selectedSubTeamId,
    })
    setLoading(false)
    if (rpcErr) { setError(networkFailureText(rpcErr) ?? 'Could not clock in. Try again.'); return }
    const res = (data ?? {}) as { ok?: boolean; error?: string; retry_after?: number }
    if (!res.ok) { setError(clockInErrorText(res.error, res.retry_after)); return }

    setShowFlash(true)
  }

  // isMentor reads false until the membership arrives, so while it loads this
  // shell shows a spinner instead of the student code form.
  if (accessUnknown || isMentor) {
    return (
      <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
        <View style={styles.header}>
          <View style={{ flex: 1, minWidth: 0, paddingLeft: titleInset(width) }}><PageTitle title="Clock In" crumbs={[{ label: 'TEAM', onPress: () => (router.canGoBack() ? router.back() : router.replace('/home')) }]} /></View>
        </View>
        <View style={styles.container}>
          {accessUnknown ? <Spinner size="large" /> : (
            <Text style={styles.subtitle}>
              Mentors and admins don't clock in. Attendance is for students.
            </Text>
          )}
        </View>
      </View>
    )
  }

  if (showFlash) {
    return (
      <ClockInFlash onDismiss={() => {
        setShowFlash(false)
        // /clock-in is often reached with no history (deep link, direct nav
        // from home) — router.back() throws "GO_BACK not handled" in that
        // case even though clock-in itself already succeeded.
        router.canGoBack() ? router.back() : router.replace('/home')
      }} />
    )
  }

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
      <View style={styles.header}>
        <View style={{ flex: 1, minWidth: 0, paddingLeft: titleInset(width) }}><PageTitle title="Clock In" crumbs={[{ label: 'TEAM', onPress: () => (router.canGoBack() ? router.back() : router.replace('/home')) }]} /></View>
      </View>
      <View style={styles.container}>
        <Text style={styles.subtitle}>Enter the 6-digit code shown on screen.</Text>

        {/* Hidden entirely when the member has no sub-team memberships on
            this team — there is no real choice to offer, and the row would
            just be a lone "General" chip nobody needs to tap. */}
        {subTeamOptions.length > 0 && (
          <View style={{ marginBottom: theme.space.s24 }}>
            <SectionLabel rule={false} style={styles.codeLabel}>Sub-Team (Optional)</SectionLabel>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              <SubTeamChip
                label="General"
                active={selectedSubTeamId === null}
                onPress={() => setSelectedSubTeamId(null)}
              />
              {subTeamOptions.map((o) => (
                <SubTeamChip
                  key={o.id}
                  label={o.name}
                  active={selectedSubTeamId === o.id}
                  onPress={() => setSelectedSubTeamId(o.id)}
                />
              ))}
            </View>
          </View>
        )}

        <SectionLabel rule={false} style={styles.codeLabel}>Enter Code</SectionLabel>
        <View style={styles.codeRow}>
          <TextInput
            style={[styles.codeInput, IS_WEB && ({ outline: 'none' } as any)]}
            // Deliberately large: keep it out of the 16px touch-screen field rule.
            {...({ dataSet: { bigInput: true } } as object)}
            value={code}
            onChangeText={(t) => { setCode(t.toUpperCase()); setError('') }}
            placeholder="000000"
            placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
            maxLength={6}
            keyboardType="default"
            autoCapitalize="characters"
            autoCorrect={false}
            autoFocus
            returnKeyType="go"
            onSubmitEditing={() => submit(code)}
          />
        </View>

        {error ? <Text style={styles.error}>{error}</Text> : null}

        <Pressable
          onPress={() => submit(code)}
          disabled={loading}
          style={[styles.submitBtn, loading && { opacity: 0.6 }]}
        >
          <Text style={styles.submitBtnLabel}>{loading ? 'CLOCKING IN…' : 'CLOCK IN'}</Text>
        </Pressable>
      </View>
    </View>
  )
}

// Local, not shared — matches RsvpChips' own Chip and the app's documented
// per-surface convention for small selector chips rather than one imported
// component. Never blue: an active pick is a neutral bordered-mono selection,
// not a live/status signal.
function SubTeamChip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  const [hovered, setHovered] = useState(false)
  return (
    <Pressable
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => ({
        paddingVertical: 6, paddingHorizontal: 10,
        borderWidth: 1, borderRadius: theme.radius.control, flexShrink: 0,
        borderColor: (active || hovered
          ? cv('var(--border-str)', BORDER_STR)
          : BUTTON_EDGE) as any,
        backgroundColor: ((active || hovered) ? BUTTON_FILL_ACTIVE : BUTTON_FILL) as any,
        opacity: pressed ? 0.75 : 1,
      })}
      {...(IS_WEB ? { onMouseEnter: () => setHovered(true), onMouseLeave: () => setHovered(false) } : null)}
    >
      <Text style={{
        fontFamily: MONO_LABEL, fontSize: 11, fontWeight: active ? '600' : '500',
        letterSpacing: 0.5,
        color: (active ? cv('var(--fg)', FG) : cv('var(--muted)', MUTED)) as any,
      }}>
        {label}
      </Text>
    </Pressable>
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
    container: { flex: 1, padding: theme.space.s24, paddingTop: 40, maxWidth: 480, width: '100%' as const, alignSelf: 'flex-start' as const },
    subtitle: { fontFamily: SANS, fontSize: 15, color: cv('var(--muted)', MUTED) as any, lineHeight: 22, marginBottom: theme.space.s32 },
    codeLabel: { marginTop: theme.space.s8, marginBottom: theme.space.s12 },
    codeRow: { marginBottom: theme.space.s16 },
    codeInput: {
      backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
      borderWidth: 1,
      borderColor: cv('var(--border-str)', theme.colors.borderHighlight) as any,
      borderRadius: theme.radius.control,
      height: 72,
      paddingHorizontal: theme.space.s16,
      textAlign: 'center' as const,
      fontSize: 36,
      fontFamily: MONO_DATA,
      color: cv('var(--fg)', FG) as any,
      letterSpacing: 8,
    },
    error: { fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any, marginBottom: theme.space.s12, textAlign: 'center' as const },
    submitBtn: {
      marginTop: theme.space.s8, paddingVertical: 14, alignItems: 'center' as const,
      borderWidth: 1, borderRadius: theme.radius.control, borderColor: cv('var(--border-str)', BORDER_STR) as any,
      backgroundColor: 'transparent',
    },
    submitBtnLabel: { fontFamily: MONO_LABEL, fontSize: 14, fontWeight: '600' as const, letterSpacing: 1.5, color: cv('var(--fg)', FG) as any },
  }
}

// The answers clock_in_with_code() gives (migration 190), in plain words.
export function clockInErrorText(code: string | undefined, retryAfter?: number): string {
  switch (code) {
    case 'invalid_code': return 'Invalid code. Check the code and try again.'
    case 'already_in': return "You're already clocked in to this meeting."
    case 'slow_down': {
      const min = Math.max(1, Math.ceil((retryAfter ?? 900) / 60))
      return `Too many wrong codes. Try again in ${min} minute${min === 1 ? '' : 's'}.`
    }
    case 'adults_do_not_clock_in': return "Mentors and admins don't clock in. Attendance is for students."
    case 'read_only': return 'Your team is read-only right now.'
    case 'bad_sub_team': return 'Pick a sub-team you are on.'
    case 'not_signed_in': return 'Not signed in.'
    default: return 'Could not clock in. Try again.'
  }
}

function networkFailureText(e: { message?: string }): string | null {
  return /fetch|network|timeout/i.test(e?.message ?? '') ? 'No connection. Try again when you are online.' : null
}
