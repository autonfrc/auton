import { SANS } from './fonts'
import React, { useState } from 'react'
import { Platform, TextInput as RNTextInput, TextInputProps } from 'react-native'
import { theme } from './theme'
import { cv } from './cv'

const IS_WEB = Platform.OS === 'web'

const BORDER      = '#2C3540'
const SURFACE_ALT = '#262E37'
const FG          = '#E7ECF2'
const TEXT_LOW    = '#636C78'

// Standard text-entry treatment, used app-wide: colors.border at rest,
// colors.textHi (white) on focus, colors.surfaceAlt fill, colors.textHi text,
// colors.textLow placeholder, 8px radius, 12px padding. Drop-in for a raw
// RN TextInput — pass any extra style (minHeight, flex, textAlignVertical
// for multiline, etc.) via the style prop, it's applied after the base
// style so callers can extend without fighting it.
export const TextInput = React.forwardRef<React.ComponentRef<typeof RNTextInput>, TextInputProps>(function TextInput(
  { style, onFocus, onBlur, ...props }, ref,
) {
  const [focused, setFocused] = useState(false)
  return (
    <RNTextInput
      ref={ref}
      {...props}
      onFocus={(e) => { setFocused(true); onFocus?.(e) }}
      onBlur={(e) => { setFocused(false); onBlur?.(e) }}
      placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
      style={[
        {
          fontFamily: SANS,
          backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
          borderWidth: 1,
          // I1: --border-str at rest (the outline that identifies a field); white on focus.
          borderColor: focused ? cv('var(--fg)', FG) as any : cv('var(--border-str)', theme.colors.borderHighlight) as any,
          borderRadius: theme.radius.control,
          color: cv('var(--fg)', FG) as any,
          padding: 12,
          // I1: 44px tall (single-line fields).
          ...(props.multiline ? null : { minHeight: theme.layout.buttonHeight }),
          // 16px: iOS zooms into any field smaller than that on focus.
          fontSize: 16,
        },
        IS_WEB && ({ outline: 'none' } as any),
        style,
      ]}
    />
  )
})
