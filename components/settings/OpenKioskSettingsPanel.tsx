// Settings > Hours & Attendance > Open Kiosk (migration 205; team admin only).
// The day's cutoff, the longest session, what a forgotten sign-out counts, and
// an optional open window. Times are in the team's time zone (from its TBA
// location). set_open_kiosk_settings() checks the caller and every value.
import { useEffect, useState } from 'react'
import { Text, View } from 'react-native'
import { cv } from '../../lib/cv'
import { SANS } from '../../lib/fonts'
import { theme } from '../../lib/theme'
import {
  DAY_LABELS, MAX_MINUTES_MAX, MAX_MINUTES_MIN, clockLabel, forgotSentence, parseClock,
  saveOpenKioskSettings, useOpenKioskSettings, type OpenKioskSettings,
} from '../../lib/openKiosk'
import { Panel } from '../ui/Panel'
import { TextInput } from '../ui/TextInput'
import { SettingsChip } from '../ui/SettingsRow'
import { PickChip } from '../ui/PickChip'
import { FieldLabel } from '../ui/FieldLabel'

const FG = theme.colors.textHi
const MUTED = theme.colors.textMid

export function OpenKioskSettingsPanel({ teamNumber }: { teamNumber: number }) {
  const { settings, loaded, reload } = useOpenKioskSettings(teamNumber)
  const [cutoff, setCutoff] = useState('')
  const [maxHours, setMaxHours] = useState('')
  const [policy, setPolicy] = useState<OpenKioskSettings['policy']>('zero')
  const [windowOn, setWindowOn] = useState(false)
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5])
  const [from, setFrom] = useState('')
  const [until, setUntil] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    if (!loaded) return
    setCutoff(clockLabel(settings.cutoff))
    setMaxHours(String(settings.maxMinutes / 60))
    setPolicy(settings.policy)
    setWindowOn(!!settings.windowDays)
    if (settings.windowDays) setDays(settings.windowDays)
    setFrom(settings.windowFrom ? clockLabel(settings.windowFrom) : '3:00 PM')
    setUntil(settings.windowUntil ? clockLabel(settings.windowUntil) : '9:00 PM')
  }, [loaded, settings])

  function edit<T>(set: (v: T) => void) {
    return (v: T) => { set(v); setError(''); setSaved(false) }
  }

  async function save() {
    const c = parseClock(cutoff)
    if (!c) { setError('Enter the cutoff like 10:00 PM or 22:00.'); return }
    const hours = Number(maxHours)
    const minutes = Math.round(hours * 60)
    if (!Number.isFinite(hours) || minutes < MAX_MINUTES_MIN || minutes > MAX_MINUTES_MAX) {
      setError(`The longest session is ${MAX_MINUTES_MIN / 60} to ${MAX_MINUTES_MAX / 60} hours.`); return
    }
    let wf: string | null = null
    let wu: string | null = null
    if (windowOn) {
      wf = parseClock(from)
      wu = parseClock(until)
      if (!wf || !wu) { setError('Enter the open hours like 3:00 PM or 15:00.'); return }
      if (days.length === 0) { setError('Pick at least one day.'); return }
    }
    setBusy(true)
    setError('')
    const err = await saveOpenKioskSettings(teamNumber, {
      cutoff: c, maxMinutes: minutes, policy,
      windowDays: windowOn ? days : null, windowFrom: wf, windowUntil: wu,
    })
    setBusy(false)
    if (err) { setError(err); return }
    setSaved(true)
    await reload()
  }

  const muted = { fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', MUTED) as any }
  const preview: OpenKioskSettings = {
    cutoff: parseClock(cutoff) ?? settings.cutoff,
    maxMinutes: Math.round((Number(maxHours) || settings.maxMinutes / 60) * 60),
    policy, windowDays: null, windowFrom: null, windowUntil: null,
  }

  return (
    <Panel>
      <View style={{ padding: 20, gap: 12 }} testID="open-kiosk-settings">
        <Text style={{ fontFamily: SANS, fontSize: 15, fontWeight: '500', color: cv('var(--fg)', FG) as any }}>Open Kiosk</Text>
        <Text style={muted}>
          An open kiosk signs students in and out without a meeting (Hours › Start Open Kiosk). Nobody stays signed in:
          a session ends at the day&rsquo;s cutoff or after the longest session, whichever comes first, and an adult reviews it.
          Times are in your team&rsquo;s time zone.
        </Text>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
          <View style={{ gap: 6, flexGrow: 1, flexBasis: 180 }}>
            <FieldLabel>Day&rsquo;s cutoff</FieldLabel>
            <TextInput value={cutoff} onChangeText={edit(setCutoff)} placeholder="10:00 PM" testID="open-settings-cutoff" accessibilityLabel="Day's cutoff" />
          </View>
          <View style={{ gap: 6, flexGrow: 1, flexBasis: 180 }}>
            <FieldLabel>Longest session (hours)</FieldLabel>
            <TextInput value={maxHours} onChangeText={edit(setMaxHours)} keyboardType="decimal-pad" placeholder="6" testID="open-settings-max" accessibilityLabel="Longest session in hours" />
          </View>
        </View>

        <View style={{ gap: 6 }}>
          <FieldLabel>When someone forgets to sign out</FieldLabel>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            <PickChip label="Counts nothing until fixed" active={policy === 'zero'} onPress={() => edit(setPolicy)('zero')} testID="open-settings-zero" />
            <PickChip label="Counts up to the sign-out" active={policy === 'count'} onPress={() => edit(setPolicy)('count')} testID="open-settings-count" />
          </View>
          <Text style={muted}>{forgotSentence(preview)}</Text>
        </View>

        <View style={{ gap: 6 }}>
          <FieldLabel>Open hours</FieldLabel>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            <PickChip label="Any time" active={!windowOn} onPress={() => edit(setWindowOn)(false)} testID="open-settings-anytime" />
            <PickChip label="Only set hours" active={windowOn} onPress={() => edit(setWindowOn)(true)} testID="open-settings-window" />
          </View>
          {windowOn && (
            <View style={{ gap: 10, paddingTop: 4 }}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {DAY_LABELS.map((d, i) => (
                  <PickChip key={d} label={d} active={days.includes(i)}
                    onPress={() => edit(setDays)(days.includes(i) ? days.filter((x) => x !== i) : [...days, i].sort())} />
                ))}
              </View>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
                <View style={{ gap: 6, flexGrow: 1, flexBasis: 160 }}>
                  <FieldLabel>From</FieldLabel>
                  <TextInput value={from} onChangeText={edit(setFrom)} placeholder="3:00 PM" accessibilityLabel="Open from" testID="open-settings-from" />
                </View>
                <View style={{ gap: 6, flexGrow: 1, flexBasis: 160 }}>
                  <FieldLabel>Until</FieldLabel>
                  <TextInput value={until} onChangeText={edit(setUntil)} placeholder="9:00 PM" accessibilityLabel="Open until" testID="open-settings-until" />
                </View>
              </View>
              <Text style={muted}>Outside these hours the kiosk says Closed. Anyone still signed in can sign out.</Text>
            </View>
          )}
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <SettingsChip label="SAVE" onPress={save} busy={busy} disabled={busy || !loaded} pulse={saved} testID="open-settings-save" />
          {saved && <Text style={muted}>Saved.</Text>}
        </View>
        {!!error && <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--danger)', theme.colors.danger) as any }}>{error}</Text>}
      </View>
    </Panel>
  )
}
