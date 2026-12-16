// Run fn just after the browser's next paint (a frame, then a task). For
// network work started on mount: a screen that shows cached data in the pass
// that hydrates it (a layout effect) makes React run pending mount effects
// before that paint, and a fetch started there would hold the paint behind it
// (Group 5, 2026-11-11). Costs one frame. Returns a cancel function.
export function afterFirstPaint(fn: () => void): () => void {
  if (typeof requestAnimationFrame !== 'function') { fn(); return () => {} }
  let timer: ReturnType<typeof setTimeout> | undefined
  const raf = requestAnimationFrame(() => { timer = setTimeout(fn, 0) })
  return () => {
    cancelAnimationFrame(raf)
    if (timer) clearTimeout(timer)
  }
}
