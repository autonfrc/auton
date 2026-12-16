import React, { useEffect, useRef } from 'react'
import { Animated, Easing, Platform, Text, View } from 'react-native'
import { MONO_LABEL } from '../../lib/fonts'
import { theme } from '../../lib/theme'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'

// The AUTON wordmark with its blinking blue square: the NAME, used in nav and
// headers (owner, 2026-11-19; docs/design-system.md, "Logo"). Same drawing as
// the sign-in screen. Web pulses with the `.led-wordmark` CSS (app/+html.tsx);
// native breathes the square's opacity.
export function Wordmark({ size = 32 }: { size?: number }) {
  const glow = useRef(new Animated.Value(1)).current
  useEffect(() => {
    if (IS_WEB) return
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(glow, { toValue: 0.6, duration: 1200, useNativeDriver: true, easing: Easing.inOut(Easing.ease) }),
      Animated.timing(glow, { toValue: 1, duration: 1200, useNativeDriver: true, easing: Easing.inOut(Easing.ease) }),
    ]))
    loop.start()
    return () => loop.stop()
  }, [glow])
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: Math.round(size / 4) }}>
      <Text style={{ fontFamily: MONO_LABEL, fontSize: size, fontWeight: '700', letterSpacing: size * 0.32, color: cv('var(--fg)', theme.colors.textHi) as any }}>AUTON</Text>
      {IS_WEB
        ? React.createElement('div', { className: 'led-wordmark' })
        : <Animated.View style={{ width: 7, height: 7, backgroundColor: theme.colors.info, opacity: glow }} />}
    </View>
  )
}
