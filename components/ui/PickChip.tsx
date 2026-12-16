// A selectable chip for a short list of choices whose labels are user-typed
// and may be long (sign-in locations, migration 204): capitals, wraps inside
// the available width instead of running off the screen, and the selected
// one shows by its fill (owner's caps and button rules).
import { useState } from 'react'
import { Platform, Pressable, Text } from 'react-native'
import { BUTTON_EDGE, BUTTON_FILL, BUTTON_FILL_ACTIVE } from '../../lib/buttonStyles'
import { MONO_LABEL } from '../../lib/fonts'
import { theme } from '../../lib/theme'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'
const FG = theme.colors.textHi
const MUTED = theme.colors.textMid
const BORDER_STR = theme.colors.borderHighlight

export function PickChip({ label, active, onPress, testID }: { label: string; active: boolean; onPress: () => void; testID?: string }) {
  const [hovered, setHovered] = useState(false)
  return (
    <Pressable
      onPress={onPress}
      hitSlop={6}
      testID={testID}
      accessibilityRole="radio"
      accessibilityState={{ checked: active }}
      style={({ pressed }) => ({
        paddingVertical: 6, paddingHorizontal: 10,
        borderWidth: 1, borderRadius: theme.radius.control, flexShrink: 1, maxWidth: '100%',
        borderColor: (active || hovered
          ? cv('var(--border-str)', BORDER_STR)
          : BUTTON_EDGE) as any,
        backgroundColor: ((active || hovered) ? BUTTON_FILL_ACTIVE : BUTTON_FILL) as any,
        opacity: pressed ? 0.75 : 1,
      })}
      {...(IS_WEB ? { onMouseEnter: () => setHovered(true), onMouseLeave: () => setHovered(false) } : null)}
    >
      <Text style={{
        fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500',
        letterSpacing: 0.5,
        color: (active ? cv('var(--fg)', FG) : cv('var(--muted)', MUTED)) as any,
      }}>
        {label.toUpperCase()}
      </Text>
    </Pressable>
  )
}
