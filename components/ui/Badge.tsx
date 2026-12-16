import { TAG_TEXT } from '../../lib/fonts'
import React from 'react'
import { View, Text, StyleSheet, ViewStyle } from 'react-native'
import { theme } from '../../lib/theme'

type Role = 'team_admin' | 'mentor' | 'student' | 'pending_mentor'

const ROLE_LABELS: Record<Role, string> = {
  team_admin:     'Team Admin',
  mentor:         'Mentor',
  student:        'Student',
  pending_mentor: 'Pending',
}

interface BadgeProps {
  role: Role
  label?: string
  style?: ViewStyle
}

export function Badge({ role, label, style }: BadgeProps) {
  const color = theme.roleColors[role] ?? theme.colors.textMid
  return (
    <View style={[styles.badge, { borderColor: color }, style]}>
      <Text style={[styles.label, { color }]}>{label ?? ROLE_LABELS[role]}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  badge: {
    borderWidth: 1,
    borderRadius: theme.radius.tag,
    paddingHorizontal: theme.space.s8,
    paddingVertical: theme.space.s4,
    alignSelf: 'flex-start',
  },
  label: TAG_TEXT,
})
