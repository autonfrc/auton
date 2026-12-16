// Window scrolling for the web app (owner, 2026-11-14; plan in docs/parked.md).
//
// With the flag on (lib/flags.ts WINDOW_SCROLL; on for everyone since
// 2026-11-15), app pages scroll the browser window instead of an inner
// container, so iOS Safari can collapse its address bar. The page header and
// tab row stay pinned and always visible. Everything is switched by one class on <html>
// (`wscroll`), added after hydration: the DOM is identical in both modes, so
// nothing remounts and the first client render still matches the static HTML.
// The CSS lives in app/+html.tsx ("Window scrolling").
//
// Markers (dataSet on the element, so they are in the static HTML too):
//   data-ws-page  a page's own scroll root (PageContainer, Home's ScrollView,
//                 a screen's root FlatList). With the class on it stops
//                 scrolling and grows with its content.
//   data-ws-fill  a screen that keeps its own inner scroll and fills the
//                 viewport (the chat stream); the window is locked while it
//                 is the active screen.
//   data-ws-side  the desktop sidebar (sticky, full height).
//   data-ws-menu  the phone menu button / back chevron.
// The controller marks every ancestor of the active page `data-ws-anc` so the
// Stack's absolutely positioned screen containers grow with the page.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Platform } from 'react-native'
import { WINDOW_SCROLL } from './flags'
import { usePageScope } from './pageState'
import { fullKey, getMemOwner, scrollMem } from './pageStateStore'

const IS_WEB = Platform.OS === 'web'
/** The per-browser test switch (`?wscroll=on|off`, 2026-11-14) was removed
 *  on 2026-11-15 (owner: one version of the app for everyone). Browsers that
 *  used it still hold this key; it is deleted and never read. */
export const OLD_OVERRIDE_KEY = 'autonflag:wscroll'

/** Whether to use window scrolling: the flag alone decides, for everyone. */
export function windowScrollWanted(): boolean {
  if (!IS_WEB || typeof window === 'undefined') return false
  try { window.localStorage.removeItem(OLD_OVERRIDE_KEY) } catch { /* storage blocked */ }
  return WINDOW_SCROLL === 'on'
}

/** True once the class is on (read by code that must behave differently). */
export function windowScrollActive(): boolean {
  return IS_WEB && typeof document !== 'undefined' && document.documentElement.classList.contains('wscroll')
}

const visible = (el: Element) => el.getClientRects().length > 0

/** The active screen's page element (its scroll root, or a fill screen). */
export function activePageEl(): HTMLElement | null {
  if (typeof document === 'undefined') return null
  const all = document.querySelectorAll<HTMLElement>('[data-ws-page],[data-ws-fill]')
  for (let i = all.length - 1; i >= 0; i--) if (visible(all[i])) return all[i]
  return null
}

/** Mark the ancestors of every visible page so they grow with it. */
export function markAncestors() {
  if (typeof document === 'undefined') return
  const all = document.querySelectorAll<HTMLElement>('[data-ws-page],[data-ws-fill]')
  all.forEach((el) => {
    if (!visible(el)) return
    for (let p = el.parentElement; p && p.id !== 'root' && p !== document.body; p = p.parentElement) {
      if (!p.hasAttribute('data-ws-anc')) p.setAttribute('data-ws-anc', '')
    }
  })
}

/** Lock the window while the active screen keeps its own scroll (chat) or a
 *  dialog / the phone drawer is open (both are aria-modal); size fill screens
 *  to the window. */
function syncLock() {
  const html = document.documentElement
  const page = activePageEl()
  const fill = !!page && page.hasAttribute('data-ws-fill')
  const modal = Array.prototype.some.call(document.querySelectorAll('[aria-modal="true"]'), visible)
  setClass(html, 'ws-lock', fill || modal)
  setClass(html, 'ws-fillpage', fill)
  setClass(html, 'ws-modal', modal)
  setBodyLock(modal)
  // A fill screen ends at the window's bottom: its height is the window minus
  // where it starts (shell padding, a safety or read-only banner above it)
  // and the desktop shell's 10px bottom padding.
  if (fill && page) {
    const side = document.querySelector('[data-ws-side]')
    // Measured from #root, so it stays right while #root follows the visual
    // viewport with the keyboard open (app/+html.tsx, lib/safeArea.ts).
    const root = document.getElementById('root')
    const top = page.getBoundingClientRect().top - (root ? root.getBoundingClientRect().top : -window.scrollY)
    // Not clamped at 0: on a phone the screen starts 2px up (the menu button's
    // -2px margin), and clamping left a 2px strip under the composer.
    html.style.setProperty('--ws-fill-off', `${Math.round(top) + (side && visible(side) ? 10 : 0)}px`)
  }
}

