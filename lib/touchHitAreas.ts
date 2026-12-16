// Touch-screen tap areas (2026-11-03, B1 follow-up).
//
// On a touch screen (hover: none, pointer: coarse) every tappable element
// smaller than 44px gets an invisible ::before that grows its tap area towards
// 44px. Nothing visible changes. react-native-web ignores `hitSlop`, which is
// why this exists.
//
// The rule that matters: two tap areas never overlap. A 32px chip 8px from its
// neighbour cannot reach 44px without overlapping it, so each side grows only
// into free space: half the gap when the neighbour also grows, the whole gap
// when it does not. Chips that close together end up a little under 44px.
//
// The CSS is in app/+html.tsx (`[data-hit]::before`; ::before so it sits under
// the element's children and a chip inside a tappable row keeps its taps). This file decides which
// elements get it and how far each side reaches (--hit-t/-r/-b/-l, in px,
// measured from the border box). With no script the CSS adds nothing.

export const TARGET_SIZE = 44

export type Box = { left: number; top: number; right: number; bottom: number }
export type Pad = { t: number; r: number; b: number; l: number }

/** How far each side of a box wants to reach to make it TARGET_SIZE. */
export function wantedPad(r: Box, size = TARGET_SIZE): Pad {
  const v = Math.max(0, Math.ceil((size - (r.bottom - r.top)) / 2))
  const h = Math.max(0, Math.ceil((size - (r.right - r.left)) / 2))
  return { t: v, r: h, b: v, l: h }
}

/**
 * Caps each target's reach so no two tap areas overlap.
 * `boxes` are every tappable element's border box; `isTarget[i]` says whether
 * box i may grow (obstacles that do not grow, e.g. big rows or disabled chips,
 * keep their own box). `nested(i, j)` is true when one element contains the
 * other (a chip inside a tappable row): those pairs are left alone.
 */
export function computePads(boxes: Box[], isTarget: boolean[], nested: (i: number, j: number) => boolean, size = TARGET_SIZE): (Pad | null)[] {
  const wants = boxes.map((b, i) => (isTarget[i] ? wantedPad(b, size) : { t: 0, r: 0, b: 0, l: 0 }))
  return boxes.map((r, i) => {
    if (!isTarget[i]) return null
    const w = wants[i]
    const pad = { ...w }
    if (w.t + w.r + w.b + w.l === 0) return pad
    for (let j = 0; j < boxes.length; j++) {
      if (j === i) continue
      const q = boxes[j]
      const gx = Math.max(q.left - r.right, r.left - q.right)
      const gy = Math.max(q.top - r.bottom, r.top - q.bottom)
      if (gx < 0 && gy < 0) continue // overlapping or nested: not neighbours
      if (nested(i, j)) continue
      const o = wants[j]
      const right = q.left >= r.right
      const below = q.top >= r.bottom
      const reachX = gx < 0 ? Infinity : (right ? w.r + o.l : w.l + o.r)
      const reachY = gy < 0 ? Infinity : (below ? w.b + o.t : w.t + o.b)
      if (reachX <= gx || reachY <= gy) continue // grown areas would not meet
      // Cap the axis they are separated along (the wider gap when diagonal):
      // half the gap when the neighbour grows towards this one, else all of it.
      const share = (gap: number, theirs: number) => Math.max(0, Math.floor(theirs > 0 ? gap / 2 : gap))
      if (gx >= gy) {
        if (right) pad.r = Math.min(pad.r, share(gx, o.l))
        else pad.l = Math.min(pad.l, share(gx, o.r))
      } else {
        if (below) pad.b = Math.min(pad.b, share(gy, o.t))
        else pad.t = Math.min(pad.t, share(gy, o.b))
      }
    }
    return pad
  })
}

