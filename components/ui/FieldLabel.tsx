import { Platform, Text } from 'react-native'
import { FIELD_LABEL_TEXT } from '../../lib/fonts'
import { theme } from '../../lib/theme'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'


const MUTED = theme.colors.textMid

// The label above a form field: Mona Sans, Title Case (type roles, 2026-11-15).
//   topMargin  the 14px space the Projects forms put above each label.
//   spacing    explicit top/bottom margins, for a screen with its own rhythm
//              (schedule: 12 above, 4 below). Overrides topMargin.
export function FieldLabel({ children, topMargin, spacing }: {
  children: string
  topMargin?: boolean
  spacing?: { top?: number; bottom?: number }
}) {
  const marginTop = spacing?.top ?? (topMargin ? 14 : undefined)
  return (
    <Text style={{
      ...FIELD_LABEL_TEXT, color: cv('var(--muted)', MUTED) as any,
      marginBottom: spacing?.bottom ?? 6,
      ...(marginTop !== undefined ? { marginTop } : null),
    }}>
      {children}
    </Text>
  )
}
