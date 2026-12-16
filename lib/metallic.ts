import { ViewStyle } from 'react-native'

/**
 * metalGrad — DISABLED. Returns {} always.
 * Gradient depth is retired: metal feel comes from flat charcoal fills
 * + the 1px borderHighlight silver hairline (lit top edge)
 * + elevation() shadow (see lib/elevation.ts).
 * Kept so call sites compile without changes.
 */
export function metalGrad(_from: string, _to: string): ViewStyle {
  return {}
}

/**
 * bgGrid — REMOVED. Graph-paper texture is retired.
 * Background depth comes from the ambient vertical gradient in Screen.tsx
 * (very slight darkening at the top — ambient ceiling light feel).
 * Kept as a no-op so any stale import compiles.
 */
export function bgGrid(): ViewStyle {
  return {}
}
