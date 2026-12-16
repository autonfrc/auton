import { SANS } from '../../lib/fonts'
import React, { useState, createElement } from 'react'
import { Platform, TextInput } from 'react-native'
import { theme } from '../../lib/theme'
import { formatDateInput, formatTimeInput } from '../../lib/dateTimeInput'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'


// The one date field. Web gets the browser's own date input, which already
// refuses impossible dates; native gets typed YYYY-MM-DD, which the shared
// formatter keeps to real dates (lib/dateTimeInput). Used by projects, project
// tasks, and the chat poll builder.
export function DateField({ value, onChange, min, testID }: {
  value: string
  onChange: (v: string) => void
  /** YYYY-MM-DD. Web only: greys out earlier dates in the browser's picker. */
  min?: string
  testID?: string
}) {
  return <NativePickerField kind="date" value={value} onChange={onChange} min={min} testID={testID} />
}

// The one time field (iPhone round 2, 2026-11-11): the browser's own time
// input on web, so an iPhone opens its native time wheel instead of a number
// pad; HH:MM (24h) typed on native. Value format HH:MM either way.
export function TimeField({ value, onChange, testID }: {
  value: string
  onChange: (v: string) => void
  testID?: string
}) {
  return <NativePickerField kind="time" value={value} onChange={onChange} testID={testID} />
}

function NativePickerField({ kind, value, onChange, min, testID }: {
  kind: 'date' | 'time'
  value: string
  onChange: (v: string) => void
  min?: string
  testID?: string
}) {
  const [focused, setFocused] = useState(false)
  if (IS_WEB) {
    return createElement('input', {
      type: kind,
      'data-testid': testID,
      value: value || '',
      min: min || undefined,
      onChange: (e: any) => onChange(e.target.value),
      onFocus: () => setFocused(true),
      onBlur: () => setFocused(false),
      style: {
        background: 'var(--panel-raised)',
        border: `1px solid ${focused ? 'var(--fg)' : 'var(--border)'}`,
        borderRadius: theme.radius.control,
        height: 48,
        padding: '0 12px',
        fontSize: 16,
        color: 'var(--fg)',
        fontFamily: SANS,
        outline: 'none',
        colorScheme: 'dark',
        // iOS Safari gives a date input an intrinsic minimum width and its own
        // appearance, so it overflowed narrow columns (live feedback
        // 2026-11-10). Block, full width, never wider than its column, value
        // left-aligned (see input[type=date] in app/+html.tsx).
        display: 'block',
        width: '100%',
        minWidth: 0,
        maxWidth: '100%',
        WebkitAppearance: 'none',
        appearance: 'none',
        textAlign: 'left',
        lineHeight: '46px',
        boxSizing: 'border-box',
      },
    })
  }
  return (
    <TextInput
      testID={testID}
      style={{
        backgroundColor: cv('var(--panel-raised)', theme.colors.surfaceAlt) as any,
        borderWidth: 1, borderRadius: theme.radius.control,
        paddingHorizontal: 12, fontSize: 16,
        color: cv('var(--fg)', theme.colors.textHi) as any,
        height: 48,
        borderColor: (focused ? cv('var(--fg)', theme.colors.textHi) : cv('var(--border-str)', theme.colors.borderHighlight)) as any,
      }}
      value={value}
      onChangeText={v => onChange(kind === 'date' ? formatDateInput(v) : formatTimeInput(v))}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      placeholder={kind === 'date' ? 'YYYY-MM-DD' : 'HH:MM'}
      placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
      keyboardType="number-pad"
      maxLength={kind === 'date' ? 10 : 5}
    />
  )
}
