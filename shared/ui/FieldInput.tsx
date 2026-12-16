import { NO_NAMES_HELP } from '../forms/matchForm'
import React, { useRef, useState } from 'react'
import { Platform, Pressable, Text, View, type LayoutChangeEvent } from 'react-native'
import { theme } from './theme'
import { BUTTON_EDGE, BUTTON_FILL, BUTTON_FILL_ACTIVE } from './buttonStyles'
import { BUTTON_TEXT, MONO_LABEL, SANS, VALUE_TEXT } from './fonts'
import { TextInput } from './TextInput'
import { Svg, Polyline, Circle, Line } from './svg'
import type { FormDef, FormField } from '../forms/matchForm'
import { SECTIONS } from '../forms/matchForm'
import { cv } from './cv'

// One renderer for a match form field (migration 182): the editor's preview
// uses it now; the scout form will use the same component, so what an editor
// sees is what a scout gets. Values: counter number, toggle boolean, choice
// option id (or ids when multi), rating number, text string, auto path
// { points: [x, y][] } with coordinates normalized 0..1.

const IS_WEB = Platform.OS === 'web'
const FG = theme.colors.textHi
const MUTED = theme.colors.textMid

export type PathValue = { points: [number, number][] }
export type FieldValue = number | boolean | string | string[] | PathValue | undefined

function Chip({ label, active, onPress, big }: { label: string; active?: boolean; onPress: () => void; big?: boolean }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: !!active }}
      style={{ minHeight: big ? 44 : 36, minWidth: big ? 44 : undefined, paddingHorizontal: 12, justifyContent: 'center', alignItems: 'center', borderWidth: 1,
        borderRadius: theme.radius.control, borderColor: active ? cv('var(--fg)', FG) as any : BUTTON_EDGE, backgroundColor: active ? BUTTON_FILL_ACTIVE : BUTTON_FILL }}>
      <Text style={{ ...BUTTON_TEXT, color: cv(active ? 'var(--fg)' : 'var(--muted)', active ? FG : MUTED) as any }}>{label}</Text>
    </Pressable>
  )
}

function Label({ field }: { field: FormField }) {
  return (
    <Text style={{ fontFamily: SANS, fontSize: 15, lineHeight: 20, color: cv('var(--fg)', FG) as any, flexShrink: 1 }}>
      {field.label}{field.required ? <Text style={{ color: cv('var(--muted)', MUTED) as any }}> *</Text> : null}
    </Text>
  )
}

function Help({ text }: { text?: string }) {
  if (!text) return null
  return <Text style={{ fontFamily: SANS, fontSize: 12, lineHeight: 17, color: cv('var(--muted)', MUTED) as any, marginTop: 4 }}>{text}</Text>
}

