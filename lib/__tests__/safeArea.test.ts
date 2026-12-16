// Bottom inset only while the keyboard is closed (lib/safeArea.ts).
import { keyboardLikelyOpen } from '../safeArea'

it('counts the keyboard as open only with a focused field and a shrunken viewport', () => {
  expect(keyboardLikelyOpen(844, 500, true)).toBe(true)
  expect(keyboardLikelyOpen(844, 500, false)).toBe(false)
  expect(keyboardLikelyOpen(844, 800, true)).toBe(false) // browser bars moving, not a keyboard
})
