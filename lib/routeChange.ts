import { useEffect, useRef } from 'react'

// Any route change closes every open popover, menu, tooltip and dialog
// (owner, 2026-11-10). expo-router's Stack keeps the previous screen mounted
// underneath, so a popover it had open (portaled to the page) would otherwise
// float over the next page. BottomNav, which wraps every screen, calls
// emitRouteChange() when the path changes; each popover subscribes while open.
type Listener = () => void
const listeners = new Set<Listener>()

export function emitRouteChange() {
  for (const l of Array.from(listeners)) l()
}

export function useCloseOnRouteChange(open: boolean, close: (() => void) | undefined) {
  const ref = useRef(close)
  ref.current = close
  useEffect(() => {
    if (!open) return
    const l = () => ref.current?.()
    listeners.add(l)
    return () => { listeners.delete(l) }
  }, [open])
}
