// Settings > Safety (CTO feedback Phase 5, migration 153).
//
//   Any safety contact: a link to /safety.
//   The team admin also manages who gets safety alerts:
//     - safety contacts: the team admin always, plus approved adult mentors the
//       team admin adds. They see flags in the app and get a content-free email.
//     - outside addresses (e.g. a school counselor), at most three. They get
//       only "A safety alert was raised on your team in AUTON; the team admin
//       has been notified." and never see a flag.
// Renders nothing for a member who is neither.
import { BUTTON_FILL } from '../../lib/buttonStyles'
import { SkeletonBar } from './SkeletonBar'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Platform, Pressable, Text, View } from 'react-native'
import { router } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { MONO_LABEL, SANS } from '../../lib/fonts'
import { theme } from '../../lib/theme'
import { BarePanel as Panel } from './Panel'
import { ModalSheet, ModalBody } from './ModalSheet'
import { ModalBtn } from './ModalBtn'
import { TextInput } from './TextInput'
import { cv } from '../../lib/cv'
import { useMembershipWatch, useOnSensitiveLost, useSensitiveAllowed, useSensitiveQueryFailed, useSensitiveReload, useSensitiveState } from '../../lib/sensitiveState'
import { useTeam } from '../../lib/useTeam'

const IS_WEB = Platform.OS === 'web'

type Person = { user_id: string; name: string }

function Chip({ label, onPress, testID, disabled }: { label: string; onPress: () => void; testID?: string; disabled?: boolean }) {
  return (
    <Pressable
      testID={testID}
      onPress={disabled ? undefined : onPress}
      disabled={disabled}
      style={({ pressed }) => ({
        alignSelf: 'flex-start', minHeight: 36, justifyContent: 'center', paddingHorizontal: 12,
        borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control, borderColor: cv('var(--border-str)', theme.colors.borderHighlight) as any,
        opacity: disabled ? 0.4 : pressed ? 0.7 : 1,
      })}
    >
      <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--fg)', theme.colors.textHi) as any }}>{label}</Text>
    </Pressable>
  )
}

