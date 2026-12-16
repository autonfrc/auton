import React from 'react'
import { View, ViewStyle, StyleSheet, StyleProp } from 'react-native'
import { useThemeColors } from '../../lib/ThemeContext'
import { theme } from '../../lib/theme'
import { elevation } from '../../lib/elevation'
import type { ColorPalette } from '../../lib/theme'

type CardVariant = 'default' | 'raised' | 'inset' | 'panel'

interface CardProps {
  children: React.ReactNode
  style?: StyleProp<ViewStyle>
  variant?: CardVariant
  accentColor?: string
}

export function Card({ children, style, variant = 'default', accentColor }: CardProps) {
  const colors = useThemeColors()
  const variantStyle = makeVariantStyle(variant, colors)

  return (
    <View
      style={[
        styles.base,
        variantStyle,
        accentColor ? { borderLeftWidth: 3, borderLeftColor: accentColor } : undefined,
        style,
      ]}
    >
      {children}
    </View>
  )
}

function makeVariantStyle(variant: CardVariant, colors: ColorPalette): ViewStyle {
  // Bevel system: bright top hairline (lit face) + dark bottom edge (shadow face) + shadow
  const bevel: ViewStyle = {
    borderTopColor:    colors.borderHighlight,  // #8A929B — bright silver lit top edge
    borderBottomColor: colors.panelLine,         // #2E3338 — darker shadow bottom edge
  }

  switch (variant) {
    case 'raised':
      return {
        backgroundColor: colors.surfaceAlt,
        borderWidth: 1,
        borderColor: colors.border,
        ...bevel,
        ...elevation(2),
      }
    case 'inset':
      // Recessed/sunken — no elevation, no bevel (it reads as a well, not a raised face)
      return {
        backgroundColor: colors.inputBg,
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: theme.radius.control,
      }
    case 'panel':
      return {
        backgroundColor: colors.surfaceAlt,
        borderWidth: 1,
        borderColor: colors.border,
        ...bevel,
        ...elevation(2),
      }
    default:
      return {
        backgroundColor: colors.surface,
        borderWidth: 1,
        borderColor: colors.border,
        ...bevel,
        ...elevation(1),
      }
  }
}

const styles = StyleSheet.create({
  base: {
    borderRadius: theme.radius.panel,
    padding: theme.space.s16,
  },
})
