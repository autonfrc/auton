import React from 'react'
import { Platform, Text } from 'react-native'
import { usePathname } from 'expo-router'
import { useCutTitle } from '../../lib/fullTitle'
import { PAGE_TITLE } from '../../lib/pageHeader'

// The page's full title, shown at the top of its content only while the header
// has cut it with "…" (owner, 2026-11-15: titles stay on one line, the full
// title stays available). PageContainer renders this itself; a screen with its
// own scroll root (an idea card) or a fill screen (a chat channel) places it.
export function CutTitleLine({ style }: { style?: object }) {
  const title = useCutTitle(usePathname())
  if (!title) return null
  return (
    <Text
      accessibilityRole="header"
      style={{
        ...PAGE_TITLE, fontSize: 19, lineHeight: 26, flexShrink: 0,
        ...(Platform.OS === 'web' ? ({ whiteSpace: 'normal', overflow: 'visible' } as object) : null),
        ...(style ?? null),
      }}
    >
      {title}
    </Text>
  )
}
