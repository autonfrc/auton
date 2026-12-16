import { BUTTON_FILL, BUTTON_EDGE, BUTTON_FILL_ACTIVE } from '../../lib/buttonStyles'
import { H1 } from '../../lib/a11y'
import { MONO_LABEL, SANS } from '../../lib/fonts'
// Single onboarding screen. Previously two cards that pushed to /claim and
// /join as separate routes, which unmounted whatever you navigated away from
// and discarded a half-filled form. Both flows are now mounted here at once
// and the inactive one is hidden with display:'none' (valid in React Native
// and react-native-web alike), so switching preserves every field.
//
// /claim and /join still exist as standalone routes; this screen imports
// their inner components rather than duplicating them.
import { useCallback, useEffect, useState } from 'react'
import { Platform, Pressable, Text, View } from 'react-native'
import { useSsrSafeWindowDimensions } from '../../lib/useHydrated'
import { theme } from '../../lib/theme'
import { router } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { useTeam } from '../../lib/useTeam'
import { SupportText } from '../../components/ui/ExternalLink'
import { ClaimFlow } from './claim'
import { JoinFlow } from './join'
import { PAGE_TITLE, titleInset } from '../../lib/pageHeader'
import { kv, sessionKv } from '../../lib/kv'
import { auditorError, myAuditorTeam, redeemAuditorInvite } from '../../lib/auditors'
import { ModalSheet, ModalBody } from '../../components/ui/ModalSheet'
import { ModalBtn } from '../../components/ui/ModalBtn'
import { TextInput } from '../../components/ui/TextInput'
import { CheckRow } from '../../components/ui/CheckRow'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'
const BG         = '#1A1D23'
const FG         = '#E7ECF2'
const MUTED      = '#8A9099'
const BORDER     = '#2C3540'
const BORDER_STR = '#3B4652'

type Segment = 'claim' | 'join'

const SEGMENT_KEY = 'auton:entrySegment'

// useState and useRef both reset when a component unmounts, so neither can
// preserve this: a re-render (resize) never loses state, and anything that
// DOES lose it is a remount, which takes a ref with it. The selection has to
// live outside the component tree.
//
// Module scope covers remounts on every platform for the life of the JS
// bundle; sessionStorage additionally covers a full web page reload, and is
// read synchronously in a lazy initializer so there is no flash of the wrong
// segment. Both children always render (only `display` differs), so a
// prerender/client mismatch here changes a style, never the tree shape.
let lastSegment: Segment = 'claim'

function readSegment(): Segment {
  const stored = sessionKv.get(SEGMENT_KEY)
  if (stored === 'claim' || stored === 'join') return stored
  return lastSegment
}

function writeSegment(next: Segment) {
  lastSegment = next
  sessionKv.set(SEGMENT_KEY, next)
}

