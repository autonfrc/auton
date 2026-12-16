import { BUTTON_EDGE, BUTTON_FILL } from '../../../lib/buttonStyles'
import { ScrollBox } from '../../../components/ui/ScrollBox'
import { H1 } from '../../../lib/a11y'
import { ModalBtn } from '../../../components/ui/ModalBtn'
import { ModalSheet, ModalTitle, ModalBody, ModalFooter, ModalError } from '../../../components/ui/ModalSheet'
import { MonoChipHoverDanger as MonoChip } from '../../../components/ui/MonoChip'
import { MONO_LABEL, SANS, SANS_MED } from '../../../lib/fonts'
// Parent/guardian notification contacts — mentor_admin only.
//
// This screen is the sole surface for a new PII category: an email address
// belonging to someone with no Auton account, stored beside a minor's name.
// See migration 090's header for the scope limits that make that acceptable.
// Every RLS policy on parent_contacts is is_team_admin, so a lead or member
// loading this route gets an empty list even before the redirect below fires —
// the redirect is UX, the RLS is the actual control.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native'
import { useSsrSafeWindowDimensions } from '../../../lib/useHydrated'
import { Redirect, useFocusEffect } from 'expo-router'
import { supabase } from '../../../lib/supabase'
import { readFnPayload } from '../../../lib/fnError'
import { useTeam } from '../../../lib/useTeam'
import { useTeamModules } from '../../../lib/teamModules'
import { accessOf, accessPending } from '../../../lib/access'
import { guardContent } from '../../../lib/contentGuard'
import { theme } from '../../../lib/theme'
import { DataTable, EmptyNote, PageContainer, Panel, SectionLabel, SkeletonBar, TeamTabNav } from '../../../components/ui'
import type { DataColumn } from '../../../components/ui'
import { PAGE_TITLE, titleInset } from '../../../lib/pageHeader'
import { cv } from '../../../lib/cv'
import { useMembershipWatch, useOnSensitiveLost, useSensitiveAllowed, useSensitiveQueryFailed, useSensitiveReload, useSensitiveState } from '../../../lib/sensitiveState'

const IS_WEB = Platform.OS === 'web'
// The sub-12px substitute for the mono face — docs/design.md permits Krypton
// only at >=12px, so 11px labels are Mona Sans Medium 500 at <=0.5 tracking.


const BG          = '#1A1D23'
const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const BORDER      = '#2C3540'
const BORDER_STR  = '#3B4652'
const SURFACE_ALT = '#262E37'
const TEXT_LOW    = '#636C78'
const DANGER      = '#CC3333'
const MUTED_50    = MUTED + '80'

type ParentContact = {
  id: string
  student_user_id: string
  parent_email: string
  child_name: string
  notify_announcements: boolean
  notify_meetings: boolean
  notify_competition: boolean
}

type RosterOption = { user_id: string; display_name: string }

type PrefKey = 'notify_announcements' | 'notify_meetings' | 'notify_competition'

// Order is fixed everywhere this appears (row badges, both modals) so the
// three toggles are always read in the same sequence.
const PREFS: { key: PrefKey; label: string; short: string }[] = [
  { key: 'notify_announcements', label: 'Announcements',    short: 'ANN'  },
  { key: 'notify_meetings',      label: 'Meeting reminders', short: 'MTG' },
  { key: 'notify_competition',   label: 'Competition updates', short: 'COMP' },
]

// Loose client-side shape check, deliberately the same shape as migration
// 090's CHECK constraint. The DB is the real gate; this only avoids a
// round-trip to learn about a missing @.
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
// Form value for a contact with no student linked (student_user_id is null, migration 138).
const UNASSIGNED = 'unassigned'

// ── Shared chip ───────────────────────────────────────────────────────────────

// ── Preference badge ──────────────────────────────────────────────────────────
// On = bordered + white, off = dim and struck through the border only. Never
// blue: an enabled preference is a setting, not a live/status signal.
function PrefBadge({ label, on }: { label: string; on: boolean }) {
  return (
    <View style={{
      borderWidth: 1,
      borderColor: (on ? cv('var(--border-str)', BORDER_STR) : cv('var(--border)', BORDER)) as any,
      paddingHorizontal: 5, paddingVertical: 2, borderRadius: theme.radius.tag,
      opacity: on ? 1 : 0.45,
    }}>
      <Text style={{
        fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
        color: (on ? cv('var(--fg)', FG) : cv('var(--muted)', MUTED)) as any,
      }}>
        {label}
      </Text>
    </View>
  )
}

