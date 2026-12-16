// Route code preloading on the web (owner's iPhone report, 2026-12-15: a dark
// empty frame when switching tabs before the page had loaded).
//
// The web export splits every screen into its own file, loaded the first time
// the screen opens. Until it arrives expo-router renders nothing (its lazy
// fallback is null), so the first visit to each tab showed the bare
// background for a few hundred milliseconds (longer on a phone network). Once
// a screen's file is loaded, expo-router renders it synchronously (its lazy
// loader returns the module at once when the chunk is ready), so there is no
// empty frame at all.
//
// So a while after the signed-in shell is up, the files of every screen under
// it are loaded in the background, a few at a time. This only fetches our own
// static code files; it runs no screen and makes no data request.
import { useEffect } from 'react'
import { Platform } from 'react-native'
// Internal expo-router hook (the node of the current layout). Guarded: if it
// is ever missing or changes shape, nothing is preloaded and nothing breaks.
import { useRouteNode } from 'expo-router/build/Route'

type Node = { type?: string; children?: Node[]; loadRoute?: () => unknown }

/** Every route and layout below `node` (not `node` itself, which is already loaded). */
export function routeLoaders(node: Node | null | undefined): Array<() => unknown> {
  const out: Array<() => unknown> = []
  const walk = (n: Node) => {
    for (const c of n.children ?? []) {
      if ((c.type === 'route' || c.type === 'layout') && typeof c.loadRoute === 'function') out.push(c.loadRoute.bind(c))
      walk(c)
    }
  }
  if (node) walk(node)
  return out
}

/** Runs the loaders a few at a time; a failure is ignored (the screen loads when opened, as before). */
export async function runLoaders(loaders: Array<() => unknown>, batch = 4, gapMs = 150, cancelled: () => boolean = () => false) {
  for (let i = 0; i < loaders.length; i += batch) {
    if (cancelled()) return
    await Promise.all(loaders.slice(i, i + batch).map(async (load) => {
      try {
        const r = load() as { then?: unknown } | null
        if (r && typeof r.then === 'function') await r
      } catch { /* ignored */ }
    }))
    await new Promise((res) => setTimeout(res, gapMs))
  }
}

/** Preloads the code of every screen below the calling layout, once, after `delayMs`. Web only. */
export function usePrefetchRouteCode(enabled: boolean, delayMs = 1500) {
  let node: Node | null = null
  try { node = (useRouteNode as () => Node | null)() } catch { node = null }
  useEffect(() => {
    if (Platform.OS !== 'web' || !enabled || !node) return
    let stop = false
    const start = () => { if (!stop) void runLoaders(routeLoaders(node), 4, 150, () => stop) }
    const w = window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }
    const t = setTimeout(() => (w.requestIdleCallback ? w.requestIdleCallback(start, { timeout: 3000 }) : start()), delayMs)
    return () => { stop = true; clearTimeout(t) }
    // Once per mount of the layout; the node does not change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled])
}
