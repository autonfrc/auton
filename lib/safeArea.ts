// Safe area on the web (owner, 2026-12-16). With viewport-fit=cover the Home
// Screen app draws to the screen's edges; bottom-pinned bars add --sab, the
// bottom inset (app/+html.tsx). While the on-screen keyboard is open the
// keyboard covers that strip, so the inset would only leave a gap above it:
// this marks <html> with `kb-open` and the CSS sets --sab to 0.

/** True when a text field has focus and the visual viewport has shrunk by
 *  more than a keyboard's minimum height (pure, for tests). */
export function keyboardLikelyOpen(innerHeight: number, viewportHeight: number, editableFocused: boolean): boolean {
  return editableFocused && innerHeight - viewportHeight > 120
}

function editableFocused(): boolean {
  const el = document.activeElement as HTMLElement | null
  if (!el) return false
  const tag = el.tagName
  if (tag === 'TEXTAREA' || el.isContentEditable) return true
  if (tag !== 'INPUT') return false
  const type = (el as HTMLInputElement).type
  return !['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'file', 'color', 'image'].includes(type)
}

/** Starts watching (web only); returns the cleanup. */
export function watchKeyboard(): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => {}
  const vv = window.visualViewport
  const html = document.documentElement
  let raf = 0
  const update = () => {
    cancelAnimationFrame(raf)
    raf = requestAnimationFrame(() => {
      // Focus is enough on a touch screen whose viewport has not resized yet
      // (iOS resizes after the keyboard's animation).
      const focused = editableFocused()
      const touch = window.matchMedia?.('(pointer: coarse)').matches ?? false
      const open = vv ? keyboardLikelyOpen(window.innerHeight, vv.height, focused) || (touch && focused) : false
      html.classList.toggle('kb-open', open)
    })
  }
  vv?.addEventListener('resize', update)
  document.addEventListener('focusin', update)
  document.addEventListener('focusout', update)
  update()
  return () => {
    cancelAnimationFrame(raf)
    vv?.removeEventListener('resize', update)
    document.removeEventListener('focusin', update)
    document.removeEventListener('focusout', update)
    html.classList.remove('kb-open')
  }
}
