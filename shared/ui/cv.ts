// cv('var(--x)', fallback): the CSS variable on the web (so a token change reaches
// every screen), and on native the same token's value from lib/cssTokens.ts
// (generated from app/+html.tsx). The fallback is used only for a variable the
// table does not have. Native item 8 (2026-11-26): before this, each screen
// carried its own fallback hex, and most had drifted from the tokens.
import { Platform } from 'react-native'
import { CSS_TOKENS } from './cssTokens'

const IS_WEB = Platform.OS === 'web'
const VAR_RE = /^var\(--([a-z0-9-]+)\)$/

export function cv(cssVar: string, fallback: string): string {
  if (IS_WEB) return cssVar
  const m = VAR_RE.exec(cssVar)
  return (m && CSS_TOKENS[m[1]]) || fallback
}
