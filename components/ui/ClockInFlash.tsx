import { useEffect, useRef } from 'react'
import { Animated, Easing, StyleSheet, Text, View } from 'react-native'
import { theme } from '../../lib/theme'
import { Z } from '../../lib/zIndex'

interface ClockInFlashProps {
  onDismiss: () => void
}

export function ClockInFlash({ onDismiss }: ClockInFlashProps) {
  const opacity = useRef(new Animated.Value(0)).current

  useEffect(() => {
    Animated.sequence([
      // Group 3: a fade only (fine under reduced motion), in 160ms ease-out,
      // out 128ms ease-in (exits ~20% shorter).
      Animated.timing(opacity, { toValue: 1, duration: 160, easing: Easing.bezier(0.2, 0, 0, 1), useNativeDriver: true }),
      Animated.delay(900),
      Animated.timing(opacity, { toValue: 0, duration: 128, easing: Easing.bezier(0.4, 0, 1, 1), useNativeDriver: true }),
    ]).start(() => onDismiss())
  }, [])

  return (
    <Animated.View style={[StyleSheet.absoluteFill, styles.overlay, { opacity }]}>
      <View style={styles.inner}>
        <Text style={styles.check}>✓</Text>
        <Text style={styles.label}>Signed In</Text>
      </View>
    </Animated.View>
  )
}

const styles = StyleSheet.create({
  overlay: {
    backgroundColor: theme.colors.panel,
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: Z.overlay,
  },
  inner: { alignItems: 'center', gap: theme.space.s16 },
  check: {
    fontSize: 80,
    color: theme.colors.enabled,
    fontWeight: '700',
    lineHeight: 96,
  },
  label: { ...theme.type.title, color: theme.colors.enabled },
})