// Bordered mono chip, matching the app's standard selected-state treatment:
// a stronger border plus white text, never a fill and never blue.
function SegmentChip({ label, active, onPress }: {
  label: string; active: boolean; onPress: () => void
}) {
  const [hovered, setHovered] = useState(false)
  return (
    <Pressable
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => ({
        flex: 1,
        minHeight: 44,
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 10,
        paddingHorizontal: theme.space.s12,
        borderWidth: 1, backgroundColor: ((active || hovered) ? BUTTON_FILL_ACTIVE : BUTTON_FILL) as any, borderRadius: theme.radius.control,
        borderColor: (active || hovered
          ? cv('var(--border-str)', BORDER_STR)
          : BUTTON_EDGE) as any,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Text
        numberOfLines={1}
        style={{
          fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5,
          color: (active ? cv('var(--fg)', FG) : cv('var(--muted)', MUTED)) as any,
        }}
      >
        {label}
      </Text>
    </Pressable>
  )
}

// What a signed-in account with no active team is waiting for (CTO Phase 3):
//   a pending mentor membership  -> the team admin's approval
//   a pending team claim         -> the support review. The review email went
//                                   to support when the email was confirmed
//                                   (migration 160); the claim-team-start call
//                                   below is only a fallback and does nothing
//                                   if it already went out
// Support's approval is the final step (migration 158): it makes the claimer the
// team admin at once, so on their next load the layout's guard sees the team
// membership and sends them to /home; this screen never shows an approved claim.
// A declined claim is not shown either: the account is back to having no team.
// Otherwise the account has no team at all (it left, or was removed), and the
// claim and join flows below are offered.
type PendingClaim = { team_number: number }

function StatusPanel({ title, children, testID }: { title: string; children: React.ReactNode; testID?: string }) {
  return (
    <View testID={testID} style={{
      maxWidth: 480, width: '100%', alignSelf: 'flex-start',
      borderWidth: 1, borderColor: cv('var(--border-str)', BORDER_STR) as any, borderRadius: theme.radius.panel,
      padding: theme.space.s20, gap: theme.space.s12, marginTop: theme.space.s24,
    }}>
      <Text style={{ fontFamily: SANS, fontSize: 18, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>{title}</Text>
      {children}
    </View>
  )
}

const bodyStyle = { fontFamily: SANS, fontSize: 14, lineHeight: 21, color: cv('var(--muted)', MUTED) as any }

export default function Entry() {
  const { width } = useSsrSafeWindowDimensions()
  // Lazy initializer, so the stored value is read once on mount rather than
  // being overwritten by the default on every remount.
  const [segment, setSegmentState] = useState<Segment>(readSegment)
  const { memberships, reload } = useTeam()
  const pendingMembership = memberships.find((m) => m.role === 'pending_mentor') ?? null
  const [claim, setClaim] = useState<PendingClaim | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [cancelError, setCancelError] = useState('')
  // An account on no team is deleted 30 days later (migration 151); joining a
  // team cancels it. RLS lets a person read only their own row.
  const [deleteAfter, setDeleteAfter] = useState<string | null>(null)

  // An auditor (migration 192) has no membership: their page is /audit.
  useEffect(() => {
    let live = true
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      if (!session || !live) return
      const t = await myAuditorTeam()
      if (live && t) router.replace('/audit' as any)
    })
    return () => { live = false }
  }, [])
  const [auditorOpen, setAuditorOpen] = useState(false)
  const [auditorCode, setAuditorCode] = useState('')
  const [auditorBusy, setAuditorBusy] = useState(false)
  const [auditorErr, setAuditorErr] = useState('')
  const [auditorAdult, setAuditorAdult] = useState(false)
  async function redeemAuditor() {
    setAuditorBusy(true)
    setAuditorErr('')
    const r = await redeemAuditorInvite(auditorCode, auditorAdult)
    setAuditorBusy(false)
    if (!r.ok) { setAuditorErr(auditorError(r.error)); return }
    setAuditorOpen(false)
    router.replace('/audit' as any)
  }

  // Reads the newest pending claim. Called on mount and by CHECK AGAIN.
  const readClaim = useCallback(async (isLive: () => boolean = () => true) => {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session) return null
    const { data } = await supabase
      .from('team_claims')
      .select('team_number')
      .eq('claimer_id', session.user.id)
      .eq('status', 'pending')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (!isLive()) return null
    setClaim(data ? { team_number: data.team_number } : null)
    return data
  }, [])

  useEffect(() => {
    let live = true
    readClaim(() => live).then((data) => {
      // Fallback only: confirming the email already sent the review to support
      // (migration 160). The function does nothing if it was already sent.
      if (live && data) supabase.functions.invoke('claim-team-start', { body: {} }).catch(() => {})
    })
    return () => { live = false }
  }, [readClaim])

  // After an approval the membership exists: reload() picks it up and the
  // layout's guard moves the account to /home. After a decline the claim is
  // gone and the claim and join flows show again.
  const [checking, setChecking] = useState(false)
  async function checkClaimAgain() {
    setChecking(true)
    await Promise.all([reload(), readClaim()])
    setChecking(false)
  }

  // Re-read when the membership list changes: cancelling a mentor request
  // (below) starts the 30 days without leaving this screen.
  useEffect(() => {
    let live = true
    // Signed out (the static page, or a session that just ended) there is nothing
    // to read, and asking as anon only adds a 401 to the logs.
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      if (!session || !live) return
      const { data } = await supabase.from('account_deletion_schedule').select('delete_after').maybeSingle()
      if (live) setDeleteAfter(data?.delete_after ?? null)
    })
    return () => { live = false }
  }, [memberships.length])

  async function cancelMentorRequest() {
    if (!pendingMembership) return
    setCancelling(true)
    setCancelError('')
    const { data, error } = await supabase.from('team_members').delete()
      .eq('team_number', pendingMembership.team_number)
      .eq('user_id', pendingMembership.user_id)
      .select('user_id')
    setCancelling(false)
    if (error || !data || data.length === 0) {
      setCancelError('Could not cancel the request. Try again, or contact support@autonfrc.com.')
      return
    }
    await reload()
  }

  function selectSegment(next: Segment) {
    writeSegment(next)
    setSegmentState(next)
  }

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
      <View style={{
        minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10,
        flexDirection: 'row', alignItems: 'center',
        borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
      }}>
        <Text {...H1} style={{
          ...PAGE_TITLE, paddingLeft: titleInset(width),
        }}>
          Get Started
        </Text>
      </View>

      {pendingMembership ? (
        <View style={{ paddingHorizontal: width < 768 ? 20 : 0 }}>
          <StatusPanel title={`Waiting for approval: Team ${pendingMembership.team_number}`} testID="entry-pending-mentor">
            <Text style={bodyStyle}>
              You asked to join {pendingMembership.teams?.name ? `${pendingMembership.teams.name} ` : ''}as a mentor. Mentors must be adults, approved by the team admin. You'll have access as soon as the team admin approves you in Roster.
            </Text>
            {!!cancelError && <SupportText style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any }}>{cancelError}</SupportText>}
            <View style={{ flexDirection: 'row', gap: theme.space.s8, flexWrap: 'wrap' }}>
              <Pressable
                onPress={() => reload()}
                style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control, borderColor: cv('var(--border-str)', BORDER_STR) as any, opacity: pressed ? 0.7 : 1 })}
              >
                <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--fg)', FG) as any }}>CHECK AGAIN</Text>
              </Pressable>
              <Pressable
                onPress={cancelMentorRequest}
                disabled={cancelling}
                testID="entry-cancel-mentor-request"
                style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control, borderColor: BUTTON_EDGE, opacity: pressed || cancelling ? 0.7 : 1 })}
              >
                <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>{cancelling ? '…' : 'CANCEL REQUEST'}</Text>
              </Pressable>
            </View>
          </StatusPanel>
        </View>
      ) : claim ? (
        <View style={{ paddingHorizontal: width < 768 ? 20 : 0 }}>
          <StatusPanel title={`Claim under review: Team ${claim.team_number}`} testID="entry-claim-pending">
            <Text style={bodyStyle}>
              We review every team before it goes live, usually within 1-2 business days. When your claim is approved you become the team admin, your team opens here the next time you load this page, and we email you.
            </Text>
            <SupportText style={bodyStyle}>Questions? Email support@autonfrc.com.</SupportText>
            <View style={{ flexDirection: 'row', gap: theme.space.s8, flexWrap: 'wrap' }}>
              <Pressable
                onPress={checkClaimAgain}
                disabled={checking}
                testID="entry-claim-check-again"
                style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control, borderColor: cv('var(--border-str)', BORDER_STR) as any, opacity: pressed || checking ? 0.7 : 1 })}
              >
                <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--fg)', FG) as any }}>{checking ? '…' : 'CHECK AGAIN'}</Text>
              </Pressable>
              <Pressable
                onPress={() => router.push('/(app)/settings' as any)}
                style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control, borderColor: cv('var(--border-str)', BORDER_STR) as any, opacity: pressed ? 0.7 : 1 })}
              >
                <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--fg)', FG) as any }}>SETTINGS</Text>
              </Pressable>
            </View>
          </StatusPanel>
        </View>
      ) : (<>
      {!!deleteAfter && (
        <View style={{ paddingHorizontal: width < 768 ? 20 : 0 }}>
          <StatusPanel title="Your account is not on a team" testID="entry-deletion-notice">
            <Text style={bodyStyle}>
              An account that is not on a team is deleted after 30 days. Yours will be deleted on{' '}
              <Text testID="entry-deletion-date" style={{ color: cv('var(--fg)', FG) as any }}>
                {new Date(deleteAfter).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}
              </Text>
              . Join a team with a code from your team before then to keep it.
            </Text>
            <Text style={bodyStyle}>To delete it now instead, use Settings, Delete Account.</Text>
          </StatusPanel>
        </View>
      )}
      <View style={{
        flexDirection: 'row', gap: theme.space.s8,
        paddingHorizontal: width < 768 ? 20 : 0,
        paddingTop: theme.space.s16, paddingBottom: theme.space.s8,
        maxWidth: 480, width: '100%', alignSelf: 'flex-start',
      }}>
        <SegmentChip
          label="CLAIM A TEAM"
          active={segment === 'claim'}
          onPress={() => selectSegment('claim')}
        />
        <SegmentChip
          label="JOIN WITH CODE"
          active={segment === 'join'}
          onPress={() => selectSegment('join')}
        />
      </View>
      <View style={{ paddingHorizontal: width < 768 ? 20 : 0, paddingBottom: theme.space.s8 }}>
        <Pressable
          testID="entry-auditor-code"
          onPress={() => { setAuditorErr(''); setAuditorOpen(true) }}
          accessibilityRole="button"
          style={({ pressed }) => ({ alignSelf: 'flex-start', minHeight: 36, justifyContent: 'center', paddingHorizontal: 12, borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control, borderColor: BUTTON_EDGE, opacity: pressed ? 0.7 : 1 })}
        >
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>I HAVE AN AUDITOR CODE</Text>
        </Pressable>
      </View>
      <ModalSheet
        visible={auditorOpen}
        onClose={() => setAuditorOpen(false)}
        title="Auditor Code"
        error={auditorErr || null}
        busy={auditorBusy}
        footer={<>
          <ModalBtn label="CANCEL" variant="secondary" onPress={() => setAuditorOpen(false)} />
          <ModalBtn label="CONTINUE" loading={auditorBusy} disabled={auditorCode.replace(/[^A-Za-z0-9]/g, '').length !== 10 || !auditorAdult} onPress={redeemAuditor} />
        </>}
      >
        <ModalBody>An auditor reads a team's chat and its unsent and edited messages, and nothing else. This account becomes that team's auditor and can't join a team. You must be 18 or older.</ModalBody>
        <TextInput testID="entry-auditor-input" value={auditorCode} onChangeText={(v: string) => setAuditorCode(v.toUpperCase().slice(0, 14))}
          autoCapitalize="characters" autoCorrect={false} placeholder="ABCDE-FGHJK" />
        <CheckRow testID="entry-auditor-adult" checked={auditorAdult} onToggle={() => setAuditorAdult((v) => !v)}>
          I am 18 or older.
        </CheckRow>
      </ModalSheet>

      {/* Both stay mounted. display:'none' keeps the hidden one's state and
          scroll position intact; unmounting it (a ternary) is exactly the
          behaviour this screen exists to avoid. */}
      <View style={{ flex: 1, display: segment === 'claim' ? 'flex' : 'none' }}>
        <ClaimFlow />
      </View>
      <View style={{ flex: 1, display: segment === 'join' ? 'flex' : 'none' }}>
        <JoinFlow />
      </View>
      </>)}
    </View>
  )
}
