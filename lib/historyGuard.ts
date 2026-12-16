import { useEffect, useRef } from 'react'
import { Platform } from 'react-native'

// The browser's back button and a phone's back swipe (owner, 2026-12-03).
// While a dialog is open, or a form holds unsaved input, ONE extra history
// entry for the same address sits on top of the page's own. A back gesture
// only removes that entry: the page stays (expo-router sees the same path),
// and the newest guard's onBack runs instead (close the dialog, or ask
// "Discard changes?"). If other guards are still active, the entry is put
// back. When the last guard ends by other means (Close, Save), the entry is
// removed a tick later, but only if the page has not moved on.
//
// Kept as a flag here, never read back from history: expo-router rewrites
// the state of the entry it lands on, so a marker in history.state is lost.
//
// Web only; native has no browser history (Android's back button gets the
// same treatment when the native app ships).

const IS_WEB = Platform.OS === 'web' && typeof window !== 'undefined'

type Guard = { token: string; onBack: () => void }
let guards: Guard[] = []
let entryOnTop = false
let entryHref = ''
let ignorePops = 0
let listening = false
let seq = 0
let pushedAt = 0

function onPop() {
  if (ignorePops > 0) { ignorePops--; return }
  if (!entryOnTop) return
  // A back event within 400ms of a guard opening is not the person's gesture
  // (iOS returning from the photo picker): put the entry back and ignore it.
  if (Date.now() - pushedAt < 400) { entryOnTop = false; ensureEntry(); return }
  entryOnTop = false
  const top = guards.pop()
  top?.onBack()
  if (guards.length > 0) ensureEntry()
}

function listen() {
  if (listening || !IS_WEB) return
  listening = true
  window.addEventListener('popstate', onPop)
}

function ensureEntry() {
  if (entryOnTop) return
  try {
    window.history.pushState(window.history.state, '', window.location.href)
    entryOnTop = true
    entryHref = window.location.href
    pushedAt = Date.now()
  } catch { /* history unavailable */ }
}

/** The page moved on (BottomNav reports every path change): our entry, if
 *  any, is now below the new page and no longer ours to remove. */
export function guardRouteChanged() { entryOnTop = false }

/** Adds a guard; returns its token. */
export function pushGuard(onBack: () => void): string | null {
  if (!IS_WEB) return null
  listen()
  const token = `g${++seq}`
  guards.push({ token, onBack })
  ensureEntry()
  return token
}

/** Ends a guard that was not consumed by a back gesture. */
export function dropGuard(token: string | null) {
  if (!IS_WEB || !token) return
  const before = guards.length
  guards = guards.filter((g) => g.token !== token)
  if (guards.length === before || guards.length > 0) return
  setTimeout(() => {
    if (guards.length === 0 && entryOnTop && window.location.href === entryHref) {
      entryOnTop = false
      ignorePops++
      window.history.back()
    }
  }, 0)
}

/** Ends every guard and removes the entry, then runs `then`. Call it before a
 *  history navigation (router.back(), history.back()) that may happen while a
 *  guard is active: with the entry on top, router.back() would leave the
 *  address bar on the wrong page. */
export function unwindGuards(then: () => void) {
  guards = []
  if (!IS_WEB || !entryOnTop) { then(); return }
  entryOnTop = false
  let done = false
  const finish = () => {
    if (done) return
    done = true
    window.removeEventListener('popstate', onStep)
    then()
  }
  const onStep = () => setTimeout(finish, 0)
  window.addEventListener('popstate', onStep)
  ignorePops++
  window.history.back()
  setTimeout(finish, 1000)
}

export function guardActive(): boolean { return guards.length > 0 }

/** While `active`, a back gesture calls onBack instead of leaving the page. */
export function useBackGuard(active: boolean, onBack: (() => void) | undefined) {
  const cb = useRef(onBack)
  cb.current = onBack
  useEffect(() => {
    if (!active || !IS_WEB) return
    const token = pushGuard(() => cb.current?.())
    return () => dropGuard(token)
  }, [active])
}

/** Tests only. */
export function __resetGuards() { guards = []; entryOnTop = false; ignorePops = 0 }
