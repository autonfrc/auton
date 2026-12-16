import React from 'react'
import { View, KeyboardAvoidingView, Platform, StyleSheet, ViewStyle } from 'react-native'
import { useThemeColors } from '../../lib/ThemeContext'

interface ScreenProps {
  /** 'auth' = 480px max-width (forms/auth). 'standard' = full-width (default). */
  variant?: 'auth' | 'standard'
  /** Wrap in KeyboardAvoidingView — use on screens with text inputs not inside their own ScrollView. */
  keyboard?: boolean
  /** Apply team-side background instead of the default social bg. */
  teamMode?: boolean
  children: React.ReactNode
  style?: ViewStyle
}

/**
 * Ambient ceiling-light gradient: very subtle darkening at the top of the screen,
 * easing into the flat base color by ~32% height. Web-only — native stays flat.
 * Creates the sense of depth-from-above without any visible color gradient on cards.
 *
 * Web reads the live app/+html.tsx CSS vars (var(--panel)/var(--bg)) instead
 * of a pre-resolved useThemeColors() hex — previously this read lib/theme.ts's
 * darkColors directly even on web, so it never picked up any :root-driven
 * palette change (found 2026-09-02, this file was the reason every login/
 * auth screen looked unaffected by several rounds of token edits). Kept
 * neutral on purpose: var(--panel)/var(--bg), no accent color. Using
 * var(--live) here was the literal ask in that fix but was declined after
 * flagging it against this effect's own "no visible color gradient" design
 * intent and CLAUDE.md's binding color rule (--live is reserved for
 * live/status signals, never a decorative wash) — confirmed via explicit
 * follow-up. Native has no CSS var layer and keeps reading useThemeColors()
 * as before, via the `bg`/`teamMode`-derived colors below.
 */
function ambientGradient(teamMode: boolean): ViewStyle {
  if (Platform.OS !== 'web') return {}
  // teamBg has no dedicated CSS var in app/+html.tsx (and, as of the
  // 2026-09-02 lib/theme.ts sync, numerically equals --bg anyway), so both
  // branches collapse to var(--bg); var(--panel) covers the teamMode stop.
  const webGradientTop = teamMode ? 'var(--panel)' : 'var(--bg)'
  return {
    backgroundImage: `linear-gradient(180deg, ${webGradientTop} 0%, var(--bg) 32%)`,
  } as unknown as ViewStyle
}

export function Screen({ variant = 'standard', keyboard = false, teamMode = false, children, style }: ScreenProps) {
  const colors = useThemeColors()
  const bg = teamMode ? colors.teamBg : colors.bg
  const maxWidth = variant === 'auth' ? 480 : undefined

  const outer: ViewStyle[] = [
    styles.outer,
    { backgroundColor: bg },
    ambientGradient(teamMode) as ViewStyle,
  ]

  if (keyboard) {
    return (
      <KeyboardAvoidingView
        style={outer}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View role={variant === 'auth' ? 'main' : undefined} style={[styles.inner, maxWidth ? { maxWidth } : undefined, style]}>
          {children}
        </View>
      </KeyboardAvoidingView>
    )
  }

  return (
    <View style={outer}>
      {/* Auth screens sit outside the app shell, so they carry their own main landmark (axe, 2026-11-24). */}
      <View role={variant === 'auth' ? 'main' : undefined} style={[styles.inner, maxWidth ? { maxWidth } : undefined, style]}>
        {children}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  outer: { flex: 1 },
  inner: {
    flex: 1,
    width: '100%',
    alignSelf: 'center',
  },
})
