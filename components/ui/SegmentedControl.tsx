import React, { useRef, useState } from 'react'
import { Platform, Pressable, Text, View, ViewStyle } from 'react-native'
import { theme } from '../../lib/theme'
import { cv } from '../../lib/cv'

// S1 (2026-11-03): a machined segmented control, in the original language.
// A recessed track (--panel-inset, hairline border, 3px radius, inner shadow)
// holding Monaspace Krypton ALL CAPS segments; the selected segment is a raised
// key (--panel-raised, --border-str edge, a top highlight) with --fg text, the
// rest --muted. Selected is a neutral state, never blue.
//
// Rule (polish v2): page tabs are navigation and stay bordered caps chips under
// the page title (TeamTabNav, Projects' views, the sub-team hub). Filters use
// this track, size="sm", at the right end of the header of the list they
// filter (SectionLabel's `right` slot), never on a row of their own.

const IS_WEB = Platform.OS === 'web'
const MONO_LABEL = IS_WEB ? "'Monaspace Krypton', ui-monospace, monospace" : theme.fonts.mono

export type Segment<K extends string> = { key: K; label: string; testID?: string }

// Where each named control's key sat, so a control that is re-created in a new
// place (Schedule moves its filter into whichever list header comes first) can
// slide from the old key to the new one instead of appearing in place.
const memory = new Map<string, { boxes: Record<string, { x: number; w: number }>; from?: { x: number; w: number } }>()

