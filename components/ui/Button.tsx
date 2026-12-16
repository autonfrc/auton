import React, { useMemo } from 'react'
import { Pressable, Text, ActivityIndicator, StyleSheet, TextStyle, ViewStyle } from 'react-native'
import { useThemeColors } from '../../lib/ThemeContext'
import { theme } from '../../lib/theme'

type Variant = 'primary' | 'secondary' | 'destructive' | 'ghost'

interface ButtonProps {
  label: string
  onPress: () => void
  variant?: Variant
  disabled?: boolean
  loading?: boolean
  style?: ViewStyle
}

export function Button({ label, onPress, variant = 'primary', disabled, loading, style }: ButtonProps) {
  const colors = useThemeColors()
  const variantStyles = useMemo(() => makeVariantStyles(colors), [colors])
  const v = variantStyles[variant]

  return (
    <Pressable
      style={({ pressed }) => [
        styles.base,
        styles.boxed,
        v.container,
        (disabled || loading) && styles.dimmed,
        pressed && styles.pressed,
        style,
      ]}
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
    >
      {loading
        ? <ActivityIndicator color={v.spinnerColor} size="small" />
        : <Text style={[styles.label, v.label]}>{label}</Text>}
    </Pressable>
  )
}

const styles = StyleSheet.create({
  base: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: theme.space.s16,
  },
  boxed: {
    height: 48,
    borderRadius: theme.radius.control,
  },
  dimmed: { opacity: 0.45 },
  pressed: { opacity: 0.78 },
  label: { ...theme.type.bodyBold },
})

function makeVariantStyles(colors: ReturnType<typeof useThemeColors>): Record<Variant, { container: ViewStyle; label: TextStyle; spinnerColor: string }> {
  return {
    primary: {
      container: {
        borderRadius: theme.radius.control,
        backgroundColor: colors.enabled,
        borderWidth: 1,
        borderColor: colors.borderHighlight,
        borderTopColor: 'rgba(255,255,255,0.30)',
        borderBottomColor: 'rgba(0,0,0,0.18)',
        paddingHorizontal: theme.space.s24,
      },
      label: { color: colors.enabledText, fontWeight: '700' },
      spinnerColor: colors.enabledText,
    },
    secondary: {
      container: {
        backgroundColor: colors.surfaceAlt,
        borderWidth: 1,
        borderColor: colors.border,
        borderTopColor: colors.borderHighlight,
      },
      label: { color: colors.textHi },
      spinnerColor: colors.textHi,
    },
    destructive: {
      container: {
        backgroundColor: colors.danger,
        borderWidth: 1, borderRadius: theme.radius.control,
        borderColor: 'rgba(255,255,255,0.12)',
        borderTopColor: 'rgba(255,255,255,0.20)',
        borderBottomColor: 'rgba(0,0,0,0.22)',
      },
      label: { color: '#fff' },
      spinnerColor: '#fff',
    },
    ghost: {
      container: {
        backgroundColor: 'transparent',
        borderWidth: 1,
        borderColor: colors.border,
      },
      label: { color: colors.textMid },
      spinnerColor: colors.textMid,
    },
  }
}