// ── Dialog lock (owner, 2026-11-19, iPad) ──────────────────────────────────
// overflow:hidden on html does not stop iOS from scrolling the page behind an
// open dialog, so while a dialog or the phone drawer is open the body itself
// is fixed in place at the current scroll position, and the window is put
// back exactly there when it closes (unless the route changed meanwhile: the
// new page restores its own position). The chat screen keeps the plain
// overflow lock (ws-lock), since it sizes itself from the window.
let lockY: number | null = null
let lockPage: Element | null = null

/** True while a dialog has the body fixed (scroll memory must not save the 0). */
export function bodyLocked(): boolean { return lockY !== null }

function setBodyLock(on: boolean) {
  const s = document.body.style
  if (on && lockY === null) {
    lockY = window.scrollY
    lockPage = activePageEl()
    s.position = 'fixed'; s.top = `-${lockY}px`; s.left = '0'; s.right = '0'; s.width = '100%'
  } else if (!on && lockY !== null) {
    const y = lockY
    const samePage = activePageEl() === lockPage
    s.position = ''; s.top = ''; s.left = ''; s.right = ''; s.width = ''
    if (samePage) window.scrollTo(0, y)
    lockY = null
    lockPage = null
  }
}

// ── The page header and tab row: sticky, always visible ────────────────────
// The block that sticks is everything a screen renders before its page
// element: the header (title, crumbs, actions, hairline) and the tab row.
// No screen needs its own marker. It is capped at STICKY_MAX px so a screen
// that puts content above its page never pins a tall block.
const STICKY_MAX = 200

/** Pin the active page's header block; returns its height (0 if none). */
export function markSticky(): number {
  const html = document.documentElement
  const page = activePageEl()
  if (!page || page.hasAttribute('data-ws-fill') || !page.parentElement) { setVar(html, '--ws-shift', '0px'); return 0 }
  const side = document.querySelector('[data-ws-side]')
  // Desktop: the header sits 10px down (the shell's padding) and stays there,
  // level with the sidebar; a band of page colour covers the strip above it.
  const top0 = side && visible(side) ? 10 : 0
  const before: HTMLElement[] = []
  for (const c of Array.from(page.parentElement.children) as HTMLElement[]) {
    if (c === page) break
    if (!visible(c)) continue
    const pos = getComputedStyle(c).position
    if (pos === 'absolute' || pos === 'fixed') continue
    before.push(c)
  }
  // The first pinned element is the header (title, crumbs, actions), the rest
  // the tab row. Both always stay visible: the tab row's hide-on-scroll was
  // removed on the owner's instruction (2026-11-15), "it was better when it
  // was just always apparent".
  let y = 0
  const pinned: HTMLElement[] = []
  for (const c of before) {
    const h = c.getBoundingClientRect().height
    if (y + h > STICKY_MAX) break
    pinned.push(c)
    setVar(c, '--ws-top', `${top0 + y}px`)
    setVar(c, '--ws-cover', pinned.length === 1 ? `${top0}px` : '0px')
    y += h
  }
  before.forEach((c) => {
    const i = pinned.indexOf(c)
    const role = i === -1 ? null : i === 0 ? 'hdr' : 'tabs'
    if (role === null) { if (c.hasAttribute('data-ws-top')) c.removeAttribute('data-ws-top') }
    else if (c.getAttribute('data-ws-top') !== role) c.setAttribute('data-ws-top', role)
  })
  setVar(html, '--ws-shift', `${top0 + y}px`)
  return y
}

function setClass(el: HTMLElement, c: string, on: boolean) {
  if (el.classList.contains(c) !== on) el.classList.toggle(c, on)
}

function setVar(el: HTMLElement, name: string, v: string) {
  if (el.style.getPropertyValue(name) !== v) el.style.setProperty(name, v)
}

// ── The shell's hook (components/ui/BottomNav.tsx) ──────────────────────────
const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

/** Turns window scrolling on for this page load (after hydration) and keeps
 *  the active page's ancestors marked. Returns whether it is on. */
