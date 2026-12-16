// Turn off the weekly check-in email (owner, 2026-12-08): the link in its
// footer. Public, like /unsubscribe/<token>: no sign-in needed. Nothing changes
// until TURN OFF is pressed, because school mail filters open every link in an
// email and must not unsubscribe anyone. The token goes to checkin-unsubscribe,
// which answers only success or not.
import React, { useState } from 'react'
import { View, Text, Pressable } from 'react-native'
import { useLocalSearchParams } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { readFnPayload } from '../../lib/fnError'
import { theme } from '../../lib/theme'
import { cv } from '../../lib/cv'
import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { BUTTON_TEXT, MONO_LABEL, SANS } from '../../lib/fonts'
import { H1 } from '../../lib/a11y'
import { Screen, Spinner } from '../../components/ui'
import { useHydrated } from '../../lib/useHydrated'

const FG = '#E3E5E6'
const MUTED = '#9A9EA3'

type Phase = 'ask' | 'working' | 'done' | 'invalid'

export default function CheckinOff() {
  const { token } = useLocalSearchParams<{ token?: string }>()
  const hydrated = useHydrated()
  const [phase, setPhase] = useState<Phase>('ask')

  async function turnOff() {
    if (!token || phase === 'working') return
    setPhase('working')
    const { data, error } = await supabase.functions.invoke('checkin-unsubscribe', { body: { token } })
    const payload = await readFnPayload(data, error)
    setPhase(payload?.success === true ? 'done' : 'invalid')
  }

  return (
    <Screen variant="auth">
      <View style={{ flex: 1, padding: theme.space.s24, justifyContent: 'center', maxWidth: 520, width: '100%', alignSelf: 'center' }}>
        <Text style={{ fontFamily: MONO_LABEL, fontSize: 24, fontWeight: '700', letterSpacing: 8, color: cv('var(--fg)', FG) as any }}>AUTON</Text>
        <Text {...H1} style={{ fontFamily: SANS, fontSize: 20, fontWeight: '600', color: cv('var(--fg)', FG) as any, marginTop: 24 }}>
          Weekly check-in email
        </Text>
        {phase === 'ask' && (
          <>
            <Text style={{ fontFamily: SANS, fontSize: 15, lineHeight: 22, color: cv('var(--muted)', MUTED) as any, marginTop: 12 }}>
              Stop getting the Monday check-in email? You can turn it back on any time in Settings › Notifications.
            </Text>
            <Pressable
              testID="checkin-off"
              accessibilityRole="button"
              disabled={!hydrated || !token}
              onPress={turnOff}
              style={({ pressed }) => ({
                alignSelf: 'flex-start', marginTop: 20, paddingHorizontal: 16, paddingVertical: 10,
                borderWidth: 1, borderColor: BUTTON_EDGE, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control,
                opacity: pressed ? 0.8 : 1,
              })}
            >
              <Text style={{ ...BUTTON_TEXT, color: cv('var(--fg)', FG) as any }}>TURN OFF</Text>
            </Pressable>
          </>
        )}
        {phase === 'working' && <View style={{ marginTop: 24, alignItems: 'flex-start' }}><Spinner /></View>}
        {phase === 'done' && (
          <Text testID="checkin-off-done" style={{ fontFamily: SANS, fontSize: 15, lineHeight: 22, color: cv('var(--muted)', MUTED) as any, marginTop: 12 }}>
            Done. You won't get the weekly check-in email. Turn it back on in Settings › Notifications.
          </Text>
        )}
        {phase === 'invalid' && (
          <Text style={{ fontFamily: SANS, fontSize: 15, lineHeight: 22, color: cv('var(--muted)', MUTED) as any, marginTop: 12 }}>
            This link didn't work. Sign in and turn it off in Settings › Notifications.
          </Text>
        )}
      </View>
    </Screen>
  )
}
