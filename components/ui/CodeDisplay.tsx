import React from 'react'
import { View, Text, StyleSheet, ViewStyle } from 'react-native'
import { theme } from '../../lib/theme'

interface CodeDisplayProps {
  code: string
  label?: string
  style?: ViewStyle
}

export function CodeDisplay({ code, label, style }: CodeDisplayProps) {
  return (
    <View style={[styles.container, style]}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <Text style={styles.code} selectable>{code}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: theme.colors.surfaceAlt,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.control,
    padding: theme.space.s16,
    alignItems: 'center',
  },
  label: {
    ...theme.type.caption,
    color: theme.colors.textMid,
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: theme.space.s8,
  },
  code: {
    fontSize: 24,
    fontFamily: theme.fonts.mono,
    letterSpacing: 4,
    color: theme.colors.enabled,
    fontWeight: '700',
  },
})
