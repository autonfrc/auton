// Canonical scroll container for all standard app screens.
// paddingTop: 16, paddingBottom: 48, gap: 16 between sections.
// NO horizontal padding — Panels go edge-to-edge in the content area.
// Mobile edge spacing is handled once, at the root, by BottomNav.tsx's
// sidebar-less content wrapper (paddingHorizontal: 16 at <768px) — do not
// reintroduce a breakpoint-conditional pad here, that would double it.
// Never expose a paddingHorizontal prop — screens must not define their own
// page-level horizontal spacing.
import React from 'react'
import { Platform, ScrollView, ViewStyle } from 'react-native'
import { usePathname } from 'expo-router'
import { useHydratedBeforePaint } from '../../lib/localScope'
import { useScrollMemory } from '../../lib/pageState'
import { READABLE_WIDTH } from '../../lib/pageHeader'
// The header cut this page's title ("…"): it is shown whole at the top here.
import { CutTitleLine } from './CutTitleLine'

export const PAGE_PAD_TOP     = 16
export const PAGE_PAD_BOTTOM  = 48
export const PAGE_SECTION_GAP = 16

export function PageContainer({
  children,
  style,
  readable,
  holdUntilHydrated,
}: {
  children: React.ReactNode
  /** Style for the outer ScrollView (flex direction, bg, etc.) — not for padding. */
  style?: ViewStyle
  /** Text- and form-heavy pages: content stops at READABLE_WIDTH, left-aligned
   *  next to the nav (never centred). */
  readable?: boolean
  /** Web: keep the body hidden in the signed-out static HTML and show it in
   *  the first paint after hydration, so a screen that shows cached data then
   *  never paints a skeleton that the cache replaces (Group 5, CLS). */
  holdUntilHydrated?: boolean
}) {
  const hydrated = useHydratedBeforePaint()
  const hold = holdUntilHydrated && Platform.OS === 'web' && !hydrated
  // Returning to a section puts the page back where it was (lib/pageState.ts).
  const pathname = usePathname()
  const scroll = useScrollMemory('scroll:' + pathname)
  return (
    <ScrollView
      {...scroll}
      // Window scrolling (flag WINDOW_SCROLL): with html.wscroll on, CSS turns
      // this ScrollView into a plain block and the window scrolls instead. The
      // element is the same in both modes, so nothing remounts.
      {...({ dataSet: hold ? { hold: '1', wsPage: '1' } : { wsPage: '1' } } as object)}
      style={[{ flex: 1 }, style]}
      contentContainerStyle={{
        paddingTop: PAGE_PAD_TOP,
        paddingBottom: PAGE_PAD_BOTTOM,
        gap: PAGE_SECTION_GAP,
        ...(readable ? { width: '100%' as const, maxWidth: READABLE_WIDTH } : null),
      }}
      showsVerticalScrollIndicator={false}
    >
      <CutTitleLine />
      {children}
    </ScrollView>
  )
}
