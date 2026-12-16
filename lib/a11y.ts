// Accessibility props shared by every screen (owner, 2026-11-24, from the axe
// audit in docs/audit-2026-11-24.md).
//
// H1: the page title is the page's level-1 heading, so a screen reader can find
// it and jump to it. Spread it on the title Text: <Text {...H1} style={PAGE_TITLE}>.
// react-native-web renders role heading + aria-level 1 as an <h1>; the style
// (font, size, margin 0) comes from the Text as before.
export const H1 = { role: 'heading', 'aria-level': 1 } as const as any

// Visually hidden but read by screen readers: for a page whose design has no
// visible title. Web only (the clip pattern).
export const VISUALLY_HIDDEN = {
  position: 'absolute', width: 1, height: 1, margin: -1, padding: 0, overflow: 'hidden',
  clip: 'rect(0 0 0 0)' as any, whiteSpace: 'nowrap' as any, borderWidth: 0,
} as any
