import { MONO_LABEL, SANS } from '../../lib/fonts'
// Public unsubscribe page for parent/guardian notification emails.
//
// Lives at the app root (not inside (app) or (auth)) for the same reason
// app/invite/[token].tsx does: it must be reachable with no session and must
// be untouched by the teamless-lockdown route guard in app/(app)/_layout.tsx.
// The person opening this link has no Auton account at all — they were added
// to parent_contacts by a mentor and have only ever seen this app as a
// footer line in an email.
//
// Flow: read the token from the route, POST it to parent-unsubscribe on load,
// show the outcome. No account, no sign-in, no confirmation step — one click
// in the email is the whole interaction, which is the point.
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { View, Text, Platform, Animated, Easing } from 'react-native'
import { useLocalSearchParams } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { readFnPayload } from '../../lib/fnError'
import { theme } from '../../lib/theme'
import { Screen, Spinner } from '../../components/ui'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'

const FG    = '#E7ECF2'
const MUTED = '#8A9099'

type Phase = 'working' | 'done' | 'invalid'

// Same breathing AUTON wordmark as the invite page — web reuses the
// `.led-wordmark` CSS class, native re-implements the loop since RN has no
// box-shadow.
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

function Wordmark({ glowAnim }: { glowAnim: Animated.Value }) {
  return (
    <View style={s.wordmarkRow}>
      <Text style={s.wordmark}>AUTON</Text>
      {IS_WEB
        ? React.createElement('div', { className: 'led-wordmark' })
        : <Animated.View style={{ width: 7, height: 7, backgroundColor: cv('var(--live)', theme.colors.info) as any, opacity: glowAnim }} />}
    </View>
  )
}

export default function ParentUnsubscribe() {
  const { token } = useLocalSearchParams<{ token?: string }>()
  const glowAnim = useNativeGlow()

  const [phase, setPhase] = useState<Phase>('working')

  // useLocalSearchParams resolves a render or two after mount on web, so react
  // to the prop rather than snapshotting it into initial state — and guard
  // with a ref so the effect's second run never fires a second delete.
  const ranRef = useRef(false)

  const unsubscribe = useCallback(async (t: string) => {
    const { data, error } = await supabase.functions.invoke('parent-unsubscribe', {
      body: { token: t },
    })
    // invoke() puts nothing in `data` for a non-2xx — the body lives on
    // error.context. readFnPayload pulls the real body out either way.
    const payload = await readFnPayload(data, error)
    setPhase(payload?.success === true ? 'done' : 'invalid')
  }, [])

  useEffect(() => {
    if (!token || ranRef.current) return
    ranRef.current = true
    unsubscribe(token)
  }, [token, unsubscribe])

  return (
    <Screen variant="auth">
      <View style={s.container}>
        <Wordmark glowAnim={glowAnim} />

        {phase === 'working' && (
          <View style={s.centerBlock}>
            <Spinner size="large" />
          </View>
        )}

        {phase === 'done' && (
          <Text style={s.sub}>You have been unsubscribed.</Text>
        )}

        {phase === 'invalid' && (
          <Text style={s.sub}>This unsubscribe link is invalid or has already been used.</Text>
        )}
      </View>
    </Screen>
  )
}

const s = {
  container: { flex: 1 as const, padding: theme.space.s24, justifyContent: 'center' as const, backgroundColor: '#1A1D23' },
  centerBlock: { marginTop: theme.space.s32, alignItems: 'center' as const },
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
    lineHeight: 22,
  },
}
