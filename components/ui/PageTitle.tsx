import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { H1, VISUALLY_HIDDEN } from '../../lib/a11y'
import { Platform, Pressable, Text, View } from 'react-native'
import { useSsrSafeWindowDimensions } from '../../lib/useHydrated'
import { router, useFocusEffect, usePathname, useRootNavigationState } from 'expo-router'
import { clearTitle, reportTitle } from '../../lib/fullTitle'
import { PAGE_TITLE, PHONE_TITLE_INSET } from '../../lib/pageHeader'
import { useBackNav, historyPaths, pageName, registerPageTitle, forgetPageTitle, parentFromLabel, insertParentEntry, parentEntryFor } from '../../lib/backNav'
import { pushGuard, dropGuard, unwindGuards } from '../../lib/historyGuard'
import { CAPS_CONTROL, CAPS_LABEL } from '../../lib/fonts'
import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { theme } from '../../lib/theme'
import { ModalSheet, ModalBody } from './ModalSheet'
import { ModalBtn } from './ModalBtn'
import { cv } from '../../lib/cv'
import { SubTeamDot } from './SubTeamDot'

// The title block of a page header.
//
// Top-level screens: just the title. No subtitle in a header (2026-12-08):
// context goes at the top of the content.
// Detail screens pass `crumbs` (ancestors, top down; the last is the logical
// parent) or `parent`. Owner, 2026-12-03: one labeled back button on every
// size, "‹ PROJECTS", before the title; no breadcrumb. On a phone it takes the
// menu button's spot (BottomNav hides ☰ while a back target is registered).
// - Came from inside the app: back = history back, to exactly the page you
//   left (scroll, filters, tab), labeled with that page's name.
// - Opened fresh (notification, email link, new tab): back goes to the parent,
//   which on the web is also put beneath the page in browser history, so the
//   browser button and a phone's back swipe land there too.
//
// One exception (owner, 2026-12-03): project and sub-team pages pass `trail`
// and keep the breadcrumb path on desktop and iPad ("PROJECTS / ● Mechanical /
// Drivetrain"); every segment is a link, and the first behaves like the back
// button (history first, else the parent). Phones still show the back button.
//
// Forms pass `confirmLeave` while they hold unsaved input: the back button and
// the browser / phone back gesture ask "Discard changes?" first.
const IS_WEB = Platform.OS === 'web'
const useDomEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

// Phone and iPad header (owner, 2026-12-08): row 1 = back (left) and the page's
// actions (right), row 2 = the title, full width. Every screen builds its own
// header View, so the title block marks it (the nearest row with a bottom
// hairline) and the CSS in app/+html.tsx ("Two-row page header") lays it out.
function markHeader(root: HTMLElement): () => void {
  const wraps: HTMLElement[] = [root]
  let node = root.parentElement
  for (let i = 0; node && i < 4; i++, node = node.parentElement) {
    const st = window.getComputedStyle(node)
    if (st.flexDirection === 'row' && parseFloat(st.borderBottomWidth) > 0) {
      const header = node
      header.setAttribute('data-ph', 'header')
      wraps.forEach((w) => w.setAttribute('data-ph', 'contents'))
      return () => { header.removeAttribute('data-ph'); wraps.forEach((w) => w.removeAttribute('data-ph')) }
    }
    wraps.push(node)
  }
  return () => {}
}

export type Crumb = { label: string; onPress: () => void; dot?: string | null; href?: string }

