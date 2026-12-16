import { useState } from 'react'
import { Platform, Pressable, Text } from 'react-native'
import { MONO_LABEL } from '../../lib/fonts'
import { theme } from '../../lib/theme'
import { BUTTON_EDGE, BUTTON_FILL, BUTTON_FILL_ACTIVE } from '../../lib/buttonStyles'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'


const MUTED      = theme.colors.textMid
const FG         = theme.colors.textHi
const BORDER     = theme.colors.border
const BORDER_STR = theme.colors.borderHighlight
const SURFACE_ALT = theme.colors.surfaceAlt

type Options = {
  padX: number
  padY: number
  /** Idle, enabled chips use full-strength text (pit data) rather than muted. */
  idleTextHi?: boolean
  disabledOpacity: number
  /** Hover styling also applies to a disabled chip (the RSVP chip does this). */
  hoverWhenDisabled?: boolean
  /** Clicks do not bubble to a parent row (the RSVP chip sits in a row). */
  stopPropagation?: boolean
  hitSlop?: number
  flexShrink0?: boolean
}

type ChipProps = {
  label: string
  active?: boolean
  onPress?: () => void
  disabled?: boolean
  /** Selected-state tint (strategy page). Falls back to the border-str outline. */
  color?: string
}

// One filter chip implementation. The presets below are the four copies that
// lived in pit-data, pit-scout, the RSVP chips and the strategy page, each with
// its own padding and quirks, so every screen keeps its exact output.
function ChipBase(props: ChipProps & Options) {
  const { label, active, onPress, disabled, color, padX, padY, idleTextHi, disabledOpacity, hoverWhenDisabled, stopPropagation, hitSlop, flexShrink0 } = props
  const [hovered, setHovered] = useState(false)
  const hoverOn = hovered && (!disabled || !!hoverWhenDisabled)
  const tint = color ?? cv('var(--fg)', FG)
  const idleText = idleTextHi ? (active || !disabled) : !!active
  const handlePress = stopPropagation
    ? (e: any) => { e.stopPropagation?.(); if (!disabled) onPress?.() }
    : (disabled ? undefined : onPress)
  const attachHover = IS_WEB && (!disabled || !!hoverWhenDisabled)

  return (
    <Pressable
      onPress={handlePress as any}
      disabled={disabled}
      hitSlop={hitSlop ?? 6}
      style={({ pressed }) => ({
        // B1: at least the standard chip height, so chips in a row line up.
        minHeight: theme.layout.chipHeight, justifyContent: 'center' as const,
        paddingVertical: padY, paddingHorizontal: padX,
        borderWidth: 1, borderRadius: theme.radius.control,
        ...(flexShrink0 ? { flexShrink: 0 } : null),
        // A visible edge on any surface (owner, 2026-11-16); selected: the neutral selected fill.
        borderColor: (active ? (color ?? BUTTON_EDGE) : BUTTON_EDGE) as any,
        backgroundColor: (active ? BUTTON_FILL_ACTIVE : BUTTON_FILL) as any,
        opacity: disabled ? disabledOpacity : pressed ? 0.75 : 1,
      })}
      {...(attachHover ? { onMouseEnter: () => setHovered(true), onMouseLeave: () => setHovered(false) } : null)}
    >
      <Text style={{
        fontFamily: MONO_LABEL, fontSize: 11, fontWeight: active ? '600' : '500',
        letterSpacing: 0.5,
        color: (active ? tint : (idleText ? cv('var(--fg)', FG) : cv('var(--muted)', MUTED))) as any,
      }}>
        {label}
      </Text>
    </Pressable>
  )
}

// pit-scout and the strategy page: 6/11 padding, muted idle text, 40% dim when disabled.
export function ChipStandard(props: ChipProps) {
  return <ChipBase {...props} padX={11} padY={6} disabledOpacity={0.4} />
}

// pit-data: 5/10 padding, full-strength idle text, and the disabled chip is not tappable.
export function ChipPitData(props: ChipProps) {
  return <ChipBase {...props} padX={10} padY={5} idleTextHi disabledOpacity={0.4} />
}

// RSVP chips: a compact 4/8 chip inside a tappable row. Its clicks stop at the chip,
// it does not shrink in a row, it keeps a 6px hit slop, and it dims to 50% when disabled.
export function ChipRsvp(props: ChipProps) {
  return <ChipBase {...props} padX={8} padY={4} disabledOpacity={0.5} hoverWhenDisabled stopPropagation hitSlop={6} flexShrink0 />
}
