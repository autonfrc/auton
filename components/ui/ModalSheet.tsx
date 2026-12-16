import { BUTTON_FILL } from '../../lib/buttonStyles'
import { Platform, Pressable, ScrollView, StyleProp, Text, TextStyle, View, ViewStyle } from 'react-native'
import { SANS, MONO_LABEL } from '../../lib/fonts'
import { theme } from '../../lib/theme'
import { MODAL_OVERLAY, MODAL_SHEET, SHEET_MAX_HEIGHT } from './Modal'
import { MotionModal } from './MotionModal'
import { FieldLabel } from './FieldLabel'
import React from 'react'

// The one modal. Every dialog in the app is this sheet: a 0.6 scrim, a 360px
// centred sheet with 24px padding and a radius-3 corner. Never a bottom sheet.
//
//   title    16px semibold, the first line of every dialog
//   children the body: ModalBody for paragraphs, the form fields for forms.
//            Each direct child is one block; blocks are 16px apart. Wrap a
//            label and its field in one View (gap 6) so they stay together.
//   error    a failed action, shown above the footer
//   footer   the buttons, a row of equal-width ModalBtns
//
// busy: while an action is in flight the scrim and Escape do not dismiss it.
// Height (live feedback 2026-11-10): the sheet is never taller than the
// viewport minus the safe areas and the scrim's margin. The title (with the
// optional Close button) and the footer stay pinned; the body scrolls between
// them. Put a dialog's buttons in `footer`, never at the end of the body.
// Motion (Group 3): fades in over 200ms with the sheet settling from 0.97,
// leaves in 160ms (MotionModal).
//
// Phones (owner, 2026-12-03, iPhone Safari and the Home Screen app): the web
// sheet is built from plain elements so nothing competes with a one-finger
// scroll. The scrim is a sibling BEHIND the sheet (touch-action:none, so a
// drag on it never moves anything), not a Pressable wrapped around it; the
// sheet is a column capped at the visible height inside the safe areas; the
// title and the footer are pinned; the body is the dialog's ONE scroller
// (DialogScroll: overflow-y:auto, overscroll-behavior:contain, no
// -webkit-overflow-scrolling, which left WebKit scrollers dead until a tap).
// The page behind is held by lib/windowScroll.ts (body fixed while any
// aria-modal is open). Never put a ScrollView or a max-height box inside a
// dialog body: one scroller per dialog.
const IS_WEB = Platform.OS === 'web'

/** The one scrolling region of a dialog or side panel. Web: a plain vertical
 *  scroller that keeps its overscroll to itself; native: a ScrollView. */
// iPhone (owner, 2026-12-03): with the keyboard open the visible area is
// smaller than the page's layout viewport, so the dialog layer follows the
// visual viewport and its title and buttons stay on screen while typing.
function useVisualViewport(on: boolean): { top: number; height: number } | null {
  const [vv, setVv] = React.useState<{ top: number; height: number } | null>(null)
  React.useLayoutEffect(() => {
    if (!on || typeof window === 'undefined' || !window.visualViewport) return
    const v = window.visualViewport
    const read = () => setVv({ top: v.offsetTop, height: v.height })
    read()
    v.addEventListener('resize', read)
    v.addEventListener('scroll', read)
    return () => { v.removeEventListener('resize', read); v.removeEventListener('scroll', read) }
  }, [on])
  return vv
}

