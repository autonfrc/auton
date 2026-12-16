import { theme } from '../../lib/theme'
import React from 'react'
import { View, StyleSheet } from 'react-native'
import { useThemeColors } from '../../lib/ThemeContext'

type Status = 'live' | 'pending' | 'idle'

interface StatusDotProps {
  status: Status
}

export function StatusDot({ status }: StatusDotProps) {
  const colors = useThemeColors()
  const color = status === 'live' ? colors.info : status === 'pending' ? colors.warn : colors.textLow
  return <View style={[styles.dot, { backgroundColor: color }]} />
}

const styles = StyleSheet.create({
  dot: {
    width: 8,
    height: 8,
    borderRadius: theme.radius.full,
  },
})