const label = { fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600' as const, letterSpacing: 0.5, color: cv('var(--muted)', theme.colors.textMid) as any }
const body = { fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', theme.colors.textMid) as any }
const value = { fontFamily: SANS, fontSize: 15, fontWeight: '500' as const, color: cv('var(--fg)', theme.colors.textHi) as any }

const NO_PEOPLE: Person[] = []
const NO_OUTSIDE: { id: string; email: string }[] = []

export function SafetyContactsPanel({ teamNumber, isTeamAdmin }: { teamNumber: number; isTeamAdmin: boolean }) {
  // Guarded memory (lib/sensitiveState.ts): rendered straight from the store, purged
  // on a role change, a removal or a failed live check, and not shown again until a
  // live check passes. The lists need the team admin.
  const { recheck } = useTeam()
  const allowed = useSensitiveAllowed('settings:safety:contacts')
  const memberAllowed = useSensitiveAllowed('settings:safety:seen')
  const queryFailed = useSensitiveQueryFailed()
  useMembershipWatch()
  const [isContact, setIsContact] = useSensitiveState('settings:safety:isContact', false)
  const [adminName, setAdminName] = useSensitiveState('settings:safety:adminName', '')
  const [backupName, setBackupName] = useSensitiveState('settings:safety:backupName', '')
  const [contacts, setContacts] = useSensitiveState<Person[]>('settings:safety:contacts', NO_PEOPLE)
  const [mentors, setMentors] = useSensitiveState<Person[]>('settings:safety:mentors', NO_PEOPLE)
  const [outside, setOutside] = useSensitiveState<{ id: string; email: string }[]>('settings:safety:outside', NO_OUTSIDE)
  const [addOpen, setAddOpen] = useState(false)
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  // Until the first load finishes the panel shows a placeholder, so it never
  // appears or changes shape after the page has painted (owner, 2026-11-13).
  const [remembered, setRemembered] = useSensitiveState('settings:safety:loaded', false)
  const [seen, setSeen] = useSensitiveState('settings:safety:seen', false)
  const [settled, setSettled] = useState(false)
  const inFlight = useRef(0)
  const done = isTeamAdmin ? remembered : seen
  // A skeleton while a load may still answer; a message once a check failed.
  const loaded = done || (settled && !memberAllowed)
  const unconfirmed = !done && settled && !memberAllowed

  const load = useCallback(async () => {
    inFlight.current++
    const [confirmed, { data: contact, error: e0 }] = await Promise.all([recheck(), supabase.rpc('is_safety_contact', { p_team: teamNumber })])
    const fail = () => {
      queryFailed()
      inFlight.current--
      setSettled(true)
    }
    // Any failed check takes the remembered lists down (recheck did, or here).
    if (!confirmed || e0) { fail(); return }
    setIsContact(!!contact)
    setSeen(true)
    if (!isTeamAdmin) { setError(''); setSettled(true); inFlight.current--; return }
    const [{ data: members, error: e1 }, { data: listed, error: e2 }, { data: out, error: e3 }] = await Promise.all([
      supabase.from('team_members').select('user_id, role, is_backup_admin').eq('team_number', teamNumber).in('role', ['team_admin', 'mentor']),
      supabase.from('safety_contacts').select('user_id').eq('team_number', teamNumber),
      supabase.from('safety_outside_contacts').select('id, email').eq('team_number', teamNumber).order('created_at'),
    ])
    if (e1 || e2 || e3) { fail(); return }
    setError('')
    const rows = (members ?? []) as { user_id: string; role: string; is_backup_admin: boolean }[]
    const { data: people } = rows.length
      ? await supabase.from('profiles').select('id, display_name').in('id', rows.map((r) => r.user_id))
      : { data: [] }
    const nameOf = (id: string) => ((people ?? []) as { id: string; display_name: string | null }[]).find((p) => p.id === id)?.display_name ?? 'A mentor'
    const listedIds = new Set(((listed ?? []) as { user_id: string }[]).map((r) => r.user_id))
    const admin = rows.find((r) => r.role === 'team_admin')
    setAdminName(admin ? nameOf(admin.user_id) : '')
    // The backup admin is always a contact too (migration 157): shown with the
    // team admin, never listed as removable or offered as an addition.
    const backup = rows.find((r) => r.role === 'mentor' && r.is_backup_admin)
    setBackupName(backup ? nameOf(backup.user_id) : '')
    const mentorRows = rows.filter((r) => r.role === 'mentor' && !r.is_backup_admin)
    setContacts(mentorRows.filter((r) => listedIds.has(r.user_id)).map((r) => ({ user_id: r.user_id, name: nameOf(r.user_id) })))
    setMentors(mentorRows.filter((r) => !listedIds.has(r.user_id)).map((r) => ({ user_id: r.user_id, name: nameOf(r.user_id) })))
    setOutside((out ?? []) as { id: string; email: string }[])
    setRemembered(true)
    setSettled(true)
    inFlight.current--
  }, [teamNumber, isTeamAdmin, recheck, queryFailed, setIsContact, setSeen, setAdminName, setBackupName, setContacts, setMentors, setOutside, setRemembered])

  useEffect(() => { load() }, [load])
  useSensitiveReload(memberAllowed, done, settled, inFlight, load)
  useOnSensitiveLost(allowed, () => { setAddOpen(false); setEmail('') })

  async function run(op: () => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>, failure: string) {
    setBusy(true)
    setError('')
    const { data, error: e } = await op()
    setBusy(false)
    if (e || !data?.length) { setError(e?.message?.includes('three') ? e.message : failure); return false }
    await load()
    return true
  }

  const addContact = (p: Person) => run(
    () => supabase.from('safety_contacts').insert({ team_number: teamNumber, user_id: p.user_id }).select('user_id'),
    'Could not add that mentor.',
  ).then((ok) => { if (ok) setAddOpen(false) })
  const removeContact = (p: Person) => run(
    () => supabase.from('safety_contacts').delete().eq('team_number', teamNumber).eq('user_id', p.user_id).select('user_id'),
    'Could not remove that contact.',
  )
  const addOutside = async () => {
    const e = email.trim().toLowerCase()
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) { setError('Enter an email address.'); return }
    const ok = await run(
      () => supabase.from('safety_outside_contacts').insert({ team_number: teamNumber, email: e }).select('id'),
      'Could not add that address.',
    )
    if (ok) setEmail('')
  }
  const removeOutside = (id: string) => run(
    () => supabase.from('safety_outside_contacts').delete().eq('id', id).select('id'),
    'Could not remove that address.',
  )

  if (!loaded) {
    return (
      <Panel>
        <View style={{ padding: 20, gap: 10 }}>
          <SkeletonBar width="96%" />
          <SkeletonBar width="88%" />
          <SkeletonBar width="52%" />
        </View>
      </Panel>
    )
  }
  if (unconfirmed) {
    return (
      <Panel>
        <View style={{ padding: 20 }}>
          <Text style={body}>{"We couldn't confirm your access just now, so this is hidden. It comes back by itself within a minute of your connection working."}</Text>
        </View>
      </Panel>
    )
  }
  if (!isContact && !isTeamAdmin) return null

  return (
    <View testID="safety-contacts-panel">
      <Panel>
        <View style={{ padding: 20, gap: 10 }}>
          <Text style={body}>
            AUTON raises a safety alert when a member writes something that reads as self-harm, or as harassment of someone else. It is a keyword check; images and files aren't scanned, and AUTON isn't a crisis service or monitored 24/7. Safety contacts follow your school's own procedures.
          </Text>
          {isContact && <Chip testID="settings-open-safety" label="SAFETY ALERTS" onPress={() => router.push('/safety' as any)} />}
        </View>
        {isTeamAdmin && (
          <>
            <View style={{ paddingHorizontal: 20, paddingVertical: 16, gap: 8, borderTopWidth: 1, borderTopColor: cv('var(--border)', theme.colors.border) as any }}>
              <Text style={label}>SAFETY CONTACTS</Text>
              <Text style={body}>They see alerts in the app and get an email with no details in it.</Text>
              <Text testID="safety-contact-admin" style={value}>{adminName || 'Team admin'} (team admin, always)</Text>
              {!!backupName && <Text testID="safety-contact-backup" style={value}>{backupName} (backup admin, always)</Text>}
              {contacts.map((c) => (
                <View key={c.user_id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <Text style={[value, { flex: 1 }]}>{c.name}</Text>
                  <Chip testID={`safety-contact-remove-${c.user_id}`} label="REMOVE" disabled={busy} onPress={() => removeContact(c)} />
                </View>
              ))}
              <Chip testID="safety-contact-add" label="ADD A MENTOR" disabled={busy || mentors.length === 0} onPress={() => { setError(''); setAddOpen(true) }} />
              {mentors.length === 0 && contacts.length === 0 && <Text style={body}>Only approved adult mentors can be safety contacts. Approve mentors in Roster first.</Text>}
            </View>
            <View style={{ paddingHorizontal: 20, paddingVertical: 16, gap: 8, borderTopWidth: 1, borderTopColor: cv('var(--border)', theme.colors.border) as any }}>
              <Text style={label}>OUTSIDE ADDRESSES</Text>
              <Text style={body}>
                For example a school counselor. They get only: "A safety alert was raised on your team in AUTON; the team admin has been notified." Up to three.
              </Text>
              {outside.map((o) => (
                <View key={o.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <Text selectable style={[value, { flex: 1 }]}>{o.email}</Text>
                  <Chip testID="safety-outside-remove" label="REMOVE" disabled={busy} onPress={() => removeOutside(o.id)} />
                </View>
              ))}
              {outside.length < 3 && (
                <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <TextInput
                    testID="safety-outside-email"
                    value={email}
                    onChangeText={setEmail}
                    placeholder="counselor@school.org"
                    autoCapitalize="none"
                    keyboardType="email-address"
                    style={[{ flex: 1, minWidth: 200 }, IS_WEB && ({ outline: 'none' } as any)]}
                  />
                  <Chip testID="safety-outside-add" label="ADD" disabled={busy || !email.trim()} onPress={addOutside} />
                </View>
              )}
            </View>
          </>
        )}
        {!!error && <Text testID="safety-contacts-error" style={[body, { color: cv('var(--danger)', theme.colors.danger) as any, paddingHorizontal: 20, paddingBottom: 14 }]}>{error}</Text>}
      </Panel>

      <ModalSheet
        noExitCopy
        visible={addOpen}
        onClose={() => setAddOpen(false)}
        busy={busy}
        title="Add a Safety Contact"
        footer={<ModalBtn label="CANCEL" variant="secondary" onPress={() => setAddOpen(false)} disabled={busy} />}
      >
        <ModalBody style={{ marginBottom: 12 }}>Choose an approved adult mentor. They will see safety alerts for the team.</ModalBody>
        <View style={{ gap: 8 }}>
          {mentors.map((m) => (
            <Chip key={m.user_id} testID={`safety-contact-pick-${m.user_id}`} label={m.name.toUpperCase()} disabled={busy} onPress={() => addContact(m)} />
          ))}
        </View>
      </ModalSheet>
    </View>
  )
}
