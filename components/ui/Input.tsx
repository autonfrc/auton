import React, { useMemo, useState } from 'react'
import { View, Text, TextInput, StyleSheet, TextInputProps, ViewStyle, StyleProp, TextStyle, Platform } from 'react-native'
import { useThemeColors } from '../../lib/ThemeContext'
import { theme } from '../../lib/theme'

const IS_WEB = Platform.OS === 'web'

interface InputProps extends Omit<TextInputProps, 'style'> {
  label?: string
  error?: string
  containerStyle?: ViewStyle
  style?: StyleProp<TextStyle>
}

export function Input({ label, error, containerStyle, style, ...props }: InputProps) {
  const colors = useThemeColors()
  const [focused, setFocused] = useState(false)

  const dynamicStyles = useMemo(() => ({
    label: { color: focused ? colors.textHi : colors.textMid },
    input: {
      backgroundColor: colors.inputBg,
      borderTopColor: colors.chromeLine,
      borderLeftColor: colors.borderHighlight,
      borderRightColor: colors.border,
      borderBottomColor: colors.borderHighlight,
      color: colors.textHi,
    },
    focused:   { borderBottomColor: colors.textHi },
    errored:   { borderBottomColor: colors.danger },
    errorText: { color: colors.danger },
  }), [colors, focused])

  return (
    <View style={containerStyle}>
      {label ? (
        <Text style={[styles.label, dynamicStyles.label]}>{label}</Text>
      ) : null}
      <TextInput
        style={[
          styles.input,
          dynamicStyles.input,
          IS_WEB && ({ outline: 'none' } as any),
          focused && dynamicStyles.focused,
          !!error && dynamicStyles.errored,
          style,
        ]}
        placeholderTextColor={colors.textMid}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        {...props}
      />
      {error ? <Text style={[styles.errorText, dynamicStyles.errorText]}>{error}</Text> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  label: {
    fontFamily: theme.fonts.sansMedium,
    fontSize: 11,
    fontWeight: '500',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
    marginBottom: 6,
  },
  input: {
    borderWidth: 1,
    borderBottomWidth: 2,
    borderTopLeftRadius: theme.radius.control,
    borderTopRightRadius: theme.radius.control,
    height: 44, // I1: the standard field height
    paddingHorizontal: theme.space.s12,
    paddingTop: theme.space.s4,
    ...theme.type.body,
  },
  errorText: {
    ...theme.type.caption,
    marginTop: theme.space.s4,
  },
})
