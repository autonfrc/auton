import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { MONO_DATA, MONO_LABEL, SANS } from '../../lib/fonts'
import React, { useState } from 'react'
import { Platform, Pressable, Text, TextInput, View } from 'react-native'
import { theme } from '../../lib/theme'
import type { FieldDef } from '../../lib/useSeasonConfig'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'

const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const MUTED_50    = MUTED + '80'
const BORDER      = '#2C3540'
const PANEL_INSET = '#161A20'
const SURFACE_ALT = '#262E37'
const TEXT_LOW    = '#636C78'
const LIVE        = '#58A6FF'
const LIVE_40     = LIVE + '66'
const LIVE_10     = LIVE + '1A'

export const SCOUT_NOTES_HELPER = "Don't include names or personal info. Notes are sent to an AI service to write summaries."

type FieldValue = number | boolean | string

interface ScoutingFieldProps {
  field: FieldDef
  value: FieldValue
  onChange: (id: string, value: FieldValue) => void
}

export function ScoutingField({ field, value, onChange }: ScoutingFieldProps) {
  return (
    <View style={{ marginBottom: theme.space.s20 }}>
      <Text style={{
        fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600' as const, letterSpacing: 0.5,
        color: cv('var(--muted)', MUTED) as any, textTransform: 'uppercase' as const, marginBottom: 8,
      }}>
        {field.label}
      </Text>
      {field.type === 'counter' && (
        <CounterField
          value={value as number}
          min={field.min ?? 0}
          max={field.max}
          onChange={(v) => onChange(field.id, v)}
        />
      )}
      {field.type === 'boolean' && (
        <BooleanField value={value as boolean} onChange={(v) => onChange(field.id, v)} />
      )}
      {field.type === 'enum' && (
        <EnumField
          options={field.options}
          value={value as string}
          onChange={(v) => onChange(field.id, v)}
        />
      )}
      {field.type === 'text' && (
        <>
          <TextAreaField
            value={value as string}
            multiline={field.multiline ?? false}
            onChange={(v) => onChange(field.id, v)}
          />
          {/* The notes notice is shown once per page (AiNotesNotice), not per field. */}
        </>
      )}
      {field.type === 'rating' && (
        <RatingField
          value={value as number}
          min={field.min ?? 1}
          max={field.max ?? 5}
          onChange={(v) => onChange(field.id, v)}
        />
      )}
    </View>
  )
}

// max === undefined means uncapped — a scoring field must always accept the
// scout's true count, never silently ceiling at a guessed value. Never
// default a missing max to some fallback number (that was the old bug).
function CounterField({ value, min, max, onChange }: {
  value: number; min: number; max?: number; onChange: (v: number) => void
}) {
  const atMax = max !== undefined && value >= max
  const atMin = value <= min
  const decrement = () => { if (!atMin) onChange(value - 1) }
  const increment = () => { if (!atMax) onChange(value + 1) }

  return (
    <View style={{ flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.space.s16 }}>
      <Pressable
        onPress={decrement}
        disabled={atMin}
        style={({ pressed }) => [chipSquare, atMin && { opacity: 0.4 }, pressed && !atMin && { opacity: 0.7 }]}
      >
        <Text style={{ fontFamily: MONO_LABEL, fontSize: 20, fontWeight: '600' as const, color: cv('var(--muted)', MUTED) as any }}>−</Text>
      </Pressable>
      <Text style={{
        fontFamily: MONO_DATA, fontSize: 32, fontWeight: '700' as const,
        color: cv('var(--fg)', FG) as any, minWidth: 56, textAlign: 'center' as const,
      }}>
        {value}
      </Text>
      <Pressable
        onPress={increment}
        disabled={atMax}
        style={({ pressed }) => [
          chipSquare,
          { borderColor: cv('var(--live-40)', LIVE_40) as any, backgroundColor: cv('var(--live-10)', LIVE_10) as any },
          atMax && { opacity: 0.4 },
          pressed && !atMax && { opacity: 0.7 },
        ]}
      >
        <Text style={{ fontFamily: MONO_LABEL, fontSize: 20, fontWeight: '600' as const, color: cv('var(--live)', LIVE) as any }}>+</Text>
      </Pressable>
    </View>
  )
}

