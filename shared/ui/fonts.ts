import { Platform } from 'react-native'
import { theme } from './theme'

// The font families screens use, in one place. On web these are CSS font
// stacks; on native they are the bundled font names from lib/theme.
const IS_WEB = Platform.OS === 'web'

export const SANS       = IS_WEB ? "'Mona Sans', ui-sans-serif, system-ui, sans-serif" : theme.fonts.sans
export const SANS_MED   = IS_WEB ? "'Mona Sans', ui-sans-serif, system-ui, sans-serif" : theme.fonts.sansMedium
export const MONO_LABEL = IS_WEB ? "'Monaspace Krypton', ui-monospace, monospace" : theme.fonts.mono
export const MONO_DATA  = IS_WEB ? "'Monaspace Neon', ui-monospace, monospace" : theme.fonts.monoBold

// The type roles (owner, 2026-11-15). Each typeface has one job:
//   Mona Sans (SANS)        words people read: page and body text, names,
//                           helper and empty-state sentences, field labels
//                           (Title Case), input text and placeholders.
//   Krypton (MONO_LABEL)    short labels, always in capitals: section labels,
//                           panel titles, table headers, meta lines, every
//                           button and tab chip, every tag and badge. Text
//                           with lowercase letters is never Krypton.
//   Neon (MONO_DATA)        values: numbers, counts, hours, money, times,
//                           codes, a date standing on its own. Tabular figures.
// A button or tag never takes the face of the text around it.

// The reduced caps set (owner, 2026-12-02, proposal): three Krypton styles only.
/** (a) A panel's title. */
export const CAPS_TITLE = {
  fontFamily: MONO_LABEL, fontSize: 12, fontWeight: '600' as const, letterSpacing: 0.6,
  textTransform: 'uppercase' as const,
}
/** (b) Buttons, tab chips and filter chips. */
export const CAPS_CONTROL = {
  fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, letterSpacing: 0.5,
}
/** (c) Small labels and meta: section labels, readout labels, tags, subtitles, times. */
export const CAPS_LABEL = {
  fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, letterSpacing: 0.5,
  textTransform: 'uppercase' as const,
}
/** Every tag and badge: role, status, sub-team, category. */
export const TAG_TEXT = CAPS_LABEL
/** Every button and tab chip label. */
export const BUTTON_TEXT = CAPS_CONTROL
/** A value standing on its own (a stat, a table cell, a time). */
export const VALUE_TEXT = {
  fontFamily: MONO_DATA, fontVariant: ['tabular-nums' as const],
}
/** A field label above an input: Mona Sans, Title Case. */
export const FIELD_LABEL_TEXT = {
  fontFamily: SANS_MED, fontSize: 13, fontWeight: '500' as const, letterSpacing: 0,
}
