import React, { useEffect, useState } from 'react'
import { Platform, Pressable, Text, View } from 'react-native'
import { theme } from '../../lib/theme'
import { cv } from '../../lib/cv'
import { kv } from '../../lib/kv'
import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { CAPS_LABEL, CAPS_TITLE, SANS } from '../../lib/fonts'
import { homeScreenHintKind, HOME_SCREEN_HINT_KEY, type HintKind } from '../../lib/homeScreenHint'

// "Add AUTON to your home screen" (owner, 2026-12-09): shown once on a phone
// that runs AUTON in a browser tab rather than from its home screen icon, on
// Home and Scout, until dismissed. The dismissal is a device UI flag (not team
// data), kept outside the auton: prefix so a sign-out does not bring it back.
// Decided after mount only, so the static HTML and the first render match.
const FG = theme.colors.textHi
const MUTED = theme.colors.textMid

/** `wrap` places the card (a grid cell, a margin) only when it shows, so no empty slot is left. */
export function HomeScreenHint({ wrap }: { wrap?: (card: React.ReactElement) => React.ReactElement } = {}) {
  const [kind, setKind] = useState<HintKind | null>(null)
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return
    if (kv.get(HOME_SCREEN_HINT_KEY)) return
    const standalone = !!window.matchMedia?.('(display-mode: standalone)').matches
      || !!window.matchMedia?.('(display-mode: fullscreen)').matches
      || (navigator as unknown as { standalone?: boolean }).standalone === true
    setKind(homeScreenHintKind({ ua: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints ?? 0, standalone }))
  }, [])
  if (!kind) return null
  const dismiss = () => { kv.set(HOME_SCREEN_HINT_KEY, '1'); setKind(null) }
  const steps = kind === 'ios'
    ? 'In Safari, tap Share, then Add to Home Screen.'
    : 'In Chrome, tap the three-dot menu, then Add to Home screen or Install app.'
  const card = (
    <View testID="home-screen-hint" style={{ padding: 12, gap: 6, borderWidth: 1, borderRadius: theme.radius.panel,
      borderColor: cv('var(--border)', theme.colors.border) as any, backgroundColor: cv('var(--panel)', theme.colors.surface) as any }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={{ ...CAPS_TITLE, flex: 1, minWidth: 0, color: cv('var(--fg)', FG) as any }}>ADD AUTON TO YOUR HOME SCREEN</Text>
        <Pressable onPress={dismiss} accessibilityRole="button" accessibilityLabel="Dismiss" testID="home-screen-hint-dismiss"
          style={{ minHeight: 28, minWidth: 28, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: BUTTON_EDGE, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control }}>
          <Text style={{ ...CAPS_LABEL, color: cv('var(--fg)', FG) as any }}>✕</Text>
        </Pressable>
      </View>
      <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', MUTED) as any }}>
        It opens full screen like an app and works best for offline scouting. {steps} Sign in from the icon before events.
      </Text>
    </View>
  )
  return wrap ? wrap(card) : card
}
