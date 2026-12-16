import { Platform } from 'react-native'
import { SANS } from '../../lib/fonts'
import { theme } from '../../lib/theme'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'

// The one text-field base. outline:none is baked in, so every field that spreads
// it inherits the browser focus-outline suppression (CLAUDE.md).
export const INPUT_BASE = {
  backgroundColor: cv('var(--panel-raised)', theme.colors.surfaceAlt) as any,
  borderWidth: 1,
  borderRadius: theme.radius.control,
  paddingHorizontal: 12,
  fontSize: 16,
  color: cv('var(--fg)', theme.colors.textHi) as any,
  fontFamily: SANS,
  ...(IS_WEB ? { outline: 'none' as any } : null),
}
