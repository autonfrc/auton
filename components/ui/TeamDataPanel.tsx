// The team admin's Team Data controls in Settings (CTO feedback Phase 4):
// contract end date, export, and "Delete all team data". Everything goes
// through the team-data Edge Function, which re-checks that the caller is the
// team admin; teams.contract_end_date is not readable by clients directly.
import { BUTTON_FILL } from '../../lib/buttonStyles'
import { SettingsChip, SettingsRow } from './SettingsRow'
import React, { useCallback, useEffect, useState } from 'react'
import { Platform, Pressable, Text, View } from 'react-native'
import { supabase } from '../../lib/supabase'
import { readFnPayload } from '../../lib/fnError'
import { MONO_LABEL, SANS } from '../../lib/fonts'
import { theme } from '../../lib/theme'
import { addDays, isoDate, validContractEndDate, wipeConfirmed } from '../../supabase/functions/_shared/lifecycleRules'
import { BarePanel as Panel } from './Panel'
import { ModalSheet, ModalBody } from './ModalSheet'
import { ModalBtn } from './ModalBtn'
import { DateField } from './DateField'
import { TextInput } from './TextInput'
import { Spinner } from './Spinner'
import { openExternal, SupportText } from './ExternalLink'
import { cv } from '../../lib/cv'
import { usePageState } from '../../lib/pageState'

const IS_WEB = Platform.OS === 'web'

type StoredExport = { export_id: string; reason: 'in_app' | 'contract_end'; parts: number; created_at: string; expires_at: string }
type Status = { contract_end_date: string | null; wipe_on: string | null; exports: StoredExport[] }
type Link = { part: number; parts: number; url: string }

function longDate(d: string): string {
  const date = new Date(d.length === 10 ? `${d}T12:00:00Z` : d)
  return date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: d.length === 10 ? 'UTC' : undefined })
}

function Chip({ label, onPress, testID, danger, disabled }: {
  label: string; onPress: () => void; testID?: string; danger?: boolean; disabled?: boolean
}) {
  // Destructive (polish v2): neutral at rest, red on hover, focus or press.
  const [hot, setHot] = useState({ h: false, f: false, p: false })
  const red = !!danger && !disabled && (hot.h || hot.f || hot.p)
  return (
    <Pressable
      testID={testID}
      onPress={disabled ? undefined : onPress}
      disabled={disabled}
      onHoverIn={() => setHot(v => ({ ...v, h: true }))}
      onHoverOut={() => setHot(v => ({ ...v, h: false }))}
      onFocus={() => setHot(v => ({ ...v, f: true }))}
      onBlur={() => setHot(v => ({ ...v, f: false }))}
      onPressIn={() => setHot(v => ({ ...v, p: true }))}
      onPressOut={() => setHot(v => ({ ...v, p: false }))}
      style={({ pressed }) => ({
        alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center',
        paddingVertical: 6, paddingHorizontal: 12, borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control,
        borderColor: (red ? cv('var(--danger)', theme.colors.danger) : cv('var(--border-str)', theme.colors.borderHighlight)) as any,
        opacity: disabled ? 0.4 : pressed ? 0.7 : 1,
      })}
    >
      <Text style={{
        fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5,
        color: (red ? cv('var(--danger)', theme.colors.danger) : cv('var(--fg)', theme.colors.textHi)) as any,
      }}>
        {label}
      </Text>
    </Pressable>
  )
}

function PanelOrBare({ bare, children }: { bare: boolean; children: React.ReactNode }) {
  return bare ? <>{children}</> : <Panel>{children}</Panel>
}

function Section({ title, children, last }: { title: string; children: React.ReactNode; last?: boolean }) {
  return (
    <View style={{
      paddingHorizontal: 20, paddingVertical: 16, gap: 8,
      borderBottomWidth: last ? 0 : 1, borderBottomColor: cv('var(--border)', theme.colors.border) as any,
    }}>
      <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--muted)', theme.colors.textMid) as any }}>
        {title}
      </Text>
      {children}
    </View>
  )
}

