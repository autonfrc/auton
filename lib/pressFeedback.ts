// Button feedback on the web (polish v2, A5 / B4): every button-like control
// responds while you use it, in the original style. No accent fill, no bounce.
//
// - Hover (mouse): a small brightness lift, so a chip's border and label
//   brighten (.pf-hover).
// - Press (mouse, touch, pen): the control dims at once (.pf-press); never a
//   transform, border or size change (owner's iPhone report, 2026-12-15).
// - Keyboard focus: the crisp white outline from F1 (app/+html.tsx).
//
// The app has a few hundred hand-built Pressables, so this is one delegated
// listener rather than a prop on each. It only touches BUTTON-SIZED controls:
// role button / tab / link (and real <button>/<a>), at most 52 layout px tall,
// so tappable list rows (56px and up) never shrink. Disabled controls, the
// sidebar nav (it has its own hover slide) and anything marked
// data-no-press are skipped. The CSS lives in app/+html.tsx; reduced motion
// turns the scale off there.

// Pressables without an explicit role still render focusable (tabindex 0).
const SELECTOR = '[role="button"],[role="tab"],[role="link"],button,a[href],[tabindex="0"]'
const MAX_HEIGHT = 52

function target(node: EventTarget | null): HTMLElement | null {
  const el = (node as Element | null)?.closest?.(SELECTOR) as HTMLElement | null
  if (!el) return null
  if (el.classList.contains('nav-item') || el.closest('[data-no-press]')) return null
  if (el.getAttribute('aria-disabled') === 'true' || (el as HTMLButtonElement).disabled) return null
  if (el.getBoundingClientRect().height > MAX_HEIGHT) return null
  return el
}

let installed = false

export function installPressFeedback() {
  if (installed || typeof document === 'undefined') return
  installed = true
  let hovered: HTMLElement | null = null
  let pressed: HTMLElement | null = null

  const setHover = (el: HTMLElement | null) => {
    if (hovered === el) return
    hovered?.classList.remove('pf-hover')
    hovered = el
    el?.classList.add('pf-btn', 'pf-hover')
  }
  const release = () => {
    pressed?.classList.remove('pf-press')
    pressed = null
  }

  document.addEventListener('pointerover', (e) => {
    if (e.pointerType !== 'mouse') return
    setHover(target(e.target))
  }, { passive: true })
  document.addEventListener('pointerleave', () => setHover(null), { passive: true })
  document.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return
    const el = target(e.target)
    if (!el) return
    release()
    pressed = el
    el.classList.add('pf-btn', 'pf-press')
  }, { passive: true })
  for (const type of ['pointerup', 'pointercancel', 'dragstart', 'blur'] as const) {
    window.addEventListener(type, release, { passive: true })
  }
}
