import React from 'react'
import { View, Text, Pressable, Platform } from 'react-native'
import { router } from 'expo-router'
import { PageTitleHead } from '../../components/ui/PageTitleHead'
import { Screen } from '../../components/ui'
import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { BUTTON_TEXT, SANS } from '../../lib/fonts'
import { theme } from '../../lib/theme'
import { cv } from '../../lib/cv'

// Mentor invite links were removed on 2026-11-16 (owner): mentors join with the
// team's mentor code. Old links land here and are told so. The redeem and
// create functions are deleted; "refer another team" is parked (docs/parked.md).
const IS_WEB = Platform.OS === 'web'

export default function InviteRemoved() {
  return (
    <Screen variant="auth">
      <PageTitleHead title="Invite links have ended · AUTON" />
      <View style={s.container}>
        <Text style={s.title}>Invite links are no longer used</Text>
        <Text style={s.sub}>
          Mentors now join with their team's mentor code. Ask your team admin for it, then create an account as a mentor.
        </Text>
        <Pressable onPress={() => router.replace('/(auth)/register?as=mentor' as any)} style={s.btn} accessibilityRole="button">
          <Text style={s.btnLabel}>JOIN AS A MENTOR</Text>
        </Pressable>
      </View>
    </Screen>
  )
}

const s = {
  container: { flex: 1 as const, padding: theme.space.s24, justifyContent: 'center' as const, maxWidth: 520, width: '100%' as const, alignSelf: 'center' as const },
  title: { fontFamily: SANS, fontSize: 24, fontWeight: '700' as const, letterSpacing: -0.4, color: cv('var(--fg)', theme.colors.textHi) as any, marginBottom: theme.space.s12 },
  sub: { fontFamily: SANS, fontSize: 15, lineHeight: 21, color: cv('var(--muted)', theme.colors.textMid) as any, marginBottom: theme.space.s24 },
  btn: {
    height: 48, alignItems: 'center' as const, justifyContent: 'center' as const,
    borderWidth: 1, borderRadius: theme.radius.control, borderColor: BUTTON_EDGE, backgroundColor: BUTTON_FILL,
  },
  btnLabel: { ...BUTTON_TEXT, color: cv('var(--fg)', theme.colors.textHi) as any },
}
