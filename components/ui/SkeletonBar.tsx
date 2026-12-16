import React from 'react'
import { Platform, View, ViewStyle } from 'react-native'
import { theme } from '../../lib/theme'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'

type SkeletonBarProps = {
  height?: number
  width?: number | `${number}%`
  borderRadius?: number
  style?: ViewStyle
}

// The one shared skeleton placeholder bar. Never hardcode a local
// backgroundColor for a loading-state bar — use this component (or, if a
// bare View is unavoidable, reference `theme.colors.skeletonFill` /
// `cv('var(--skeleton-fill)', ...)` directly, never a local hex constant).
// See CLAUDE.md "Skeleton bars use a neutral warm grey."
export function SkeletonBar({ height = 14, width = '100%', borderRadius = theme.radius.tag, style }: SkeletonBarProps) {
  return (
    <View style={[{
      height,
      width: width as unknown as number,
      borderRadius,
      backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as unknown as string,
    }, style]} />
  )
}