export function FieldInput({ field, value, onChange }: { field: FormField; value: FieldValue; onChange: (v: FieldValue) => void }) {
  switch (field.type) {
    case 'counter': {
      const n = typeof value === 'number' ? value : field.min ?? 0
      const lo = field.min ?? 0, hi = field.max ?? 999
      return (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ flex: 1, minWidth: 0 }}><Label field={field} /><Help text={field.help} /></View>
          <Chip big label="–" onPress={() => onChange(Math.max(lo, n - 1))} />
          <Text style={{ ...VALUE_TEXT, fontSize: 22, minWidth: 36, textAlign: 'center', color: cv('var(--fg)', FG) as any }}>{n}</Text>
          <Chip big label="+" onPress={() => onChange(Math.min(hi, n + 1))} />
        </View>
      )
    }
    case 'toggle': {
      const on = value === true
      return (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ flex: 1, minWidth: 0 }}><Label field={field} /><Help text={field.help} /></View>
          <Chip label={on ? 'YES' : 'NO'} active={on} onPress={() => onChange(!on)} />
        </View>
      )
    }
    case 'choice': {
      const picked = Array.isArray(value) ? value : typeof value === 'string' ? [value] : []
      return (
        <View style={{ gap: 8 }}>
          <View><Label field={field} /><Help text={field.help} /></View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {(field.options ?? []).map((o) => {
              const on = picked.includes(o.id)
              return <Chip key={o.id} label={o.label.toUpperCase()} active={on} onPress={() => {
                if (field.multi) onChange(on ? picked.filter((x) => x !== o.id) : [...picked, o.id])
                else onChange(on ? undefined : o.id)
              }} />
            })}
          </View>
        </View>
      )
    }
    case 'rating': {
      const max = field.max ?? 5
      return (
        <View style={{ gap: 8 }}>
          <View><Label field={field} /><Help text={field.help} /></View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {Array.from({ length: max }, (_, i) => i + 1).map((r) => (
              <Chip key={r} big label={String(r)} active={value === r} onPress={() => onChange(value === r ? undefined : r)} />
            ))}
          </View>
        </View>
      )
    }
    case 'text':
      return (
        <View style={{ gap: 6 }}>
          <Label field={field} />
          <TextInput value={typeof value === 'string' ? value : ''} onChangeText={(t) => onChange(t)} multiline={field.multiline !== false}
            maxLength={2000} placeholder="Notes" style={field.multiline !== false ? { minHeight: 72, textAlignVertical: 'top' } as any : undefined} />
          {/* The "no names" line is shown once per page (AiNotesNotice), not per field. */}
          <Help text={field.help === NO_NAMES_HELP ? undefined : field.help} />
        </View>
      )
    case 'auto_path':
      return (
        <View style={{ gap: 6 }}>
          <Label field={field} />
          <PathPad value={value as PathValue | undefined} maxPoints={field.max_points ?? 32} onChange={onChange} />
          <Help text={field.help ?? 'Draw with a finger. Tap UNDO to clear.'} />
        </View>
      )
  }
}

