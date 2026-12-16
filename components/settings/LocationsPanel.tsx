// Settings > Hours & Attendance > Locations (migration 204, owner 2026-12-16).
// The team admin and mentors add, rename, reorder and archive the places where
// the team signs in. Archived locations leave the pickers; old sign-ins keep
// the name they were made with. The database decides who may change them
// (is_team_adult), the 30-location limit and the name rules.
import { useState } from 'react'
import { Text, View } from 'react-native'
import { cv } from '../../lib/cv'
import { SANS } from '../../lib/fonts'
import { theme } from '../../lib/theme'
import { supabase } from '../../lib/supabase'
import { cleanLocationName, LOCATION_NAME_MAX, moveLocation, useTeamLocations, type TeamLocation } from '../../lib/locations'
import { Panel } from '../ui/Panel'
import { TextInput } from '../ui/TextInput'
import { SettingsChip } from '../ui/SettingsRow'
import { ModalSheet, ModalBody } from '../ui/ModalSheet'
import { ModalBtn } from '../ui/ModalBtn'

const FG = theme.colors.textHi
const MUTED = theme.colors.textMid
const BORDER = theme.colors.border

function errorText(e: { code?: string; message?: string } | null): string {
  if (!e) return ''
  if (e.code === '23505') return 'A location with that name already exists.'
  if (e.message?.includes('at most 30')) return 'A team can have at most 30 locations in use.'
  if (e.message?.includes('Content not allowed')) return "That name isn't allowed."
  return 'Could not save. Try again.'
}

