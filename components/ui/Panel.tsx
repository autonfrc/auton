import React from 'react'
import { Platform, Pressable, StyleProp, Text, View, ViewStyle } from 'react-native'
import { theme } from '../../lib/theme'
import { cv } from '../../lib/cv'

const IS_WEB    = Platform.OS === 'web'
const MONO      = theme.fonts.mono
const SANS_MED  = theme.fonts.sansMedium


const MUTED  = '#8A9099'
const BORDER = '#2C3540'
const BG_40  = 'rgba(26,29,35,0.4)'

const nativePanelStyle: ViewStyle = {
  backgroundColor: '#21282F',
  borderWidth: 1,
  borderColor: cv('var(--border)', theme.colors.border) as any,
  borderRadius: theme.radius.panel,
  overflow: 'hidden',
  shadowColor: '#000',
  shadowOffset: { width: 0, height: 8 },
  shadowOpacity: 0.6,
  shadowRadius: 16,
  elevation: 8,
}

type PanelProps = {
  /** Rendered as-is (Krypton tracked, no forced caps) — pass Title Case: "Active Event", not "ACTIVE EVENT". */
  label?: string
  tag?: string
  right?: React.ReactNode
  children: React.ReactNode
  style?: ViewStyle
  bodyStyle?: ViewStyle
  noPadBody?: boolean
  /** Fill --panel-raised instead of --panel (Phase 1 design token pass, item
   *  7) — lifts this panel one step off the page background: page bg ->
   *  section panel -> content. The .panel CSS class sets background with
   *  !important (the elevation lock — see app/+html.tsx), so this can't be
   *  done by passing backgroundColor through `style`; it needs its own class
   *  on web (.panel-raised-bg, same pattern as .panel-inset) and its own
   *  native style object. Every other Panel prop/behavior is unaffected;
   *  omitting this keeps the original --panel background. */
  raised?: boolean
}

// The one panel title (owner, 2026-11-10): Krypton 13, weight 600, tracked
// 2.0, --muted, Title Case, in the panel's header band. Every hand-built
// panel header uses this constant, not its own copy.
export const PANEL_TITLE = {
  fontFamily: MONO,
  fontSize: 11,
  fontWeight: '500' as const,
  letterSpacing: 0.5,
  textTransform: 'uppercase' as const,
  color: cv('var(--fg)', theme.colors.textHi) as any,
}

export function Panel({ label, tag, right, children, style, bodyStyle, noPadBody, raised }: PanelProps) {
  const header = label ? (
    <View style={{
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 20,
      paddingVertical: 12,
      borderBottomWidth: 1,
      borderBottomColor: cv('var(--border)', BORDER) as any,
      backgroundColor: cv('var(--bg-40)', BG_40) as any,
    }}>
      <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Text style={PANEL_TITLE}>
          {label}
        </Text>
        {!!tag && (
          <Text style={{
            fontFamily: SANS_MED,
            fontSize: 11,
            fontWeight: '500',
            letterSpacing: 0.5,
            color: cv('var(--muted-50)', MUTED + '80') as any,
          }}>
            {tag}
          </Text>
        )}
      </View>
      {right != null && <View>{right}</View>}
    </View>
  ) : null

  const body = noPadBody
    ? <View style={bodyStyle}>{children}</View>
    : <View style={[{ padding: 20 }, bodyStyle]}>{children}</View>

  if (IS_WEB) {
    return React.createElement('div', {
      className: raised ? 'panel panel-raised-bg' : 'panel',
      style: { display: 'flex', flexDirection: 'column', overflow: 'hidden', ...(style as any) },
    }, header, body)
  }

  return (
    <View style={[nativePanelStyle, raised && { backgroundColor: '#1E2123' }, style]}>
      {header}
      {body}
    </View>
  )
}

// ── BarePanel ──────────────────────────────────────────────────────────────────
// The plain card most screens used before this shared component: the same
// `.panel` surface, with its children rendered directly and no header or
// padding wrapper. Each screen that had its own copy now imports this one
// (`BarePanel as Panel`), and the output is the same as that copy.
//
//   clip      web overflow:hidden (match-day, home)
//   padded    web-only default padding 20 and bottom margin 12, which a style
//             prop can still override (profile cards)
//   elevated  native only: the shadowed card (home)
//   onClick   makes the whole card pressable (home's meeting card)
//   onDragOver/onDragLeave/onDrop  web drag handlers (picklist)

const nativeBareStyle: ViewStyle = {
  backgroundColor: cv('var(--panel)', theme.colors.surface) as any,
  borderWidth: 1,
  borderColor: cv('var(--border)', theme.colors.border) as any,
  borderRadius: theme.radius.panel,
  overflow: 'hidden',
}

type BarePanelProps = {
  children: React.ReactNode
  style?: StyleProp<ViewStyle>
  clip?: boolean
  padded?: boolean
  elevated?: boolean
  onClick?: () => void
  onDragOver?: (e: any) => void
  onDragLeave?: (e: any) => void
  onDrop?: (e: any) => void
}

export function BarePanel({ children, style, clip, padded, elevated, onClick, onDragOver, onDragLeave, onDrop }: BarePanelProps) {
  if (!IS_WEB) {
    const base = elevated ? nativePanelStyle : nativeBareStyle
    if (onClick) {
      return <Pressable style={[base, style]} onPress={onClick}>{children}</Pressable>
    }
    return <View style={[base, style]}>{children}</View>
  }
  // A FlatList clones a ListHeader/Footer/Empty component with an array `style`
  // ([undefined, extra]); spreading that array into a DOM style object writes
  // numeric keys and React DOM throws, so it is flattened first.
  const flatStyle = Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean)) : style
  return React.createElement('div', {
    className: 'panel',
    style: {
      display: 'flex',
      flexDirection: 'column',
      ...(clip ? { overflow: 'hidden' } : null),
      ...(padded ? { padding: 20, marginBottom: 12 } : null),
      ...(onClick ? { cursor: 'pointer' } : null),
      ...(flatStyle as any),
    },
    onClick,
    onDragOver,
    onDragLeave,
    onDrop,
  }, children)
}

// Named variants for the call-site aliases, so a screen reads as one choice.
export function ClippedBarePanel(props: Omit<BarePanelProps, 'clip'>) {
  return <BarePanel {...props} clip />
}
export function PaddedBarePanel(props: Omit<BarePanelProps, 'padded'>) {
  return <BarePanel {...props} padded />
}
export function ElevatedClippedPanel(props: Omit<BarePanelProps, 'clip' | 'elevated'>) {
  return <BarePanel {...props} clip elevated />
}