/** A single stroke on the field, sampled to at most maxPoints, normalized 0..1. */
function PathPad({ value, maxPoints, onChange }: { value: PathValue | undefined; maxPoints: number; onChange: (v: FieldValue) => void }) {
  const [size, setSize] = useState({ w: 0, h: 0 })
  const live = useRef<[number, number][]>([])
  const [drawing, setDrawing] = useState<[number, number][] | null>(null)
  const pts = drawing ?? value?.points ?? []
  const at = (e: { nativeEvent: { locationX: number; locationY: number } }): [number, number] => [
    Math.min(1, Math.max(0, e.nativeEvent.locationX / (size.w || 1))),
    Math.min(1, Math.max(0, e.nativeEvent.locationY / (size.h || 1))),
  ]
  const push = (p: [number, number]) => {
    const last = live.current[live.current.length - 1]
    if (last && Math.hypot(p[0] - last[0], p[1] - last[1]) < 0.02) return
    live.current = [...live.current, p]
    setDrawing(live.current)
  }
  const finish = () => {
    let p = live.current
    if (p.length > maxPoints) { const step = (p.length - 1) / (maxPoints - 1); p = Array.from({ length: maxPoints }, (_, i) => p[Math.round(i * step)]) }
    const r = (n: number) => Math.round(n * 1000) / 1000
    onChange(p.length ? { points: p.map(([x, y]) => [r(x), r(y)] as [number, number]) } : undefined)
    setDrawing(null)
  }
  const line = pts.map(([x, y]) => `${x * size.w},${y * size.h}`).join(' ')
  return (
    <View style={{ gap: 6 }}>
      <View onLayout={(e: LayoutChangeEvent) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
        onStartShouldSetResponder={() => true} onMoveShouldSetResponder={() => true}
        onResponderGrant={(e) => { live.current = []; push(at(e)) }} onResponderMove={(e) => push(at(e))} onResponderRelease={finish} onResponderTerminate={finish}
        accessibilityLabel="Auto path drawing area"
        style={[{ width: '100%', maxWidth: 520, aspectRatio: 2, borderWidth: 1, borderColor: cv('var(--border)', theme.colors.border) as any,
          borderRadius: theme.radius.control, backgroundColor: cv('var(--panel-inset)', theme.colors.inputBg) as any, overflow: 'hidden' },
          IS_WEB && ({ touchAction: 'none', cursor: 'crosshair', userSelect: 'none' } as any)]}>
        {size.w > 0 && (
          <Svg width={size.w} height={size.h} style={{ position: 'absolute', left: 0, top: 0, pointerEvents: 'none' } as any}>
            <Line x1={size.w / 2} y1={0} x2={size.w / 2} y2={size.h} stroke={cv('var(--border)', theme.colors.border)} strokeWidth={1} />
            {pts.length > 1 && <Polyline points={line} fill="none" stroke={cv('var(--live)', theme.colors.info)} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />}
            {pts.length > 0 && <Circle cx={pts[0][0] * size.w} cy={pts[0][1] * size.h} r={6} fill={cv('var(--ok)', theme.colors.ok)} />}
            {pts.length > 1 && <Circle cx={pts[pts.length - 1][0] * size.w} cy={pts[pts.length - 1][1] * size.h} r={6} fill={cv('var(--fg)', FG)} />}
          </Svg>
        )}
      </View>
      {pts.length > 0 && !drawing && (
        <View style={{ flexDirection: 'row' }}><Chip label="UNDO" onPress={() => onChange(undefined)} /></View>
      )}
    </View>
  )
}

/** A scout's drawn auto path, small and read-only (Scouting Data). */
export function PathThumb({ label, value, width = 160 }: { label: string; value: PathValue; width?: number }) {
  const h = width / 2
  const pts = value.points
  return (
    <View style={{ gap: 4 }}>
      <Text style={{ fontFamily: MONO_LABEL, fontSize: 10, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>{label.toUpperCase()}</Text>
      <View style={{ width, height: h, borderWidth: 1, borderRadius: theme.radius.control, borderColor: cv('var(--border)', theme.colors.border) as any, backgroundColor: cv('var(--panel-inset)', theme.colors.inputBg) as any, overflow: 'hidden' }}>
        <Svg width={width} height={h}>
          <Line x1={width / 2} y1={0} x2={width / 2} y2={h} stroke={cv('var(--border)', theme.colors.border)} strokeWidth={1} />
          {pts.length > 1 && <Polyline points={pts.map(([x, y]) => `${x * width},${y * h}`).join(' ')} fill="none" stroke={cv('var(--live)', theme.colors.info)} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />}
          {pts.length > 0 && <Circle cx={pts[0][0] * width} cy={pts[0][1] * h} r={4} fill={cv('var(--ok)', theme.colors.ok)} />}
          {pts.length > 1 && <Circle cx={pts[pts.length - 1][0] * width} cy={pts[pts.length - 1][1] * h} r={4} fill={cv('var(--fg)', FG)} />}
        </Svg>
      </View>
    </View>
  )
}

/** The whole form as a scout sees it, with its own local answers. */
export function FormPreview({ def, header, onlySection }: { def: FormDef; header?: string; onlySection?: string }) {
  const [values, setValues] = useState<Record<string, FieldValue>>({})
  const sections = def.sections.filter((s) => s.fields.length > 0 && (!onlySection || s.id === onlySection))
  return (
    <View style={{ gap: 18 }}>
      {!!header && <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>{header}</Text>}
      {sections.length === 0 && (
        <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any }}>Add a field to see it here.</Text>
      )}
      {sections.map((s) => (
        <View key={s.id} style={{ gap: 16 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={{ width: 2, height: 12, backgroundColor: cv('var(--muted)', MUTED) as any }} />
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>{SECTIONS.find((x) => x.id === s.id)!.short}</Text>
            <View style={{ flex: 1, height: 1, backgroundColor: cv('var(--border)', theme.colors.border) as any }} />
          </View>
          {s.fields.map((f) => (
            <FieldInput key={f.id} field={f} value={values[f.id]} onChange={(v) => setValues((old) => ({ ...old, [f.id]: v }))} />
          ))}
        </View>
      ))}
    </View>
  )
}