export function PageTitle({ title, crumbs, trail, parent: parentProp, confirmLeave, titleLeft, titleRight, titleStyle, hideTitle, numberOfLines = 1 }: {
  title: string
  crumbs?: Crumb[]
  /** Desktop/iPad breadcrumb path above this page (project and sub-team pages only). */
  trail?: Crumb[]
  /** The title is shown elsewhere on the page (a phone project header); keep it for screen readers only. */
  hideTitle?: boolean
  /** The logical parent, when it is not the last crumb. */
  parent?: { label: string; href: string; onPress?: () => void }
  confirmLeave?: boolean
  /** Inline before the title, e.g. a sub-team's colour dot. */
  titleLeft?: React.ReactNode
  /** Inline after the title, e.g. a status chip. */
  titleRight?: React.ReactNode
  titleStyle?: object
  numberOfLines?: number
}) {
  const { width } = useSsrSafeWindowDimensions()
  const narrow = width < 768
  const backNav = useBackNav()
  const [pending, setPending] = useState<null | (() => void)>(null)
  const route = usePathname()
  const navState = useRootNavigationState() as any

  // The logical parent: `parent`, else the last crumb.
  const last = crumbs && crumbs.length > 0 ? crumbs[crumbs.length - 1] : null
  const mapped = last ? parentFromLabel(last.label) : null
  const parent = parentProp
    ? { label: parentProp.label, href: parentProp.href, go: parentProp.onPress ?? (() => router.replace(parentProp.href as never)) }
    : last ? { label: mapped?.label ?? last.label, href: last.href ?? mapped?.href ?? null, go: last.onPress } : null

  // Where back goes: the previous page in the app's history, if any.
  const paths = historyPaths(navState?.routes ? navState : null)
  const prevPath = paths.length >= 2 && paths[paths.length - 1] === route ? paths[paths.length - 2] : null
  const fromInside = !!prevPath && router.canGoBack()
  const backLabel = parent ? (fromInside ? (pageName(prevPath!) ?? parent.label) : parent.label) : ''

  // Register this page's name so a page opened from here can say "‹ <this>".
  useEffect(() => {
    registerPageTitle(route, title)
    return () => forgetPageTitle(route, title)
  }, [route, title])

  // Opened fresh: put the parent beneath it in browser history (web, once).
  const parentHref = parent?.href ?? null
  const [insertedHere, setInsertedHere] = useState(false)
  useEffect(() => {
    if (!parentHref || fromInside || paths.length > 1) return
    if (insertParentEntry(route, parentHref)) setInsertedHere(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parentHref, fromInside, route])

  const confirmRef = useRef(confirmLeave)
  confirmRef.current = confirmLeave
  const goBack = useCallback(() => unwindGuards(() => {
    if (fromInside) { router.back(); return }
    if (IS_WEB && (insertedHere || parentEntryFor(route))) { window.history.back(); return }
    parent?.go()
  }), [fromInside, insertedHere, route, parent])
  const goBackRef = useRef(goBack)
  goBackRef.current = goBack

  const guard = useCallback((go: () => void) => {
    if (confirmRef.current) setPending(() => go)
    else go()
  }, [])

  // The browser / phone back gesture on a form with unsaved input: ask first.
  // The gesture used up the guard's entry, so DISCARD goes back for real and
  // KEEP EDITING arms the guard again.
  // Only while this page is on screen: a form left open behind another page never asks.
  const [rearm, setRearm] = useState(0)
  useFocusEffect(useCallback(() => {
    if (!confirmLeave) return
    const token = pushGuard(() => setPending(() => () => window.history.back()))
    return () => dropGuard(token)
  }, [confirmLeave, rearm]))

  // Phone: the back button takes the menu button's spot.
  useFocusEffect(useCallback(() => {
    if (!backNav || !backLabel) return
    const token = backNav.set({ label: backLabel, onPress: () => guard(goBackRef.current) })
    return () => backNav.clear(token)
  }, [backNav, backLabel, guard]))

  // One line, "…" when too long (owner, 2026-11-15). On the web the full
  // title is the element's hover title, and when it is cut PageContainer
  // shows it whole at the top of the content (lib/fullTitle.ts).
  const titleRef = useRef<any>(null)
  useEffect(() => {
    if (!IS_WEB) return
    const el = titleRef.current as HTMLElement | null
    if (!el || typeof el.setAttribute !== 'function') return
    if (title) el.setAttribute('title', title); else el.removeAttribute('title')
    const check = () => reportTitle(route, title, !hideTitle && !!title && el.scrollWidth > el.clientWidth + 1)
    check()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(check)
    ro.observe(el)
    return () => ro.disconnect()
  }, [title, route, hideTitle])
  useEffect(() => () => clearTitle(route), [route])
  const showTrail = !narrow && !!trail && trail.length > 0
  const rootRef = useRef<any>(null)
  const twoRows = !!backLabel && !showTrail
  useDomEffect(() => {
    if (!IS_WEB || !twoRows || !rootRef.current?.parentElement) return
    return markHeader(rootRef.current as HTMLElement)
  }, [twoRows])

  return (
    <View ref={rootRef} style={{ flex: 1, minWidth: 0, justifyContent: 'center' }}>
      <View {...({ dataSet: twoRows ? { phRow: '1' } : undefined } as object)} style={{ flexDirection: 'row', alignItems: 'center', minWidth: 0, gap: 12 }}>
        {showTrail && trail!.map((c, i) => (
          <React.Fragment key={i}>
            {c.dot !== undefined && <SubTeamDot color={c.dot} size={7} />}
            <CrumbLink label={c.label} onPress={() => guard(i === 0 ? goBack : c.onPress)} />
            <Text style={{ ...CAPS_LABEL, flexShrink: 0, color: cv('var(--text-low)', theme.colors.textLow) as any }}>/</Text>
          </React.Fragment>
        ))}
        {!!backLabel && !showTrail && (
          <BackButton
            label={backLabel}
            onPress={() => guard(goBack)}
            // Phone: start where the menu button's box starts (the header pads
            // the title past it).
            style={narrow ? { marginLeft: -PHONE_TITLE_INSET + 4, maxWidth: '60%' } : { maxWidth: 280 }}
          />
        )}
        {!!titleLeft && <View {...({ dataSet: { phTitle: '1' } } as object)} style={title ? undefined : { flex: 1 }}>{titleLeft}</View>}
        <Text {...H1} ref={titleRef} style={{ ...PAGE_TITLE, flexShrink: 1, ...(titleStyle ?? null), ...(hideTitle ? VISUALLY_HIDDEN : null) }} numberOfLines={numberOfLines}>
          {title}
        </Text>
        {!!titleRight && <View {...({ dataSet: { phTitle: '1' } } as object)}>{titleRight}</View>}
      </View>
      <ModalSheet
        visible={!!pending}
        onClose={() => { setPending(null); setRearm((n) => n + 1) }}
        title="Discard changes?"
        footer={<>
          <ModalBtn label="KEEP EDITING" variant="secondary" onPress={() => { setPending(null); setRearm((n) => n + 1) }} />
          <ModalBtn label="DISCARD" variant="destructive" onPress={() => { const go = pending; confirmRef.current = false; setPending(null); if (go) unwindGuards(go) }} />
        </>}
      >
        <ModalBody>You have changes on this page that are not saved. Leaving now discards them.</ModalBody>
      </ModalSheet>
    </View>
  )
}

// The back button: a bordered control chip, "‹ PROJECTS" (Krypton control caps).
function BackButton({ label, onPress, style }: { label: string; onPress: () => void; style?: object }) {
  const [hovered, setHovered] = useState(false)
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Back to ${spoken(label)}`}
      testID="page-back"
      hitSlop={6}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => ({
        flexShrink: 0, height: 32, minWidth: 44, paddingHorizontal: 10,
        flexDirection: 'row', alignItems: 'center', gap: 6,
        borderWidth: 1, borderColor: BUTTON_EDGE, backgroundColor: BUTTON_FILL,
        borderRadius: theme.radius.control,
        ...(hovered ? ({ filter: 'brightness(1.12)' } as object) : null),
        transform: [{ scale: pressed ? 0.97 : 1 }],
        ...(style ?? null),
      })}
    >
      <Text style={{ ...CAPS_CONTROL, color: cv('var(--fg)', theme.colors.textHi) as any, flexShrink: 0 }}>‹</Text>
      <Text style={{ ...CAPS_CONTROL, textTransform: 'uppercase', color: cv('var(--fg)', theme.colors.textHi) as any, flexShrink: 1 }} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  )
}

// "PROJECTS" reads as letters to some screen readers; say "Projects".
export function spoken(label: string) {
  return label === label.toUpperCase() ? label.charAt(0) + label.slice(1).toLowerCase() : label
}

// A breadcrumb segment: Krypton label caps, muted, underlined on hover; it gives
// way first ("…") so the current page keeps the most room; its full name is its
// hover title.
function CrumbLink({ label, onPress }: { label: string; onPress: () => void }) {
  const [hovered, setHovered] = useState(false)
  const ref = useRef<any>(null)
  useEffect(() => {
    if (!IS_WEB) return
    const el = ref.current as HTMLElement | null
    if (el && typeof el.setAttribute === 'function') el.setAttribute('title', spoken(label))
  }, [label])
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="link"
      accessibilityLabel={`Back to ${spoken(label)}`}
      testID="page-crumb"
      hitSlop={8}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={{ flexShrink: 100, minWidth: 44 }}
    >
      <Text ref={ref} style={{
        ...CAPS_LABEL, textTransform: 'uppercase',
        color: (hovered ? cv('var(--fg)', theme.colors.textHi) : cv('var(--muted)', theme.colors.textMid)) as any,
        ...(IS_WEB ? ({ textDecorationLine: hovered ? 'underline' : 'none' } as object) : null),
      }} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  )
}
