import React from 'react'
import { View, Text, Pressable, StyleSheet, ViewStyle } from 'react-native'
import { theme } from '../../lib/theme'

interface ListRowProps {
  title: string
  caption?: string
  right?: React.ReactNode
  onPress?: () => void
  style?: ViewStyle
}

export function ListRow({ title, caption, right, onPress, style }: ListRowProps) {
  const inner = (
    <View style={[styles.row, style]}>
      <View style={styles.text}>
        <Text style={styles.title}>{title}</Text>
        {caption ? <Text style={styles.caption}>{caption}</Text> : null}
      </View>
      {right ? <View style={styles.right}>{right}</View> : null}
    </View>
  )

  if (onPress) {
    return (
      <Pressable onPress={onPress} style={({ pressed }) => (pressed ? styles.pressed : undefined)}>
        {inner}
      </Pressable>
    )
  }
  return inner
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 56,
    paddingVertical: theme.space.s8,
    borderBottomWidth: 1,
    borderColor: theme.colors.border,
  },
  text: { flex: 1 },
  title: { ...theme.type.body, color: theme.colors.textHi },
  caption: { ...theme.type.caption, color: theme.colors.textMid, marginTop: 2 },
  right: { marginLeft: theme.space.s12 },
  pressed: { opacity: 0.7 },
})