export function LocationsPanel({ teamNumber }: { teamNumber: number }) {
  const { active, archived, loaded, reload } = useTeamLocations(teamNumber)
  const [newName, setNewName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null)
  const [archiving, setArchiving] = useState<TeamLocation | null>(null)
  const [showArchived, setShowArchived] = useState(false)

  async function run(fn: () => PromiseLike<{ error: { code?: string; message?: string } | null }>) {
    setBusy(true)
    setError('')
    const { error: err } = await fn()
    setBusy(false)
    if (err) { setError(errorText(err)); return false }
    await reload()
    return true
  }

  async function add() {
    const name = cleanLocationName(newName)
    if (!name) { setError(`A name is 1 to ${LOCATION_NAME_MAX} characters.`); return }
    const sort = active.length ? Math.max(...active.map((l) => l.sort)) + 1 : 0
    if (await run(() => supabase.from('team_locations').insert({ team_number: teamNumber, name, sort: Math.min(sort, 10000) }))) setNewName('')
  }

  async function rename() {
    if (!editing) return
    const name = cleanLocationName(editing.name)
    if (!name) { setError(`A name is 1 to ${LOCATION_NAME_MAX} characters.`); return }
    if (await run(() => supabase.from('team_locations').update({ name }).eq('id', editing.id))) setEditing(null)
  }

  async function move(id: string, dir: -1 | 1) {
    const next = moveLocation(active, id, dir)
    if (next === active) return
    const changed = next.filter((l) => active.find((a) => a.id === l.id)?.sort !== l.sort)
    await run(async () => {
      for (const l of changed) {
        const { error: err } = await supabase.from('team_locations').update({ sort: l.sort }).eq('id', l.id)
        if (err) return { error: err }
      }
      return { error: null }
    })
  }

  async function setArchived(l: TeamLocation, on: boolean) {
    const ok = await run(() => supabase.from('team_locations').update({ archived_at: on ? new Date().toISOString() : null }).eq('id', l.id))
    if (ok) setArchiving(null)
  }

  return (
    <Panel>
      <View style={{ padding: 20, gap: 12 }}>
        <Text style={{ fontFamily: SANS, fontSize: 15, fontWeight: '500', color: cv('var(--fg)', FG) as any }}>Locations</Text>
        <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', MUTED) as any }}>
          Where your team signs in, like the shop or the school. Once you add one, students pick a location when they
          clock in, and each kiosk is started at one. Hours can then be split by location.
        </Text>

        {loaded && active.length === 0 && (
          <Text testID="locations-empty" style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any }}>
            No locations yet. Sign-ins work without one until you add one.
          </Text>
        )}

        {active.length > 0 && (
          <View style={{ borderTopWidth: 1, borderTopColor: cv('var(--border)', BORDER) as any }}>
            {active.map((l, i) => (
              <View key={l.id} testID={`location-row-${i}`} style={{
                flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, paddingVertical: 10,
                borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
              }}>
                {editing?.id === l.id ? (
                  <>
                    <TextInput
                      value={editing.name}
                      onChangeText={(t) => { setEditing({ id: l.id, name: t }); setError('') }}
                      maxLength={LOCATION_NAME_MAX}
                      accessibilityLabel="Location name"
                      testID="location-rename-input"
                      style={{ flex: 1, minWidth: 160 }}
                      onSubmitEditing={rename}
                    />
                    <SettingsChip label="SAVE" onPress={rename} disabled={busy} testID="location-rename-save" />
                    <SettingsChip label="CANCEL" onPress={() => { setEditing(null); setError('') }} disabled={busy} />
                  </>
                ) : (
                  <>
                    <Text numberOfLines={1} style={{ flex: 1, minWidth: 120, fontFamily: SANS, fontSize: 15, color: cv('var(--fg)', FG) as any }}>{l.name}</Text>
                    <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
                      <SettingsChip label="UP" onPress={() => move(l.id, -1)} disabled={busy || i === 0} />
                      <SettingsChip label="DOWN" onPress={() => move(l.id, 1)} disabled={busy || i === active.length - 1} />
                      <SettingsChip label="RENAME" onPress={() => { setEditing({ id: l.id, name: l.name }); setError('') }} disabled={busy} />
                      <SettingsChip label="ARCHIVE" danger onPress={() => setArchiving(l)} disabled={busy} testID={`location-archive-${i}`} />
                    </View>
                  </>
                )}
              </View>
            ))}
          </View>
        )}

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <TextInput
            value={newName}
            onChangeText={(t) => { setNewName(t); setError('') }}
            maxLength={LOCATION_NAME_MAX}
            placeholder="New location, like Shop"
            accessibilityLabel="New location name"
            testID="location-new-input"
            style={{ flex: 1, minWidth: 180 }}
            onSubmitEditing={add}
          />
          <SettingsChip label="ADD" onPress={add} disabled={busy || !cleanLocationName(newName)} testID="location-add" />
        </View>
        {!!error && <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--danger)', theme.colors.danger) as any }}>{error}</Text>}

        {archived.length > 0 && (
          <View style={{ gap: 8 }}>
            <View style={{ flexDirection: 'row' }}>
              <SettingsChip label={showArchived ? 'HIDE ARCHIVED' : `ARCHIVED (${archived.length})`} onPress={() => setShowArchived(!showArchived)} />
            </View>
            {showArchived && archived.map((l) => (
              <View key={l.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <Text numberOfLines={1} style={{ flex: 1, minWidth: 120, fontFamily: SANS, fontSize: 14, color: cv('var(--muted)', MUTED) as any }}>{l.name}</Text>
                <SettingsChip label="RESTORE" onPress={() => setArchived(l, false)} disabled={busy} />
              </View>
            ))}
          </View>
        )}
      </View>

      <ModalSheet
        visible={archiving !== null}
        onClose={() => !busy && setArchiving(null)}
        title="Archive Location?"
        busy={busy}
        error={error || null}
        footer={<>
          <ModalBtn label="CANCEL" variant="secondary" onPress={() => setArchiving(null)} disabled={busy} />
          <ModalBtn label="ARCHIVE" variant="destructive" onPress={() => archiving && setArchived(archiving, true)} loading={busy} />
        </>}
      >
        <ModalBody>
          {archiving?.name} leaves the location pickers. Past sign-ins keep its name. You can restore it later.
        </ModalBody>
      </ModalSheet>
    </Panel>
  )
}
