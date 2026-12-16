// Instant section switches (owner, 2026-11-13). Each screen keeps its
// last-loaded data and its UI state (filters, tabs, sorts, expanded rows,
// safe drafts, scroll position) here when it unmounts, so coming back paints
// that at once and the screen's normal query refreshes it in the background.
//
//   - Memory first: a Map that lives as long as the page. It starts empty on
//     every load, so reading it during render can never break hydration.
//   - sessionStorage only where a screen asks for it ({ persist: true }), so
//     a reload in the same tab also paints at once. It is read in a layout
//     effect after hydration (never during render), like lib/dataCache.ts.
//   - Every entry is keyed by the signed-in user's id and the team number;
//     sessionStorage keys are auton:ss:<user id>:<team>:<name>, so the
//     shared-computer cleanup (lib/cacheHygiene.ts) treats them like the
//     other user-keyed entries. Sign-out and any change of user clear both.
//   - Never put safety flags, a live clock-in session, invite tokens, meeting
//     sign-in codes, export links or anything from a claim/join flow here: those
//     screens fetch live. Parent contacts and Settings are kept in memory only
//     (owner, 2026-11-27): never pass { persist: true } for them. The
//     parent and safety lists use lib/sensitiveState.ts instead of this file.
//
// The store only chooses what to paint first. Every query still goes through
// RLS and replaces what is shown.
import { Dispatch, SetStateAction, useCallback, useRef, useState } from 'react'
import { useAuth } from './AuthContext'
import { useTeam } from './useTeam'
import { useIsoLayoutEffect } from './localScope'
import { fullKey, getMemOwner, mem, remember, scrollMem, ssRead } from './pageStateStore'

export { clearForeignPageState, clearTeamPageState, PAGE_STATE_PREFIX } from './pageStateStore'

export function usePageScope(): { userId: string | null; team: number | null } {
  const { session } = useAuth()
  const { currentTeamNumber } = useTeam()
  return { userId: session?.user?.id ?? null, team: currentTeamNumber ? currentTeamNumber : null }
}

type Opts = { persist?: boolean }

/** useState that is remembered per user and team under `name`. The setter
 *  stores the value; a value never set is never stored, so a remembered entry
 *  always means "this was loaded or chosen before". `restored` is true when
 *  the value came from the store. */
export function usePageState<T>(name: string, initial: T | (() => T), opts: Opts = {}): [T, Dispatch<SetStateAction<T>>, boolean] {
  const { userId, team } = usePageScope()
  const key = userId && team ? fullKey(userId, team, name) : null
  const ctx = useRef({ key, userId, persist: !!opts.persist })
  ctx.current = { key, userId, persist: !!opts.persist }
  const had = key !== null && getMemOwner() === userId && mem.has(key)
  const [restored, setRestored] = useState(had)
  const [value, setValue] = useState<T>(() => (had ? (mem.get(key!) as T) : typeof initial === 'function' ? (initial as () => T)() : initial))

  // Before the first paint: a key that arrived after mount (a route id that
  // resolves a render late, the team lookup) picks up its remembered value,
  // and after a reload the tab's sessionStorage copy is read.
  const appliedKey = useRef(had ? key : null)
  useIsoLayoutEffect(() => {
    if (!key || !userId || appliedKey.current === key) return
    appliedKey.current = key
    if (getMemOwner() === userId && mem.has(key)) {
      setValue(mem.get(key) as T)
      setRestored(true)
      return
    }
    if (!opts.persist) return
    const v = ssRead<T>(key)
    if (v === undefined) return
    remember(key, userId, v, false)
    setValue(v)
    setRestored(true)
  }, [key])

  const set = useCallback<Dispatch<SetStateAction<T>>>((next) => {
    setValue((prev) => {
      const v = typeof next === 'function' ? (next as (p: T) => T)(prev) : next
      const c = ctx.current
      if (c.key && c.userId) remember(c.key, c.userId, v, c.persist)
      return v
    })
  }, [])

  return [value, set, restored]
}

/** A screen's loading flag that is true only until its first load finishes
 *  for this user and team. Later visits start at false and stay false while
 *  the background refresh runs, so a revisit never shows the skeleton again;
 *  setLoading(true) is ignored once loaded. Pass the same `persist` as the
 *  data it guards. */
export function usePageLoading(name: string, opts: Opts = {}): [boolean, (v: boolean) => void] {
  const [loaded, setLoaded] = usePageState<boolean>(`${name}:loaded`, false, opts)
  const [loading, setLoadingState] = useState(!loaded)
  const loadedRef = useRef(loaded)
  loadedRef.current = loaded
  // sessionStorage restore lands in a layout effect; follow it.
  useIsoLayoutEffect(() => { if (loaded) setLoadingState(false) }, [loaded])
  const setLoading = useCallback((v: boolean) => {
    if (v) { if (!loadedRef.current) setLoadingState(true); return }
    setLoadingState(false)
    if (!loadedRef.current) { loadedRef.current = true; setLoaded(true) }
  }, [setLoaded])
  return [loading, setLoading]
}

// ── Scroll position ─────────────────────────────────────────────────────────
// Per route, memory only (a reload starts at the top). Cleared with the rest.

export function useScrollMemory(routeKey: string) {
  const { userId, team } = usePageScope()
  const key = userId && team ? fullKey(userId, team, routeKey) : null
  const target = useRef<number | null>(key && getMemOwner() === userId ? scrollMem.get(key) ?? null : null)
  const viewport = useRef(0)
  const started = useRef(Date.now())
  const ref = useRef<any>(null)

  const tryRestore = (contentH: number) => {
    const t = target.current
    if (t === null || !ref.current) return
    // Give up once the user has had time to scroll themselves.
    if (Date.now() - started.current > 2500) { target.current = null; return }
    const reachable = Math.max(0, contentH - viewport.current)
    const y = Math.min(t, reachable)
    ref.current.scrollTo?.({ y, animated: false })
    if (y >= t) target.current = null
  }

  return {
    ref,
    scrollEventThrottle: 64,
    onLayout: (e: any) => { viewport.current = e.nativeEvent.layout.height },
    onContentSizeChange: (_w: number, h: number) => tryRestore(h),
    onScroll: (e: any) => {
      if (!key || getMemOwner() !== userId) return
      scrollMem.set(key, e.nativeEvent.contentOffset.y)
    },
  }
}
