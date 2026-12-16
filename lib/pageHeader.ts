import { Platform } from 'react-native'
import { theme } from './theme'

// Page title and subtitle, shared by every screen header (polish v2, A2).
//
// The title is the nav's own face (Mona Sans) at the nav's active weight (600),
// using the real SemiBold file. On web the family stack must be 'Mona Sans':
// the bundled per-file names (MonaSans_400Regular, theme.fonts.sans) hold only
// one weight each, so asking them for 600 makes the browser fake a bold, which
// is how Home's "Overview" title came to look smeared and heavier than the rest.
//
// The subtitle is the instrument layer under it (Krypton, tracked caps), the way
// "FRC TEAM OPS" sits under the AUTON wordmark: title + subtitle form one block,
// centred in the 72px header exactly like the wordmark block in the sidebar.
const IS_WEB = Platform.OS === 'web'

export const PAGE_TITLE = {
  fontFamily: IS_WEB ? "'Mona Sans', ui-sans-serif, system-ui, sans-serif" : 'MonaSans_600SemiBold',
  fontSize: 21,
  lineHeight: 28,
  fontWeight: '600' as const,
  letterSpacing: -0.2,
  color: (IS_WEB ? 'var(--fg)' : theme.colors.textHi) as any,
  // Owner, 2026-11-15: a page title stays on ONE line and ends with "…" when
  // it is too long, never wrapping to a second row (the C16 balanced wrap is
  // gone: its text-wrap switched wrapping back on over numberOfLines={1}).
  // The full title shows on hover (desktop) and at the top of the content
  // (PageTitle -> lib/fullTitle.ts -> PageContainer).
  flexShrink: 1,
  minWidth: 0,
  ...(IS_WEB ? ({ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } as object) : null),
}

export const PAGE_SUBTITLE = {
  fontFamily: IS_WEB ? "'Monaspace Krypton', ui-monospace, monospace" : theme.fonts.mono,
  fontSize: 11,
  lineHeight: 16,
  fontWeight: '500' as const,
  letterSpacing: 0.5,
  // Type roles (2026-11-15): Krypton is only ever capitals, so a meta line
  // ("ALL EVENTS", an event name) is shown in capitals whatever is passed.
  textTransform: 'uppercase' as const,
  color: (IS_WEB ? 'var(--muted)' : theme.colors.textMid) as any,
  marginTop: 4,
}

// Page width (A1, polish v2; owner's rule). Pages run the full width beside the
// nav, flush to it, at every size; nothing is centred.
// - Multi-panel pages add grid columns as the window grows: two from desktop
//   width, three from WIDE_GRID_MIN_WIDTH (Home, Competition, Projects' tools).
// - Single-list pages (Roster, Hours, Schedule) stay one full-width column.
// - Text- and form-heavy pages stop at READABLE_WIDTH, left-aligned next to the
//   nav (PageContainer's `readable` prop, or the screen's own form column).
export const WIDE_GRID_MIN_WIDTH = 1760
export const READABLE_WIDTH = 880

// Room the phone header leaves before the page title for the floating ☰ / ‹
// button (BottomNav). iPhone round 2 (owner, 2026-11-11): about 50% more than
// the 22px it was, so the button does not crowd the title. Every phone header
// uses this one value (below 768px; desktop and iPad have the sidebar).
export const PHONE_TITLE_INSET = 33

// The ☰ / ‹ floats over the header wherever there is no sidebar: on web pages
// under 768px, and ALWAYS in the native app, which has no sidebar at any width
// (Test Lab, 2026-11-26: on a tablet the ☰ sat on top of the title).
export function titleInset(width: number): number {
  return Platform.OS !== 'web' || width < 768 ? PHONE_TITLE_INSET : 0
}
