import { useCallback, useEffect, useRef, useState } from 'react'
import { Platform } from 'react-native'
import { dropIndex, type SectionId } from '../../lib/matchForm'

// Drag-to-reorder for the match form editor (owner, 2026-11-24). Web only, with
// pointer events, so a mouse, a finger and an iPad pencil all work the same.
// A drag starts on a row's grip handle only (touch-action: none there), so the
// rest of the page still scrolls under a finger. Rows carry
// data-mf-row="<section>|<field id>" and each section's list
// data-mf-sec="<section>"; the drop lands where the pointer is, counted without
// the dragged row (lib/matchForm.ts placeField / dropIndex). The window scrolls
// when the pointer nears the top or bottom edge. Escape cancels. Keyboard users
// keep MOVE UP / MOVE DOWN.

export type DropTarget = { section: SectionId; index: number }
export type DragState = { id: string; target: DropTarget | null; line: { top: number; left: number; width: number } | null }

const START_PX = 4
const EDGE_PX = 64

function readTarget(id: string, y: number, sections: SectionId[] | null): { target: DropTarget; line: DragState['line'] } | null {
  const secs = [...document.querySelectorAll<HTMLElement>('[data-mf-sec]')]
    .filter((el) => !sections || sections.includes(el.dataset.mfSec as SectionId))
  if (!secs.length) return null
  // The section under the pointer, else the nearest one.
  let best = secs[0], bestD = Infinity
  for (const el of secs) {
    const r = el.getBoundingClientRect()
    const d = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0
    if (d < bestD) { best = el; bestD = d }
  }
  const section = best.dataset.mfSec as SectionId
  const rows = [...best.querySelectorAll<HTMLElement>('[data-mf-row]')].filter((el) => el.dataset.mfRow !== `${section}|${id}`)
  const rects = rows.map((el) => el.getBoundingClientRect())
  const index = dropIndex(rects.map((r) => r.top + r.height / 2), y)
  const box = best.getBoundingClientRect()
  const top = rects.length === 0 ? box.top + 4 : index < rects.length ? rects[index].top - 5 : rects[rects.length - 1].bottom + 3
  return { target: { section, index }, line: { top, left: box.left, width: box.width } }
}

/**
 * `sections`: the sections a drop may land in (all of them on the three-panel
 * layout; only the one on screen below 1200).
 */
export function useFieldDrag(onDrop: (id: string, target: DropTarget) => void, sections: SectionId[] | null = null) {
  const [drag, setDrag] = useState<DragState | null>(null)
  const st = useRef<{ id: string; pointer: number; x: number; y: number; active: boolean; last: { x: number; y: number }; raf: number | null; el: HTMLElement; target: DropTarget | null } | null>(null)
  const dropRef = useRef(onDrop); dropRef.current = onDrop
  const secRef = useRef(sections); secRef.current = sections

  const end = useCallback((commit: boolean) => {
    const s = st.current
    if (!s) return
    st.current = null
    if (s.raf) cancelAnimationFrame(s.raf)
    try { s.el.releasePointerCapture(s.pointer) } catch { /* already released */ }
    document.body.style.userSelect = ''
    setDrag(null)
    if (commit && s.active && s.target) dropRef.current(s.id, s.target)
  }, [])

  const update = useCallback(() => {
    const s = st.current
    if (!s || !s.active) return
    const t = readTarget(s.id, s.last.y, secRef.current)
    s.target = t?.target ?? null
    setDrag({ id: s.id, target: t?.target ?? null, line: t?.line ?? null })
  }, [])

  // Scroll the window while the pointer sits near an edge.
  const tick = useCallback(() => {
    const s = st.current
    if (!s || !s.active) return
    const h = window.innerHeight
    const dy = s.last.y < EDGE_PX ? -Math.ceil((EDGE_PX - s.last.y) / 6) : s.last.y > h - EDGE_PX ? Math.ceil((s.last.y - (h - EDGE_PX)) / 6) : 0
    if (dy) { window.scrollBy(0, dy); update() }
    s.raf = requestAnimationFrame(tick)
  }, [update])

  useEffect(() => {
    if (Platform.OS !== 'web') return
    const move = (e: PointerEvent) => {
      const s = st.current
      if (!s || e.pointerId !== s.pointer) return
      s.last = { x: e.clientX, y: e.clientY }
      if (!s.active) {
        if (Math.abs(e.clientY - s.y) < START_PX && Math.abs(e.clientX - s.x) < START_PX) return
        s.active = true
        document.body.style.userSelect = 'none'
        s.raf = requestAnimationFrame(tick)
      }
      e.preventDefault()
      update()
    }
    const up = (e: PointerEvent) => { if (st.current && e.pointerId === st.current.pointer) end(true) }
    const cancel = (e: PointerEvent) => { if (st.current && e.pointerId === st.current.pointer) end(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && st.current) end(false) }
    window.addEventListener('pointermove', move, { passive: false })
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('keydown', key)
      end(false)
    }
  }, [end, tick, update])

  /** Props for a row's grip handle (a View): starts the drag. */
  const handleProps = useCallback((id: string) => Platform.OS !== 'web' ? {} : {
    onPointerDown: (e: { nativeEvent: PointerEvent; currentTarget: unknown; preventDefault?: () => void }) => {
      const ev = e.nativeEvent
      if (ev.button !== undefined && ev.button !== 0) return
      const el = e.currentTarget as HTMLElement
      try { el.setPointerCapture(ev.pointerId) } catch { /* fine without */ }
      ev.preventDefault()
      st.current = { id, pointer: ev.pointerId, x: ev.clientX, y: ev.clientY, active: false, last: { x: ev.clientX, y: ev.clientY }, raf: null, el, target: null }
    },
  }, [])

  return { drag, handleProps }
}
