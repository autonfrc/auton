import { BUTTON_TEXT } from '../../lib/fonts'
import React, { useState } from 'react'
import { Platform, Pressable, Text, View } from 'react-native'
import { useSsrSafeWindowDimensions } from '../../lib/useHydrated'
import { theme } from '../../lib/theme'
import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { SegmentedControl } from './SegmentedControl'
import { Spinner } from './Spinner'
import { SwapIn } from './SwapIn'
import { cv } from '../../lib/cv'

// Settings v3 building blocks (polish v2, A15): one control per row, label on
// the left, control on the right, a hairline between rows, inside a Panel.
const IS_WEB = Platform.OS === 'web'
const SANS = IS_WEB ? "'Mona Sans', ui-sans-serif, system-ui, sans-serif" : theme.fonts.sans
const MONO = IS_WEB ? "'Monaspace Krypton', ui-monospace, monospace" : theme.fonts.mono

export function SettingsRow({ label, hint, children, first, testID, stack }: {
  label: string
  hint?: React.ReactNode
  children?: React.ReactNode
  first?: boolean
  testID?: string
  /** Put the control under the label (a wide field, a list) instead of to the right. */
  stack?: boolean
}) {
  // Phone (owner's rule, polish v2): a row with a description puts its control
  // BELOW the description, so every row in a section reads the same way
  // (before, a short row kept its button beside the text while longer rows
  // wrapped theirs below). Desktop: the control is right-aligned.
  const narrow = useSsrSafeWindowDimensions().width < 768
  const below = stack || (narrow && !!hint)
  return (
    <View testID={testID} style={{
      flexDirection: below ? 'column' : 'row', alignItems: below ? 'stretch' : 'center',
      gap: below ? 10 : 16, minHeight: 56, paddingHorizontal: 20, paddingVertical: 12,
      borderTopWidth: first ? 0 : 1, borderTopColor: cv('var(--border)', theme.colors.border) as any,
      flexWrap: below ? 'nowrap' : 'wrap',
    }}>
      {/* Stacked: size to the text (flex: 0 is a zero-height basis on web,
          which drew the control over the label). */}
      <View style={below ? { flexShrink: 0, gap: 2 } : { flex: 1, minWidth: 180, gap: 2 }}>
        <Text style={{ fontFamily: SANS, fontSize: 15, fontWeight: '500', color: cv('var(--fg)', theme.colors.textHi) as any }}>{label}</Text>
        {typeof hint === 'string'
          ? <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 18, color: cv('var(--muted)', theme.colors.textMid) as any }}>{hint}</Text>
          : hint}
      </View>
      {!!children && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap', flexShrink: 0, ...(stack ? { alignSelf: 'stretch' } : below ? { alignSelf: 'flex-start' } : null) }}>
          {children}
        </View>
      )}
    </View>
  )
}

// Bordered Krypton chip, 32px (the inline chip height), 6px hit slop to 44.
// danger: a destructive action; neutral at rest, red on hover, focus or press.
export function SettingsChip({ label, onPress, danger, disabled, busy, strong, testID, pulse }: {
  label: string; onPress: () => void; danger?: boolean; disabled?: boolean; busy?: boolean; strong?: boolean; testID?: string
  /** B8: true for a moment after the action succeeds (one neutral ring). */
  pulse?: boolean
}) {
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [pressing, setPressing] = useState(false)
  const red = cv('var(--danger)', theme.colors.danger)
  // Destructive (owner's rule, polish v2): neutral at rest; red text and
  // outline on hover, keyboard focus or press. The dialog's confirm is red.
  const hot = !!danger && !disabled && (hovered || focused || pressing)
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={disabled || busy}
      hitSlop={6}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onPressIn={() => setPressing(true)}
      onPressOut={() => setPressing(false)}
      accessibilityRole="button"
      {...({ dataSet: pulse ? { pulse: 'on' } : undefined } as object)}
      style={({ pressed }) => ({
        height: theme.layout.chipHeight, minWidth: 44, paddingHorizontal: 12,
        alignItems: 'center', justifyContent: 'center',
        borderWidth: 1, borderRadius: theme.radius.control,
        // A visible edge on any surface (owner, 2026-11-16).
        borderColor: (hot ? red : BUTTON_EDGE) as any,
        backgroundColor: BUTTON_FILL,
        // A just-confirmed chip ("✓ SAVED") is not dimmed even though there
        // is nothing left to save.
        opacity: disabled && !pulse ? 0.4 : pressed ? 0.75 : 1,
      })}
    >
      <SwapIn k={busy ? 'busy' : label}>
        {busy ? <Spinner size="small" /> : (
          <Text style={{
            ...BUTTON_TEXT,
            color: (hot ? red : cv('var(--fg)', theme.colors.textHi)) as any,
          }}>{label}</Text>
        )}
      </SwapIn>
    </Pressable>
  )
}

// A toggle as the S1 track: OFF | ON with a raised key.
export function OnOffTrack({ value, onChange, testID, disabled }: {
  value: boolean; onChange: (next: boolean) => void; testID?: string; disabled?: boolean
}) {
  return (
    <View style={{ opacity: disabled ? 0.5 : 1 }} pointerEvents={disabled ? 'none' : 'auto'}>
      <SegmentedControl
        size="sm"
        accessibilityLabel={testID}
        segments={[{ key: 'off', label: 'OFF', testID: testID ? `${testID}-off` : undefined }, { key: 'on', label: 'ON', testID: testID ? `${testID}-on` : undefined }]}
        active={value ? 'on' : 'off'}
        onChange={(k) => { if ((k === 'on') !== value) onChange(k === 'on') }}
      />
    </View>
  )
}
