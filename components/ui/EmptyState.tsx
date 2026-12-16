import { MONO_LABEL, SANS, BUTTON_TEXT } from '../../lib/fonts'
import React from 'react'
import { View, Text, Pressable, StyleSheet } from 'react-native'
import { Platform } from 'react-native'
import { theme } from '../../lib/theme'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'

interface EmptyStateProps {
  icon?: string
  title: string
  caption?: string
  action?: { label: string; onPress: () => void }
}

export function EmptyState({ icon, title, caption, action }: EmptyStateProps) {
  return (
    <View style={styles.container}>
      {icon ? <Text style={styles.icon}>{icon}</Text> : null}
      <Text style={styles.title}>{title}</Text>
      {caption ? <Text style={styles.caption}>{caption}</Text> : null}
      {action ? (
        <Pressable
          onPress={action.onPress}
          style={({ pressed }) => [styles.actionChip, pressed && { opacity: 0.7 }]}
        >
          <Text style={styles.actionChipLabel}>{action.label}</Text>
        </Pressable>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: theme.space.s32,
  },
  icon: { fontSize: 40, marginBottom: theme.space.s16 },
  title: {
    ...theme.type.title,
    color: theme.colors.textHi,
    textAlign: 'center',
    marginBottom: theme.space.s8,
  },
  caption: {
    ...theme.type.caption,
    color: theme.colors.textMid,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: theme.space.s24,
  },
  actionChip: {
    minWidth: 200,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    paddingHorizontal: theme.space.s16,
    borderWidth: 1, borderRadius: theme.radius.control,
    borderColor: theme.colors.borderHighlight,
  },
  actionChipLabel: {
    ...BUTTON_TEXT,
    color: theme.colors.textHi,
  },
})

// The one compact style for "nothing here" and "Loading…" inside a list body:
// a short sentence, so Mona Sans 13 (type roles), left-aligned, muted-50. Used
// by every list instead of local copies.
export function EmptyRow({ text }: { text: string }) {
  return (
    <Text style={{
      fontFamily: SANS, fontSize: 13,
      color: cv('var(--muted-50)', theme.colors.textMid + '80') as any,
    }}>
      {text}
    </Text>
  )
}

// A9: the one empty state for a panel or list with nothing in it. A short
// Krypton caps label says what is missing; a plain sentence (body font, --muted,
// AA on every panel) says what happens next or which button adds one. Sizes to
// its content: never stretches its card. EMPTY_LABEL / EMPTY_TEXT are the same
// two styles for screens that lay their empty state out themselves.
export const EMPTY_LABEL = {
  fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, letterSpacing: 0.5,
  color: cv('var(--muted)', theme.colors.textMid) as any,
}
export const EMPTY_TEXT = {
  fontFamily: SANS, fontSize: 13, lineHeight: 20, maxWidth: 560,
  color: cv('var(--muted)', theme.colors.textMid) as any,
  ...(IS_WEB ? ({ textWrap: 'pretty' } as any) : null),
}

export function EmptyNote({ label, text, center = false }: { label: string; text?: string; center?: boolean }) {
  const align = center ? 'center' as const : 'left' as const
  return (
    <View style={{ gap: 6, alignItems: center ? 'center' : 'flex-start' }}>
      <Text style={[EMPTY_LABEL, { textAlign: align }]}>{label}</Text>
      {text ? <Text style={[EMPTY_TEXT, { textAlign: align }]}>{text}</Text> : null}
    </View>
  )
}
