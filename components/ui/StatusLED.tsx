import { useEffect, useRef } from 'react'
import { Animated, Easing, Platform } from 'react-native'
import { useReducedMotion } from '../../lib/useReducedMotion'

type Props = {
  on?: boolean
  color: string
  offColor: string
  size?: number
  pulse?: boolean
}

// Group 5 (2026-11-11): React Native's own Animated, not react-native-reanimated.
// This LED was the app's only Reanimated user, and Reanimated put ~740 KB of
// source into the web bundle for one opacity loop. Same pulse as before
// (opacity 1 -> 0.3 -> 1, 1400 ms each way, ease in-out), and with reduced
// motion it stays lit without pulsing.
export function StatusLED({ on = true, color, offColor, size = 8, pulse = false }: Props) {
  const opacity = useRef(new Animated.Value(1)).current
  const reduced = useReducedMotion()

  useEffect(() => {
    const native = Platform.OS !== 'web'
    if (on && pulse && !reduced) {
      const loop = Animated.loop(Animated.sequence([
        Animated.timing(opacity, { toValue: 0.3, duration: 1400, easing: Easing.inOut(Easing.ease), useNativeDriver: native }),
        Animated.timing(opacity, { toValue: 1, duration: 1400, easing: Easing.inOut(Easing.ease), useNativeDriver: native }),
      ]))
      loop.start()
      return () => loop.stop()
    }
    const settle = Animated.timing(opacity, { toValue: 1, duration: reduced ? 0 : 200, useNativeDriver: native })
    settle.start()
    return () => settle.stop()
  }, [on, pulse, reduced, opacity])

  return (
    <Animated.View
      style={{ width: size, height: size, backgroundColor: on ? color : offColor, opacity }}
    />
  )
}
