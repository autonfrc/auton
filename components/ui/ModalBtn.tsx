import { Platform, Pressable, Text } from 'react-native'
import { useState } from 'react'
import { MONO_LABEL } from '../../lib/fonts'
import { theme } from '../../lib/theme'
import { buttonStyles, BUTTON_FILL } from '../../lib/buttonStyles'
import { Spinner } from './Spinner'
import { SwapIn } from './SwapIn'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'


// The modal button pair: ghost (secondary), primary, and destructive. The
// destructive one is neutral at rest and reddens on hover only. neutral is the
// app's standard confirm treatment (--border-str border, --fg text, never blue),
// for a confirm that is not one of primary's sanctioned call sites.
export function ModalBtn({ label, onPress, variant = 'primary', disabled, loading: isLoading, pulse }: {
  label: string
  onPress: () => void
  variant?: 'primary' | 'secondary' | 'destructive' | 'neutral'
  disabled?: boolean
  loading?: boolean
  /** B8: true for a moment after the action succeeds (one neutral ring). */
  pulse?: boolean
}) {
  const [hovered, setHovered] = useState(false)
  const isDestructive = variant === 'destructive'
  const isPrimary = variant === 'primary'
  const inert = disabled || isLoading

  if (isDestructive) {
    // The final confirm inside a confirmation dialog (owner's rule, polish
    // v2): red text and a full red outline at rest, never filled; Cancel
    // beside it stays neutral. Outside dialogs, destructive buttons are
    // neutral at rest (MonoChip / SettingsChip / ActionChip "danger").
    const textColor = cv('var(--danger)', theme.colors.danger)
    return (
      <Pressable
        onPress={inert ? undefined : onPress}
        disabled={inert}
        style={({ pressed }) => ({
          // Sized to its one-line label, sharing the row; a row that cannot fit
          // its buttons wraps them full-width (ModalFooter / dialog rows wrap).
          flexGrow: 1, flexShrink: 0, flexBasis: 'auto', paddingHorizontal: 16, paddingVertical: 12, alignItems: 'center', justifyContent: 'center', minHeight: 44,
          borderWidth: 1, borderRadius: theme.radius.control,
          borderColor: cv('var(--danger)', theme.colors.danger) as any,
          backgroundColor: BUTTON_FILL,
          opacity: disabled ? 0.4 : pressed ? 0.8 : 1,
        })}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
        {...({ dataSet: pulse ? { pulse: 'on' } : undefined } as object)}
      >
        <SwapIn k={isLoading ? 'busy' : label}>
          {isLoading ? (
            <Spinner size="small" />
          ) : (
            <Text numberOfLines={1} style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: textColor as any, textAlign: 'center' }}>
              {label}
            </Text>
          )}
        </SwapIn>
      </Pressable>
    )
  }

  const role = isPrimary ? buttonStyles.primary : buttonStyles.ghost
  return (
    <Pressable
      onPress={inert ? undefined : onPress}
      disabled={inert}
      style={({ pressed }) => ({
        flexGrow: 1, flexShrink: 0, flexBasis: 'auto', alignItems: 'center', justifyContent: 'center', minHeight: 44,
        ...role.container,
        opacity: disabled ? 0.4 : pressed ? 0.8 : 1,
      })}
      {...({ dataSet: pulse ? { pulse: 'on' } : undefined } as object)}
    >
      <SwapIn k={isLoading ? 'busy' : label}>
        {isLoading ? (
          <Spinner size="small" />
        ) : (
          <Text numberOfLines={1} style={[role.text as any, { textAlign: 'center' }, variant === 'neutral' && { color: cv('var(--fg)', theme.colors.textHi) as any }]}>{label}</Text>
        )}
      </SwapIn>
    </Pressable>
  )
}
