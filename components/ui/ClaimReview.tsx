import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { MONO_LABEL, SANS } from '../../lib/fonts'
// The team-claim review page, shared by the two public admin routes
// app/admin/claim/[id]/approve.tsx and .../decline.tsx (the two links in the
// support email). Both show the same page: the claim's details and Approve and
// Decline buttons. Opening the page changes nothing: it only asks process-claim
// for `view`; the claim is decided only when a button is pressed (a POST), so a
// mail scanner that fetches the link cannot approve or decline anything.
//
// An expired link (one support did not act on within 7 days) offers EMAIL A NEW
// LINK TO SUPPORT (process-claim `resend`): a fresh link goes to the support
// inbox only, and this one stops working. The daily account-lifecycle run also
// re-sends expired links by itself.
//
// No auth guard anywhere: the review_token in the query string IS the
// credential, exactly as on app/invite/[token].tsx. process-claim validates
// it server-side; nothing here is trusted.
import React, { useEffect, useRef, useState } from 'react'
import { View, Text, Pressable, Platform, Animated, Easing, ScrollView } from 'react-native'
import { useLocalSearchParams } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { APP_ORIGIN } from '../../lib/origins'
import { readFnPayload } from '../../lib/fnError'
import { theme } from '../../lib/theme'
import { ExternalLink } from './ExternalLink'
import { Spinner } from './Spinner'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'

const BG             = '#0C0D0F'
const PANEL          = '#181A1C'
const FG             = '#E3E5E6'
const MUTED          = '#83878B'
const BORDER         = '#2C2E31'
const BORDER_STR     = '#44484C'

type Claim = {
  team_number: number
  team_name: string | null
  name: string
  organization: string
  title: string
  contact_email: string
  school_email: string | null
  account_email: string
  verification_link: string
  note: string
  expires_at: string
}

type Phase = 'loading' | 'ready' | 'working' | 'approved' | 'declined' | 'unavailable' | 'resending' | 'resent'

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

const labelStyle = {
  fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600' as const, letterSpacing: 0.5,
  color: cv('var(--muted)', MUTED) as any,
}
const valueStyle = {
  fontFamily: SANS, fontSize: 14, lineHeight: 20, color: cv('var(--fg)', FG) as any,
  ...(IS_WEB ? ({ userSelect: 'text', wordBreak: 'break-word' } as any) : null),
}

function Row({ label, testID, children }: { label: string; testID: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: 4 }}>
      <Text style={labelStyle}>{label}</Text>
      <View testID={testID}>{children}</View>
    </View>
  )
}

function ActionButton({ label, onPress, disabled, destructive, testID }: {
  label: string; onPress: () => void; disabled: boolean; destructive?: boolean; testID: string
}) {
  const [hovered, setHovered] = useState(false)
  // Destructive red shows on hover only, never at rest (CLAUDE.md, --danger).
  const color = destructive && hovered && !disabled
    ? cv('var(--danger)', theme.colors.danger)
    : cv('var(--fg)', FG)
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={disabled}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => ({
        flex: 1, height: 48, alignItems: 'center', justifyContent: 'center',
        borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control, borderColor: (hovered && !disabled ? cv('var(--fg)', FG) : cv('var(--border-str)', BORDER_STR)) as any,
        opacity: disabled ? 0.5 : pressed ? 0.75 : 1,
      })}
    >
      <Text style={{ fontFamily: MONO_LABEL, fontSize: 14, fontWeight: '600', letterSpacing: 1.5, color: color as any }}>
        {label}
      </Text>
    </Pressable>
  )
}

