import { Dimensions, Platform } from 'react-native'
import { theme } from '../../lib/theme'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'


// The one centred-modal shape: a 0.6 scrim behind a 360px sheet with a 1px
// border, 24px padding and a radius-3 corner. Never a bottom sheet (banned
// app-wide, see CLAUDE.md). Spread these onto a Pressable.
export const MODAL_OVERLAY = {
  flex: 1 as const,
  backgroundColor: 'rgba(0,0,0,0.6)',
  justifyContent: 'center' as const,
  alignItems: 'center' as const,
  padding: 24,
}

export const MODAL_SHEET = {
  backgroundColor: cv('var(--panel)', theme.colors.surface) as any,
  borderWidth: 1,
  borderColor: cv('var(--border)', theme.colors.border) as any,
  borderRadius: theme.radius.panel,
  padding: 24,
  width: 360,
  maxWidth: '100%' as any,
}

// The tallest a dialog may be: the viewport minus the safe areas and the
// scrim's 24px margins.
// ModalSheet scrolls its body inside this; a hand-built dialog spreads
// SHEET_SCROLL_WEB so the whole sheet scrolls instead of running off screen.
export const SHEET_MAX_HEIGHT: any = IS_WEB
  ? 'calc(100dvh - 48px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px))'
  : Dimensions.get('window').height - 96
export const SHEET_SCROLL_WEB: any = IS_WEB ? { maxHeight: SHEET_MAX_HEIGHT, overflowY: 'auto' } : {}
