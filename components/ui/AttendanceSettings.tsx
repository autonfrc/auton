// Settings > Attendance (migration 160).
//   AttendancePinPanel     a student's own 4-digit attendance PIN, asked for at
//                          the sign-in kiosk when the team requires it. Stored
//                          as a bcrypt hash only (attendance_pins); nobody can
//                          read it back, so it can only be replaced.
//   KioskPinSettingPanel   the team admin turns "require PIN at the kiosk" on
//                          or off (teams.kiosk_require_pin, off by default).
import { BUTTON_FILL } from '../../lib/buttonStyles'
import React, { useEffect, useState } from 'react'
import { Platform, Pressable, Text, View } from 'react-native'
import { supabase } from '../../lib/supabase'
import { MONO_LABEL, SANS } from '../../lib/fonts'
import { theme } from '../../lib/theme'
import { Panel } from './Panel'
import { TextInput } from './TextInput'
import { cv } from '../../lib/cv'
import { usePageState } from '../../lib/pageState'

const IS_WEB = Platform.OS === 'web'

const FG = theme.colors.textHi
const MUTED = theme.colors.textMid
const BORDER = theme.colors.border
const BORDER_STR = theme.colors.borderHighlight

function SaveChip({ label, onPress, disabled, testID, pulse }: { label: string; onPress: () => void; disabled?: boolean; testID?: string; pulse?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      testID={testID}
      accessibilityRole="button"
      {...({ dataSet: pulse ? { pulse: 'on' } : undefined } as object)}
      style={({ pressed }) => ({
        minHeight: 40, justifyContent: 'center', paddingHorizontal: 14,
        borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control, borderColor: cv('var(--border-str)', BORDER_STR) as any,
        opacity: disabled ? 0.4 : pressed ? 0.7 : 1,
      })}
    >
      <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--fg)', FG) as any }}>
        {label}
      </Text>
    </Pressable>
  )
}

export function AttendancePinPanel({ teamNumber }: { teamNumber: number }) {
  // Remembered in MEMORY only per user and team (owner, 2026-11-27): a return
  // visit paints at once; the load below refreshes it.
  const [isSet, setIsSet] = usePageState<boolean | null>('settings:pin:isSet', null)
  const [requiredByTeam, setRequiredByTeam] = usePageState('settings:pin:requiredByTeam', false)
  const [pin, setPin] = useState('')
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    supabase.rpc('attendance_pin_status').then(({ data }) => {
      if (live) setIsSet(!!(data as { set?: boolean } | null)?.set)
    })
    supabase.from('teams').select('kiosk_require_pin').eq('team_number', teamNumber).maybeSingle()
      .then(({ data }) => { if (live) setRequiredByTeam(!!(data as { kiosk_require_pin?: boolean } | null)?.kiosk_require_pin) })
    return () => { live = false }
  }, [teamNumber])

  async function save() {
    if (!/^\d{4}$/.test(pin)) { setError('The PIN is 4 digits.'); return }
    setSaving(true)
    setError('')
    setMessage('')
    const { data, error: err } = await supabase.rpc('set_attendance_pin', { p_pin: pin })
    setSaving(false)
    if (err || !(data as { ok?: boolean } | null)?.ok) { setError('Could not save the PIN. Try again.'); return }
    setPin('')
    setIsSet(true)
    setMessage('PIN saved.')
  }

  return (
    <Panel>
      <View style={{ padding: 20, gap: 12 }}>
        <Text style={{ fontFamily: SANS, fontSize: 15, fontWeight: '500', color: cv('var(--fg)', FG) as any }}>Attendance PIN</Text>
        <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', MUTED) as any }}>
          {requiredByTeam
            ? 'Your team asks for this 4-digit PIN when you sign in or out at the kiosk.'
            : 'If your team turns on PINs, the sign-in kiosk asks for this 4-digit PIN.'}
          {' '}It is stored scrambled, so nobody can see it. Forgot it? Set a new one here.
        </Text>
        <Text testID="attendance-pin-status" style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>
          {isSet === null ? '…' : isSet ? 'PIN SET' : 'NO PIN SET'}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <TextInput
            value={pin}
            onChangeText={(t) => { setPin(t.replace(/\D/g, '').slice(0, 4)); setError(''); setMessage('') }}
            keyboardType="number-pad"
            secureTextEntry
            maxLength={4}
            placeholder={isSet ? 'New PIN' : '4 digits'}
            testID="attendance-pin-input"
            style={{ width: 140, letterSpacing: 6 }}
          />
          <SaveChip label={saving ? 'SAVING…' : isSet ? 'CHANGE PIN' : 'SET PIN'} onPress={save} disabled={saving || pin.length !== 4} testID="attendance-pin-save" pulse={!!message} />
        </View>
        {!!error && <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--danger)', theme.colors.danger) as any }}>{error}</Text>}
        {!!message && <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--fg)', FG) as any }}>{message}</Text>}
      </View>
    </Panel>
  )
}

export function KioskPinSettingPanel({ teamNumber }: { teamNumber: number }) {
  // Remembered in MEMORY only per user and team (owner, 2026-11-27): a return
  // visit paints at once; the load below refreshes it.
  const [on, setOn] = usePageState<boolean | null>('settings:kioskPin:on', null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    supabase.from('teams').select('kiosk_require_pin').eq('team_number', teamNumber).maybeSingle()
      .then(({ data }) => { if (live) setOn(!!(data as { kiosk_require_pin?: boolean } | null)?.kiosk_require_pin) })
    return () => { live = false }
  }, [teamNumber])

  async function toggle() {
    if (on === null) return
    setSaving(true)
    setError('')
    const { data, error: err } = await supabase.rpc('set_kiosk_require_pin', { p_team: teamNumber, p_on: !on })
    setSaving(false)
    if (err || !(data as { ok?: boolean } | null)?.ok) { setError('Could not change the setting. Try again.'); return }
    setOn(!on)
  }

  return (
    <Panel>
      <Pressable
        onPress={toggle}
        disabled={saving || on === null}
        testID="kiosk-require-pin-toggle"
        accessibilityRole="checkbox"
        accessibilityState={{ checked: !!on }}
        style={({ pressed }) => ({
          flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16,
          paddingHorizontal: 20, paddingVertical: 14, opacity: pressed || saving ? 0.7 : 1,
        })}
      >
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={{ fontFamily: SANS, fontSize: 15, color: cv('var(--fg)', FG) as any }}>Require PIN at Meeting Kiosks</Text>
          <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', MUTED) as any }}>
            Students enter their own 4-digit attendance PIN to sign in or out at a meeting kiosk. They set it in Settings. Off by default. Open kiosks always ask for each student's PIN.
          </Text>
        </View>
        <View style={{
          width: 20, height: 20, borderRadius: theme.radius.tag, borderWidth: 1,
          borderColor: (on ? cv('var(--border-str)', BORDER_STR) : cv('var(--border)', BORDER)) as any,
          backgroundColor: cv('var(--panel-raised)', theme.colors.surfaceAlt) as any,
          alignItems: 'center', justifyContent: 'center',
        }}>
          {on && <Text style={{ fontFamily: SANS, fontSize: 12, fontWeight: '700', color: cv('var(--fg)', FG) as any }}>✓</Text>}
        </View>
      </Pressable>
      {!!error && (
        <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--danger)', theme.colors.danger) as any, paddingHorizontal: 20, paddingBottom: 14 }}>{error}</Text>
      )}
    </Panel>
  )
}
