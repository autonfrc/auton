import React from 'react'
import { Pressable, Text, View } from 'react-native'
import { MONO_LABEL, SANS } from '../../lib/fonts'
import { cv } from '../../lib/cv'
import { theme } from '../../lib/theme'

/** One checkbox and its sentence, on the sign-up and sign-in forms. */
export function CheckRow({ checked, onToggle, children, testID }: {
  checked: boolean; onToggle: () => void; children: React.ReactNode; testID?: string
}) {
  return (
    <View style={checkStyles.row}>
      <Pressable
        testID={testID}
        onPress={onToggle}
        style={[checkStyles.box, checked && checkStyles.boxChecked]}
        accessibilityRole="checkbox"
        accessibilityState={{ checked }}
      >
        {checked ? <Text style={checkStyles.mark}>✓</Text> : null}
      </Pressable>
      <Text style={checkStyles.text}>{children}</Text>
    </View>
  )
}

export const checkStyles = {
  row: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.space.s12 },
  box: {
    width: 20, height: 20, borderWidth: 1, borderColor: cv('var(--border)', theme.colors.border) as any,
    borderRadius: theme.radius.tag, alignItems: 'center' as const, justifyContent: 'center' as const,
    backgroundColor: cv('var(--panel-raised)', theme.colors.surfaceAlt) as any,
  },
  boxChecked: { borderColor: cv('var(--border-str)', theme.colors.borderHighlight) as any },
  mark: { fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, color: cv('var(--fg)', theme.colors.textHi) as any },
  text: { flex: 1, fontFamily: SANS, fontSize: 12, color: cv('var(--muted)', theme.colors.textMid) as any, flexWrap: 'wrap' as const },
  link: { color: cv('var(--fg)', theme.colors.textHi) as any, textDecorationLine: 'underline' as const },
}
