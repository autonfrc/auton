import React from 'react'
import { Platform, View } from 'react-native'
import { theme } from '../../lib/theme'
import { SkeletonBar } from './SkeletonBar'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'

// C19 (polish v2): the loading state of a list panel, in the original style:
// rows shaped like the loaded ones (a title bar, a shorter meta bar, an
// optional chip on the right), hairlines between rows, skeleton fill only on
// the placeholders. Use it wherever a data panel used to show a spinner or
// "Loading…" text. A screen whose rows have a distinct shape keeps its own
// skeleton row (Roster, Hours, Schedule, Chat).
export function SkeletonRows({ count = 3, meta = true, right = false, pad = 20 }: {
  count?: number
  /** A second, shorter line under the title. */
  meta?: boolean
  /** A chip-sized placeholder at the right end (status, date). */
  right?: boolean
  /** Horizontal padding of the rows, to match the loaded list. */
  pad?: number
}) {
  const widths = ['46%', '34%', '58%', '40%', '52%'] as const
  return (
    <View accessibilityLabel="Loading" {...(IS_WEB ? ({ 'aria-busy': true } as object) : null)}>
      {Array.from({ length: count }, (_, i) => (
        <View
          key={i}
          style={{
            flexDirection: 'row', alignItems: 'center', gap: 12,
            paddingHorizontal: pad, paddingVertical: 14,
            borderTopWidth: i === 0 ? 0 : 1,
            borderTopColor: cv('var(--border)', theme.colors.border) as any,
          }}
        >
          <View style={{ flex: 1, minWidth: 0, gap: 8 }}>
            <SkeletonBar height={14} width={widths[i % widths.length]} />
            {meta && <SkeletonBar height={10} width="22%" />}
          </View>
          {right && <SkeletonBar height={18} width={64} borderRadius={theme.radius.tag} />}
        </View>
      ))}
    </View>
  )
}
