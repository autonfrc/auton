// Touch drag that starts after a short hold (owner's iPhone report,
// 2026-12-15: Pick Board's long-press to drag was too slow). On a phone the
// browser's own drag-and-drop starts only after the system long-press (about
// half a second on iOS), which a page cannot shorten, so touch drags are
// handled here: hold HOLD_MS without moving to pick the card up; moving more
// than SLOP_PX first means a scroll, and nothing is picked up. While a drag is
// on, the page does not scroll (the touchmove listener is attached to the
// element from the start and is not passive, so iOS lets it cancel the
// scroll). Mouse drags keep using the browser's drag-and-drop.
export const HOLD_MS = 300
export const SLOP_PX = 10

export type HoldDragHandlers = {
  onStart: () => void
  onMove: (x: number, y: number) => void
  /** x and y are null when the drag was cancelled (not dropped). */
  onEnd: (x: number | null, y: number | null) => void
}

/** True when a touch that moved (dx, dy) before the hold ended is a scroll, not a drag. */
export function movedTooFar(dx: number, dy: number, slop = SLOP_PX): boolean {
  return Math.hypot(dx, dy) > slop
}

export function attachHoldDrag(el: HTMLElement, h: () => HoldDragHandlers, holdMs = HOLD_MS): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null
  let start: { x: number; y: number } | null = null
  let active = false
  let swallowClick = false
  const clear = () => { if (timer) clearTimeout(timer); timer = null }

  const down = (e: PointerEvent) => {
    if (e.pointerType !== 'touch' || !e.isPrimary) return
    swallowClick = false
    start = { x: e.clientX, y: e.clientY }
    clear()
    timer = setTimeout(() => {
      timer = null
      active = true
      swallowClick = true
      try { (navigator as Navigator & { vibrate?: (ms: number) => boolean }).vibrate?.(8) } catch { /* no haptics */ }
      h().onStart()
    }, holdMs)
  }
  const move = (e: PointerEvent) => {
    if (e.pointerType !== 'touch' || !timer || !start) return
    if (movedTooFar(e.clientX - start.x, e.clientY - start.y)) clear()
  }
  const cancelPointer = () => { if (!active) clear() }
  const touchMove = (e: TouchEvent) => {
    if (!active) return
    if (e.cancelable) e.preventDefault()
    const t = e.touches[0]
    if (t) h().onMove(t.clientX, t.clientY)
  }
  const finish = (e: TouchEvent) => {
    clear()
    if (!active) return
    active = false
    const t = e.changedTouches[0]
    if (e.type === 'touchend' && t) h().onEnd(t.clientX, t.clientY)
    else h().onEnd(null, null)
  }
  const click = (e: MouseEvent) => {
    if (!swallowClick) return
    swallowClick = false
    e.preventDefault(); e.stopPropagation()
  }
  const menu = (e: Event) => { if (active || timer) e.preventDefault() }

  el.addEventListener('pointerdown', down, { passive: true })
  el.addEventListener('pointermove', move, { passive: true })
  el.addEventListener('pointercancel', cancelPointer, { passive: true })
  el.addEventListener('touchmove', touchMove, { passive: false })
  el.addEventListener('touchend', finish)
  el.addEventListener('touchcancel', finish)
  el.addEventListener('click', click, true)
  el.addEventListener('contextmenu', menu)
  return () => {
    clear()
    el.removeEventListener('pointerdown', down)
    el.removeEventListener('pointermove', move)
    el.removeEventListener('pointercancel', cancelPointer)
    el.removeEventListener('touchmove', touchMove)
    el.removeEventListener('touchend', finish)
    el.removeEventListener('touchcancel', finish)
    el.removeEventListener('click', click, true)
    el.removeEventListener('contextmenu', menu)
  }
}
