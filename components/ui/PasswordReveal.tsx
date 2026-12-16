import React, { useState } from 'react'
import { Platform, Pressable, View, StyleProp, ViewStyle } from 'react-native'
import { EyeIcon, EyeOffIcon } from './Icons'
import { theme } from '../../lib/theme'

const IS_WEB = Platform.OS === 'web'

/** Right padding a password input needs so its text never runs under the toggle. */
export const REVEAL_PAD = 48

/**
 * Show / hide for a password field (owner, 2026-11-16): hidden by default, a
 * 44px tap target at the right edge of the field, labelled for screen readers.
 * The field is rendered by the caller (so each screen keeps its own input
 * styles); it receives `hidden` for secureTextEntry and must add REVEAL_PAD
 * to its right padding.
 */
export function PasswordReveal({ children, style }: {
  children: (hidden: boolean) => React.ReactElement
  style?: StyleProp<ViewStyle>
}) {
  const [shown, setShown] = useState(false)
  const color = (IS_WEB ? 'var(--muted)' : theme.colors.textMid) as string
  return (
    <View style={[{ position: 'relative', alignSelf: 'stretch' }, style]}>
      {children(!shown)}
      <Pressable
        onPress={() => setShown((s) => !s)}
        accessibilityRole="button"
        accessibilityLabel={shown ? 'Hide password' : 'Show password'}
        accessibilityState={{ checked: shown }}
        testID="password-reveal"
        style={({ pressed }) => ({
          position: 'absolute', right: 0, top: 0, bottom: 0, width: 44, minHeight: 44,
          alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1,
        })}
      >
        {shown ? <EyeOffIcon size={18} color={color} /> : <EyeIcon size={18} color={color} />}
      </Pressable>
    </View>
  )
}