const body = { fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', theme.colors.textMid) as any }
const value = { fontFamily: SANS, fontSize: 15, fontWeight: '500' as const, color: cv('var(--fg)', theme.colors.textHi) as any }

// part (Settings v3, polish v2): 'records' = contract end + export (the Team
// Data section); 'delete' = only the delete-all row (the Leave & Delete
// section, where every destructive action lives). Default: all of it.
export function TeamDataPanel({ teamNumber, onWiped, part = 'all' }: {
  teamNumber: number; onWiped: () => void | Promise<void>; part?: 'all' | 'records' | 'delete'
}) {
  // Remembered in MEMORY only per user and team (owner, 2026-11-27): a return
  // visit paints at once; the load below refreshes it.
  const [status, setStatus] = usePageState<Status | null>(`settings:teamData:${teamNumber}`, null)
  const [loadError, setLoadError] = useState('')

  const [dateModal, setDateModal] = useState(false)
  const [dateValue, setDateValue] = useState('')
  const [dateError, setDateError] = useState('')
  const [dateSaving, setDateSaving] = useState(false)

  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState('')
  const [links, setLinks] = useState<Link[]>([])

  const [wipeModal, setWipeModal] = useState(false)
  const [typed, setTyped] = useState('')
  const [wiping, setWiping] = useState(false)
  const [wipeError, setWipeError] = useState('')

  const call = useCallback(async (payload: Record<string, unknown>) => {
    const { data, error } = await supabase.functions.invoke('team-data', { body: { team_number: teamNumber, ...payload } })
    const res = await readFnPayload(data, error)
    if (error || !res || res.error) throw new Error(res?.error ?? 'Something went wrong. Try again.')
    return res
  }, [teamNumber])

  const load = useCallback(async () => {
    try {
      setStatus(await call({ action: 'status' }) as Status)
      setLoadError('')
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e))
    }
  }, [call])

  useEffect(() => { load() }, [load])

  const today = isoDate(new Date())

  async function saveDate(next: string | null) {
    const checked = validContractEndDate(next, today)
    if (checked === 'invalid') { setDateError('Choose a date after today.'); return }
    setDateSaving(true)
    setDateError('')
    try {
      setStatus(await call({ action: 'set_contract_end', date: checked }) as Status)
      setDateModal(false)
    } catch (e) {
      setDateError(e instanceof Error ? e.message : String(e))
    } finally {
      setDateSaving(false)
    }
  }

  async function runExport() {
    setExporting(true)
    setExportError('')
    setLinks([])
    try {
      const res = await call({ action: 'export' })
      setLinks(res.links as Link[])
      load()
    } catch (e) {
      setExportError(e instanceof Error ? e.message : String(e))
    } finally {
      setExporting(false)
    }
  }

  async function downloadStored(exportId: string) {
    setExportError('')
    try {
      const res = await call({ action: 'export_links', export_id: exportId })
      const list = res.links as Link[]
      setLinks(list)
      if (list.length === 1) openExternal(list[0].url)
    } catch (e) {
      setExportError(e instanceof Error ? e.message : String(e))
    }
  }

  async function runWipe() {
    if (!wipeConfirmed(typed, teamNumber)) return
    setWiping(true)
    setWipeError('')
    try {
      await call({ action: 'wipe', confirm_team_number: typed.trim() })
      setWipeModal(false)
      await onWiped()
    } catch (e) {
      setWipeError(e instanceof Error ? e.message : String(e))
      setWiping(false)
    }
  }

  const end = status?.contract_end_date ?? null
  const contractExports = (status?.exports ?? []).filter((x) => x.reason === 'contract_end')

  return (
    <View testID="team-data-panel">
    <PanelOrBare bare={part === 'delete'}>
      {part !== 'delete' && <>
      <Section title="CONTRACT END">
        {!status && !loadError ? <Spinner size="small" style={{ alignSelf: 'flex-start' }} /> : (
          <>
            <Text testID="team-data-contract-date" style={end ? value : body}>
              {end ? longDate(end) : 'Not set'}
            </Text>
            <Text style={body}>
              {end
                ? `On this date AUTON makes a full export of your team's data for you to download. All team data is deleted 30 days later, on ${longDate(status?.wipe_on ?? addDays(end, 30))}. Change the date to keep using AUTON.`
                : "Optional. If your school's agreement with AUTON ends on a date, set it here: you get reminders 30 and 7 days before, a full export on the date, and the team's data is deleted 30 days after it."}
            </Text>
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              <Chip
                testID="team-data-set-contract"
                label={end ? 'CHANGE DATE' : 'SET DATE'}
                onPress={() => { setDateValue(end ?? ''); setDateError(''); setDateModal(true) }}
              />
              {!!end && <Chip testID="team-data-clear-contract" label="CLEAR" onPress={() => saveDate(null)} />}
            </View>
          </>
        )}
        {!!loadError && <SupportText style={{ ...body, color: cv('var(--danger)', theme.colors.danger) as any }}>{loadError}</SupportText>}
      </Section>

      <Section title="EXPORT TEAM DATA">
        <Text style={body}>
          Every record your team has in AUTON, as JSON and CSV files, plus the team's uploaded files, in one zip (several for a large team). Download links work for an hour; the copy is deleted after a day.
        </Text>
        {contractExports.map((x) => (
          <View key={x.export_id} style={{ gap: 6 }}>
            <Text testID="team-data-contract-export" style={value}>
              Data-return export ready until {longDate(x.expires_at)}
            </Text>
            <Chip label="DOWNLOAD" onPress={() => downloadStored(x.export_id)} testID="team-data-contract-export-download" />
          </View>
        ))}
        {exporting ? (
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
            <Spinner size="small" />
            <Text style={body}>Building the export. This can take a minute.</Text>
          </View>
        ) : (
          <Chip testID="team-data-export" label="EXPORT TEAM DATA" onPress={runExport} />
        )}
        {links.map((l) => (
          <Chip
            key={l.part}
            testID={`team-data-export-link-${l.part}`}
            label={l.parts > 1 ? `DOWNLOAD PART ${l.part} OF ${l.parts}` : 'DOWNLOAD ZIP'}
            onPress={() => openExternal(l.url)}
          />
        ))}
        {!!exportError && <SupportText testID="team-data-export-error" style={{ ...body, color: cv('var(--danger)', theme.colors.danger) as any }}>{exportError}</SupportText>}
      </Section>
      </>}

      {part === 'delete' && (
        <SettingsRow
          label="Delete all team data"
          hint={`Everything your team has in AUTON. Team ${teamNumber} returns to unclaimed. Export it first in Team Data if you want a copy.`}
        >
          <SettingsChip testID="team-data-wipe" label="DELETE TEAM DATA" danger onPress={() => { setTyped(''); setWipeError(''); setWipeModal(true) }} />
        </SettingsRow>
      )}
      {part === 'all' && <Section title="DELETE ALL TEAM DATA" last>
        <Text style={body}>
          Deletes everything your team has in AUTON and returns Team {teamNumber} to unclaimed. Export first if you want a copy.
        </Text>
        <Chip
          testID="team-data-wipe"
          label="DELETE ALL TEAM DATA"
          danger
          onPress={() => { setTyped(''); setWipeError(''); setWipeModal(true) }}
        />
      </Section>}

      <ModalSheet
        visible={dateModal}
        onClose={() => setDateModal(false)}
        busy={dateSaving}
        title="Contract End Date"
        error={dateError}
        footer={<>
          <ModalBtn label="CANCEL" variant="secondary" onPress={() => setDateModal(false)} disabled={dateSaving} />
          <ModalBtn label="SAVE" onPress={() => saveDate(dateValue || null)} loading={dateSaving} disabled={!dateValue} />
        </>}
      >
        <ModalBody style={{ marginBottom: 12 }}>
          A date after today. Reminders go to you 30 and 7 days before it.
        </ModalBody>
        <DateField value={dateValue} onChange={setDateValue} min={addDays(today, 1)} testID="contract-date-input" />
      </ModalSheet>

      <ModalSheet
        visible={wipeModal}
        onClose={() => setWipeModal(false)}
        busy={wiping}
        title="Delete all team data?"
        error={wipeError}
        footer={<>
          <ModalBtn label="CANCEL" variant="secondary" onPress={() => setWipeModal(false)} disabled={wiping} />
          <ModalBtn
            label="DELETE ALL DATA"
            variant="destructive"
            onPress={runWipe}
            loading={wiping}
            disabled={!wipeConfirmed(typed, teamNumber)}
          />
        </>}
      >
        <ModalBody testID="wipe-modal-body">
          This permanently deletes all of Team {teamNumber}'s data: meetings and hours, chat, announcements, scouting, projects, the build log, budget, files and photos, parent contacts, student and mentor codes and invite links. Team {teamNumber} goes back to unclaimed.
        </ModalBody>
        <ModalBody style={{ marginTop: 10 }}>
          Every member, you included, leaves the team. Their accounts are deleted after 30 days unless they join another team. This cannot be undone.
        </ModalBody>
        <View style={{ marginTop: 12 }}>
          <Chip testID="wipe-export-first" label="EXPORT FIRST" onPress={() => { setWipeModal(false); runExport() }} disabled={wiping} />
        </View>
        <Text style={{ ...body, marginTop: 16, marginBottom: 6 }}>Type {teamNumber} to confirm.</Text>
        <TextInput
          testID="wipe-confirm-input"
          value={typed}
          onChangeText={setTyped}
          // Empty-looking on purpose: the team number as a placeholder read as
          // already typed. The confirm stays disabled until it matches.
          placeholder="Team number"
          keyboardType="number-pad"
          autoCorrect={false}
          editable={!wiping}
        />
      </ModalSheet>
    </PanelOrBare>
    </View>
  )
}
