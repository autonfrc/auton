import { useState } from 'react'
import { Platform, Pressable, StyleProp, Text, ViewStyle } from 'react-native'
import { MONO_LABEL, BUTTON_TEXT } from '../../lib/fonts'
import { theme } from '../../lib/theme'
import { BUTTON_EDGE, BUTTON_FILL, BUTTON_FILL_ACTIVE } from '../../lib/buttonStyles'
import { Spinner } from './Spinner'
import { SwapIn } from './SwapIn'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'


const MUTED      = theme.colors.textMid
const FG         = theme.colors.textHi
const BORDER     = theme.colors.border
const BORDER_STR = theme.colors.borderHighlight
const DANGER     = theme.colors.danger
const LIVE       = theme.colors.info
const LIVE_40    = theme.colors.info + '66'

type Variant = 'default' | 'danger' | 'hoverDanger' | 'confirmDanger' | 'live'

type BaseProps = {
  label: string
  onPress?: () => void
  disabled?: boolean
  /** default: neutral. danger / hoverDanger (same thing): a destructive action, neutral at
   *  rest and red on hover, keyboard focus or press. confirmDanger: the final confirm
   *  inside a confirmation dialog, red-outlined at rest. live: the live-status outline. */
  variant?: Variant
  /** default variant only: the selected chip (stronger border, full-strength text). */
  active?: boolean
  /** Roomier padding and bolder tracking than the compact default. */
  roomy?: boolean
  /** Forces a 44px touch target and centres the label vertically. */
  touchTarget?: boolean
  style?: StyleProp<ViewStyle>
  testID?: string
  /** A7: the action is running; the label gives way to a spinner. */
  busy?: boolean
  /** B8: true for a moment after the action succeeds (one neutral ring). */
  pulse?: boolean
}

// One mono chip implementation. The named exports below are the presets the
// screens used to copy by hand; each one fixes the density and touch target
// its screen was already using, so the output does not change.
function MonoChipBase({
  label, onPress, disabled, variant = 'default', active, roomy, touchTarget, style, testID, busy, pulse,
}: BaseProps) {
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [pressing, setPressing] = useState(false)
  // Destructive buttons (owner's rule, polish v2; replaces red-at-rest): a
  // destructive action looks like any neutral chip at rest and turns red on
  // hover, keyboard focus or press. Only a dialog's final confirm is red at rest.
  const destructive = variant === 'danger' || variant === 'hoverDanger'
  const red = variant === 'confirmDanger' || (destructive && !disabled && (hovered || focused || pressing))
  const live = variant === 'live'

  const borderColor = red
    ? cv('var(--danger)', DANGER)
    : live
      ? cv('var(--live-40)', LIVE_40)
      : BUTTON_EDGE
  const textColor = red
    ? cv('var(--danger)', DANGER)
    : live
      ? cv('var(--live)', LIVE)
      : active
        ? cv('var(--fg)', FG)
        : cv('var(--muted)', MUTED)

  const hoverProps = destructive
    ? {
        onHoverIn: () => setHovered(true), onHoverOut: () => setHovered(false),
        onFocus: () => setFocused(true), onBlur: () => setFocused(false),
        onPressIn: () => setPressing(true), onPressOut: () => setPressing(false),
      }
    : {}

  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={disabled || busy}
      {...({ dataSet: pulse ? { pulse: 'on' } : undefined } as object)}
      {...hoverProps}
      hitSlop={touchTarget ? undefined : 6}
      style={({ pressed }) => [{
        // B1: fixed heights, so chips in a row line up (32, or 44 for touch targets).
        height: touchTarget ? theme.layout.buttonHeight : theme.layout.chipHeight,
        justifyContent: 'center' as const, alignItems: 'center' as const,
        paddingHorizontal: roomy ? 12 : 10,
        borderWidth: 1, borderRadius: theme.radius.control,
        borderColor: borderColor as any,
        // A visible edge on any surface (owner, 2026-11-16); selected: the neutral selected fill.
        backgroundColor: active ? BUTTON_FILL_ACTIVE : BUTTON_FILL,
        opacity: disabled ? 0.4 : pressed ? 0.7 : 1,
      }, style]}
    >
      <SwapIn k={busy ? 'busy' : label}>
        {busy ? <Spinner size="small" /> : (
          <Text numberOfLines={1} style={{
            ...BUTTON_TEXT,
            color: textColor as any,
          }}>
            {label}
          </Text>
        )}
      </SwapIn>
    </Pressable>
  )
}

// Compact default chip (build-log index): selectable with `active`.
export function MonoChip(props: Omit<BaseProps, 'roomy' | 'touchTarget'>) {
  return <MonoChipBase {...props} />
}

// Compact chip with a 44px touch target (parents, roster).
export function MonoChipHoverDanger(props: Omit<BaseProps, 'roomy' | 'touchTarget' | 'variant'> & { variant?: 'default' | 'danger' | 'confirmDanger' | 'live' }) {
  const { variant, ...rest } = props
  return <MonoChipBase {...rest} variant={variant === 'danger' ? 'hoverDanger' : variant} touchTarget />
}

// Roomy chip (meeting, team lookup): `live` is the status outline.
export function MonoChipRoomy(props: Omit<BaseProps, 'roomy'>) {
  return <MonoChipBase {...props} roomy />
}
