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
import { PickChip } from '../../components/ui/PickChip'
import { defaultLocationId, locationErrorText, useTeamLocations } from '../../lib/locations'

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

  // Location (migration 204, owner 2026-12-16): once the team has any
  // location, every sign-in names one. Preselected with the location of the
  // student's latest sign-in when it is still in use, else the first; with one
  // location there is no choice to make. The server checks it again.
  const { active: locations, loaded: locationsLoaded } = useTeamLocations(currentTeamNumber)
  const [lastUsedLocation, setLastUsedLocation] = useState<string | null>(null)
  const [pickedLocation, setPickedLocation] = useState<string | null>(null)
  const selectedLocationId = pickedLocation && locations.some((l) => l.id === pickedLocation)
    ? pickedLocation
    : defaultLocationId(locations, lastUsedLocation)

  useEffect(() => {
    setLastUsedLocation(null)
    setPickedLocation(null)
    if (!currentTeamNumber) return
    let cancelled = false
    ;(async () => {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user || cancelled) return
      const { data } = await supabase
        .from('signins')
        .select('location_id')
        .eq('user_id', user.id)
        .not('location_id', 'is', null)
        .order('clock_in_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      if (!cancelled) setLastUsedLocation((data as { location_id: string | null } | null)?.location_id ?? null)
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
    if (locations.length > 0 && !selectedLocationId) { setError('Pick a location.'); return }

    setLoading(true)
    setError('')

    // The server checks the code (migration 190): students cannot read meeting
    // codes, and the database refuses a sign-in that did not come through here or
    // the kiosk. The location is set once, here, and never changes (204).
    const { data, error: rpcErr } = await supabase.rpc('clock_in_with_code', {
      p_code: trimmed,
      p_location: selectedLocationId,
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

        {/* No locations: no picker (sign-ins carry none). One: shown, chosen. */}
        {locationsLoaded && locations.length === 1 && (
          <View style={{ marginBottom: theme.space.s24 }}>
            <SectionLabel rule={false} style={styles.codeLabel}>Location</SectionLabel>
            <Text testID="clock-in-location" style={styles.subtitle}>{locations[0].name}</Text>
          </View>
        )}
        {locations.length > 1 && (
          <View style={{ marginBottom: theme.space.s24 }}>
            <SectionLabel rule={false} style={styles.codeLabel}>Location</SectionLabel>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {locations.map((l) => (
                <PickChip
                  key={l.id}
                  label={l.name}
                  active={selectedLocationId === l.id}
                  onPress={() => { setPickedLocation(l.id); setError('') }}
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
    // Migration 205: one place at a time.
    case 'in_open_hours': return "You're signed in at an open kiosk. Sign out there first."
    case 'slow_down': {
      const min = Math.max(1, Math.ceil((retryAfter ?? 900) / 60))
      return `Too many wrong codes. Try again in ${min} minute${min === 1 ? '' : 's'}.`
    }
    case 'adults_do_not_clock_in': return "Mentors and admins don't clock in. Attendance is for students."
    case 'read_only': return 'Your team is read-only right now.'
    case 'location_required':
    case 'bad_location': return locationErrorText(code) ?? 'Pick a location.'
    case 'not_signed_in': return 'Not signed in.'
    default: return 'Could not clock in. Try again.'
  }
}

function networkFailureText(e: { message?: string }): string | null {
  return /fetch|network|timeout/i.test(e?.message ?? '') ? 'No connection. Try again when you are online.' : null
}
