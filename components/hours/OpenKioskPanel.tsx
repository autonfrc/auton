// Hours > Open Kiosk (migration 205; adults only, shown in the adult Hours view).
// Start an open kiosk on this device at a location, see the team's running open
// kiosks and stop one, and review the sessions the hourly close ended (fix the
// times through adjust-signin, or keep them as they are). The database decides
// who may do each of these; this panel only offers them to adults.
import { useCallback, useEffect, useState } from 'react'
import { Text, View } from 'react-native'
import { router, useFocusEffect } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { cv } from '../../lib/cv'
import { SANS } from '../../lib/fonts'
import { theme } from '../../lib/theme'
import { startOpenKiosk } from '../../lib/kiosk'
import { fetchMemberNames } from '../../lib/memberNames'
import { FORMER_MEMBER } from '../../lib/formerMember'
import { useKioskLocationPick, useTeamLocations } from '../../lib/locations'
import {
  clockLabel, correctedTimes, forgotSentence, localClock, openAutoCloseLabel, parseClock,
  useOpenKioskSettings, windowSentence,
} from '../../lib/openKiosk'
import { formatDurationMinutes } from '../../supabase/functions/_shared/duration'
import { Panel } from '../ui/Panel'
import { SectionLabel } from '../ui/SectionLabel'
import { SettingsChip } from '../ui/SettingsRow'
import { ModalSheet, ModalBody } from '../ui/ModalSheet'
import { ModalBtn } from '../ui/ModalBtn'
import { FieldLabel } from '../ui/FieldLabel'
import { PickChip } from '../ui/PickChip'
import { TextInput } from '../ui/TextInput'

const FG = theme.colors.textHi
const MUTED = theme.colors.textMid
const BORDER = theme.colors.border

type RunningKiosk = { id: string; location_id: string | null; started_by: string | null; created_at: string; expires_at: string | null }
type ReviewRow = {
  id: string; user_id: string | null; clock_in_at: string; clock_out_at: string | null
  clock_out_source: string | null; location_name: string | null
}

function day(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
}
function time(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
}

