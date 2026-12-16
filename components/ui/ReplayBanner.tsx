// "TEST REPLAY" on every screen while a test team replays a past event as live
// (owner, 2026-11-20; migration 179). Mounted next to SafetyBanner in
// BottomNav's content wrapper; renders nothing for any other team. Support can
// turn it off from here; everyone else is told it's a test.
import { useState } from 'react'
import { Platform, Pressable, Text, View } from 'react-native'
import { router } from 'expo-router'
import { useSsrSafeWindowDimensions } from '../../lib/useHydrated'
import { SANS, BUTTON_TEXT, TAG_TEXT } from '../../lib/fonts'
import { theme } from '../../lib/theme'
import { useTeam } from '../../lib/useTeam'
import { stopEventReplay, useEventReplay, useReplayAllowed } from '../../lib/eventReplay'
import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'

export function ReplayBanner() {
  const { width } = useSsrSafeWindowDimensions()
  const { currentTeamNumber } = useTeam()
  const replay = useEventReplay(currentTeamNumber)
  const canStop = useReplayAllowed(replay ? currentTeamNumber : null)
  const [busy, setBusy] = useState(false)
  if (!replay || !currentTeamNumber) return null
  const from = new Date(replay.starts_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  return (
    <View
      testID="replay-banner"
      accessibilityRole="alert"
      style={{
        flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10,
        marginTop: width < 768 ? 12 : 22, marginBottom: width < 768 ? 4 : 16,
        paddingVertical: 10, paddingHorizontal: 14, borderWidth: 1, borderRadius: theme.radius.panel,
        borderColor: cv('var(--warn)', theme.colors.warn) as any,
        backgroundColor: cv('var(--warn-10)', 'rgba(232,146,10,0.10)') as any,
      }}
    >
      <Text style={{ ...TAG_TEXT, color: cv('var(--warn)', theme.colors.warn) as any }}>TEST REPLAY</Text>
      <Text style={{ fontFamily: SANS, fontSize: 14, color: cv('var(--fg)', theme.colors.textHi) as any, flex: 1, minWidth: 180 }}>
        {replay.event_key} is replaying as live from {from}, as team {replay.as_team}. Match times and results are simulated.
      </Text>
      {canStop && (
        <>
          <Pressable accessibilityRole="button" onPress={() => router.push('/settings/team' as any)}
            style={{ height: 30, justifyContent: 'center', paddingHorizontal: 10, borderWidth: 1, borderColor: BUTTON_EDGE, borderRadius: theme.radius.control, backgroundColor: BUTTON_FILL }}>
            <Text style={{ ...BUTTON_TEXT, color: cv('var(--fg)', theme.colors.textHi) as any }}>SETTINGS</Text>
          </Pressable>
          <Pressable accessibilityRole="button" disabled={busy} testID="replay-banner-off"
            onPress={async () => { setBusy(true); await stopEventReplay(currentTeamNumber); setBusy(false) }}
            style={{ height: 30, justifyContent: 'center', paddingHorizontal: 10, borderWidth: 1, borderColor: BUTTON_EDGE, borderRadius: theme.radius.control, backgroundColor: BUTTON_FILL, opacity: busy ? 0.6 : 1 }}>
            <Text style={{ ...BUTTON_TEXT, color: cv('var(--fg)', theme.colors.textHi) as any }}>TURN OFF</Text>
          </Pressable>
        </>
      )}
    </View>
  )
}
