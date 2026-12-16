// The signed-in user's id and team number as this browser last stored them,
// readable before any network call (Group 5, 2026-11-11). Used for two things
// only: choosing which per-user, per-team cache entry (lib/dataCache.ts) a
// screen shows while its live data loads, and starting a screen's
// RLS-protected queries without waiting for the team lookup. It is never
// trusted for access: every query still goes through RLS, and the cache is
// keyed by this same user id, so a stale value can only show this user's own
// cached data or nothing. Web and native (lib/kv, lib/authStorage: both synchronous).
import { useEffect, useLayoutEffect, useState } from 'react'
import { kv } from './kv'
import { readStoredSessionRaw } from './authStorage'

export type LocalScope = { userId: string; teamNumber: number }

export function readLocalScope(): LocalScope | null {
  try {
    const team = Number(kv.get('auton:currentTeamNumber'))
    if (!Number.isInteger(team) || team <= 0) return null
    const stored = JSON.parse(readStoredSessionRaw() ?? 'null')
    if (!stored) return null
    const id = stored?.user?.id
    // A session whose access token has expired may have lapsed (signed out
    // elsewhere, refresh token revoked): show nothing from the cache until
    // supabase-js has confirmed or dropped it (lib/cacheHygiene.ts).
    const expiresAt = Number(stored?.expires_at)
    if (!Number.isFinite(expiresAt) || expiresAt * 1000 <= Date.now()) return null
    return typeof id === 'string' && id ? { userId: id, teamNumber: team } : null
  } catch { /* bad JSON */ }
  return null
}

// A layout effect on the client (it runs after hydration, before the browser
// paints); a plain effect where there is no DOM (the static prerender).
export const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

// Read right after mount, never during render: the static HTML is rendered
// signed out, and a different first render would break hydration (React #418).
// It arrives just after the first paint (a frame, then a task), so a screen
// paints its cached data first and its queries start right after, still
// without waiting for the team lookup. Cached data itself is read in the
// hydrating pass (readLocalScope + readDCSync in a layout effect).
export function useLocalScope(): LocalScope | null {
  const [scope, setScope] = useState<LocalScope | null>(null)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const raf = typeof requestAnimationFrame === 'function'
      ? requestAnimationFrame(() => { timer = setTimeout(() => setScope(readLocalScope()), 0) })
      : (setScope(readLocalScope()), 0)
    return () => {
      if (typeof cancelAnimationFrame === 'function' && raf) cancelAnimationFrame(raf)
      if (timer) clearTimeout(timer)
    }
  }, [])
  return scope
}

// False in the static HTML and the hydrating render, true before the first
// paint after hydration. For hiding content the signed-out prerender cannot
// know (PageContainer's holdUntilHydrated).
export function useHydratedBeforePaint(): boolean {
  const [h, setH] = useState(false)
  useIsoLayoutEffect(() => { setH(true) }, [])
  return h
}