export function OpenKioskPanel({ teamNumber }: { teamNumber: number }) {
  const { active: locations, archived } = useTeamLocations(teamNumber)
  // Students pick at the kiosk (206): the kiosk itself needs no location.
  const { pick: studentsPick } = useKioskLocationPick(teamNumber)
  const { settings } = useOpenKioskSettings(teamNumber)
  const [kiosks, setKiosks] = useState<RunningKiosk[]>([])
  const [reviews, setReviews] = useState<ReviewRow[]>([])
  const [names, setNames] = useState<Record<string, string>>({})
  const [error, setError] = useState('')

  const [startOpen, setStartOpen] = useState(false)
  const [pickedLocation, setPickedLocation] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState('')

  const [fixing, setFixing] = useState<ReviewRow | null>(null)
  const [fixIn, setFixIn] = useState('')
  const [fixOut, setFixOut] = useState('')
  const [fixBusy, setFixBusy] = useState(false)
  const [fixError, setFixError] = useState('')
  const [keepingId, setKeepingId] = useState<string | null>(null)

  const load = useCallback(async () => {
    const [k, r] = await Promise.all([
      supabase.from('kiosk_sessions')
        .select('id, location_id, started_by, created_at, expires_at')
        .eq('team_number', teamNumber).eq('mode', 'open').is('ended_at', null)
        .order('created_at'),
      supabase.from('signins')
        .select('id, user_id, clock_in_at, clock_out_at, clock_out_source, location_name, meetings!inner(team_number)')
        .eq('needs_review', true).eq('meetings.team_number', teamNumber)
        .order('clock_in_at', { ascending: false }).limit(100),
    ])
    const ks = (k.data ?? []) as RunningKiosk[]
    const rs = ((r.data ?? []) as unknown as ReviewRow[])
    setKiosks(ks)
    setReviews(rs)
    const ids = [...ks.map((x) => x.started_by), ...rs.map((x) => x.user_id)].filter((x): x is string => !!x)
    if (ids.length) {
      const got = await fetchMemberNames(ids)
      setNames(Object.fromEntries(Object.entries(got).map(([id, n]) => [id, n.display_name ?? FORMER_MEMBER])))
    }
  }, [teamNumber])

  useFocusEffect(useCallback(() => { void load() }, [load]))

  // One location: no choice to make.
  useEffect(() => {
    if (locations.length === 1) setPickedLocation(locations[0].id)
  }, [locations])

  const locationName = (id: string | null) =>
    [...locations, ...archived].find((l) => l.id === id)?.name ?? (locations.length > 0 ? 'Students pick' : 'No location')
  const nameOf = (id: string | null) => (id ? names[id] ?? FORMER_MEMBER : FORMER_MEMBER)

  async function start() {
    if (!studentsPick && locations.length > 0 && !pickedLocation) { setStartError('Pick the location this kiosk is at.'); return }
    setStarting(true)
    setStartError('')
    const r = await startOpenKiosk(teamNumber, !studentsPick && locations.length > 0 ? pickedLocation : null)
    setStarting(false)
    if (!r.ok) { setStartError(r.error); return }
    setStartOpen(false)
    router.replace('/kiosk')
  }

  async function stop(id: string) {
    setError('')
    const { data, error: err } = await supabase.rpc('kiosk_stop', { p_kiosk: id })
    if (err || !(data as { ok?: boolean } | null)?.ok) { setError('Could not stop the kiosk. Try again.'); return }
    setKiosks((prev) => prev.filter((k) => k.id !== id))
  }

  async function keep(row: ReviewRow) {
    setError('')
    setKeepingId(row.id)
    const { data, error: err } = await supabase.rpc('review_open_signin', { p_signin: row.id })
    setKeepingId(null)
    const r = data as { ok?: boolean; error?: string } | null
    if (err || !(r?.ok || r?.error === 'already')) { setError('Could not save. Try again.'); return }
    setReviews((prev) => prev.filter((x) => x.id !== row.id))
  }

  function openFix(row: ReviewRow) {
    setFixing(row)
    setFixIn(clockLabel(localClock(row.clock_in_at)))
    setFixOut('')
    setFixError('')
  }

  async function saveFix() {
    if (!fixing) return
    const inC = parseClock(fixIn)
    const outC = parseClock(fixOut)
    if (!inC || !outC) { setFixError('Enter times like 3:30 PM or 15:30.'); return }
    const times = correctedTimes(fixing.clock_in_at, inC, outC)
    if (!times) { setFixError('A session can be at most 24 hours long.'); return }
    setFixBusy(true)
    setFixError('')
    const { error: err } = await supabase.functions.invoke('adjust-signin', {
      body: { signin_id: fixing.id, ...times },
    })
    setFixBusy(false)
    if (err) { setFixError('Could not save the times. Try again.'); return }
    setFixing(null)
    setReviews((prev) => prev.filter((x) => x.id !== fixing.id))
  }

  const muted = { fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', MUTED) as any }
  const row = {
    flexDirection: 'row' as const, flexWrap: 'wrap' as const, alignItems: 'center' as const, gap: 8,
    paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
  }

  return (
    <>
      {reviews.length > 0 && (
        <View testID="open-review">
          <SectionLabel>{`Needs Review (${reviews.length})`}</SectionLabel>
          <Panel>
            <View style={{ paddingHorizontal: 16, paddingTop: 6, paddingBottom: 12 }}>
              <Text style={[muted, { paddingVertical: 6 }]}>
                {settings.policy === 'count'
                  ? 'Open-hours sessions that did not end at the kiosk: signed out automatically (counted up to that point) or on the student’s own phone. Fix the times if you know them, or keep them.'
                  : 'Open-hours sessions that did not end at the kiosk. One signed out automatically counts no time until you fix the times; one signed out on the student’s own phone counts as recorded. Fix the times, or keep them.'}
              </Text>
              {reviews.map((r) => {
                const minutes = r.clock_out_at ? Math.round((Date.parse(r.clock_out_at) - Date.parse(r.clock_in_at)) / 60_000) : 0
                return (
                  <View key={r.id} style={row}>
                    <View style={{ flex: 1, minWidth: 180, gap: 2 }}>
                      <Text numberOfLines={1} style={{ fontFamily: SANS, fontSize: 15, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>{nameOf(r.user_id)}</Text>
                      <Text style={muted}>
                        {`${day(r.clock_in_at)} · signed in ${time(r.clock_in_at)}${r.location_name ? ` · ${r.location_name}` : ''}`}
                      </Text>
                      <Text style={muted}>
                        {`${openAutoCloseLabel(r.clock_out_source) ?? 'Signed out automatically'} · counts ${minutes > 0 ? formatDurationMinutes(minutes) : 'no time'}`}
                      </Text>
                    </View>
                    <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                      <SettingsChip label="FIX TIMES" onPress={() => openFix(r)} testID="open-review-fix" />
                      <SettingsChip label="KEEP AS IS" onPress={() => keep(r)} busy={keepingId === r.id} disabled={keepingId !== null} testID="open-review-keep" />
                    </View>
                  </View>
                )
              })}
            </View>
          </Panel>
        </View>
      )}

      <View testID="open-kiosk">
        <SectionLabel>Open Kiosk</SectionLabel>
        <Panel>
          <View style={{ padding: 16, gap: 10 }}>
            <Text style={muted}>
              A sign-in kiosk for times without a meeting, like an open shop. Students sign in and out with their PIN.
            </Text>
            <Text style={muted}>{forgotSentence(settings)}</Text>
            <Text style={muted}>{`Open: ${windowSentence(settings)}.`}</Text>
            <View style={{ flexDirection: 'row' }}>
              <SettingsChip label="START OPEN KIOSK" onPress={() => { setStartError(''); setStartOpen(true) }} testID="open-kiosk-start" />
            </View>
            {kiosks.length > 0 && (
              <View style={{ borderTopWidth: 1, borderTopColor: cv('var(--border)', BORDER) as any }}>
                {kiosks.map((k) => (
                  <View key={k.id} style={row}>
                    <View style={{ flex: 1, minWidth: 180, gap: 2 }}>
                      <Text numberOfLines={1} style={{ fontFamily: SANS, fontSize: 15, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>{locationName(k.location_id)}</Text>
                      <Text style={muted}>
                        {`Started by ${nameOf(k.started_by)} · runs until ${k.expires_at ? day(k.expires_at) : '—'}`}
                      </Text>
                    </View>
                    <SettingsChip label="STOP" danger onPress={() => stop(k.id)} testID="open-kiosk-stop" />
                  </View>
                ))}
              </View>
            )}
            {!!error && <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--danger)', theme.colors.danger) as any }}>{error}</Text>}
          </View>
        </Panel>
      </View>

      <ModalSheet
        visible={startOpen}
        onClose={() => setStartOpen(false)}
        busy={starting}
        title="Start Open Kiosk on This Device?"
        error={startError || null}
        footer={(
          <>
            <ModalBtn label="CANCEL" variant="secondary" onPress={() => setStartOpen(false)} disabled={starting} />
            <ModalBtn label={starting ? 'STARTING…' : 'START KIOSK'} variant="destructive" onPress={start} disabled={starting} loading={starting} />
          </>
        )}
      >
        <ModalBody>
          You will be signed out here, and this device will only sign students in and out, with their PIN. Any adult on the team can exit it with their own email and password. It runs for 30 days, and an adult can renew it on the device.
        </ModalBody>
        <ModalBody>{forgotSentence(settings)}</ModalBody>
        {locations.length > 0 && studentsPick && (
          <ModalBody>Each student picks their location when they sign in.</ModalBody>
        )}
        {locations.length > 0 && !studentsPick && (
          <View style={{ gap: 6 }}>
            <FieldLabel>Location</FieldLabel>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {locations.map((l) => (
                <PickChip key={l.id} label={l.name} active={pickedLocation === l.id}
                  onPress={() => { setPickedLocation(l.id); setStartError('') }} />
              ))}
            </View>
          </View>
        )}
      </ModalSheet>

      <ModalSheet
        visible={fixing !== null}
        onClose={() => setFixing(null)}
        busy={fixBusy}
        title={`Fix Times — ${fixing ? nameOf(fixing.user_id) : ''}`}
        error={fixError || null}
        footer={(
          <>
            <ModalBtn label="CANCEL" variant="secondary" onPress={() => setFixing(null)} disabled={fixBusy} />
            <ModalBtn label={fixBusy ? 'SAVING…' : 'SAVE'} variant="neutral" onPress={saveFix} disabled={fixBusy} loading={fixBusy} />
          </>
        )}
      >
        <ModalBody>{fixing ? `${day(fixing.clock_in_at)}. Times like 3:30 PM or 15:30. A sign-out earlier than the sign-in means the next day.` : ''}</ModalBody>
        <FieldLabel>Signed in</FieldLabel>
        <TextInput value={fixIn} onChangeText={(t) => { setFixIn(t); setFixError('') }} placeholder="3:30 PM" testID="open-fix-in" />
        <FieldLabel>Signed out</FieldLabel>
        <TextInput value={fixOut} onChangeText={(t) => { setFixOut(t); setFixError('') }} placeholder="6:00 PM" testID="open-fix-out" onSubmitEditing={saveFix} />
      </ModalSheet>
    </>
  )
}