// ── Toggle row (used inside both modals) ──────────────────────────────────────
function PrefToggle({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
        paddingVertical: 9, opacity: pressed ? 0.7 : 1,
      })}
    >
      <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--fg)', FG) as any }}>
        {label}
      </Text>
      <View style={{
        width: 18, height: 18, borderWidth: 1, borderRadius: theme.radius.tag,
        alignItems: 'center', justifyContent: 'center',
        borderColor: (on ? cv('var(--border-str)', BORDER_STR) : cv('var(--border)', BORDER)) as any,
      }}>
        {on && (
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, lineHeight: 14, color: cv('var(--fg)', FG) as any }}>
            ✓
          </Text>
        )}
      </View>
    </Pressable>
  )
}

// ── Text field ────────────────────────────────────────────────────────────────
// Standard treatment: border at rest, white on focus, surfaceAlt fill,
// outline:none on web so the browser's own focus ring never shows through.
function Field({
  value, onChangeText, placeholder, keyboardType, multiline, minHeight,
}: {
  value: string
  onChangeText: (v: string) => void
  placeholder: string
  keyboardType?: 'email-address'
  multiline?: boolean
  minHeight?: number
}) {
  const [focused, setFocused] = useState(false)
  return (
    <TextInput
      value={value}
      onChangeText={onChangeText}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      placeholder={placeholder}
      placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
      keyboardType={keyboardType}
      autoCapitalize={keyboardType === 'email-address' ? 'none' : 'sentences'}
      multiline={multiline}
      textAlignVertical={multiline ? 'top' : 'center'}
      style={[{
        fontFamily: SANS, fontSize: 14,
        minHeight: minHeight ?? 44,
        paddingHorizontal: 12, paddingVertical: multiline ? 10 : 0,
        color: cv('var(--fg)', FG) as any,
        backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
        borderWidth: 1, borderRadius: theme.radius.control,
        borderColor: (focused ? cv('var(--fg)', FG) : cv('var(--border-str)', theme.colors.borderHighlight)) as any,
      },
      // Web multiline autoExpand is CSS-resize only — never drive height from
      // onContentSizeChange on a web <textarea> (infinite render loop).
      multiline && IS_WEB && ({ resize: 'vertical' } as any),
      IS_WEB && ({ outline: 'none' } as any)]}
    />
  )
}

// ── Roster dropdown ───────────────────────────────────────────────────────────
function StudentDropdown({
  options, value, onSelect, allowUnassigned,
}: {
  options: RosterOption[]
  value: string | null
  onSelect: (id: string) => void
  /** Adds an Unassigned row first; choosing it sets the value to UNASSIGNED. */
  allowUnassigned?: boolean
}) {
  const [open, setOpen] = useState(false)
  const selected = options.find(o => o.user_id === value)
  const label = value === UNASSIGNED ? 'Unassigned' : selected?.display_name ?? null
  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        style={({ pressed }) => ({
          minHeight: 44, justifyContent: 'center', paddingHorizontal: 12,
          borderWidth: 1, borderRadius: theme.radius.control,
          borderColor: cv('var(--border)', BORDER) as any,
          backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
          opacity: pressed ? 0.7 : 1,
        })}
      >
        <Text style={{
          fontFamily: SANS, fontSize: 14,
          color: (selected ? cv('var(--fg)', FG) : cv('var(--muted)', theme.colors.textMid)) as any,
        }}>
          {label ?? 'Select a student'}
        </Text>
      </Pressable>

      <ModalSheet visible={open} onClose={() => setOpen(false)}>
            <View>  {/* one scroller per dialog: the sheet body scrolls (owner, 2026-12-03) */}
              {allowUnassigned && (
                <Pressable
                  onPress={() => { onSelect(UNASSIGNED); setOpen(false) }}
                  style={({ pressed }) => ({
                    paddingHorizontal: 16, paddingVertical: 13,
                    borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
                    opacity: pressed ? 0.7 : 1,
                  })}
                >
                  <Text style={{ fontFamily: SANS, fontSize: 14, color: cv('var(--fg)', FG) as any }}>Unassigned</Text>
                </Pressable>
              )}
              {options.length === 0 && (
                <View style={{ padding: 16 }}>
                  <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--muted-50)', MUTED_50) as any }}>
                    No students on the roster
                  </Text>
                </View>
              )}
              {options.map((o, i) => (
                <Pressable
                  key={o.user_id}
                  onPress={() => { onSelect(o.user_id); setOpen(false) }}
                  style={({ pressed }) => ({
                    paddingHorizontal: 16, paddingVertical: 13,
                    borderBottomWidth: i === options.length - 1 ? 0 : 1,
                    borderBottomColor: cv('var(--border)', BORDER) as any,
                    opacity: pressed ? 0.7 : 1,
                  })}
                >
                  <Text style={{ fontFamily: SANS, fontSize: 14, color: cv('var(--fg)', FG) as any }}>
                    {o.display_name}
                  </Text>
                </Pressable>
              ))}
            </View>