const chipSquare = {
  width: 44, height: 44, borderRadius: theme.radius.control, borderWidth: 1,
  borderColor: cv('var(--border)', BORDER) as any,
  alignItems: 'center' as const, justifyContent: 'center' as const,
}

function BooleanField({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <Pressable
      onPress={() => onChange(!value)}
      style={({ pressed }) => [
        {
          alignSelf: 'flex-start' as const,
          paddingVertical: 8, paddingHorizontal: 16, borderRadius: theme.radius.control, borderWidth: 1, backgroundColor: BUTTON_FILL,
          borderColor: BUTTON_EDGE,
        },
        value && { borderColor: cv('var(--live-40)', LIVE_40) as any, backgroundColor: cv('var(--live-10)', LIVE_10) as any },
        pressed && { opacity: 0.7 },
      ]}
    >
      <Text style={{
        fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, letterSpacing: 0.5,
        color: (value ? cv('var(--live)', LIVE) : cv('var(--muted)', MUTED)) as any,
      }}>
        {value ? 'YES' : 'NO'}
      </Text>
    </Pressable>
  )
}

function EnumField({ options, value, onChange }: { options: string[]; value: string; onChange: (v: string) => void }) {
  return (
    <View style={{ flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: theme.space.s8 }}>
      {options.map((opt) => {
        const active = value === opt
        return (
          <Pressable
            key={opt}
            onPress={() => onChange(opt)}
            style={({ pressed }) => [
              {
                paddingVertical: 6, paddingHorizontal: 12, borderRadius: theme.radius.control, borderWidth: 1, backgroundColor: BUTTON_FILL,
                borderColor: BUTTON_EDGE,
              },
              active && { borderColor: cv('var(--live-40)', LIVE_40) as any, backgroundColor: cv('var(--live-10)', LIVE_10) as any },
              pressed && { opacity: 0.7 },
            ]}
          >
            <Text style={{
              fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const,
              color: (active ? cv('var(--live)', LIVE) : cv('var(--muted)', MUTED)) as any,
            }}>
              {opt}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}

function TextAreaField({ value, multiline, onChange }: { value: string; multiline: boolean; onChange: (v: string) => void }) {
  const [focused, setFocused] = useState(false)
  return (
    <TextInput
      style={[
        {
          fontFamily: SANS, fontSize: 14,
          color: cv('var(--fg)', FG) as any,
          backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
          borderWidth: 1,
          borderColor: (focused ? cv('var(--fg)', FG) : cv('var(--border-str)', theme.colors.borderHighlight)) as any,
          borderRadius: theme.radius.control,
          padding: 12,
          minHeight: multiline ? 96 : 44,
          textAlignVertical: multiline ? 'top' as const : 'center' as const,
        },
        IS_WEB && ({ outline: 'none' } as any),
      ]}
      value={value}
      onChangeText={onChange}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      multiline={multiline}
      numberOfLines={multiline ? 4 : 1}
      placeholder="Add notes…"
      placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
    />
  )
}

// Ratings use blue-steel (live) fill, never amber — amber is a banned status
// color app-wide (see meeting/[id].tsx StatusPill).
function RatingField({ value, min, max, onChange }: { value: number; min: number; max: number; onChange: (v: number) => void }) {
  const stars = Array.from({ length: max - min + 1 }, (_, i) => i + min)
  return (
    <View style={{ flexDirection: 'row' as const, gap: theme.space.s8 }}>
      {stars.map((star) => (
        <Pressable key={star} onPress={() => onChange(star)} hitSlop={4} style={({ pressed }) => pressed && { opacity: 0.7 }}>
          <Text style={{
            fontFamily: MONO_LABEL, fontSize: 26,
            color: (value >= star ? cv('var(--live)', LIVE) : cv('var(--border)', BORDER)) as any,
          }}>
            ★
          </Text>
        </Pressable>
      ))}
    </View>
  )
}