export function SegmentedControl<K extends string>({ segments, active, onChange, style, accessibilityLabel, size = 'md', memoryKey }: {
  segments: Segment<K>[]
  active: K
  onChange: (key: K) => void
  style?: ViewStyle
  accessibilityLabel?: string
  /** sm: the filter size, a step smaller than the page-tab chips (28px track vs 30px chips). */
  size?: 'md' | 'sm'
  /** Name the control when the screen may re-create it somewhere else
   *  (a different list header) as the selection changes; the key then slides
   *  from where it was. */
  memoryKey?: string
}) {
  // B20 (polish v2, Group 3): on web the raised key is one element that slides
  // to the chosen segment (220ms, ease in and out; .slide-marker in
  // app/+html.tsx) instead of one key going flat and another popping up. Until
  // every segment has been measured each segment draws its own key, so the
  // first paint looks the same. Native keeps the per-segment key.
  const small = size === 'sm'
  const mem = IS_WEB && memoryKey ? memory.get(memoryKey) : undefined
  const boxes = useRef<Record<string, { x: number; w: number }>>(mem ? { ...mem.boxes } : {})
  const [measured, setMeasured] = useState(mem ? Object.keys(mem.boxes).length : 0)
  // Re-created from memory: the transition is on from the start.
  const [ready, setReady] = useState(!!mem)
  const [, setTick] = useState(0)
  // The key moves the moment a segment is pressed; the screen's own update
  // (which can re-render a long list) runs a frame later. The slide is a
  // transform, so it keeps going smoothly while that render runs.
  const [pressed, setPressed] = useState<K | null>(null)
  const lastActive = useRef(active)
  if (lastActive.current !== active) { lastActive.current = active; if (pressed !== null) setPressed(null) }
  const shown = (pressed ?? active) as K
  const activeBox = boxes.current[shown]
  const sliding = IS_WEB && !!activeBox && measured >= segments.length
  const markerRef = useRef<HTMLDivElement | null>(null)
  React.useEffect(() => {
    if (!sliding || ready) return
    // Switch the transition on after the key's first placement has painted.
    const t = setTimeout(() => setReady(true), 50)
    return () => clearTimeout(t)
  }, [sliding, ready])
  // Moved to a new header: the old control saves where its key is on screen
  // (mid-slide included) as it goes, and the new one starts its key there.
  React.useLayoutEffect(() => {
    const el = markerRef.current
    // Read now, not at render: the old control writes it in its own cleanup,
    // which React runs after this one rendered and before this effect.
    const from = memoryKey ? memory.get(memoryKey)?.from : undefined
    if (!IS_WEB || !el || !from) return
    const to = { transform: el.style.transform, width: el.style.width }
    el.style.transition = 'none'
    el.style.transform = `translateX(${from.x}px)`
    el.style.width = `${from.w}px`
    void el.offsetWidth
    el.style.transition = ''
    el.style.transform = to.transform
    el.style.width = to.width
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  React.useLayoutEffect(() => () => {
    const el = markerRef.current
    if (!IS_WEB || !memoryKey || !el) return
    const m = new DOMMatrix(getComputedStyle(el).transform)
    const cur = memory.get(memoryKey)
    if (cur) memory.set(memoryKey, { ...cur, from: { x: m.m41, w: el.offsetWidth } })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  React.useEffect(() => {
    if (IS_WEB && memoryKey) memory.set(memoryKey, { boxes: { ...boxes.current } })
  })
  // Leaving the page forgets it (a move re-creates the control in one commit,
  // and React runs the old one's cleanup before the new one's effects).
  React.useEffect(() => () => { if (memoryKey) memory.delete(memoryKey) }, [memoryKey])
  const press = (k: K) => {
    if (k === shown) return
    if (!IS_WEB) { onChange(k); return }
    setPressed(k)
    requestAnimationFrame(() => setTimeout(() => {
      onChange(k)
      // If the screen did not take the change, the key goes back.
      setTimeout(() => setPressed(null), 800)
    }, 0))
  }
  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={accessibilityLabel}
      style={[{
        flexDirection: 'row', alignSelf: 'flex-start', gap: 2, padding: 2,
        backgroundColor: cv('var(--panel-inset)', theme.colors.inputBg) as any,
        borderWidth: 1, borderColor: cv('var(--border)', theme.colors.border) as any, borderRadius: theme.radius.tag,
        ...(IS_WEB ? ({ boxShadow: 'inset 0 1px 2px rgba(0,0,0,.6)' } as object) : null),
      }, style]}
    >
      {sliding && React.createElement('div', {
        ref: markerRef,
        className: 'slide-marker',
        'data-ready': ready ? '1' : '0',
        'aria-hidden': true,
        style: {
          left: 0, top: 2, height: small ? 22 : 28, width: activeBox.w,
          // onLayout x counts from the track's outer edge; left:0 is inside its 1px border.
          transform: `translateX(${activeBox.x - 1}px)`,
          boxSizing: 'border-box', border: '1px solid var(--border-str)', borderRadius: theme.radius.tag,
          background: 'var(--panel-raised)',
          boxShadow: 'inset 0 1px 0 0 rgba(255,255,255,.08), 0 1px 2px 0 rgba(0,0,0,.5)',
        },
      })}
      {segments.map((s) => (
        <SegmentKey
          key={s.key} label={s.label} testID={s.testID} on={s.key === shown} small={small}
          keyless={sliding}
          onLayout={IS_WEB ? (x, w) => {
            const b = boxes.current[s.key]
            if (b && b.x === x && b.w === w) return
            boxes.current[s.key] = { x, w }
            setMeasured(Object.keys(boxes.current).length)
            setTick((t) => t + 1)
          } : undefined}
          onPress={() => press(s.key)}
        />
      ))}
    </View>
  )
}

function SegmentKey({ label, on, onPress, testID, small, keyless, onLayout }: {
  label: string; on: boolean; onPress: () => void; testID?: string; small?: boolean
  /** The sliding key draws the raised key; this segment stays flat. */
  keyless?: boolean
  onLayout?: (x: number, w: number) => void
}) {
  const raised = on && !keyless
  const [hovered, setHovered] = useState(false)
  return (
    <Pressable
      testID={testID}
      accessibilityRole="tab"
      accessibilityState={{ selected: on }}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      hitSlop={6}
      onLayout={onLayout ? (e) => onLayout(e.nativeEvent.layout.x, e.nativeEvent.layout.width) : undefined}
      style={({ pressed }) => ({
        height: small ? 22 : 28, paddingHorizontal: small ? 10 : 12, justifyContent: 'center', alignItems: 'center',
        maxWidth: 200,
        borderWidth: 1, borderRadius: theme.radius.tag,
        borderColor: (raised ? cv('var(--border-str)', theme.colors.borderHighlight) : 'transparent') as any,
        backgroundColor: (raised ? cv('var(--panel-raised)', theme.colors.surfaceAlt) : 'transparent') as any,
        opacity: pressed ? 0.8 : 1,
        ...(IS_WEB && keyless ? ({ position: 'relative', zIndex: 1 } as object) : null),
        ...(raised && IS_WEB ? ({ boxShadow: 'inset 0 1px 0 0 rgba(255,255,255,.08), 0 1px 2px 0 rgba(0,0,0,.5)' } as object) : null),
        ...(IS_WEB ? ({ cursor: 'pointer', transition: 'background-color 120ms, color 120ms' } as object) : null),
      })}
    >
      <Text numberOfLines={1} style={{
        fontFamily: MONO_LABEL, fontSize: 11, fontWeight: on ? '600' : '500', letterSpacing: small ? 0.5 : 1,
        color: (on || hovered ? cv('var(--fg)', theme.colors.textHi) : cv('var(--muted)', theme.colors.textMid)) as any,
      }}>
        {label}
      </Text>
    </Pressable>
  )
}