export function useWindowScrollShell(pathname: string): boolean {
  const [on, setOn] = useState(false)
  useIsoLayoutEffect(() => {
    if (!windowScrollWanted()) return
    const html = document.documentElement
    html.classList.add('wscroll')
    // The app restores each page's position itself (useWindowScrollMemory). The
    // browser's own restoration (Safari on iPad especially) could re-apply an old
    // offset after the page loaded, so a page opened slightly scrolled down.
    const prevRestoration = 'scrollRestoration' in history ? history.scrollRestoration : null
    if (prevRestoration) history.scrollRestoration = 'manual'
    setOn(true)
    // Screens mount after this effect and the Stack swaps containers on
    // navigation, so re-mark whenever the tree changes (callbacks run before
    // the next paint).
    let queued = false
    const mo = new MutationObserver(() => {
      if (queued) return
      queued = true
      queueMicrotask(() => { queued = false; markAncestors(); syncLock(); markSticky() })
    })
    // body, not #root: dialogs are portalled outside #root. Not `style`: the
    // Stack toggles aria-hidden with display, and animations write style every
    // frame (and markSticky writes style itself).
    mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-hidden', 'aria-modal'] })
    markAncestors()
    syncLock()
    markSticky()
    let rz = 0
    const onResize = () => { cancelAnimationFrame(rz); rz = requestAnimationFrame(() => { syncLock(); markSticky() }) }
    window.addEventListener('resize', onResize)
    // The rubber band (iOS, trackpads) is left to the browser: the sticky
    // header and tab row move with the page and settle with it. Nothing reacts
    // to scroll positions above the top or past the bottom (owner, 2026-11-19:
    // a JS counter-shift for the bounce lagged the compositor on iPad and made
    // the title area jump and jiggle in the Home Screen app).
    return () => {
      window.removeEventListener('resize', onResize)
      setBodyLock(false)
      mo.disconnect()
      html.classList.remove('wscroll', 'ws-lock', 'ws-modal', 'ws-fillpage')
      if (prevRestoration) history.scrollRestoration = prevRestoration
      html.style.removeProperty('--ws-fill-off')
      html.style.removeProperty('--ws-shift')
    }
  }, [])
  useIsoLayoutEffect(() => { if (on) { markAncestors(); syncLock(); markSticky() } }, [on, pathname])
  useWindowScrollMemory(on, pathname)
  return on
}

// ── Scroll memory: window.scrollY per route ────────────────────────────────
// The Stack keeps earlier screens mounted (display:none) and they all share
// the one window, so every route change puts the window where that route was
// left (or at the top) before the new screen paints; a page that is still
// loading is followed until it is tall enough, for at most 2.5 s, and the
// person scrolling first always wins. Memory only, per user and team, cleared
// with the rest of the page state (lib/pageStateStore.ts).
const RESTORE_FOR_MS = 2500

function useWindowScrollMemory(on: boolean, pathname: string) {
  const { userId, team } = usePageScope()
  const keyFor = (path: string) => (userId && team ? fullKey(userId, team, 'win:' + path) : null)
  const current = useRef<string | null>(null)
  const currentEl = useRef<HTMLElement | null>(null)
  const restoring = useRef(false)

  // Save the position of the route on screen (not while restoring).
  useEffect(() => {
    if (!on) return
    let ticking = false
    const onScroll = () => {
      if (ticking) return
      ticking = true
      requestAnimationFrame(() => {
        ticking = false
        const k = current.current
        if (!k || restoring.current || bodyLocked() || getMemOwner() !== userId) return
        // The Stack shows the next screen a frame before the route name
        // changes; the window clamps on that frame. Only the page that was on
        // screen at the last restore may save.
        const el = activePageEl()
        if (!el || (currentEl.current && el !== currentEl.current)) return
        currentEl.current = el
        scrollMem.set(k, window.scrollY)
      })
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [on, userId])

  // Restore on every route change, before paint.
  useIsoLayoutEffect(() => {
    if (!on) return
    const k = keyFor(pathname)
    current.current = k
    currentEl.current = null // the new screen claims it on its first scroll
    const target = k && getMemOwner() === userId ? scrollMem.get(k) ?? 0 : 0
    const reach = () => Math.max(0, document.documentElement.scrollHeight - window.innerHeight)
    const apply = () => { window.scrollTo(0, Math.min(target, reach())); return window.scrollY >= target - 1 }
    restoring.current = true
    if (apply() || target === 0) { restoring.current = false; return }
    // Not tall enough yet: follow the page as it loads.
    const started = Date.now()
    const root = document.getElementById('root') ?? document.body
    let done = false
    const stop = () => {
      if (done) return
      done = true
      restoring.current = false
      ro.disconnect()
      for (const ev of ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const) window.removeEventListener(ev, stop)
    }
    const ro = new ResizeObserver(() => { if (Date.now() - started > RESTORE_FOR_MS || apply()) stop() })
    ro.observe(root)
    for (const ev of ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const) window.addEventListener(ev, stop, { passive: true, once: true })
    const t = setTimeout(stop, RESTORE_FOR_MS)
    return () => { clearTimeout(t); stop() }
    // keyFor depends only on userId/team, listed here.
  }, [on, pathname, userId, team])
}
