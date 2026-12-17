import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react'
import { Platform, Pressable, ScrollView, Text } from 'react-native'
import { router, usePathname } from 'expo-router'
import { theme } from '../../lib/theme'
import { BUTTON_EDGE, BUTTON_FILL, BUTTON_FILL_ACTIVE } from '../../lib/buttonStyles'
import { readCachedAccess, showsParentsTab } from '../../lib/access'
import { useTeamModules } from '../../lib/teamModules'
import { useTeam } from '../../lib/useTeam'
import { cv } from '../../lib/cv'

// Page tabs: the bordered Krypton caps chips under a page title (navigation).
// This file holds the one shared tab chip (PageTabChip), the one shared row
// (PageTabRow, also exported as FadeScrollRow) and the Team section's tabs
// (TeamTabNav). Every page-tab row in the app uses PageTabRow + PageTabChip:
// Team (here), Projects' views, the sub-team hub, the scouting form's sections.
// Filters are NOT tabs: they are the S1 segmented track in a list header.
//
// TeamTabNav is mounted PER SCREEN, immediately after each screen's own
// page-header View, so the order reads title -> hairline -> chips -> content.
// It cannot be mounted from (team)/_layout.tsx: this app has no shared header
// component (every screen builds its own), so a layout-level mount can only sit
// above every header, which both inverts that order and collides with
// BottomNav's floating hamburger on <768px. Call sites: home, schedule, hours,
// roster, parents, and meeting/[id] (both its not-found and main branches).
const IS_WEB = Platform.OS === 'web'
const MONO = IS_WEB ? "'Monaspace Krypton', ui-monospace, monospace" : theme.fonts.mono