export function DialogScroll({ children, gap = 16, style, testID }: { children: React.ReactNode; gap?: number; style?: object; testID?: string }) {
  if (IS_WEB) {
    return React.createElement('div', {
      'data-sheet-body': '1',
      'data-testid': testID,
      style: {
        flex: '1 1 auto', minHeight: 0, overflowY: 'auto', overflowX: 'hidden',
        overscrollBehavior: 'contain', display: 'flex', flexDirection: 'column', gap,
        ...(style ?? null),
      },
    }, children)
  }
  return (
    <ScrollView style={{ flexGrow: 0, flexShrink: 1, minHeight: 0, ...(style ?? null) }} contentContainerStyle={{ flexGrow: 0, gap }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator testID={testID}>
      {children}
    </ScrollView>
  )
}
export function ModalSheet({ visible, onClose, title, error, footer, busy, children, sheetStyle, closeButton, noExitCopy }: {
  visible: boolean
  onClose: () => void
  title?: string
  error?: string | null
  footer?: React.ReactNode
  busy?: boolean
  children?: React.ReactNode
  /** Escape hatch for a dialog whose sheet genuinely needs its own width. Use sparingly. */
  sheetStyle?: StyleProp<ViewStyle>
  /** A ✕ Close button in the pinned header (long dialogs and forms). */
  closeButton?: boolean
  /** Unmounting it leaves no fading copy (a dialog whose text must go at once). */
  noExitCopy?: boolean
}) {
  const dismiss = () => { if (!busy) onClose() }
  const hasHeader = !!title || closeButton
  const header = hasHeader && (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12, flexShrink: 0 }}>
      <View style={{ flex: 1, minWidth: 0 }}>{!!title && <ModalTitle>{title}</ModalTitle>}</View>
      {closeButton && <CloseX onPress={dismiss} disabled={busy} />}
    </View>
  )
  const foot = (!!error || !!footer) && (
    <View style={{ flexShrink: 0 }}>
      {!!error && <ModalError>{error}</ModalError>}
      {!!footer && <ModalFooter>{footer}</ModalFooter>}
    </View>
  )
  if (IS_WEB) {
    return (
      <MotionModal visible={visible} onRequestClose={dismiss} noExitCopy={noExitCopy}>
        <WebSheet dismiss={dismiss} header={header} foot={foot} sheetStyle={sheetStyle}>{groupFields(children)}</WebSheet>
      </MotionModal>
    )
  }
  return (
    <MotionModal visible={visible} onRequestClose={dismiss} noExitCopy={noExitCopy}>
      <Pressable style={MODAL_OVERLAY} onPress={dismiss}>
        <Pressable
          {...({ dataSet: { sheet: '1' } } as object)}
          style={[MODAL_SHEET, { maxHeight: SHEET_MAX_HEIGHT, flexDirection: 'column' }, sheetStyle]}
          onPress={e => e.stopPropagation()}
        >
          {header}
          {/* Owner, 2026-11-13: blocks in the body (a label with its field, a
              paragraph, a group of toggles) are 16px apart, so a label never
              sits on the field above it. */}
          <ScrollView
            {...({ dataSet: { sheetBody: '1' } } as object)}
            style={{ flexGrow: 0, flexShrink: 1, minHeight: 0 }}
            contentContainerStyle={{ flexGrow: 0, gap: 16 }}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator
          >
            {groupFields(children)}
          </ScrollView>
          {foot}
        </Pressable>
      </Pressable>
    </MotionModal>
  )
}

