import React from 'react'
import { Platform } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useThemeColors } from '../../lib/ThemeContext'

// The native app draws edge to edge (app.json `edgeToEdgeEnabled`), so without this
// every screen ran under Android's status bar and navigation bar: Test Lab,
// 2026-11-26, found the sign-up page's "Sign in" link under the Home button. One
// inset at the root covers every route, including the many screens that don't use
// <Screen>. The bars show the app background. Web: unchanged (no wrapper).
export function NativeSafeArea({ children }: { children: React.ReactNode }) {
  const colors = useThemeColors()
  if (Platform.OS === 'web') return <>{children}</>
  return (
    <SafeAreaView edges={['top', 'bottom', 'left', 'right']} style={{ flex: 1, backgroundColor: colors.bg }}>
      {children}
    </SafeAreaView>
  )
}
