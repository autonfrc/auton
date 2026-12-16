import React from 'react'
import { Platform, View } from 'react-native'
import { theme } from '../../lib/theme'

const IS_WEB = Platform.OS === 'web'

// The sub-team colour dot (owner, 2026-11-10): one filled circle before a
// sub-team's name wherever a sub-team is named (the hub header, project
// detail, Projects' cards and task board lanes, Roster's chips, the timeline
// tooltip). Pass the colour from useSubTeamColors() / getSubTeamColor(), never
// a raw stored colour, so a sub-team reads the same everywhere. null is the
// neutral dot (no sub-team, or a deleted one).
export function SubTeamDot({ color, size = 8 }: { color: string | null | undefined; size?: number }) {
  return (
    <View
      style={{
        width: size, height: size, borderRadius: size / 2, flexShrink: 0,
        backgroundColor: (color || (IS_WEB ? 'var(--border-str)' : theme.colors.borderHighlight)) as any,
      }}
    />
  )
}