export function ClaimReview() {
  // `id` is the [id] route segment; `token` rides the query string.
  const { id, token } = useLocalSearchParams<{ id?: string; token?: string }>()
  const glowAnim = useNativeGlow()

  const [phase, setPhase] = useState<Phase>('loading')
  const [claim, setClaim] = useState<Claim | null>(null)
  const [message, setMessage] = useState('')
  const [emailed, setEmailed] = useState(true)
  // True when the link expired: the page offers a fresh one, emailed to support.
  const [canResend, setCanResend] = useState(false)
  const loadedRef = useRef(false)

  // useLocalSearchParams resolves a render or two after mount on web, so react
  // to the params rather than snapshotting them.
  useEffect(() => {
    if (loadedRef.current) return
    if (!id || !token) {
      // Give the params a moment to resolve before calling the link invalid.
      const t = setTimeout(() => {
        if (loadedRef.current) return
        loadedRef.current = true
        setMessage('This review link is not valid.')
        setPhase('unavailable')
      }, 1500)
      return () => clearTimeout(t)
    }
    loadedRef.current = true
    ;(async () => {
      const { data, error } = await supabase.functions.invoke('process-claim', {
        body: { claim_id: id, action: 'view', token },
      })
      const payload = await readFnPayload(data, error)
      if (payload?.status === 'pending' && payload.claim) {
        setClaim(payload.claim as Claim)
        setPhase('ready')
        return
      }
      setMessage(payload?.error ?? 'This review link could not be opened.')
      setCanResend(payload?.code === 'expired')
      setPhase('unavailable')
    })()
  }, [id, token])

  async function decide(action: 'approve' | 'rejected') {
    if (!id || !token || phase !== 'ready') return
    setPhase('working')
    setMessage('')
    const { data, error } = await supabase.functions.invoke('process-claim', {
      body: { claim_id: id, action, token },
    })
    // Every refusal is a non-2xx, and invoke() leaves `data` null for those.
    const payload = await readFnPayload(data, error)
    if (payload?.status === 'approved' || payload?.status === 'rejected') {
      setEmailed(payload.emailed !== false)
      setPhase(payload.status === 'approved' ? 'approved' : 'declined')
      return
    }
    setMessage(payload?.error ?? 'Something went wrong. Nothing was changed. Try again.')
    // An expired, used or vanished link cannot be retried; anything else can.
    const final = ['invalid_link', 'expired', 'not_found', 'already_processed'].includes(payload?.code)
    setCanResend(payload?.code === 'expired')
    setPhase(final ? 'unavailable' : 'ready')
  }

  async function resend() {
    if (!id || !token) return
    setPhase('resending')
    const { data, error } = await supabase.functions.invoke('process-claim', {
      body: { claim_id: id, action: 'resend', token },
    })
    const payload = await readFnPayload(data, error)
    if (payload?.status === 'resent') {
      setPhase('resent')
      return
    }
    // resend_too_soon: "A new link was sent recently. Check the support inbox."
    setMessage(payload?.error ?? 'The new link could not be sent. Try again.')
    setCanResend(payload?.code === 'email_failed')
    setPhase('unavailable')
  }

  const name = claim?.name || 'The claimer'
  const link = claim?.verification_link ?? ''

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: cv('var(--bg)', BG) as any }}
      contentContainerStyle={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: theme.space.s24 }}
    >
      <View style={{ width: '100%', maxWidth: 520, gap: theme.space.s24 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 32, fontWeight: '700', letterSpacing: 10.2, color: cv('var(--fg)', FG) as any }}>
            AUTON
          </Text>
          {IS_WEB
            ? React.createElement('div', { className: 'led-wordmark' })
            : <Animated.View style={{ width: 7, height: 7, backgroundColor: cv('var(--live)', theme.colors.info) as any, opacity: glowAnim }} />}
        </View>

        <View style={{
          backgroundColor: cv('var(--panel)', PANEL) as any,
          borderWidth: 1, borderRadius: theme.radius.panel, borderColor: cv('var(--border)', BORDER) as any,
          padding: theme.space.s24, gap: theme.space.s16,
        }}>
          {phase === 'loading' && <Spinner size="large" />}

          {phase === 'approved' && (
            <Text testID="claim-review-done" style={[valueStyle, { textAlign: 'center' }]}>
              Approved. Team {claim?.team_number} is now active and {name} is its team admin.
              {emailed ? ` ${name} has been emailed.` : ' The email to the claimer could not be sent; let them know yourself.'}
            </Text>
          )}
          {phase === 'declined' && (
            <Text testID="claim-review-done" style={[valueStyle, { textAlign: 'center' }]}>
              Declined. Team {claim?.team_number} stays unclaimed.
              {emailed ? ` ${name} has been emailed.` : ' The email to the claimer could not be sent; let them know yourself.'}
            </Text>
          )}

          {(phase === 'unavailable' || phase === 'resending') && (
            <>
              <Text testID="claim-review-error" style={{ fontFamily: MONO_LABEL, fontSize: 11, lineHeight: 18, textAlign: 'center', color: cv('var(--danger)', theme.colors.danger) as any }}>
                {message}
              </Text>
              {canResend && (
                <View style={{ flexDirection: 'row' }}>
                  <ActionButton testID="claim-review-resend"
                    label={phase === 'resending' ? 'SENDING' : 'EMAIL A NEW LINK TO SUPPORT'}
                    onPress={resend} disabled={phase === 'resending'} />
                </View>
              )}
            </>
          )}
          {phase === 'resent' && (
            <Text testID="claim-review-resent" style={[valueStyle, { textAlign: 'center' }]}>
              A new review link was emailed to support@autonfrc.com. Use the newest email; this link no longer works.
            </Text>
          )}

          {(phase === 'ready' || phase === 'working') && claim && (
            <>
              <Text style={{ fontFamily: SANS, fontSize: 18, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>
                Team claim for review
              </Text>
              <Row label="TEAM" testID="claim-review-team">
                <Text style={valueStyle}>{claim.team_number}{claim.team_name ? ` · ${claim.team_name}` : ''}</Text>
              </Row>
              <Row label="NAME" testID="claim-review-name"><Text style={valueStyle}>{claim.name || '—'}</Text></Row>
              <Row label="SCHOOL OR ORGANIZATION" testID="claim-review-organization"><Text style={valueStyle}>{claim.organization || '—'}</Text></Row>
              <Row label="TITLE OR ROLE" testID="claim-review-title"><Text style={valueStyle}>{claim.title || '—'}</Text></Row>
              <Row label="CONTACT EMAIL" testID="claim-review-contact"><Text style={valueStyle}>{claim.contact_email || '—'}</Text></Row>
              {!!claim.account_email && claim.account_email.toLowerCase() !== (claim.contact_email || '').toLowerCase() && (
                <Row label="ACCOUNT EMAIL" testID="claim-review-account"><Text style={valueStyle}>{claim.account_email}</Text></Row>
              )}
              <Row label="VERIFICATION LINK" testID="claim-review-link">
                {/^https:\/\/\S+$/.test(link)
                  ? <ExternalLink href={link} style={[valueStyle, { textDecorationLine: 'underline' }]}>{link}</ExternalLink>
                  : <Text style={valueStyle}>{link || '—'}</Text>}
              </Row>
              <Row label="NOTE" testID="claim-review-note"><Text style={valueStyle}>{claim.note || '—'}</Text></Row>

              <Text style={[valueStyle, { color: cv('var(--muted)', MUTED) as any, fontSize: 13 }]}>
                Approving makes {name} the team admin of Team {claim.team_number} at once and emails them. Declining sends the decline notice.
              </Text>

              {!!message && (
                <Text testID="claim-review-error" style={{ fontFamily: MONO_LABEL, fontSize: 11, lineHeight: 18, color: cv('var(--danger)', theme.colors.danger) as any }}>
                  {message}
                </Text>
              )}

              <View style={{ flexDirection: 'row', gap: theme.space.s12 }}>
                <ActionButton testID="claim-review-approve" label={phase === 'working' ? 'WORKING' : 'APPROVE'}
                  onPress={() => decide('approve')} disabled={phase === 'working'} />
                <ActionButton testID="claim-review-decline" label="DECLINE" destructive
                  onPress={() => decide('rejected')} disabled={phase === 'working'} />
              </View>
            </>
          )}
        </View>

        <Pressable
          onPress={() => { if (IS_WEB && typeof window !== 'undefined') window.location.href = APP_ORIGIN }}
          style={({ pressed }) => ({
            minHeight: 44, alignSelf: 'center', justifyContent: 'center', paddingHorizontal: theme.space.s16,
            borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control, borderColor: BUTTON_EDGE, opacity: pressed ? 0.7 : 1,
          })}
        >
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>
            CLOSE
          </Text>
        </Pressable>
      </View>
    </ScrollView>
  )
}