// The web sheet. The layer follows the visual viewport (keyboard); the body's
// height cap is measured (the space left after the pinned title and footer),
// not left to flexbox, so it is a bounded one-finger scroller in every engine.
function WebSheet({ dismiss, header, foot, sheetStyle, children }: {
  dismiss: () => void; header: React.ReactNode; foot: React.ReactNode; sheetStyle?: StyleProp<ViewStyle>; children: React.ReactNode
}) {
  const vv = useVisualViewport(true)
  const layerRef = React.useRef<HTMLDivElement | null>(null)
  const headRef = React.useRef<HTMLDivElement | null>(null)
  const footRef = React.useRef<HTMLDivElement | null>(null)
  const [bodyMax, setBodyMax] = React.useState<number | null>(null)
  // iPhone (owner, 2026-12-07): coming back from the photo picker, iOS sends a
  // stray click to whatever is under the finger, which closed the crop dialog
  // the moment it opened. The scrim closes only on a press that STARTS on it,
  // and never in the dialog's first 400ms.
  const openedAt = React.useRef(Date.now())
  const pressOnScrim = React.useRef(false)
  const onScrimDown = () => { pressOnScrim.current = Date.now() - openedAt.current >= 400 }
  const onScrimClick = () => { if (pressOnScrim.current) dismiss(); pressOnScrim.current = false }
  React.useLayoutEffect(() => {
    const layer = layerRef.current
    if (!layer || typeof ResizeObserver === 'undefined') return
    const measure = () => {
      const cs = getComputedStyle(layer)
      const avail = layer.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)
      const chrome = 24 * 2 + 2 // the sheet's padding and border (MODAL_SHEET)
      const h = (headRef.current?.offsetHeight ?? 0) + (footRef.current?.offsetHeight ?? 0)
      setBodyMax(Math.max(80, Math.floor(avail - chrome - h)))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(layer)
    if (headRef.current) ro.observe(headRef.current)
    if (footRef.current) ro.observe(footRef.current)
    return () => ro.disconnect()
  }, [])
  return React.createElement('div', {
    ref: layerRef,
    'data-sheet-layer': '1',
    style: {
      position: 'absolute', left: 0, right: 0, top: vv ? vv.top : 0, height: vv ? vv.height : '100%',
      display: 'flex', alignItems: 'center', justifyContent: 'center', boxSizing: 'border-box',
      padding: 'max(24px, env(safe-area-inset-top)) max(16px, env(safe-area-inset-right)) max(24px, var(--sab, env(safe-area-inset-bottom))) max(16px, env(safe-area-inset-left))',
    },
  },
    React.createElement('div', { 'data-scrim': '1', 'aria-hidden': true, onPointerDown: onScrimDown, onClick: onScrimClick, style: { position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.6)', touchAction: 'none' } }),
    <View
      {...({ dataSet: { sheet: '1' } } as object)}
      style={[MODAL_SHEET, { position: 'relative', maxHeight: '100%' as any, flexDirection: 'column', overflow: 'hidden' }, sheetStyle]}
    >
      {React.createElement('div', { ref: headRef, style: { flex: '0 0 auto', display: 'flex', flexDirection: 'column' } }, header)}
      <DialogScroll style={bodyMax ? { maxHeight: bodyMax } : undefined}>{children}</DialogScroll>
      {React.createElement('div', { ref: footRef, style: { flex: '0 0 auto', display: 'flex', flexDirection: 'column' } }, foot)}
    </View>,
  )
}

// A FieldLabel that is a direct child of the body travels with the field after
// it as one block (label 6px above its field, 16px between blocks), so the
// body's gap never separates a label from its own field.
function groupFields(children: React.ReactNode): React.ReactNode[] {
  const arr = React.Children.toArray(children)
  const out: React.ReactNode[] = []
  for (let i = 0; i < arr.length; i++) {
    const c = arr[i]
    if (React.isValidElement(c) && c.type === FieldLabel && i + 1 < arr.length) {
      const label = React.cloneElement(c as React.ReactElement<any>, { topMargin: false, spacing: { top: 0, bottom: 6 } })
      out.push(<View key={`field-${i}`}>{label}{arr[i + 1]}</View>)
      i++
    } else {
      out.push(c)
    }
  }
  return out
}

function CloseX({ onPress, disabled }: { onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      testID="modal-close"
      accessibilityRole="button"
      accessibilityLabel="Close"
      onPress={onPress}
      disabled={disabled}
      hitSlop={6}
      style={({ pressed }) => ({
        width: 32, height: 32, marginTop: -6, marginRight: -6, borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control,
        borderColor: (Platform.OS === 'web' ? 'var(--border-str)' : theme.colors.borderHighlight) as any, alignItems: 'center', justifyContent: 'center',
        opacity: disabled ? 0.4 : pressed ? 0.7 : 1,
      })}
    >
      <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: (Platform.OS === 'web' ? 'var(--fg)' : theme.colors.textHi) as any }}>✕</Text>
    </Pressable>
  )
}

export function ModalTitle({ children }: { children: React.ReactNode }) {
  return (
    <Text style={{ fontFamily: SANS, fontSize: 16, fontWeight: '600', color: theme.colors.textHi, marginBottom: 12, ...(Platform.OS === 'web' ? ({ textWrap: 'balance' } as object) : null) }}>
      {children}
    </Text>
  )
}

// style is for spacing only (margins, alignment); type and colour stay fixed.
export function ModalBody({ children, style, testID }: { children: React.ReactNode; style?: StyleProp<TextStyle>; testID?: string }) {
  return (
    <Text testID={testID} style={[{ fontFamily: SANS, fontSize: 15, lineHeight: 22, color: theme.colors.textMid }, style]}>
      {children}
    </Text>
  )
}

export function ModalError({ children }: { children: React.ReactNode }) {
  return (
    <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, lineHeight: 16, color: theme.colors.danger, marginTop: 12 }}>
      {children}
    </Text>
  )
}

export function ModalFooter({ children }: { children: React.ReactNode }) {
  return (
    // flexWrap: buttons that do not fit side by side stack full-width (their
    // labels never wrap).
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 24 }}>
      {children}
    </View>
  )
}