// Everything a tap can land on. react-native-web renders a focusable Pressable
// as a div with tabindex="0" and usually no role, so tabindex is the main hook.
const TAPPABLE = 'a[href],button,[role="button"],[role="tab"],[role="link"],[role="checkbox"],[role="switch"],[role="radio"],[tabindex="0"],[aria-disabled="true"]'
const FIELD = 'input,textarea,select,[contenteditable="true"]'

let installed = false

/** Web only. Call once at start-up; it does nothing on a mouse-driven screen. */
export function installTouchHitAreas() {
  if (installed || typeof window === 'undefined' || typeof document === 'undefined' || !window.matchMedia) return
  if (!document.body) { document.addEventListener('DOMContentLoaded', installTouchHitAreas, { once: true }); return }
  installed = true
  const mq = window.matchMedia('(hover: none) and (pointer: coarse)')
  let timer: ReturnType<typeof setTimeout> | null = null
  let marked: HTMLElement[] = []

  const clear = () => {
    for (const el of marked) {
      el.removeAttribute('data-hit')
      for (const k of ['--hit-t', '--hit-r', '--hit-b', '--hit-l']) el.style.removeProperty(k)
    }
    marked = []
  }

  const run = () => {
    timer = null
    if (!mq.matches) { clear(); return }
    const els = Array.from(document.querySelectorAll<HTMLElement>(TAPPABLE)).filter((el) => !el.matches(FIELD))
    const boxes: Box[] = []
    const keep: HTMLElement[] = []
    for (const el of els) {
      const b = el.getBoundingClientRect()
      if (b.width === 0 && b.height === 0) continue
      boxes.push({ left: b.left, top: b.top, right: b.right, bottom: b.bottom })
      keep.push(el)
    }
    const isTarget = keep.map((el, i) => {
      if (el.getAttribute('aria-disabled') === 'true' || el.getAttribute('tabindex') === '-1') return false
      if (el.classList.contains('panel') || el.classList.contains('sidebar-panel')) return false
      const b = boxes[i]
      return b.right - b.left < TARGET_SIZE || b.bottom - b.top < TARGET_SIZE
    })
    const pads = computePads(boxes, isTarget, (i, j) => keep[i].contains(keep[j]) || keep[j].contains(keep[i]))
    const next: HTMLElement[] = []
    keep.forEach((el, i) => {
      const p = pads[i]
      if (!p || p.t + p.r + p.b + p.l === 0) return
      // ::before is placed from the padding box, so add each border back in.
      const cs = getComputedStyle(el)
      el.setAttribute('data-hit', cs.position === 'static' ? 's' : '')
      el.style.setProperty('--hit-t', `${p.t + (parseFloat(cs.borderTopWidth) || 0)}px`)
      el.style.setProperty('--hit-r', `${p.r + (parseFloat(cs.borderRightWidth) || 0)}px`)
      el.style.setProperty('--hit-b', `${p.b + (parseFloat(cs.borderBottomWidth) || 0)}px`)
      el.style.setProperty('--hit-l', `${p.l + (parseFloat(cs.borderLeftWidth) || 0)}px`)
      next.push(el)
    })
    for (const el of marked) {
      if (!next.includes(el)) {
        el.removeAttribute('data-hit')
        for (const k of ['--hit-t', '--hit-r', '--hit-b', '--hit-l']) el.style.removeProperty(k)
      }
    }
    marked = next
  }

  const schedule = () => { if (timer == null) timer = setTimeout(run, 120) }
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true })
  window.addEventListener('resize', schedule, { passive: true })
  window.addEventListener('scroll', schedule, { passive: true, capture: true })
  document.addEventListener('transitionend', schedule, { capture: true })
  if (mq.addEventListener) mq.addEventListener('change', schedule)
  // Layout can move without a DOM change (fonts, images, a resized page).
  window.addEventListener('load', schedule, { once: true })
  ;(document as Document & { fonts?: FontFaceSet }).fonts?.ready.then(schedule).catch(() => {})
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(schedule).observe(document.body)
  schedule()
}
