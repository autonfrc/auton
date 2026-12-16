import React from 'react'
import { View, Text, StyleSheet, ViewStyle } from 'react-native'
import { useThemeColors } from '../../lib/ThemeContext'
import { theme } from '../../lib/theme'

type MonoValueSize = 'sm' | 'md' | 'lg'

interface MonoValueProps {
  value: string
  /** Unit label rendered below the value in small caps. */
  unit?: string
  size?: MonoValueSize
  style?: ViewStyle
}

const FONT_SIZES: Record<MonoValueSize, number> = { sm: 16, md: 22, lg: 28 }

/**
 * Instrument-readout display for focal numeric / code values.
 * Value renders in mono (it IS numeric/code data). Unit label uses sans.
 * Recessed inputBg chip so the number reads like a data display.
 */
export function MonoValue({ value, unit, size = 'md', style }: MonoValueProps) {
  const colors = useThemeColors()
  return (
    <View style={[
      styles.chip,
      {
        backgroundColor: colors.inputBg,
        borderColor: colors.border,
        borderTopColor: colors.chromeLine,
      },
      style,
    ]}>
      <Text style={[
        styles.value,
        { color: colors.textHi, fontFamily: theme.fonts.mono, fontSize: FONT_SIZES[size] },
      ]}>
        {value}
      </Text>
      {unit ? (
        <Text style={[styles.unit, { color: colors.textMid }]}>
          {unit.toUpperCase()}
        </Text>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  chip: {
    borderWidth: 1,
    borderRadius: theme.radius.control,
    paddingHorizontal: theme.space.s12,
    paddingVertical: theme.space.s8,
    alignSelf: 'flex-start',
  },
  value: {
    fontWeight: '700',
    letterSpacing: -0.5,
    lineHeight: 34,
  },
  unit: {
    fontFamily: theme.fonts.sansMedium,
    fontSize: 11,
    fontWeight: '500',
    letterSpacing: 0.5,
    marginTop: 1,
  },
})
