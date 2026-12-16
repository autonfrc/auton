import { useEffect, useRef, useState } from 'react'
import { Platform } from 'react-native'
import { useReducedMotion } from './useReducedMotion'

// Motion (polish v2, Group 3). One set of timings for the whole app; the CSS
// side lives in app/+html.tsx ("Motion"). Rules:
//   - entrances ease out (--ease-out), exits ease in (--ease-in), things that
//     move from one place to another ease in and out (--ease-move);
//   - exits are about 20% shorter than entrances;
//   - no bounce, no overshoot, nothing tweens while a control is held or
//     dragged;
//   - reduced motion: nothing moves or scales; dialogs and menus appear and
//     disappear at once (the global rule in app/+html.tsx zeroes every CSS
//     animation, and exit timers below drop to 0).
export const MOTION = {
  dialogIn: 200, dialogOut: 160,
  popIn: 160, popOut: 128,
  panelIn: 220, panelOut: 176,
  move: 220,
  rowStagger: 30, rowStaggerMax: 8,
} as const

const IS_WEB = Platform.OS === 'web'

/** Keeps something mounted while it plays its exit. `mounted` stays true for
 *  `exitMs` after `visible` turns false; `state` is 'in' while visible and
 *  'out' while leaving. With reduced motion the exit is immediate. */
export function usePresence(visible: boolean, exitMs: number): { mounted: boolean; state: 'in' | 'out' } {
  const reduced = useReducedMotion()
  const [mounted, setMounted] = useState(visible)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null }
    if (visible) { setMounted(true); return }
    if (!mounted) return
    if (reduced || !IS_WEB) { setMounted(false); return }
    timer.current = setTimeout(() => { timer.current = null; setMounted(false) }, exitMs)
    return () => { if (timer.current) clearTimeout(timer.current) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible])
  return { mounted: mounted || visible, state: visible ? 'in' : 'out' }
}

/** B3: rows fade up one after another (30ms apart, at most 8 steps) when a
 *  list replaces its loading skeleton for the first time. Pass true while the
 *  skeleton is on screen. Cached data that paints at once never animates, and
 *  after the first reveal nothing replays (refresh, filter, new rows).
 *  Spread enter(i) on each row's outer View (or use <Reveal>). */
export function useFirstReveal(skeletonShowing: boolean): (i: number) => object {
  const saw = useRef(skeletonShowing)
  const [phase, setPhase] = useState<'wait' | 'reveal' | 'done'>('wait')
  useEffect(() => {
    if (phase !== 'wait') return
    if (skeletonShowing) { saw.current = true; return }
    if (saw.current) setPhase('reveal')
  }, [skeletonShowing, phase])
  useEffect(() => {
    if (phase !== 'reveal') return
    // Long enough for the last step to finish; then the markers come off.
    const t = setTimeout(() => setPhase('done'), MOTION.rowStagger * MOTION.rowStaggerMax + 400)
    return () => clearTimeout(t)
  }, [phase])
  // The render that swaps the skeleton out already carries the markers, so no
  // row paints once at full opacity before it animates.
  const revealing = phase === 'reveal' || (phase === 'wait' && saw.current && !skeletonShowing)
  return (i: number) => (IS_WEB && revealing
    ? { dataSet: { enter: 'row', i: String(Math.min(Math.max(i, 0), MOTION.rowStaggerMax)) } }
    : {})
}

/** dataSet spread for a web-only motion marker; nothing on native. */
export function motionSet(set: Record<string, string>): object {
  return IS_WEB ? { dataSet: set } : {}
}