</ModalSheet>
    </>
  )
}

function ContactRow({
  contact, last, onEdit, onDelete,
}: {
  contact: ParentContact; last: boolean
  onEdit: () => void; onDelete: () => void
}) {
  return (
    <View style={{
      flexDirection: 'row', alignItems: 'center', gap: 12,
      paddingHorizontal: 16, paddingVertical: 12,
      borderBottomWidth: last ? 0 : 1,
      borderBottomColor: cv('var(--border)', BORDER) as any,
    }}>
      <Pressable
        onPress={onEdit}
        style={({ pressed }) => ({ flex: 1, minWidth: 0, gap: 3, opacity: pressed ? 0.7 : 1 })}
      >
        <Text numberOfLines={1} style={{ fontFamily: SANS, fontSize: 14, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>
          {contact.child_name}
        </Text>
        {/* 11px, so Mona Sans Medium rather than Krypton — see SANS_MED. */}
        <Text numberOfLines={1} style={{ fontFamily: SANS_MED, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>
          {contact.parent_email}
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 5, marginTop: 2 }}>
          {PREFS.map(p => (
            <PrefBadge key={p.key} label={p.short} on={contact[p.key]} />
          ))}
        </View>
      </Pressable>

      <Pressable
        onPress={onDelete}
        style={({ pressed }) => ({
          width: 28, height: 28, alignItems: 'center', justifyContent: 'center',
          borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.tag, borderColor: BUTTON_EDGE,
          flexShrink: 0, opacity: pressed ? 0.7 : 1,
        })}
      >
        <Text style={{ fontFamily: MONO_LABEL, fontSize: 14, color: cv('var(--muted)', MUTED) as any }}>✕</Text>
      </Pressable>
    </View>
  )
}

const contactColumns: DataColumn<ParentContact>[] = [
  { key: 'child', label: 'STUDENT', track: '260px', phone: 'title',
    render: (c) => <Text numberOfLines={2} style={{ fontFamily: SANS, fontSize: 15, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>{c.child_name}</Text> },
  { key: 'email', label: 'PARENT EMAIL', track: 'minmax(220px, 1fr)',
    render: (c) => <Text numberOfLines={1} selectable style={{ fontFamily: SANS, fontSize: 14, color: cv('var(--muted)', MUTED) as any }}>{c.parent_email}</Text> },
  ...PREFS.map(p => ({
    key: p.key, label: p.label.toUpperCase(), phoneLabel: p.short, track: '200px', align: 'center' as const,
    render: (c: ParentContact) => <PrefBadge label={c[p.key] ? 'ON' : 'OFF'} on={c[p.key]} />,
  })),
]

function SkeletonContactRow({ last }: { last: boolean }) {
  return (
    <View style={{
      paddingHorizontal: 16, paddingVertical: 12, gap: 6,
      borderBottomWidth: last ? 0 : 1,
      borderBottomColor: cv('var(--border)', BORDER) as any,
    }}>
      <SkeletonBar height={14} width="42%" />
      <SkeletonBar height={11} width="62%" />
    </View>
  )
}

// ── Screen ────────────────────────────────────────────────────────────────────
const NO_CONTACTS: ParentContact[] = []
const NO_ROSTER: RosterOption[] = []

export default function Parents() {
  const { width } = useSsrSafeWindowDimensions()
  const { currentTeamNumber, currentMembership, loading: teamLoading } = useTeam()
  // Owner's decision 2026-10-14 (migration 148): parent contact ADDRESSES are
  // adults-only, never a permission (canSeeContacts). Sending is the
  // message_parents permission, which a student can hold (canMessage). A
  // student who can only send never queries parent_contacts at all (RLS would
  // return nothing anyway): they pick "all parents" or "parents of these
  // students", and send-parent-email resolves the addresses on the server.
  const parentAccess = accessOf(currentMembership)
  const canSeeContacts = parentAccess.parentContacts
  const canMessage = parentAccess.messageParents
  const isMentor = canSeeContacts || canMessage
  // Feature controls (202): with Parent emails off the send form is hidden;
  // send-parent-email refuses anyway.
  const parentEmailsOn = useTeamModules().isOn('parents.emails')
  // Not known until the first membership load finishes (see accessPending).
  const accessUnknown = accessPending(currentMembership, teamLoading)

  const [userId, setUserId] = useState<string | null>(null)
  // Remembered in guarded memory (lib/sensitiveState.ts): rendered straight from
  // the store, purged on a role change, a removal or a failed live check, and never
  // shown again until a live check passes.
  const { recheck } = useTeam()
  const seesContacts = useSensitiveAllowed('parents:contacts')
  const allowed = useSensitiveAllowed('parents:loaded')
  const queryFailed = useSensitiveQueryFailed()
  useMembershipWatch()
  const [contacts, setContacts] = useSensitiveState<ParentContact[]>('parents:contacts', NO_CONTACTS)
  const [roster, setRoster] = useSensitiveState<RosterOption[]>('parents:roster', NO_ROSTER)
  const [remembered, setRemembered] = useSensitiveState('parents:loaded', false)
  const [settled, setSettled] = useState(false)
  const busy = useRef(0)
  // Never "no contacts" while we don't know: a skeleton while a load may still
  // answer, a message once a check failed.
  const loading = !remembered && (allowed || !settled)
  const unconfirmed = !remembered && settled && !allowed
  const [error, setError] = useState('')

  // Add / edit modal
  const [showAdd, setShowAdd] = useState(false)
  const [editTarget, setEditTarget] = useState<ParentContact | null>(null)
  const [formStudent, setFormStudent] = useState<string | null>(null)
  const [formChildName, setFormChildName] = useState('')
  const [formEmail, setFormEmail] = useState('')
  const [formPrefs, setFormPrefs] = useState<Record<PrefKey, boolean>>({
    notify_announcements: true, notify_meetings: true, notify_competition: false,
  })
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)

  // Delete confirm
  const [deleteTarget, setDeleteTarget] = useState<ParentContact | null>(null)
  const [deleting, setDeleting] = useState(false)

  // Custom email
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [sending, setSending] = useState(false)
  const [sendResult, setSendResult] = useState('')
  const [sendError, setSendError] = useState('')
  // Send-only mode (no addresses): everyone, or the parents of chosen students.
  const [audience, setAudience] = useState<'all' | 'students'>('all')
  const [selectedStudents, setSelectedStudents] = useState<Set<string>>(new Set())

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setUserId(data.user?.id ?? null))
  }, [])

  const load = useCallback(async () => {
    // Wait for the membership: until it arrives every access flag reads false,
    // and settling into "no access" here is what left the page empty on a
    // first load. loading stays true, so the skeleton shows instead.
    if (accessUnknown) return
    if (!currentTeamNumber || !isMentor) { setSettled(true); return }
    busy.current++
    const [confirmed, contactsRes, rosterRes] = await Promise.all([
      recheck(),
      canSeeContacts
        ? supabase
            .from('parent_contacts')
            .select('id, student_user_id, parent_email, child_name, notify_announcements, notify_meetings, notify_competition')
            .eq('team_number', currentTeamNumber)
            .order('child_name')
        : Promise.resolve({ data: [] as ParentContact[], error: null }),
      // Students only. A mentor is an adult on the team in their own right and
      // has no parent contact, so listing them here would only invite mistakes.
      supabase
        .from('team_members')
        .select('user_id, profiles!user_id(display_name)')
        .eq('team_number', currentTeamNumber)
        .in('role', ['student']),
    ])
    // Any failed check takes the remembered lists down (recheck did, or here).
    if (!confirmed || contactsRes.error || rosterRes.error) {
      queryFailed()
      busy.current--
      setSettled(true)
      return
    }
    setError('')
    setContacts((contactsRes.data as ParentContact[]) ?? [])
    setRoster(
      ((rosterRes.data ?? []) as Array<{ user_id: string; profiles: unknown }>)
        .map(r => ({
          user_id: r.user_id,
          display_name: (r.profiles as unknown as { display_name: string } | null)?.display_name ?? 'Unknown',
        }))
        .sort((a, b) => a.display_name.localeCompare(b.display_name)),
    )
    setRemembered(true)
    setSettled(true)
    busy.current--
  }, [accessUnknown, currentTeamNumber, isMentor, canSeeContacts, recheck, queryFailed, setContacts, setRoster, setRemembered])

  useFocusEffect(useCallback(() => { load() }, [load]))
  useSensitiveReload(allowed, remembered, settled, busy, load)
  // The dialogs hold an address of their own: they close with the list.
  useOnSensitiveLost(seesContacts, () => {
    setShowAdd(false); setEditTarget(null); setDeleteTarget(null); setSelected(new Set())
    setFormEmail(''); setFormChildName(''); setFormStudent(null)
  })

  function openAdd() {
    setEditTarget(null)
    setFormStudent(null)
    setFormChildName('')
    setFormEmail('')
    // Competition defaults OFF, matching migration 090's column default.
    setFormPrefs({ notify_announcements: true, notify_meetings: true, notify_competition: false })
    setFormError('')
    setShowAdd(true)
  }

  function openEdit(c: ParentContact) {
    setEditTarget(c)
    setFormStudent(c.student_user_id ?? UNASSIGNED)
    setFormChildName(c.child_name)
    setFormEmail(c.parent_email)
    setFormPrefs({
      notify_announcements: c.notify_announcements,
      notify_meetings: c.notify_meetings,
      notify_competition: c.notify_competition,
    })
    setFormError('')
    setShowAdd(true)
  }

  async function handleSave() {
    const email = formEmail.trim().toLowerCase()
    if (!formStudent) { setFormError('Pick a student, or choose Unassigned.'); return }
    if (!EMAIL_RE.test(email)) { setFormError('Enter a valid email address.'); return }
    if (!userId || !currentTeamNumber) return

    const unassigned = formStudent === UNASSIGNED
    const studentId = unassigned ? null : formStudent
    const childName = unassigned
      ? formChildName.trim()
      : roster.find(r => r.user_id === formStudent)?.display_name ?? editTarget?.child_name ?? 'Unknown'
    if (!childName) { setFormError("Enter the child's name."); return }

    setSaving(true)
    setFormError('')

    const { error: err } = editTarget
      ? await supabase.from('parent_contacts')
          .update({ student_user_id: studentId, parent_email: email, child_name: childName, ...formPrefs })
          .eq('id', editTarget.id)
      : await supabase.from('parent_contacts')
          .insert({
            team_number: currentTeamNumber,
            student_user_id: studentId,
            parent_email: email,
            child_name: childName,
            added_by: userId,
            ...formPrefs,
          })

    setSaving(false)
    if (err) {
      // 23505 is the unique(student_user_id, parent_email) pair.
      setFormError(err.code === '23505'
        ? (unassigned
            ? 'That parent is already listed as unassigned on this team.'
            : 'That parent is already linked to this student.')
        : err.message)
      return
    }
    setShowAdd(false)
    load()
  }

  async function handleDelete() {
    if (!deleteTarget) return
    setDeleting(true)
    // .select('id') rather than a count: the client returns count:null when it
    // can't parse Content-Range, which reads as a failure on a real delete.
    const { data, error: err } = await supabase
      .from('parent_contacts').delete().eq('id', deleteTarget.id).select('id')
    setDeleting(false)
    setDeleteTarget(null)
    if (err || !data?.length) { setError(err?.message ?? 'Could not remove that contact.'); return }
    setSelected(prev => { const next = new Set(prev); next.delete(deleteTarget.id); return next })
    load()
  }

  const hasRecipients = canSeeContacts
    ? selected.size > 0
    : audience === 'all' || selectedStudents.size > 0
  const canSend = canMessage && parentEmailsOn && hasRecipients && subject.trim() !== '' && body.trim() !== '' && !sending

  async function handleSend() {
    if (!canSend || !currentTeamNumber) return
    // Subject and body go out as email to parents/guardians, who are not Auton users.
    if (!(await guardContent(subject, body))) return
    setSending(true)
    setSendError('')
    setSendResult('')
    // Adults pick contacts; a send-only member picks everyone or students.
    const recipients = canSeeContacts
      ? { recipient_ids: [...selected] }
      : audience === 'all'
        ? { all: true }
        : { student_user_ids: [...selectedStudents] }
    // Ask first whether this send fits today's parent-email limit, so the
    // sender sees "This would email 42 parents; today's limit is 30" before
    // anything goes out. The check carries no subject or body, so it can never
    // send. If the check itself can't answer, the send goes ahead and the
    // server still enforces the limit.
    const { data: checkData, error: checkErr } = await supabase.functions.invoke('send-parent-email', {
      body: { team_number: currentTeamNumber, ...recipients, check: true },
    })
    const check = await readFnPayload(checkData, checkErr) as
      { check?: boolean; ok?: boolean; message?: string } | null
    if (!checkErr && check?.check === true && check.ok === false) {
      setSending(false)
      setSendError(check.message ?? "This send is over today's parent-email limit.")
      return
    }
    const { data, error: fnErr } = await supabase.functions.invoke('send-parent-email', {
      body: {
        team_number: currentTeamNumber,
        ...recipients,
        subject: subject.trim(),
        body: body.trim(),
      },
    })
    setSending(false)
    const payload = await readFnPayload(data, fnErr)
    if (fnErr || payload?.error) { setSendError(payload?.error ?? 'Could not send the email.'); return }
    const sent = (payload as { sent?: number } | null)?.sent ?? 0
    const failed = (payload as { failed?: number } | null)?.failed ?? 0
    setSendResult(failed > 0 ? `Sent ${sent}, ${failed} failed` : `Sent ${sent}`)
    setSubject('')
    setBody('')
    setSelected(new Set())
    setSelectedStudents(new Set())
  }

  const showSkeleton = loading && contacts.length === 0
  const isEmpty = !loading && contacts.length === 0

  const selectableIds = useMemo(() => contacts.map(c => c.id), [contacts])

  // Non-mentors never see this screen. Gated on !teamLoading so the redirect
  // can't fire during the one render where membership hasn't resolved yet.
  if (!teamLoading && !isMentor) return <Redirect href="/home" />

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>

      {/* Header — never carries paddingHorizontal (see CLAUDE.md). */}
      <View style={{
        minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10, flexShrink: 0,
        flexDirection: 'row', alignItems: 'center', gap: 10,
        borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
      }}>
        <Text {...H1} style={{
          ...PAGE_TITLE, flex: 1,
          paddingLeft: titleInset(width),
        }} numberOfLines={1}>
          Parents
        </Text>
        {canSeeContacts && seesContacts && <Pressable
          onPress={openAdd}
          style={({ pressed }) => ({
            minHeight: 44, justifyContent: 'center',
            paddingVertical: 5, paddingHorizontal: 10,
            borderWidth: 1, borderRadius: theme.radius.control,
            // C10: the page's primary action (strong border, faint fill, --fg).
            borderColor: cv('var(--border-str)', BORDER_STR) as any,
            backgroundColor: 'rgba(255,255,255,0.05)',
            opacity: pressed ? 0.75 : 1,
          })}
        >
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--fg)', FG) as any }}>
            + ADD PARENT
          </Text>
        </Pressable>}
      </View>

      <TeamTabNav />

      <PageContainer>
        {unconfirmed && (
          <Panel>
            <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', MUTED) as any }}>
              {"We couldn't confirm your access just now, so the list is hidden. It comes back by itself within a minute of your connection working."}
            </Text>
          </Panel>
        )}
        {!!error && (
          <Panel>
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--danger)', theme.colors.danger) as any }}>{error}</Text>
          </Panel>
        )}

        {/* While the membership loads: a plain skeleton, with no section
            label, so neither the adults-only list nor the send-only note
            shows before we know which one this member gets. */}
        {accessUnknown && (
          <Panel noPadBody>
            {[0, 1, 2].map(i => <SkeletonContactRow key={i} last={i === 2} />)}
          </Panel>
        )}

        {/* ── Contacts (adults only) ── */}
        {!unconfirmed && !accessUnknown && !canSeeContacts && (
          <Panel>
            <Text testID="parents-no-addresses-note" style={{ fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', MUTED) as any }}>
              You can email your team's parent contacts. Only adults on the team can see or change their addresses.
            </Text>
          </Panel>
        )}
        {!unconfirmed && canSeeContacts && <View>
          <SectionLabel>Parent Contacts</SectionLabel>
          {/* Lists rule (owner, 2026-11-12): student, parent email and one column
              per email type; a row opens the edit form. */}
          <DataTable
            columns={contactColumns}
            rows={contacts}
            rowKey={(c) => c.id}
            loading={showSkeleton}
            skeletonRows={3}
            onRowPress={(c) => openEdit(c)}
            rowIsButton={false}
            actionsWidth={56}
            actions={(c) => (
              <Pressable
                onPress={() => setDeleteTarget(c)}
                accessibilityLabel={`Remove ${c.child_name}'s parent contact`}
                style={({ pressed }) => ({
                  width: 28, height: 28, alignItems: 'center', justifyContent: 'center',
                  borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.tag, borderColor: BUTTON_EDGE,
                  opacity: pressed ? 0.7 : 1,
                })}
              >
                <Text style={{ fontFamily: MONO_LABEL, fontSize: 14, color: cv('var(--muted)', MUTED) as any }}>✕</Text>
              </Pressable>
            )}
            empty={
              <View style={{ paddingVertical: 20, paddingHorizontal: 16 }}>
                <EmptyNote label="NO PARENT CONTACTS" text="Add a parent or guardian's email with + ADD PARENT to send them team updates." />
              </View>
            }
          />
        </View>}

        {/* ── Custom email (message_parents) ── */}
        {!unconfirmed && canMessage && parentEmailsOn && <View>
          <SectionLabel>Send Email</SectionLabel>
          <Panel>
            <View style={{ gap: 12 }}>
              {!canSeeContacts ? (
                <View style={{ gap: 10 }}>
                  <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                    <MonoChip label="ALL PARENTS" onPress={() => setAudience('all')} active={audience === 'all'} />
                    <MonoChip label="PARENTS OF…" onPress={() => setAudience('students')} active={audience === 'students'} />
                  </View>
                  {audience === 'students' && (
                    <View style={{ borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any, borderRadius: theme.radius.control, maxHeight: 220 }}>
                      <ScrollBox maxHeight={218}>
                        {loading ? null : roster.length === 0 ? (
                          <Text style={{ padding: 12, fontFamily: SANS, fontSize: 13, color: cv('var(--muted-50)', MUTED_50) as any }}>No students on the team</Text>
                        ) : roster.map((r, i) => {
                          const on = selectedStudents.has(r.user_id)
                          return (
                            <Pressable
                              key={r.user_id}
                              onPress={() => setSelectedStudents(prev => {
                                const next = new Set(prev)
                                if (next.has(r.user_id)) next.delete(r.user_id); else next.add(r.user_id)
                                return next
                              })}
                              style={({ pressed }) => ({
                                flexDirection: 'row', alignItems: 'center', gap: 10,
                                paddingHorizontal: 12, paddingVertical: 10,
                                borderBottomWidth: i === roster.length - 1 ? 0 : 1,
                                borderBottomColor: cv('var(--border)', BORDER) as any,
                                opacity: pressed ? 0.7 : 1,
                              })}
                            >
                              <View style={{
                                width: 16, height: 16, borderWidth: 1, borderRadius: theme.radius.tag,
                                alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                                borderColor: (on ? cv('var(--border-str)', BORDER_STR) : cv('var(--border)', BORDER)) as any,
                              }}>
                                {on && <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, lineHeight: 13, color: cv('var(--fg)', FG) as any }}>✓</Text>}
                              </View>
                              <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, fontFamily: SANS, fontSize: 13, color: (on ? cv('var(--fg)', FG) : cv('var(--muted)', MUTED)) as any }}>
                                {r.display_name}
                              </Text>
                            </Pressable>
                          )
                        })}
                      </ScrollBox>
                    </View>
                  )}
                </View>
              ) : (<>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>
                  RECIPIENTS · {selected.size}/{contacts.length}
                </Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <MonoChip label="SELECT ALL" onPress={() => setSelected(new Set(selectableIds))} disabled={contacts.length === 0} />
                  <MonoChip label="DESELECT ALL" onPress={() => setSelected(new Set())} disabled={selected.size === 0} />
                </View>
              </View>

              {contacts.length === 0 ? (
                <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--muted-50)', MUTED_50) as any }}>
                  Add a parent contact first
                </Text>
              ) : (
                <View style={{
                  borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any,
                  borderRadius: theme.radius.control, maxHeight: 220,
                }}>
                  <ScrollBox maxHeight={218}>
                    {contacts.map((c, i) => {
                      const on = selected.has(c.id)
                      return (
                        <Pressable
                          key={c.id}
                          onPress={() => setSelected(prev => {
                            const next = new Set(prev)
                            if (next.has(c.id)) next.delete(c.id); else next.add(c.id)
                            return next
                          })}
                          style={({ pressed }) => ({
                            flexDirection: 'row', alignItems: 'center', gap: 10,
                            paddingHorizontal: 12, paddingVertical: 10,
                            borderBottomWidth: i === contacts.length - 1 ? 0 : 1,
                            borderBottomColor: cv('var(--border)', BORDER) as any,
                            opacity: pressed ? 0.7 : 1,
                          })}
                        >
                          <View style={{
                            width: 16, height: 16, borderWidth: 1, borderRadius: theme.radius.tag,
                            alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                            borderColor: (on ? cv('var(--border-str)', BORDER_STR) : cv('var(--border)', BORDER)) as any,
                          }}>
                            {on && (
                              <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, lineHeight: 13, color: cv('var(--fg)', FG) as any }}>✓</Text>
                            )}
                          </View>
                          <Text numberOfLines={1} style={{
                            flex: 1, minWidth: 0, fontFamily: SANS, fontSize: 13,
                            color: (on ? cv('var(--fg)', FG) : cv('var(--muted)', MUTED)) as any,
                          }}>
                            {c.parent_email}
                          </Text>
                          <Text numberOfLines={1} style={{
                            flexShrink: 0, fontFamily: SANS_MED, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
                            color: cv('var(--muted-50)', MUTED_50) as any,
                          }}>
                            {c.child_name}
                          </Text>
                        </Pressable>
                      )
                    })}
                  </ScrollBox>
                </View>
              )}
              </>)}

              <Field value={subject} onChangeText={v => { setSubject(v); setSendResult('') }} placeholder="Subject" />
              <Field
                value={body}
                onChangeText={v => { setBody(v); setSendResult('') }}
                placeholder="Message"
                multiline
                minHeight={120}
              />

              {!!sendError && (
                <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--danger)', theme.colors.danger) as any }}>{sendError}</Text>
              )}

              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 10 }}>
                {!!sendResult && (
                  <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>
                    {sendResult}
                  </Text>
                )}
                <MonoChip label={sending ? 'SENDING' : 'SEND'} onPress={handleSend} disabled={!canSend} />
              </View>
            </View>
          </Panel>
        </View>}
      </PageContainer>

      {/* Both dialogs hold an address: they exist only while the list may be shown,
          and leave no exit copy behind when it may not. */}
      {seesContacts && <>
      {/* ── Add / edit modal ── */}
      <ModalSheet noExitCopy visible={showAdd} onClose={() => { if (!saving) setShowAdd(false) }}
        title={editTarget ? 'Edit Parent Contact' : 'Add Parent Contact'}
        busy={saving}
        error={formError || null}
        footer={(
          <>
            <ModalBtn label="CANCEL" variant="secondary" onPress={() => setShowAdd(false)} disabled={saving} />
            <ModalBtn label={saving ? 'SAVING…' : editTarget ? 'SAVE' : 'ADD'} onPress={handleSave} disabled={saving} loading={saving} />
          </>
        )}
      >

            <View style={{ gap: 6 }}>
              <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>
                STUDENT
              </Text>
              <StudentDropdown options={roster} value={formStudent} onSelect={setFormStudent} allowUnassigned />
            </View>

            {formStudent === UNASSIGNED && (
              <View style={{ gap: 6 }}>
                <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>
                  CHILD'S NAME
                </Text>
                <Field
                  value={formChildName}
                  onChangeText={v => { setFormChildName(v); setFormError('') }}
                  placeholder="Student's name"
                />
              </View>
            )}

            <View style={{ gap: 6 }}>
              <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>
                PARENT EMAIL
              </Text>
              <Field
                value={formEmail}
                onChangeText={v => { setFormEmail(v); setFormError('') }}
                placeholder="parent@example.com"
                keyboardType="email-address"
              />
            </View>

            <View style={{ gap: 2 }}>
              <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>
                NOTIFICATIONS
              </Text>
              {PREFS.map(p => (
                <PrefToggle
                  key={p.key}
                  label={p.label}
                  on={formPrefs[p.key]}
                  onPress={() => setFormPrefs(prev => ({ ...prev, [p.key]: !prev[p.key] }))}
                />
              ))}
            </View>

</ModalSheet>

      {/* ── Delete confirm ── */}
      <ModalSheet noExitCopy visible={!!deleteTarget} onClose={() => { if (!deleting) setDeleteTarget(null) }}
        title={`Remove ${deleteTarget?.parent_email ?? ''} from notifications?`}
      >
            <View style={{ flexDirection: 'row', gap: 8, justifyContent: 'flex-end' }}>
              <MonoChip label="CANCEL" onPress={() => setDeleteTarget(null)} disabled={deleting} />
              <MonoChip label={deleting ? 'REMOVING' : 'REMOVE'} onPress={handleDelete} variant="confirmDanger" disabled={deleting} />
            </View>
</ModalSheet>
      </>}
    </View>
  )
}
