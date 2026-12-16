// Settings > Team Data, team admin only (migration 192): auditors and the message archive.
//
// An auditor (for example a district or school official) reads ALL of the team's
// chat and the archive of unsent and edited messages, and nothing else. At most two. The
// team admin creates a one-time code (shown once, valid 7 days); the auditor
// uses it at sign-up ("I have an auditor code") or from an account on no team.
import React, { useCallback, useEffect, useState } from 'react'
import { Text, View } from 'react-native'
import { MONO_DATA, SANS } from '../../lib/fonts'
import { theme } from '../../lib/theme'
import { cv } from '../../lib/cv'
import { BarePanel as Panel } from './Panel'
import { ModalSheet, ModalBody } from './ModalSheet'
import { ModalBtn } from './ModalBtn'
import { SettingsChip, SettingsRow } from './SettingsRow'
import { SectionLabel } from './SectionLabel'
import { MessageArchiveList } from './MessageArchiveList'
import {
  MAX_AUDITORS, auditorError, createAuditorInvite, formatAuditorCode, inviteState, loadAuditors, removeAuditor, revokeAuditorInvite,
  type AuditorInvite, type AuditorRow,
} from '../../lib/auditors'
import { fetchMemberNames } from '../../lib/memberNames'
import { FORMER_MEMBER } from '../../lib/formerMember'

const note = { fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', theme.colors.textMid) as any }
const err = { ...note, color: cv('var(--danger)', theme.colors.danger) as any }

export function AuditorsPanel({ teamNumber }: { teamNumber: number }) {
  const [auditors, setAuditors] = useState<AuditorRow[]>([])
  const [invites, setInvites] = useState<AuditorInvite[]>([])
  const [names, setNames] = useState<Record<string, string>>({})
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [code, setCode] = useState<string | null>(null)
  const [removing, setRemoving] = useState<AuditorRow | null>(null)

  const load = useCallback(async () => {
    try {
      const r = await loadAuditors(teamNumber)
      setAuditors(r.auditors)
      setInvites(r.invites)
      const found = await fetchMemberNames(r.auditors.map((a) => a.user_id))
      const n: Record<string, string> = {}
      for (const a of r.auditors) n[a.user_id] = found[a.user_id]?.display_name ?? FORMER_MEMBER
      setNames(n)
      setError('')
    } catch (e) {
      setError(String(e).replace('Error: ', ''))
    }
    setLoaded(true)
  }, [teamNumber])
  useEffect(() => { load() }, [load])

  const open = invites.filter((i) => inviteState(i) === 'open')
  const full = auditors.length >= MAX_AUDITORS

  async function invite() {
    setBusy(true)
    const r = await createAuditorInvite(teamNumber)
    setBusy(false)
    if (!r.ok) { setError(auditorError(r.error)); return }
    setCode(r.code)
    load()
  }
  async function revoke(id: string) {
    const r = await revokeAuditorInvite(id)
    if (!r.ok) setError(auditorError(r.error))
    load()
  }
  async function confirmRemove() {
    if (!removing) return
    setBusy(true)
    const r = await removeAuditor(teamNumber, removing.user_id)
    setBusy(false)
    if (!r.ok) { setError(auditorError(r.error)); return }
    setRemoving(null)
    load()
  }

  return (
    <View testID="auditors-panel" style={{ gap: 12 }}>
      <SectionLabel>Auditors</SectionLabel>
      <Panel>
        <View style={{ padding: 20, gap: 8 }}>
          <Text style={note}>
            An auditor, for example a district or school official, can read all of your team's chat (every channel, announcements and chat files) and the archive of unsent and edited messages. Nothing else: no hours, scouting, files outside chat or roster. Auditors can't post. At most {MAX_AUDITORS}.
          </Text>
        </View>
        {loaded && auditors.map((a, i) => (
          <SettingsRow key={a.user_id} label={names[a.user_id] ?? FORMER_MEMBER} hint={`Auditor since ${new Date(a.created_at).toLocaleDateString()}`} first={i === 0}>
            <SettingsChip testID="auditor-remove" label="REMOVE" danger onPress={() => setRemoving(a)} />
          </SettingsRow>
        ))}
        {loaded && open.map((i) => (
          <SettingsRow key={i.id} label="Invite waiting" hint={`Code works until ${new Date(i.expires_at).toLocaleDateString()}`}>
            <SettingsChip testID="auditor-revoke" label="REVOKE" danger onPress={() => revoke(i.id)} />
          </SettingsRow>
        ))}
        <SettingsRow label="Invite an auditor" hint={full ? `Your team has ${MAX_AUDITORS} auditors.` : 'Creates a one-time code, valid for 7 days. You see it once.'}>
          <SettingsChip testID="auditor-invite" label="CREATE CODE" busy={busy && !removing} disabled={full || !loaded} onPress={invite} />
        </SettingsRow>
        {!!error && <View style={{ paddingHorizontal: 20, paddingBottom: 16 }}><Text testID="auditors-error" style={err}>{error}</Text></View>}
      </Panel>

      <SectionLabel>Message Archive</SectionLabel>
      <Panel>
        <View style={{ padding: 20 }}>
          <MessageArchiveList teamNumber={teamNumber} testID="admin-archive" />
        </View>
      </Panel>

      <ModalSheet
        visible={!!code}
        onClose={() => setCode(null)}
        title="Auditor Code"
        footer={<ModalBtn label="DONE" onPress={() => setCode(null)} />}
      >
        <ModalBody>Give this code to the auditor. They sign up at app.autonfrc.com with "I have an auditor code", or enter it from an account that isn't on a team. It works once, for 7 days, and you won't see it again.</ModalBody>
        <Text testID="auditor-code" selectable style={{ fontFamily: MONO_DATA, fontSize: 24, letterSpacing: 2, color: cv('var(--fg)', theme.colors.textHi) as any }}>
          {code ? formatAuditorCode(code) : ''}
        </Text>
      </ModalSheet>

      <ModalSheet
        visible={!!removing}
        onClose={() => setRemoving(null)}
        title="Remove Auditor"
        busy={busy}
        footer={<>
          <ModalBtn label="CANCEL" variant="secondary" onPress={() => setRemoving(null)} />
          <ModalBtn label="REMOVE" variant="destructive" loading={busy} onPress={confirmRemove} />
        </>}
      >
        <ModalBody>{`${removing ? names[removing.user_id] ?? FORMER_MEMBER : ''} will lose access to your team's chat at once. Their account is deleted in 30 days unless it joins a team or is invited again.`}</ModalBody>
      </ModalSheet>
    </View>
  )
}
