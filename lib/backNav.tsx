import { useSsrSafeWindowDimensions } from './useHydrated'
import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react'

import { router, useFocusEffect } from 'expo-router'
import { Platform } from 'react-native'
import { guardRouteChanged } from './historyGuard'

// Back navigation for child screens (polish v2). On a phone, a child screen's
// header has no back chip: BottomNav swaps its ☰ menu button for a ‹ chevron in
// the same spot while that screen is focused. The screen registers its back
// target through this context (PageTitle does it); BottomNav reads it.
//
// Registrations carry a token: a screen that loses focus clears only its own
// target, so a slow blur cleanup can never wipe the next screen's target.

export type BackTarget = { label: string; onPress: () => void }

type Ctx = {
  set: (target: BackTarget) => number
  clear: (token: number) => void
}

const BackNavContext = createContext<Ctx | null>(null)

export function useBackNavState() {
  const [target, setTarget] = useState<BackTarget | null>(null)
  const current = useRef(0)
  const next = useRef(0)
  const set = useCallback((t: BackTarget) => {
    const token = ++next.current
    current.current = token
    setTarget(t)
    return token
  }, [])
  const clear = useCallback((token: number) => {
    if (current.current !== token) return
    current.current = 0
    setTarget(null)
  }, [])
  // One stable object: screens re-register when it changes, and a new object
  // on every render made registering re-render BottomNav forever.
  const ctx = useMemo<Ctx>(() => ({ set, clear }), [set, clear])
  return { target, ctx }
}

export function BackNavProvider({ value, children }: { value: Ctx; children: React.ReactNode }) {
  return <BackNavContext.Provider value={value}>{children}</BackNavContext.Provider>
}

export function useBackNav(): Ctx | null {
  return useContext(BackNavContext)
}

/** A phone-only back target for a screen with no breadcrumb (iPhone round 2,
 *  owner 2026-11-11): Projects' tools and the Competition sub-pages. On a
 *  phone (<768px) the ☰ button becomes ‹ to `route`; desktop and iPad keep the
 *  nav, so nothing is shown there. The destination is explicit, never
 *  router.back(). docs/back-navigation.md lists every screen. */
export function usePhoneBack(label: string, route: string) {
  const backNav = useBackNav()
  const { width } = useSsrSafeWindowDimensions()
  const narrow = width < 768
  useFocusEffect(useCallback(() => {
    if (!narrow || !backNav) return
    const token = backNav.set({ label, onPress: () => router.push(route as never) })
    return () => backNav.clear(token)
  }, [narrow, backNav, label, route]))
}

// ── Back to where you came from (owner, 2026-12-03) ─────────────────────────
// Every detail page has one labeled back button on every size ("‹ Projects").
// From inside the app it returns to the page you came from (history back: the
// Stack keeps that screen mounted, so its scroll, filters and tab are as you
// left them) and is labeled with that page's name. Opened from a notification,
// an email link or a fresh tab, it goes to the page's logical parent; on the
// web the parent is also put beneath the page in browser history, so the
// browser's back button and a phone's back swipe land there too, never
// outside AUTON.

type NavRoute = { name: string; params?: Record<string, unknown>; state?: NavState }
type NavState = { index?: number; routes: NavRoute[] }

function segPath(names: string[], params: Record<string, unknown>): string {
  const parts: string[] = []
  for (const n of names) for (const seg of n.split('/')) {
    if (!seg || seg === 'index' || (seg.startsWith('(') && seg.endsWith(')'))) continue
    const m = /^\[(\.\.\.)?(.+)\]$/.exec(seg)
    if (m) {
      const v = params[m[2]]
      parts.push(Array.isArray(v) ? v.join('/') : String(v ?? seg))
    } else parts.push(seg)
  }
  return '/' + parts.join('/')
}

/** Every screen in the navigation history, oldest first, as paths. */
export function historyPaths(state: NavState | undefined | null): string[] {
  const out: string[] = []
  const walk = (s: NavState, names: string[], params: Record<string, unknown>) => {
    const last = s.index ?? s.routes.length - 1
    s.routes.slice(0, last + 1).forEach((r) => {
      const ns = [...names, r.name]
      const ps = { ...params, ...(r.params ?? {}) }
      if (r.state && r.state.routes?.length) walk(r.state, ns, ps)
      else {
        const screen = (r.params as { screen?: string } | undefined)?.screen
        out.push(segPath(screen ? [...ns, screen] : ns, ps))
      }
    })
  }
  if (state?.routes?.length) walk(state, [], {})
  return out
}

// Names of the pages a back button can return to: the top-level pages here,
// every other page from its own PageTitle (registered while it is mounted).
const TOP_LEVEL: Record<string, string> = {
  '/home': 'Overview', '/roster': 'Roster', '/hours': 'Hours', '/schedule': 'Schedule', '/parents': 'Parents',
  '/chat': 'Chat', '/projects': 'Projects', '/competition': 'Competition', '/settings': 'Settings',
  '/notifications': 'Notifications', '/safety': 'Safety', '/build-log': 'Build Logs', '/scout': 'Scouting',
  '/assignments': 'Assignments', '/team-lookup': 'Team Lookup', '/ideas': 'Ideas',
}
const titles = new Map<string, string>()
export function registerPageTitle(path: string, title: string) { if (title) titles.set(path, title) }
export function forgetPageTitle(path: string, title: string) { if (titles.get(path) === title) titles.delete(path) }
export function pageName(path: string): string | null {
  return titles.get(path) ?? TOP_LEVEL[path] ?? null
}

// A parent label as the old breadcrumbs wrote it ("PROJECTS", "BUILD LOG"),
// to its page name and address.
const PARENTS: Record<string, { label: string; href: string }> = {
  PROJECTS: { label: 'Projects', href: '/projects' },
  COMPETITION: { label: 'Competition', href: '/competition' },
  SCHEDULE: { label: 'Schedule', href: '/schedule' },
  CHAT: { label: 'Chat', href: '/chat' },
  OVERVIEW: { label: 'Overview', href: '/home' },
  TEAM: { label: 'Overview', href: '/home' },
  SETTINGS: { label: 'Settings', href: '/settings' },
  'BUILD LOG': { label: 'Build Logs', href: '/build-log' },
  'TEAM LOOKUP': { label: 'Team Lookup', href: '/team-lookup' },
  ASSIGNMENTS: { label: 'Assignments', href: '/assignments' },
  SCOUTING: { label: 'Scouting', href: '/scout' },
  IDEAS: { label: 'Ideas', href: '/ideas' },
}
export function parentFromLabel(label: string): { label: string; href: string } | null {
  return PARENTS[label.toUpperCase()] ?? null
}

let parentInserted: string | null = null
let initialPath: string | null = null
/** BottomNav reports every path; the first one is the page the browser loaded. */
let lastRoute: string | null = null
export function noteRoute(path: string) {
  if (initialPath === null) initialPath = path
  if (lastRoute !== null && lastRoute !== path) guardRouteChanged()
  lastRoute = path
}
/** Web: on a page opened fresh (no history inside the app), put its parent
 *  beneath it in browser history once per page load. */
export function insertParentEntry(currentPath: string, parentHref: string): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return false
  if (parentInserted !== null) return parentInserted === currentPath
  if (initialPath !== null && initialPath !== currentPath) return false
  parentInserted = currentPath
  try {
    const here = window.location.pathname + window.location.search + window.location.hash
    const state = window.history.state
    window.history.replaceState({ autonParent: true }, '', parentHref)
    window.history.pushState(state, '', here)
    return true
  } catch { return false }
}
export function parentEntryFor(path: string): boolean { return parentInserted === path }
