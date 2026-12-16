import { useEffect, useState } from 'react'
import { AccessibilityInfo, Platform } from 'react-native'

/** True when the user asked the system for less motion (web: the
 *  prefers-reduced-motion media query; native: the OS setting). Animations
 *  then fade or jump instead of moving, and loops stop. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    if (Platform.OS === 'web') {
      if (typeof window === 'undefined' || !window.matchMedia) return
      const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
      setReduced(mq.matches)
      const onChange = (e: MediaQueryListEvent) => setReduced(e.matches)
      mq.addEventListener?.('change', onChange)
      return () => mq.removeEventListener?.('change', onChange)
    }
    let live = true
    AccessibilityInfo.isReduceMotionEnabled().then((v) => { if (live) setReduced(v) }).catch(() => {})
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced)
    return () => { live = false; sub.remove() }
  }, [])
  return reduced
}
