import { Platform, ViewStyle } from 'react-native'

export type ElevationLevel = 1 | 2 | 3

/**
 * Elevation system — use on every raised surface instead of gradients or textures.
 * Creates depth through drop shadow (perceived float) + the existing 1px borderTopColor
 * (borderHighlight silver hairline, "lit top edge") + darker borderBottomColor (panelLine,
 * "shadow bottom edge"). The three together read as stacked machined panels under a light source.
 *
 * Level 1 — surface cards (board posts, meeting cards, list items, form sections)
 * Level 2 — raised panels (nav sidebar, bottom bar, sheet headers, competition panels)
 * Level 3 — modals and overlays (confirmation sheets, popovers — floating above everything)
 *
 * Usage: spread into your style object alongside border and background colors.
 *   { backgroundColor: colors.surface, borderColor: colors.border,
 *     borderTopColor: colors.borderHighlight, borderBottomColor: colors.panelLine,
 *     ...elevation(1) }
 */
export function elevation(level: ElevationLevel): ViewStyle {
  if (Platform.OS === 'web') {
    const shadows: Record<ElevationLevel, string> = {
      1: '0 2px 8px rgba(0,0,0,0.45), 0 1px 2px rgba(0,0,0,0.28)',
      2: '0 4px 16px rgba(0,0,0,0.55), 0 2px 4px rgba(0,0,0,0.32)',
      3: '0 8px 32px rgba(0,0,0,0.65), 0 3px 8px rgba(0,0,0,0.40)',
    }
    return { boxShadow: shadows[level] } as unknown as ViewStyle
  }
  const native: Record<ElevationLevel, ViewStyle> = {
    1: { shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.30, shadowRadius: 4,  elevation: 2 },
    2: { shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.38, shadowRadius: 8,  elevation: 4 },
    3: { shadowColor: '#000', shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.48, shadowRadius: 16, elevation: 8 },
  }
  return native[level]
}
