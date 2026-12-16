import React, { useEffect, useState } from 'react'
import { Platform, Text, View } from 'react-native'
import { theme } from '../../lib/theme'
import { SANS, FIELD_LABEL_TEXT, MONO_DATA } from '../../lib/fonts'
import { BarePanel as Panel, PANEL_TITLE } from './Panel'
import { TextInput } from './TextInput'
import { ModalBtn } from './ModalBtn'
import { startEventReplay, stopEventReplay, useEventReplay, useReplayAllowed } from '../../lib/eventReplay'
import { cv } from '../../lib/cv'

// Settings > Team, "Replay event as live" (owner, 2026-11-20; migration 179).
// Shown only when the server says so (event_replay_allowed: the support account,
// on an internal test team); the database refuses everyone else anyway.

const IS_WEB = Platform.OS === 'web'
const FG = cv('var(--fg)', theme.colors.textHi) as any
const MUTED = cv('var(--muted)', theme.colors.textMid) as any

const pad = (n: number) => String(n).padStart(2, '0')
function defaultStart(): string {
  const d = new Date(Date.now() + 30 * 60_000)
  d.setMinutes(Math.ceil(d.getMinutes() / 5) * 5)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}
/** "HH:MM" today on this device, or null. */
function todayAt(hhmm: string): Date | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim())
  if (!m || +m[1] > 23 || +m[2] > 59) return null
  const d = new Date(); d.setHours(+m[1], +m[2], 0, 0)
  return d
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <View style={{ flex: 1, minWidth: 120 }}><Text style={{ ...FIELD_LABEL_TEXT, color: MUTED, marginBottom: 6 }}>{label}</Text>{children}</View>
}

export function EventReplayPanel({ teamNumber }: { teamNumber: number }) {
  const allowed = useReplayAllowed(teamNumber)
  const replay = useEventReplay(teamNumber)
  const [eventKey, setEventKey] = useState('2025mdpas')
  const [asTeam, setAsTeam] = useState('4456')
  const [start, setStart] = useState(defaultStart)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => {
    if (!replay) return
    setEventKey(replay.event_key); setAsTeam(String(replay.as_team))
    const d = new Date(replay.starts_at); setStart(`${pad(d.getHours())}:${pad(d.getMinutes())}`)
  }, [replay?.event_key, replay?.as_team, replay?.starts_at])
  if (!allowed) return null

  async function go() {
    const at = todayAt(start)
    const team = Number(asTeam)
    if (!at) { setErr('Enter the start as a time, for example 14:30.'); return }
    if (!Number.isInteger(team) || team < 1 || team > 99999) { setErr('Enter the team to play as, for example 4456.'); return }
    setBusy(true); setErr('')
    setErr(await startEventReplay(teamNumber, eventKey, team, at))
    setBusy(false)
  }
  async function stop() {
    setBusy(true); setErr('')
    setErr(await stopEventReplay(teamNumber))
    setBusy(false)
  }

  return (
    <Panel style={{ marginTop: 16 }}>
      <View style={{ padding: 20, gap: 14 }} testID="event-replay-panel">
        <View style={{ gap: 4 }}>
          <Text style={{ ...PANEL_TITLE }}>Replay Event as Live</Text>
          <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 19, color: MUTED }}>
            Test teams only. Runs a past event's schedule today from the start time, so Match Day, Day Plan, My Schedule and scouting
            assignments treat it as live. Nothing is copied or saved anywhere but this setting. Screens show TEST REPLAY while it runs.
          </Text>
        </View>
        {!!replay && (
          <Text style={{ fontFamily: SANS, fontSize: 14, color: FG }} testID="event-replay-status">
            Running: <Text style={{ fontFamily: MONO_DATA }}>{replay.event_key}</Text> as team <Text style={{ fontFamily: MONO_DATA }}>{replay.as_team}</Text>, from{' '}
            <Text style={{ fontFamily: MONO_DATA }}>{new Date(replay.starts_at).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</Text>.
          </Text>
        )}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
          <Field label="Event key"><TextInput value={eventKey} onChangeText={setEventKey} autoCapitalize="none" autoCorrect={false} maxLength={21} testID="replay-event" /></Field>
          <Field label="Play as team"><TextInput value={asTeam} onChangeText={setAsTeam} keyboardType="number-pad" maxLength={5} testID="replay-as-team" /></Field>
          <Field label="Start today at"><TextInput value={start} onChangeText={setStart} placeholder="14:30" maxLength={5} testID="replay-start" /></Field>
        </View>
        {!!err && <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--danger)', '#E53935') as any }}>{err}</Text>}
        <View style={{ flexDirection: 'row', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          {!!replay && <ModalBtn label="TURN OFF" variant="secondary" onPress={stop} disabled={busy} />}
          <ModalBtn label={replay ? 'UPDATE REPLAY' : 'START REPLAY'} onPress={go} loading={busy} />
        </View>
      </View>
    </Panel>
  )
}