// Reduced motion for the chip's fade, read once after mount (web only).
function useReducedMotionSafe(): boolean {
  const [r, setR] = useState(false)
  useEffect(() => {
    if (!IS_WEB || typeof window === 'undefined' || !window.matchMedia) return
    setR(window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  }, [])
  return r
}

// A3/A4 (polish v2): the chips start 16px under the header hairline, the same
// distance as the sidebar's first nav item under its divider. Under the chips,
// every Team screen's content begins with a 16px top pad (PageContainer, or
// Home's own column); the -4 here brings that to 12px, one step tighter than
// the 16px between sections, so the chips read as the controls for the content
// right below them. Was 8 above and 8 + 16 = 24 below.
export const SUBNAV_SPACING = { paddingTop: 16, paddingBottom: 0, marginBottom: -4 }

const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const BORDER      = '#2C3540'
const BORDER_STR  = '#3B4652'
const SURFACE_ALT = '#262E37'

// ── Fit first, scroll last (owner's rule, polish v2) ──────────────────────────
// A tab row must fit on ONE line at 390px (and at 360 where it can). The row
// measures itself and tightens one step at a time, only while it overflows:
// less padding, less gap and tracking, then 11px type and short labels. Only
// if the tightest step still overflows does it scroll sideways with an edge
// fade. All steps stay in the original style (bordered Krypton caps chips).
// Measured (Krypton 12px): Team's 5 tabs need step 2 at 390 and step 3 at 360;
// the sub-team hub's 4 need step 1 / 2; Projects' 3 fit at step 0.
const DENSITY = [
  { padH: 12, gap: 8, ls: 0.5, fs: 12, short: false },
  { padH: 8,  gap: 6, ls: 0.3, fs: 12, short: false },
  { padH: 6,  gap: 4, ls: 0,   fs: 12, short: false },
  { padH: 6,  gap: 4, ls: 0,   fs: 11, short: true  },
] as const
const TabDensity = createContext(0)
/** Widest a tab chip grows to on a wide screen (web). */
export const TAB_CHIP_MAX = 200
// A row whose sizes come from CSS width breakpoints (app/+html.tsx, "Team tab
// row") instead of being measured after load: the Team row, whose five labels
// are fixed. The pre-rendered page and the live app then draw the same chips
// from the first frame, so nothing resizes on a phone at load.
const CssFit = createContext(false)

export function PageTabChip({ label, shortLabel, active, onPress, testID, hidden }: {
  label: string
  /** Used only at the tightest step, e.g. "FILES" for "FILES & LINKS". */
  shortLabel?: string
  active: boolean
  onPress: () => void
  testID?: string
  /** Keeps the chip's slot but shows nothing and takes no input (the PARENTS
   *  chip for someone without access, or before access is known), so the
   *  row's sizes never depend on whether it is shown. */
  hidden?: boolean
}) {
  const d = DENSITY[useContext(TabDensity)]
  const cssFit = useContext(CssFit)
  const reduceMotion = useReducedMotionSafe()
  const [hovered, setHovered] = useState(false)

  // Active/selected state is the app's neutral treatment — stronger border +
  // white text. Never a blue border or fill: a selected tab is not a live or
  // status signal (see CLAUDE.md's binding rule on --live).
  // Owner, 2026-11-16: every chip has the strong edge and a fill; the selected
  // tab is set apart by the neutral selected fill and --fg text.
  const borderColor = BUTTON_EDGE
  const textColor = active || hovered ? cv('var(--fg)', FG) : cv('var(--muted)', MUTED)

  return (
    <Pressable
      testID={testID}
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      onPress={hidden ? undefined : onPress}
      disabled={hidden}
      {...(hidden ? ({ 'aria-hidden': true, focusable: false, tabIndex: -1, accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' } as object) : null)}
      {...(cssFit && IS_WEB ? ({ dataSet: hidden ? { tabchip: '1', tabchipHidden: '1' } : { tabchip: '1' } } as object) : null)}
      style={({ pressed }) => ({
        flexShrink: 0,
        // The chips share the row's width (owner, 2026-12-15): each grows from
        // its own width, up to TAB_CHIP_MAX on a wide screen; the label stays
        // centred.
        ...(IS_WEB ? { flexGrow: 1, flexBasis: 'auto', maxWidth: TAB_CHIP_MAX, alignItems: 'center' as const } : null),
        paddingVertical: 6,
        ...(cssFit ? null : { paddingHorizontal: d.padH }),
        // The slot stays; the chip fades in when it is shown.
        ...(hidden ? { pointerEvents: 'none' as const } : null),
        ...(IS_WEB ? ({ transition: reduceMotion ? 'none' : 'opacity 150ms ease-out' } as object) : null),
        borderWidth: 1,
        borderRadius: theme.radius.control,
        borderColor: borderColor as any,
        backgroundColor: (active ? BUTTON_FILL_ACTIVE : BUTTON_FILL) as any,
        opacity: hidden ? 0 : pressed ? 0.75 : 1,
      })}
      {...(IS_WEB
        ? { onMouseEnter: () => setHovered(true), onMouseLeave: () => setHovered(false) }
        : null)}
    >
      <Text numberOfLines={1} {...(cssFit && IS_WEB ? ({ dataSet: { tabchipText: '1' } } as object) : null)} style={{
        fontFamily: MONO,
        // <=12px must track at <=0.5 (docs/design.md type policy).
        ...(cssFit ? null : { fontSize: d.fs, letterSpacing: d.ls }),
        lineHeight: 16,
        fontWeight: '500',
        color: textColor as any,
      }}>
        {d.short && shortLabel ? shortLabel : label}
      </Text>
    </Pressable>
  )
}

// The shared page-tab row. Web: a raw <div> (a horizontal RN ScrollView's
// contentContainer has no default alignItems on web, so chips would stretch to
// full height; CLAUDE.md) that steps through DENSITY until the chips fit, and
// only then scrolls, fading the edge that has more chips past it.
export function PageTabRow({ children, cssFit = false }: {
  children: React.ReactNode
  /** Sizes from CSS width breakpoints instead of measuring (fixed labels only). */
  cssFit?: boolean
}) {
  const ref = useRef<HTMLDivElement | null>(null)
  // The row never hides on scroll (owner, 2026-11-11).
  const [level, setLevel] = useState(0)
  const [edges, setEdges] = useState({ left: false, right: false })
  const [, recheck] = useReducer((n: number) => n + 1, 0)

  const measureEdges = useCallback(() => {
    const el = ref.current
    if (!el) return
    const left = el.scrollLeft > 1
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1
    setEdges(prev => (prev.left === left && prev.right === right ? prev : { left, right }))
  }, [])

  // After every render: still overflowing -> one step tighter. Converges in at
  // most DENSITY.length renders; never loosens here (that would oscillate).
  const useIsoLayoutEffect = IS_WEB ? useLayoutEffect : useEffect
  useIsoLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    if (!cssFit && el.scrollWidth > el.clientWidth + 1 && level < DENSITY.length - 1) setLevel(level + 1)
    else measureEdges()
  })

  // The row got wider (rotation, resize): start again from the roomiest step.
  // Chips appearing later (PARENTS waits for the membership) or the webfont
  // loading change the content width: re-run the check. Only a REAL change
  // counts: a ResizeObserver reports once as soon as it starts observing, and
  // re-rendering on that report would loop forever.
  const lastDims = useRef({ cw: 0, sw: 0 })
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    lastDims.current = { cw: el.clientWidth, sw: el.scrollWidth }
    const ro = new ResizeObserver(() => {
      const cw = el.clientWidth, sw = el.scrollWidth
      const prev = lastDims.current
      if (Math.abs(cw - prev.cw) <= 1 && Math.abs(sw - prev.sw) <= 1) return
      lastDims.current = { cw, sw }
      if (cssFit) { measureEdges(); return }
      if (cw > prev.cw + 1) setLevel(0)
      else recheck() // the layout effect above does the stepping, in one place
    })
    ro.observe(el)
    Array.from(el.children).forEach(c => ro.observe(c))
    return () => ro.disconnect()
  })

  const d = DENSITY[level]
  const F = 40 // fade length, px (long enough that a chip cut at the edge visibly dissolves)
  const mask = edges.left || edges.right
    ? `linear-gradient(to right, ${edges.left ? `transparent 0, #000 ${F}px` : '#000 0'}, ${edges.right ? `#000 calc(100% - ${F}px), transparent 100%` : '#000 100%'})`
    : undefined

  if (!IS_WEB) {
    return (
      <TabDensity.Provider value={0}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          // A native ScrollView grows by default and took half the screen (Test Lab, 2026-12-01).
          style={{ flexGrow: 0, flexShrink: 0, ...SUBNAV_SPACING }}
          contentContainerStyle={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}
        >
          {children}
        </ScrollView>
      </TabDensity.Provider>
    )
  }

  // The bar: opaque page background and a hairline under it, drawn above the
  // scrolling content (which used to overlap its bottom edge through a
  // negative margin and cover the chips' lower border).
  return (
    <CssFit.Provider value={cssFit}>
    <TabDensity.Provider value={level}>
      {React.createElement('div', {
        'data-tabbar': '1',
        style: {
          position: 'relative', zIndex: 3, flexShrink: 0,
          background: 'var(--bg)',
          borderBottom: '1px solid var(--border)',
          overflow: 'hidden',
        },
      }, React.createElement(
        'div',
        {
          ref,
          role: 'tablist',
          onScroll: measureEdges,
          className: 'hscroll-nobar',
          ...(cssFit ? { 'data-tabfit': 'team' } : null),
          style: {
            display: 'flex',
            flexDirection: 'row',
            alignItems: 'center',
            ...(cssFit ? null : { gap: d.gap }),
            flexShrink: 0,
            ...SUBNAV_SPACING,
            // The hairline below the bar replaces the old negative margin; equal
            // space above and below the chips (owner, 2026-12-15).
            paddingTop: 12, paddingBottom: 12, marginBottom: 0,
            overflowX: 'auto' as const,
            scrollbarWidth: 'none' as const,
            msOverflowStyle: 'none' as const,
            ...(mask ? { maskImage: mask, WebkitMaskImage: mask } : null),
          },
        },
        children,
      ))}
    </TabDensity.Provider>
    </CssFit.Provider>
  )
}

/** @deprecated name kept for existing imports; use PageTabRow. */
export const FadeScrollRow = PageTabRow

// ── Team section tabs ─────────────────────────────────────────────────────────

type TabItem = {
  label: string
  route: '/home' | '/roster' | '/hours' | '/schedule' | '/parents'
  isActive: (pathname: string) => boolean
  /** Adults and message_parents holders only (see useShowParents). */
  mentorOnly?: boolean
}

// `p === x || p.startsWith(x + '/')` rather than a bare startsWith — the same
// idiom BottomNav's resolveActive uses, so a hypothetical sibling route can
// never be swallowed by a prefix match.
//
// SCHEDULE owns /meeting/* deliberately: meeting detail is reached through
// Schedule and there is no meetings index (/meetings is a Redirect stub to
// /schedule), so the chip the user arrived through stays lit.
const ITEMS: TabItem[] = [
  { label: 'OVERVIEW', route: '/home',     isActive: p => p === '/home' },
  { label: 'ROSTER',   route: '/roster',   isActive: p => p === '/roster' || p.startsWith('/roster/') },
  { label: 'HOURS',    route: '/hours',    isActive: p => p === '/hours' },
  {
    label: 'SCHEDULE',
    route: '/schedule',
    isActive: p =>
      p === '/schedule' || p.startsWith('/schedule/') ||
      p === '/meeting'  || p.startsWith('/meeting/'),
  },
  { label: 'PARENTS', route: '/parents', isActive: p => p === '/parents', mentorOnly: true },
]

// Who sees the PARENTS chip: adults (who see and edit contacts) and holders of
// message_parents (who can only send; migration 148). Read from the live team
// membership (useTeam is a shared context, so this costs no query). While the
// membership is loading the chip is hidden rather than guessed from a cache, so
// it never shows for someone without access. The chip is convenience, never
// the access control: /parents redirects everyone else and the server checks
// every request.
// While the membership loads, this browser's saved access for the team decides
// (lib/access.ts: written after every load, per team, cleared at sign-out), so
// a team admin sees PARENTS from the first frame after load instead of it
// arriving later; the live membership decides as soon as it is there. Read
// after mount, never during render (the static HTML has no access).
function useShowParents(): boolean {
  const { currentMembership, loading } = useTeam()
  const [cached, setCached] = useState<boolean | null>(null)
  const useIsoLayoutEffect = IS_WEB ? useLayoutEffect : useEffect
  useIsoLayoutEffect(() => {
    const a = readCachedAccess()
    setCached(a ? a.parentContacts || a.messageParents : null)
  }, [])
  if (!loading) return showsParentsTab(currentMembership, loading)
  return cached ?? false
}

export function TeamTabNav() {
  const pathname = usePathname()
  const modules = useTeamModules()
  const showParents = useShowParents() && modules.isOn('parents')
  // PARENTS stays in the DOM, hidden and taking no space (CSS, owner 2026-12-16). HOURS sits in the
  // middle, so when the team turns Hours off (feature controls, 202) it leaves
  // the row instead of leaving a gap between ROSTER and SCHEDULE.
  const hiddenItem = (item: { route: string; mentorOnly?: boolean }) => !!item.mentorOnly && !showParents
  const removedItem = (item: { route: string }) => item.route === '/hours' && !modules.isOn('hours')
  return (
    // Web: the sizes come from CSS breakpoints (owner, 2026-11-15). A hidden
    // PARENTS takes no space, so the visible chips fill the row or, at their
    // maximum width, sit centred (owner, 2026-12-16).
    <PageTabRow cssFit={IS_WEB}>
      {ITEMS
        .filter(item => !removedItem(item) && (IS_WEB || !hiddenItem(item)))
        .map(item => (
          <PageTabChip
            key={item.route}
            label={item.label}
            hidden={hiddenItem(item)}
            active={item.isActive(pathname)}
            // `as any`: the generated route types predate /parents, which
            // really exists (app/(app)/(team)/parents.tsx -> /parents).
            onPress={() => router.push(item.route as any)}
          />
        ))}
    </PageTabRow>
  )
}
