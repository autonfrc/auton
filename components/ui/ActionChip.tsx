import { useState } from 'react'
import { Platform, Pressable, Text } from 'react-native'
import { MONO_LABEL, BUTTON_TEXT } from '../../lib/fonts'
import { theme } from '../../lib/theme'
import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'


const MUTED      = theme.colors.textMid
const BORDER     = theme.colors.border
const BORDER_STR = theme.colors.borderHighlight
const DANGER     = theme.colors.danger

// The grey action tier (Projects recolor plan): border-str border with a subtle
// fill at rest. Exported because the page's own add-link button uses the same
// role outside ActionChip.
export const GREY_ACTION_ROLE = {
  container: {
    backgroundColor: 'rgba(255,255,255,0.05)' as const,
    borderWidth: 1,
    borderColor: cv('var(--border-str)', BORDER_STR) as any,
    // B1: the standard chip height.
    height: theme.layout.chipHeight,
    justifyContent: 'center' as const, alignItems: 'center' as const,
    paddingHorizontal: 14,
    // C14: the machined 3px radius of every other control (was 6).
    borderRadius: theme.radius.control,
  },
  text: {
    color: cv('var(--muted)', MUTED) as any,
    fontFamily: MONO_LABEL,
    fontSize: 11,
    fontWeight: '500' as const,
    letterSpacing: 0.5,
  },
}

type Variant = 'primary' | 'secondary' | 'ghost' | 'compact' | 'plain'

// One action chip. Variants:
//   primary    C10 (polish v2): the screen's one main action. The grey tier
//              with full-strength --fg text: emphasis by contrast, never a
//              coloured fill (blue Primary stays on Projects' modals only).
//   ghost      the grey action tier (the Projects default for "+ ADD X")
//   secondary  same as ghost since Group 4 (C11): a blue outline on an ordinary
//              action (ADD ITEM, MOVE UP, EDIT ENTRY) read as a live signal.
//   compact    bordered mono chip, 4/10 padding. `danger` reddens it on hover only.
//   plain      bordered mono chip, 6/12 padding, bolder tracking, no hover fill.
export function ActionChip({ label, onPress, disabled, variant = 'secondary', danger }: {
  label: string
  onPress?: () => void
  disabled?: boolean
  variant?: Variant
  /** compact only: the chip reddens on hover. Never red at rest. */
  danger?: boolean
}) {
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [pressing, setPressing] = useState(false)

  if (variant === 'compact') {
    // Destructive (owner's rule, polish v2): neutral at rest, red text and
    // outline on hover, keyboard focus or press.
    const lit = !!danger && !disabled && (hovered || focused || pressing)
    return (
      <Pressable
        onPress={onPress}
        disabled={disabled}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onPressIn={() => setPressing(true)}
        onPressOut={() => setPressing(false)}
        style={({ pressed }) => ({
          height: theme.layout.chipHeight, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 10,
          borderWidth: 1, borderRadius: theme.radius.control,
          borderColor: (lit ? cv('var(--danger)', DANGER) : BUTTON_EDGE) as any,
          backgroundColor: BUTTON_FILL,
          opacity: disabled ? 0.4 : pressed ? 0.7 : 1,
        })}
      >
        <Text style={{
          ...BUTTON_TEXT,
          color: (lit ? cv('var(--danger)', DANGER) : cv('var(--muted)', MUTED)) as any,
        }}>
          {label}
        </Text>
      </Pressable>
    )
  }

  if (variant === 'plain') {
    return (
      <Pressable
        onPress={onPress}
        disabled={disabled}
        style={({ pressed }) => ({
          height: theme.layout.chipHeight, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 12,
          borderWidth: 1, borderRadius: theme.radius.control,
          borderColor: BUTTON_EDGE, backgroundColor: BUTTON_FILL,
          opacity: disabled ? 0.4 : pressed ? 0.7 : 1,
        })}
      >
        <Text style={{
          ...BUTTON_TEXT,
          color: cv('var(--muted)', MUTED) as any,
        }}>
          {label}
        </Text>
      </Pressable>
    )
  }

  const role = GREY_ACTION_ROLE
  // An overlay increment, not a flat named token: a flat --panel-raised hover
  // fill once matched the ambient background of a raised Panel it was used
  // inside, so hover here is always relative to whatever is already showing.
  const hoverFill = 'rgba(255,255,255,0.08)'
  return (
    <Pressable
      onPress={disabled ? undefined : onPress}
      disabled={disabled}
      style={({ pressed }) => ({
        ...role.container,
        // Keep the role's own resting fill rather than forcing 'transparent'.
        backgroundColor: (hovered && !disabled ? hoverFill : role.container.backgroundColor) as any,
        opacity: disabled ? 0.4 : pressed ? 0.75 : 1,
      })}
      {...(IS_WEB && !disabled
        ? { onMouseEnter: () => setHovered(true), onMouseLeave: () => setHovered(false) }
        : null)}
    >
      <Text style={{
        ...role.text,
        color: (disabled ? cv('var(--muted)', MUTED) : variant === 'primary' ? cv('var(--fg)', theme.colors.textHi) : role.text.color) as any,
      }}>
        {label}
      </Text>
    </Pressable>
  )
}

// Presets for the call sites that used to define their own chip. Each one keeps
// the look its screen already had.
export function ActionChipCompact(props: Omit<Parameters<typeof ActionChip>[0], 'variant'>) {
  return <ActionChip {...props} variant="compact" />
}
export function ActionChipPlain(props: Omit<Parameters<typeof ActionChip>[0], 'variant'>) {
  return <ActionChip {...props} variant="plain" />
}
