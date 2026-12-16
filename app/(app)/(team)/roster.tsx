import { generateJoinCode } from '../../../lib/joinCode'
import { H1 } from '../../../lib/a11y'
import { BUTTON_FILL } from '../../../lib/buttonStyles'
import { ModalBtn } from '../../../components/ui/ModalBtn'
import { ModalSheet, ModalTitle, ModalBody, ModalFooter, ModalError } from '../../../components/ui/ModalSheet'
import { MonoChipHoverDanger as MonoChip } from '../../../components/ui/MonoChip'
import { MONO_LABEL, SANS, SANS_MED, TAG_TEXT, FIELD_LABEL_TEXT, VALUE_TEXT } from '../../../lib/fonts'
import { PAGE_TITLE, titleInset } from '../../../lib/pageHeader'
﻿import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Modal, Platform, Pressable, Text, TextInput, View } from 'react-native'
import { useSsrSafeWindowDimensions } from '../../../lib/useHydrated'
import { router, useFocusEffect } from 'expo-router'
import { supabase } from '../../../lib/supabase'
import { readFnPayload } from '../../../lib/fnError'
import { useTeam, type TeamRole } from '../../../lib/useTeam'
import { useSubTeamColors } from '../../../lib/subTeamColors'
import { SubTeamDot } from '../../../components/ui/SubTeamDot'
import { accessOf, isAdultRole, PERMISSIONS, type Access, type Permission } from '../../../lib/access'
import { theme } from '../../../lib/theme'
import { Avatar, DataTable, EyeIcon, EyeOffIcon, PageContainer, Panel, SectionLabel, TeamTabNav } from '../../../components/ui'
import type { DataColumn } from '../../../components/ui'
import { useCachedCount } from '../../../lib/skeletonCache'
import { readDC, writeDC } from '../../../lib/dataCache'
import { usePageLoading, usePageState } from '../../../lib/pageState'
import { OnOffTrack } from '../../../components/ui/SettingsRow'
import { cv } from '../../../lib/cv'
import { WaitingToConfirm } from '../../../components/roster/WaitingToConfirm'

const IS_WEB = Platform.OS === 'web'


const BG          = '#1A1D23'
const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const BORDER      = '#2C3540'
const BORDER_STR  = '#3B4652'
const LIVE        = '#58A6FF'
const LIVE_40     = LIVE + '66'
const LIVE_10     = LIVE + '1A'
const MUTED_50    = MUTED + '80'
const DANGER      = '#CC3333'
const SURFACE_ALT = '#262E37'
const TEXT_LOW    = '#636C78'

type Member = {
  user_id: string
  role: TeamRole
  joined_at: string
  /** Migration 148: set by the team admin through set-role. */
  perm_manage_schedule: boolean
  perm_manage_projects_scouting: boolean
  perm_manage_roster: boolean
  perm_budget: boolean
  perm_message_parents: boolean
  is_backup_admin: boolean
  /** Migration 159: the team admin offered this student the mentor role; it
   *  takes effect when the student confirms they are 18 or older. */
  mentor_offered_at: string | null
  /** Migration 163: the "Student lead" label (students only; grants nothing). */
  is_student_lead?: boolean
  profiles: { display_name: string }
}

type JoinCode = {
  id: string
  code: string
  type: 'student' | 'mentor'
}

type ActionTarget = Member & { _action: 'approve' | 'reject' }

// What the viewer can do to one member, from the menu behind its ⋯.
type MenuItem =
  | { kind: 'access'; label: string; disabled: boolean; disabledReason?: string }
  | { kind: 'kick'; label: string; disabled: boolean; disabledReason?: string }

/** One sub-team badge on a member row. */
type SubTeamTag = { id: string; name: string; color: string | null }

// Section headers, adults first.
const ROLE_LABELS: Record<TeamRole, string> = {
  team_admin:     'Team Admin',
  mentor:         'Mentors',
  student:        'Students',
  pending_mentor: 'Pending Mentors',
}

const CODE_TYPE_LABELS: Record<JoinCode['type'], string> = {
  student: 'Student Code',
  mentor:  'Mentor Code',
}

const CODE_TYPE_ORDER: JoinCode['type'][] = ['student', 'mentor']


// New student and mentor codes: lib/joinCode.ts (no look-alike characters).

async function copyToClipboard(text: string) {
  if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
    await navigator.clipboard.writeText(text)
  }
}

// The same rules as the members_roster_remove policy (migration 148), so the
// menu never offers what the database would refuse:
//   - the team admin's row has no menu (the role moves only by a transfer)
//   - PERMISSIONS: the team admin only
//   - ROLE (Student / Student lead, migration 163): on a student, for an adult
//     with manage_roster who is not the team admin (the team admin gets it
//     inside PERMISSIONS); never a student, whatever they hold
//   - REMOVE: adults only (migration 173, owner 2026-11-18): any adult removes a
//     student, the team admin removes a mentor; never yourself, and never a
//     student, whatever permissions a student lead holds
function buildMenuItems(member: Member, viewer: Access, viewerId: string | null): MenuItem[] {
  const items: MenuItem[] = []
  if (member.role === 'team_admin') return items

  // Role model (migration 166): any adult sets a student's role and
  // permissions; mentors hold every permission by role, so the team admin's
  // only setting on a mentor is the backup admin.
  if (member.role === 'student' && viewer.isAdult)
    items.push({ kind: 'access', label: 'PERMISSIONS', disabled: false })
  else if (member.role === 'mentor' && viewer.isTeamAdmin)
    items.push({ kind: 'access', label: 'BACKUP ADMIN', disabled: false })

  // Students: the team admin or any mentor; never a student lead, even with
  // Roster (migration 173). Mentors: the team admin only (members_roster_remove).
  const isSelf = viewerId !== null && member.user_id === viewerId
  const canRemove = !isSelf
    && (member.role === 'student' ? viewer.isAdult : member.role === 'mentor' && viewer.isTeamAdmin)
  if (canRemove)
    items.push({ kind: 'kick', label: 'REMOVE FROM TEAM', disabled: false })

  return items
}

function heldPermissions(m: Member): Permission[] {
  return PERMISSIONS.filter((p) => m[p.column as keyof Member] === true).map((p) => p.key)
}

// ── Sub-components ────────────────────────────────────────────────────────────


// No "live" variant — primary actions (CONFIRM, APPROVE, ROTATE, COPY) are
// standard neutral bordered chips, not decorative live-blue. LIVE stays
// reserved for genuine live/status signals elsewhere in this file.

function CodeRow({
  codeType, code, last, copied, onCopy, onRotate,
}: {
  codeType: JoinCode['type']; code: JoinCode | undefined
  last?: boolean; copied: boolean
  onCopy: () => void; onRotate: () => void
}) {
  // Local, per-row — resets to hidden on remount (e.g. navigating away and
  // back to Roster), never persisted. COPY/ROTATE act on the real code
  // regardless of this state; only the on-screen text is masked.
  const [visible, setVisible] = useState(false)
  const displayCode = code ? (visible ? code.code : '•'.repeat(code.code.length)) : '—'

  return (
    <View style={{
      flexDirection: 'row', alignItems: 'center',
      padding: 16, gap: 12,
      borderBottomWidth: last ? 0 : 1,
      borderBottomColor: cv('var(--border)', BORDER) as any,
    }}>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={{ ...FIELD_LABEL_TEXT, color: cv('var(--muted)', MUTED) as any }}>
          {CODE_TYPE_LABELS[codeType]}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Text style={{
            fontFamily: MONO_LABEL, fontSize: 20, fontWeight: '700', letterSpacing: 2,
            color: code ? cv('var(--fg)', FG) as any : cv('var(--muted-50)', MUTED_50) as any,
          }} selectable={visible}>
            {displayCode}
          </Text>
          {code && (
            <Pressable
              onPress={() => setVisible(v => !v)}
              style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', marginVertical: -14, marginHorizontal: -14 }}
            >
              {visible
                ? <EyeOffIcon size={16} color={MUTED} />
                : <EyeIcon size={16} color={MUTED} />}
            </Pressable>
          )}
        </View>
      </View>
      {code && (
        <View style={{ flexDirection: 'row', gap: 8, flexShrink: 0 }}>
          <MonoChip
            label={copied ? '✓ COPIED' : 'COPY'}
            onPress={onCopy}
            pulse={copied}
          />
          <MonoChip label="ROTATE" onPress={onRotate} />
        </View>
      )}
    </View>
  )
}

function SkeletonCodeRow({ last }: { last?: boolean }) {
  return (
    <View style={{
      flexDirection: 'row', alignItems: 'center',
      padding: 16, gap: 12,
      borderBottomWidth: last ? 0 : 1,
      borderBottomColor: cv('var(--border)', theme.colors.border) as any,
    }}>
      <View style={{ flex: 1, gap: 6 }}>
        <View style={{ height: 11, width: 80, backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag }} />
        <View style={{ height: 20, width: 144, backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag }} />
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ height: 26, width: 48, borderRadius: theme.radius.tag, borderWidth: 1, borderColor: cv('var(--border)', theme.colors.border) as any }} />
        <View style={{ height: 26, width: 56, borderRadius: theme.radius.tag, borderWidth: 1, borderColor: cv('var(--border)', theme.colors.border) as any }} />
      </View>
    </View>
  )
}

// Small bordered chip with the sub-team's color dot. Mirrors the rail color
// on the Projects tab so the same sub-team reads the same in both places.
// Same bordered-chip shape as SubTeamTag, but a grant (a permission or the
// backup-admin role) rather than a group, so it carries no color dot.
// Roster's role tags (owner, 2026-11-12): exactly "Admin", "Mentor",
// "Student Lead", "Student"; "Backup Admin" as a second tag.
function rosterRoleLabel(m: Member): string {
  if (m.role === 'team_admin') return 'Admin'
  if (m.role === 'mentor') return 'Mentor'
  return m.is_student_lead ? 'Student Lead' : 'Student'
}

function RosterRoleTag({ label, strong }: { label: string; strong?: boolean }) {
  return (
    <View style={{
      paddingVertical: 2, paddingHorizontal: 7, borderWidth: 1, borderRadius: theme.radius.tag, flexShrink: 0,
      borderColor: (strong ? cv('var(--border-str)', BORDER_STR) : cv('var(--border)', BORDER)) as any,
    }}>
      <Text numberOfLines={1} style={{ ...TAG_TEXT, color: (strong ? cv('var(--fg)', FG) : cv('var(--muted)', MUTED)) as any }}>
        {label}
      </Text>
    </View>
  )
}

function SubTeamTag({ tag }: { tag: SubTeamTag }) {
  // The sub-team dot in the same colour as on Projects (owner, 2026-11-10).
  const colors = useSubTeamColors(useTeam().currentTeamNumber)
  return (
    <View style={{
      flexDirection: 'row', alignItems: 'center', gap: 5,
      paddingVertical: 2, paddingHorizontal: 7,
      borderWidth: 1, borderRadius: theme.radius.tag, flexShrink: 0,
      borderColor: cv('var(--border)', BORDER) as any,
    }}>
      <SubTeamDot color={colors[tag.id] ?? tag.color} size={7} />
      <Text style={{ ...TAG_TEXT, color: cv('var(--muted)', MUTED) as any }} numberOfLines={1}>
        {tag.name}
      </Text>
    </View>
  )
}

// A student's sub-teams on one line (owner, 2026-11-13): as many whole chips
// as fit, then "+N"; hovering +N lists the rest (web tooltip) and tapping it
// shows them all. A chip is never cut mid-word. The chip text is monospaced,
// so its width is known from its length (Krypton 11px: 0.6em + 0.5 tracking).
const CHIP_CHAR_W = 7.1
const CHIP_FIXED_W = 2 + 14 + 7 + 5 // border, padding, dot, dot gap
const CHIP_GAP = 5
function chipWidth(text: string, dot = true) { return (dot ? CHIP_FIXED_W : 16) + Math.ceil(text.length * CHIP_CHAR_W) }

function SubTeamChips({ tags }: { tags: SubTeamTag[] }) {
  const [width, setWidth] = useState(0)
  const [open, setOpen] = useState(false)
  let shown = tags.length
  if (!open && width > 0) {
    shown = 0
    for (let k = tags.length; k >= 0; k--) {
      const chips = tags.slice(0, k).reduce((sum, t, i) => sum + chipWidth(t.name) + (i ? CHIP_GAP : 0), 0)
      const rest = tags.length - k
      const plus = rest > 0 ? (k ? CHIP_GAP : 0) + chipWidth(`+${rest}`, false) : 0
      if (chips + plus <= width) { shown = k; break }
    }
  }
  const hidden = tags.slice(shown)
  const plusChip = hidden.length > 0 && (
    <Pressable
      onPress={() => setOpen(true)}
      accessibilityRole="button"
      accessibilityLabel={`${hidden.length} more: ${hidden.map(t => t.name).join(', ')}`}
      style={({ pressed }) => ({
        paddingVertical: 2, paddingHorizontal: 7, borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.tag, flexShrink: 0,
        borderColor: cv('var(--border-str)', BORDER_STR) as any, opacity: pressed ? 0.7 : 1,
      })}
    >
      <Text style={{ ...TAG_TEXT, color: cv('var(--fg)', FG) as any }}>{`+${hidden.length}`}</Text>
    </Pressable>
  )
  return (
    <View
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      style={{ flexDirection: 'row', flexWrap: open ? 'wrap' : 'nowrap', gap: CHIP_GAP, overflow: 'hidden', alignSelf: 'stretch', minWidth: 0, opacity: width > 0 || open ? 1 : 0 }}
    >
      {tags.slice(0, shown).map(t => <SubTeamTag key={t.id} tag={t} />)}
      {plusChip && (IS_WEB
        ? React.createElement('span', { title: hidden.map(t => t.name).join(', '), style: { display: 'flex', flexShrink: 0 } }, plusChip)
        : plusChip)}
    </View>
  )
}

// "NOV 11", or a dash when there is no date.
function fmtShortDay(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }).toUpperCase()
}

// Join codes: side by side from 768px (one panel each), one panel on a phone.
function CodesFrame({ sideBySide, children }: { sideBySide: boolean; children: React.ReactNode }) {
  if (sideBySide && IS_WEB) {
    return React.createElement('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))', gap: 16 } }, children)
  }
  return <Panel noPadBody>{children}</Panel>
}

function PendingRow({ member, last, onApprove, onReject }: {
  member: Member; last?: boolean
  onApprove: () => void; onReject: () => void
}) {
  return (
    <View style={{
      flexDirection: 'row', alignItems: 'center',
      padding: 16, gap: 10,
      borderBottomWidth: last ? 0 : 1,
      borderBottomColor: cv('var(--border)', BORDER) as any,
    }}>
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={{ fontFamily: SANS, fontSize: 14, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>
          {member.profiles.display_name}
        </Text>
        <Text style={{ textTransform: 'uppercase' as const, fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.4, color: cv('var(--muted)', MUTED) as any }}>
          Confirmed 18+ · Awaiting your approval
        </Text>
      </View>
      <MonoChip label="APPROVE" onPress={onApprove} />
      <MonoChip label="REJECT" onPress={onReject} variant="danger" />
    </View>
  )
}

// One permission row in the team admin's Permissions modal: a bordered,
// full-width button showing ON / OFF (a neutral chip, never blue: a selected
// state is not a live/status signal).
// One setting in the member dialog: label and help on the left, the shared
// OFF | ON track (Settings' OnOffTrack) on the right. The track has a fixed
// size, so switching never reflows the row (live feedback 2026-11-10).
function PermissionToggle({ label, help, on, disabled, onToggle, testID }: {
  label: string; help: string; on: boolean; disabled?: boolean; onToggle: () => void; testID?: string
}) {
  return (
    <View
      testID={testID}
      style={{
        flexDirection: 'row', alignItems: 'center', gap: 12,
        paddingVertical: 10, paddingHorizontal: 12,
        borderWidth: 1, borderRadius: theme.radius.control,
        borderColor: cv('var(--border)', BORDER) as any,
      }}
    >
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={{ fontFamily: SANS, fontSize: 14, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>{label}</Text>
        <Text style={{ fontFamily: SANS, fontSize: 12, color: cv('var(--muted)', MUTED) as any }}>{help}</Text>
      </View>
      <View style={{ flexShrink: 0 }}>
        <OnOffTrack value={on} disabled={disabled} testID={testID ? `${testID}-track` : undefined}
          onChange={(next) => { if (next !== on) onToggle() }} />
      </View>
    </View>
  )
}

// ── Screen ────────────────────────────────────────────────────────────────────

export default function Roster() {
  const { width } = useSsrSafeWindowDimensions()
  const { currentTeamNumber, currentMembership, loading: teamLoading, reload: reloadTeam } = useTeam()
  // Remembered per user and team (lib/pageState.ts): a revisit paints the
  // last roster at once and refreshes it in the background.
  const [members, setMembers] = usePageState<Member[]>('roster:members', [], { persist: true })
  const [codes, setCodes] = usePageState<JoinCode[]>('roster:codes', [])
  const [loading, setLoading] = usePageLoading('roster', { persist: true })
  const [skeletonCount, persistCount] = useCachedCount('roster:' + (currentTeamNumber ?? 'x'), 5)
  const [actionTarget, setActionTarget] = useState<ActionTarget | null>(null)
  const [actionLoading, setActionLoading] = useState(false)
  // A6 (polish v2): the dialog keeps rendering the member it was opened for
  // while it animates closed. Rendering from actionTarget alone flipped it to
  // the REJECT wording and red button for the last frames of the exit (the
  // "red flash" after Approve), because actionTarget is already null by then.
  const lastActionTarget = useRef<ActionTarget | null>(null)
  if (actionTarget) lastActionTarget.current = actionTarget
  const shownAction = actionTarget ?? lastActionTarget.current
  const [actionDone, setActionDone] = useState(false)
  const [actionError, setActionError] = useState('')
  const [rotateTarget, setRotateTarget] = useState<JoinCode | null>(null)
  const [rotateLoading, setRotateLoading] = useState(false)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  // Member actions and permissions (team admin)
  const [openMenuMember, setOpenMenuMember] = useState<Member | null>(null)
  const [accessMember, setAccessMember] = useState<Member | null>(null)
  const [accessSaving, setAccessSaving] = useState<string | null>(null)
  const [accessError, setAccessError] = useState('')
  // Switching a student lead who holds permissions back to Student asks first
  // (keep or remove them), never silently.
  // Drafts (live feedback 2026-11-10): nothing on the roster changes until
  // SAVE. Cancel or close discards the draft.
  const [draft, setDraft] = useState<{ lead: boolean; perms: Record<Permission, boolean>; backup: boolean } | null>(null)
  function openAccess(m: Member) {
    const perms = {} as Record<Permission, boolean>
    for (const p of PERMISSIONS) perms[p.key] = m[p.column as keyof Member] === true
    setDraft({ lead: m.is_student_lead === true, perms, backup: m.is_backup_admin === true })
    setAccessError(''); setAccessMember(m)
  }
  function closeAccess() { if (accessSaving) return; setAccessMember(null); setDraft(null); setAccessError('') }
  const draftDirty = !!accessMember && !!draft && (
    accessMember.role === 'student'
      ? draft.lead !== (accessMember.is_student_lead === true)
        || PERMISSIONS.some((p) => draft.perms[p.key] !== (accessMember[p.column as keyof Member] === true))
      : draft.backup !== (accessMember.is_backup_admin === true))

  async function saveDraft() {
    if (!currentTeamNumber || !accessMember || !draft) return
    if (!draftDirty) { closeAccess(); return }
    const m = accessMember
    const body: Record<string, unknown> = { team_number: currentTeamNumber, target_user_id: m.user_id }
    if (m.role === 'student') {
      body.student_lead = draft.lead
      // A student lead's permissions go with the label; turning the label off
      // clears them (the database does it too).
      const permissions: Partial<Record<Permission, boolean>> = {}
      for (const p of PERMISSIONS) permissions[p.key] = draft.lead ? draft.perms[p.key] : false
      body.permissions = permissions
    } else {
      body.backup_admin = draft.backup
    }
    setAccessSaving(m.user_id)
    setAccessError('')
    const { data, error: fnErr } = await supabase.functions.invoke('set-role', { body })
    const payload = await readFnPayload(data, fnErr)
    setAccessSaving(null)
    if (!payload?.ok) { setAccessError(payload?.error ?? 'Could not save the change.'); return }
    const saved = (payload.member ?? {}) as Partial<Member>
    setMembers((list) => list.map((x) => {
      if (x.user_id === m.user_id) return { ...x, ...saved }
      // Naming a new backup clears the old one, as the server does.
      if (m.role === 'mentor' && draft.backup && x.is_backup_admin) return { ...x, is_backup_admin: false }
      return x
    }))
    setAccessMember(null); setDraft(null)
  }
  const [error, setError] = useState('')

  // Kick
  const [kickTarget, setKickTarget] = useState<Member | null>(null)
  const [kickLoading, setKickLoading] = useState(false)

  // Transfer the team admin role — in-page modal (own row's TRANSFER chip).
  // Candidates come straight from the already-loaded members list: every
  // approved adult mentor (a student can never become team admin).
  const [showTransferModal, setShowTransferModal] = useState(false)
  const [transferTarget, setTransferTarget] = useState<string | null>(null)
  const [transferring, setTransferring] = useState(false)
  const [transferError, setTransferError] = useState('')

  // Sub-team assignments — one batch query, kept for the row tag chips.
  // Previously also mapped subTeamId -> userIds for the hours-scope filter
  // (item 2 removed that bar entirely, along with the subTeams/
  // membersBySubTeam state it alone fed).
  const [tagsByUser, setTagsByUser] = usePageState<Record<string, SubTeamTag[]>>('roster:tags', {}, { persist: true })

  // Tier-2 cache: admin flag per user+team
  const [userId, setUserId] = useState<string | null>(null)
  const [cachedIsAdmin, setCachedIsAdmin] = useState<boolean | null>(null)

  // Migration 166: the student code and removing students need manage_roster
  // (every adult, or a student lead granted it); the mentor code, mentor
  // invite links, approving and removing mentors are the team admin's alone.
  const viewer = accessOf(currentMembership)
  const isAdmin = viewer.manageRoster
  const isTeamAdmin = viewer.isTeamAdmin
  const visibleCodeTypes = isTeamAdmin ? CODE_TYPE_ORDER : CODE_TYPE_ORDER.filter((t) => t !== 'mentor')

  const loadSubTeams = useCallback(async () => {
    if (!currentTeamNumber) return
    const { data } = await supabase
      .from('sub_team_members')
      .select('sub_team_id, user_id, sub_teams(id, name, color)')
      .eq('team_number', currentTeamNumber)

    const byUser: Record<string, SubTeamTag[]> = {}

    for (const r of (data ?? []) as any[]) {
      // Supabase types a join relation as an array even for a single row —
      // cast at the call site rather than reshaping the query (CLAUDE.md).
      const st = r.sub_teams as unknown as { id: string; name: string; color: string | null } | null
      if (!st) continue
      ;(byUser[r.user_id] ??= []).push({ id: st.id, name: st.name, color: st.color })
    }
    for (const list of Object.values(byUser)) list.sort((a, b) => a.name.localeCompare(b.name))

    setTagsByUser(byUser)
  }, [currentTeamNumber])

  useFocusEffect(useCallback(() => { loadSubTeams() }, [loadSubTeams]))

  // Saves one permission or the backup-admin flag through set-role (the only
  // writer: team_members_access_immutable blocks every client). Optimistic,
  // restored on failure; reversible, so no confirmation.
  // The first step of student -> mentor (migration 159): the team admin offers
  // it, and it takes effect only when the student confirms they are 18 or older
  // on their own account (Settings). Withdrawing clears the offer.
  async function saveMentorOffer(m: Member, offer: boolean) {
    if (!currentTeamNumber) return
    setAccessSaving(m.user_id)
    setAccessError('')
    const { data, error: fnErr } = await supabase.functions.invoke('set-role', {
      body: { team_number: currentTeamNumber, target_user_id: m.user_id, mentor_offer: offer },
    })
    const payload = await readFnPayload(data, fnErr)
    setAccessSaving(null)
    if (!payload?.ok) { setAccessError(payload?.error ?? 'Could not save the change.'); return }
    const at = offer ? new Date().toISOString() : null
    setMembers((list) => list.map((x) => (x.user_id === m.user_id ? { ...x, mentor_offered_at: at } : x)))
    setAccessMember((cur) => (cur && cur.user_id === m.user_id ? { ...cur, mentor_offered_at: at } : cur))
  }

  // Optimistic: the row goes immediately and is restored on failure. RLS
  // (members_roster_remove, migration 148) is the real gate; buildMenuItems
  // only offers what it allows.
  async function handleKick() {
    if (!kickTarget || !currentTeamNumber) return
    const victim = kickTarget
    const prev = members
    setKickLoading(true)
    setError('')
    setMembers(ms => ms.filter(m => m.user_id !== victim.user_id))

    const { data, error: delErr } = await supabase
      .from('team_members')
      .delete()
      .eq('user_id', victim.user_id)
      .eq('team_number', currentTeamNumber)
      .select('user_id')

    setKickLoading(false)
    // .select('user_id') rather than a count — the client returns count:null
    // when it cannot parse Content-Range, which reads as a failed delete.
    if (delErr || !data || data.length === 0) {
      setMembers(prev)
      setError(delErr?.message ?? `Could not remove ${victim.profiles.display_name}.`)
      return
    }
    setKickTarget(null)
  }

  // Candidates: every approved adult mentor on the team.
  const transferCandidates = members.filter(m => m.role === 'mentor')

  async function handleTransferOwnership() {
    if (!currentTeamNumber) return
    if (!transferTarget) { setTransferError('Select an adult mentor to transfer to.'); return }
    setTransferring(true)
    setTransferError('')
    const { data, error: fnErr } = await supabase.functions.invoke('transfer-ownership', {
      body: { team_number: currentTeamNumber, target_user_id: transferTarget },
    })
    setTransferring(false)
    const errMsg = fnErr?.message ?? (data as any)?.error
    if (errMsg || !(data as any)?.transferred) {
      setTransferError(errMsg ?? 'Could not transfer the team admin role.')
      return
    }
    setShowTransferModal(false)
    setTransferTarget(null)
    await loadRoster()
    reloadTeam()
  }

  const loadRoster = useCallback(async () => {
    if (!currentTeamNumber) return
    setLoading(true)

    const [membersRes, codesRes, leadsRes] = await Promise.all([
      supabase
        .from('team_members')
        .select('user_id, role, joined_at, perm_manage_schedule, perm_manage_projects_scouting, perm_manage_roster, perm_budget, perm_message_parents, is_backup_admin, mentor_offered_at, profiles!user_id(display_name)')
        .eq('team_number', currentTeamNumber)
        .order('joined_at'),
      isAdmin
        ? supabase.from('join_codes').select('id, code, type').eq('team_number', currentTeamNumber).eq('active', true)
        : Promise.resolve({ data: [] }),
      // Student leads (migration 163), on their own query so the roster still
      // loads, without the label, if that column is not there yet.
      supabase
        .from('team_members')
        .select('user_id')
        .eq('team_number', currentTeamNumber)
        .eq('is_student_lead', true),
    ])

    const leadRows = (leadsRes.error ? [] : leadsRes.data ?? []) as { user_id: string }[]
    const leadIds = new Set(leadRows.map((r) => r.user_id))
    setMembers(((membersRes.data as unknown as Member[]) ?? []).map((m) => ({ ...m, is_student_lead: leadIds.has(m.user_id) })))
    setCodes((codesRes.data as JoinCode[]) ?? [])
    setLoading(false)
  }, [currentTeamNumber, isAdmin])

  useFocusEffect(useCallback(() => { loadRoster() }, [loadRoster]))

  useEffect(() => { if (!loading) persistCount(members.length) }, [loading, members.length])
  useEffect(() => { if (!teamLoading && !currentTeamNumber) setLoading(false) }, [teamLoading, currentTeamNumber])

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setUserId(session?.user?.id ?? null)
    })
  }, [])

  useEffect(() => {
    if (!userId || !currentTeamNumber) return
    readDC<boolean>(userId, currentTeamNumber, 'isAdmin').then(v => { if (v !== null) setCachedIsAdmin(v) })
  }, [userId, currentTeamNumber])

  useEffect(() => {
    if (loading || !userId || !currentTeamNumber) return
    writeDC(userId, currentTeamNumber, 'isAdmin', isAdmin)
  }, [loading, isAdmin, userId, currentTeamNumber])

  // A6/A7: pressed -> working (spinner) -> success (✓ + one pulse, held a
  // moment) -> the dialog closes. A failure stays in the dialog.
  async function handleApproveReject(target: ActionTarget) {
    setActionLoading(true)
    setActionError('')
    const { data, error: fnErr } = await supabase.functions.invoke('approve-mentor', {
      body: {
        team_number: currentTeamNumber,
        target_user_id: target.user_id,
        approve: target._action === 'approve',
      },
    })
    setActionLoading(false)
    if (fnErr) { setActionError((await readFnPayload(data, fnErr))?.error ?? 'Action failed'); return }
    setActionDone(true)
    loadRoster()
    setTimeout(() => { setActionTarget(null); setActionDone(false) }, 700)
  }

  async function handleCopy(code: JoinCode) {
    await copyToClipboard(code.code)
    setCopiedId(code.id)
    setTimeout(() => setCopiedId(null), 2000)
  }

  async function handleRotateConfirm() {
    if (!rotateTarget || !currentTeamNumber) return
    setRotateLoading(true)
    // Insert the new code first and only then retire the old one, so the team is
    // never left without an active code. A collision with another team's code
    // (unique violation, 23505) is retried with a fresh code; any other error stops.
    let newCode: string | null = null
    let stopped = false
    for (let attempt = 0; attempt < 5 && !newCode; attempt++) {
      const candidate = generateJoinCode()
      const { error: insertErr } = await supabase
        .from('join_codes')
        .insert({ team_number: currentTeamNumber, code: candidate, type: rotateTarget.type, active: true })
      if (!insertErr) { newCode = candidate; break }
      if (insertErr.code !== '23505') { setError(insertErr.message); stopped = true; break }
    }
    if (newCode) {
      const { error: deactivateErr } = await supabase
        .from('join_codes')
        .update({ active: false })
        .eq('id', rotateTarget.id)
      if (deactivateErr) setError(deactivateErr.message)
    } else if (!stopped) {
      setError('Could not make a new code. Try again.')
    }
    setRotateLoading(false)
    setRotateTarget(null)
    loadRoster()
  }

  // ── Derived ────────────────────────────────────────────────────────────────

  const pending     = members.filter((m) => m.role === 'pending_mentor')
  const active      = members.filter((m) => m.role !== 'pending_mentor')


  const showSkeleton     = loading && members.length === 0
  const byName = (a: Member, b: Member) => a.profiles.display_name.localeCompare(b.profiles.display_name)
  const mentorRows  = [
    ...active.filter(m => m.role === 'team_admin'),
    ...active.filter(m => m.role === 'mentor').sort(byName),
  ]
  const studentRows = [
    ...active.filter(m => m.role === 'student' && m.is_student_lead).sort(byName),
    ...active.filter(m => m.role === 'student' && !m.is_student_lead).sort(byName),
  ]
  const tableWide        = IS_WEB && width >= 768

  // The row's actions: TRANSFER on the team admin's own row, else the ⋯ menu.
  // On a phone both live behind a ⋯ (the own-row ⋯ opens the transfer).
  const memberActions = (m: Member, phone: boolean) => {
    const selfOwner = m.role === 'team_admin' && !!userId && m.user_id === userId
    const openTransfer = () => { setTransferTarget(null); setTransferError(''); setShowTransferModal(true) }
    if (selfOwner && !phone) {
      return (
        <Pressable
          onPress={openTransfer}
          style={({ pressed }) => ({
            minHeight: 36, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center',
            borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control, borderColor: cv('var(--border-str)', BORDER_STR) as any,
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--fg)', FG) as any }}>
            TRANSFER
          </Text>
        </Pressable>
      )
    }
    if (!selfOwner && buildMenuItems(m, viewer, userId ?? null).length === 0) return null
    return (
      <Pressable
        onPress={selfOwner ? openTransfer : () => setOpenMenuMember(m)}
        accessibilityRole="button"
        accessibilityLabel={`Actions for ${m.profiles.display_name}`}
        style={({ pressed }) => ({ minWidth: 44, minHeight: 36, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.5 : 1 })}
      >
        <Text style={{ fontFamily: MONO_LABEL, fontSize: 15, letterSpacing: 1, lineHeight: 18, color: cv('var(--muted)', MUTED) as any }}>⋯</Text>
      </Pressable>
    )
  }

  const memberColumns: DataColumn<Member>[] = [
    {
      // Owner, 2026-11-13: the member column was far too wide; sub-teams get
      // the room (at least 5 chips at wide widths).
      key: 'name', label: 'MEMBER', track: 'minmax(240px, 0.8fr)', phone: 'title',
      render: (m) => (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minWidth: 0 }}>
          <Avatar userId={m.user_id} displayName={m.profiles.display_name} size={28} />
          <Text numberOfLines={2} style={{ fontFamily: SANS, fontSize: 15, fontWeight: '600', color: cv('var(--fg)', FG) as any, flexShrink: 1, minWidth: 0 }}>
            {m.profiles.display_name}
          </Text>
        </View>
      ),
    },
    {
      key: 'role', label: 'ROLE', track: '200px', phone: 'badge',
      render: (m) => (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
          <RosterRoleTag label={rosterRoleLabel(m)} strong />
          {m.is_backup_admin && <RosterRoleTag label="Backup Admin" />}
        </View>
      ),
    },
    {
      key: 'subs', label: 'SUB-TEAMS', track: 'minmax(280px, 2fr)', wrap: true, phoneLabel: '',
      // Adults cover every sub-team (owner, 2026-11-13): no chips, quiet text.
      render: (m) => (isAdultRole(m.role)
        ? <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any }}>All sub-teams</Text>
        : tagsByUser[m.user_id]?.length
          ? <SubTeamChips tags={tagsByUser[m.user_id]} />
          : <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>—</Text>),
    },
    {
      key: 'joined', label: 'JOINED', track: '100px', phone: 'hidden',
      render: (m) => (
        <Text style={{ ...VALUE_TEXT, fontSize: 12, color: cv('var(--muted)', MUTED) as any }}>
          {fmtShortDay(m.joined_at)}
        </Text>
      ),
    },
  ]
  const showCodeSkeleton = showSkeleton && (isAdmin || cachedIsAdmin !== false)

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>

      {/* Header */}
      <View style={{
        minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10, flexShrink: 0,
        flexDirection: 'row', alignItems: 'center',
        borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
      }}>
        <Text {...H1} style={{
          ...PAGE_TITLE, flex: 1,
          paddingLeft: titleInset(width),
        }} numberOfLines={1}>
          Roster
        </Text>
      </View>

      <TeamTabNav />

      {/* Content */}
      <PageContainer>

        {!!error && !loading && (
          <Panel>
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any }}>{error}</Text>
          </Panel>
        )}

        {/* Join Codes — admin only (or admin skeleton) */}
        {(isAdmin || showCodeSkeleton) && (
          <View>
            <SectionLabel>Join Codes</SectionLabel>
            {/* The mentor code is the team admin's alone (security audit H2,
                migration 165); a Roster-permission holder sees the student code.
                From 768px the codes sit side by side, one panel each. */}
            <CodesFrame sideBySide={tableWide}>
              {visibleCodeTypes.map((type, i) => {
                const last = tableWide || i === visibleCodeTypes.length - 1
                const row = showCodeSkeleton
                  ? <SkeletonCodeRow key={type} last={last} />
                  : (
                    <CodeRow
                      key={type}
                      codeType={type}
                      code={codes.find((c) => c.type === type)}
                      last={last}
                      copied={copiedId === codes.find((c) => c.type === type)?.id}
                      onCopy={() => { const c = codes.find((x) => x.type === type); if (c) handleCopy(c) }}
                      onRotate={() => { const c = codes.find((x) => x.type === type); if (c) setRotateTarget(c) }}
                    />
                  )
                return tableWide ? <Panel key={type} noPadBody>{row}</Panel> : row
              })}
            </CodesFrame>
          </View>
        )}

        {/* Pending mentors — the team admin approves (adults only, never a
            permission), after live load */}
        {isTeamAdmin && !showSkeleton && pending.length > 0 && (
          <View>
            <SectionLabel>Pending Mentors</SectionLabel>
            <Text testID="roster-pending-note" style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any, marginBottom: 8 }}>
              Mentors must be adults. Approve only people you know are adult mentors of your team.
            </Text>
            <Panel noPadBody>
              {pending.map((m, i) => (
                <PendingRow
                  key={m.user_id}
                  member={m}
                  last={i === pending.length - 1}
                  onApprove={() => setActionTarget({ ...m, _action: 'approve' })}
                  onReject={() => setActionTarget({ ...m, _action: 'reject' })}
                />
              ))}
            </Panel>
          </View>
        )}

        {/* Sign-ups waiting to confirm their email (owner, 2026-12-08): adults
            only; the server returns nothing to anyone else. */}
        <WaitingToConfirm teamNumber={currentTeamNumber} show={viewer.isAdult} />

        {/* Members (owner, 2026-11-12): two sections with counts, MENTORS (the
            admin first, then mentors) and STUDENTS (student leads first, then
            students); the same columns in both, so they line up; compact rows
            on a phone. */}
        {([
          { key: 'mentors', label: 'Mentors', rows: mentorRows, skeleton: 2 },
          { key: 'students', label: 'Students', rows: studentRows, skeleton: Math.max(skeletonCount - 2, 2) },
        ] as const).map(sec => (showSkeleton || sec.rows.length > 0) && (
          <View key={sec.key}>
            <SectionLabel>{showSkeleton ? sec.label : `${sec.label} · ${sec.rows.length}`}</SectionLabel>
            <DataTable
              columns={memberColumns}
              actionsWidth={120}
              rows={sec.rows}
              rowKey={(m) => m.user_id}
              loading={showSkeleton}
              skeletonRows={sec.skeleton}
              actions={(m) => memberActions(m, false)}
              phoneActions={(m) => memberActions(m, true)}
            />
          </View>
        ))}

      </PageContainer>

      {/* ── Role action menu ─────────────────────────────────────────────────── */}
      <ModalSheet visible={!!openMenuMember} onClose={() => setOpenMenuMember(null)}>
            {/* Name header */}
            <View style={{
              paddingHorizontal: 16, paddingVertical: 12,
              borderBottomWidth: 1, borderBottomColor: cv('var(--border)', theme.colors.border) as any,
            }}>
              <Text style={{ fontFamily: SANS, fontSize: 13, fontWeight: '600', color: cv('var(--fg)', theme.colors.textHi) as any }} numberOfLines={1}>
                {openMenuMember?.profiles.display_name}
              </Text>
              <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--muted)', theme.colors.textMid) as any, marginTop: 2 }}>
                {openMenuMember
                  ? (openMenuMember.role === 'student' && openMenuMember.is_student_lead
                      ? 'STUDENT LEAD'
                      : ROLE_LABELS[openMenuMember.role].toUpperCase().replace(/S$/, ''))
                  : ''}
              </Text>
            </View>
            {/* Action items */}
            {openMenuMember && buildMenuItems(openMenuMember, viewer, userId).map((item) => (
              <Pressable
                key={item.kind}
                disabled={item.disabled}
                onPress={() => {
                  const target = openMenuMember
                  setOpenMenuMember(null)
                  if (item.kind === 'kick') setKickTarget(target)
                  else openAccess(target)
                }}
                style={({ pressed }) => ({
                  flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
                  paddingHorizontal: 16, paddingVertical: 13,
                  borderBottomWidth: 1, borderBottomColor: cv('var(--border)', theme.colors.border) as any,
                  opacity: item.disabled ? 0.38 : pressed ? 0.7 : 1,
                })}
              >
                <Text style={{
                  fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
                  color: cv('var(--fg)', FG) as any,
                }}>
                  {item.label}
                </Text>
                {!!item.disabledReason && (
                  <Text style={{ fontFamily: MONO_LABEL, fontSize: 10, letterSpacing: 0.3, color: MUTED_50 as any }}>
                    {item.disabledReason}
                  </Text>
                )}
              </Pressable>
            ))}
            {/* Cancel */}
            <Pressable
              onPress={() => setOpenMenuMember(null)}
              style={({ pressed }) => ({
                paddingHorizontal: 16, paddingVertical: 13,
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--muted)', theme.colors.textMid) as any as any }}>
                CANCEL
              </Text>
            </Pressable>
</ModalSheet>

      {/* ── Kick confirm modal ────────────────────────────────────────────────── */}
      <ModalSheet visible={!!kickTarget} onClose={() => setKickTarget(null)}
        title={kickTarget ? `Remove ${kickTarget.profiles.display_name} from the team?` : ''}
      >
            <ModalBody>They will lose access immediately.</ModalBody>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
              <ModalBtn label="CANCEL" variant="secondary" onPress={() => setKickTarget(null)} disabled={kickLoading} />
              <ModalBtn label={kickLoading ? 'REMOVING…' : 'REMOVE'} variant="destructive" onPress={handleKick} disabled={kickLoading} loading={kickLoading} />
            </View>
</ModalSheet>

      {/* ── Transfer Team Admin modal — in-page, matching this file's own
          modal conformance (Kick confirm above). Select an adult mentor from
          the already-loaded members list, then confirm. ── */}
      <ModalSheet visible={showTransferModal} onClose={() => !transferring && setShowTransferModal(false)}
        title="Transfer Team Admin"
      >
            <ModalBody>Select an adult mentor to become the team admin. You become a mentor. This cannot be undone without their cooperation.</ModalBody>

            {transferCandidates.length === 0 ? (
              <ModalBody style={{ marginBottom: 18 }}>
                No other adult mentors on this team yet. Approve a mentor first.
              </ModalBody>
            ) : (
              <View style={{ marginBottom: 18, gap: 6 }}>
                {transferCandidates.map((c) => {
                  const selected = transferTarget === c.user_id
                  return (
                    <Pressable
                      key={c.user_id}
                      onPress={() => setTransferTarget(c.user_id)}
                      style={({ pressed }) => ({
                        flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
                        paddingVertical: 10, paddingHorizontal: 12,
                        borderWidth: 1, borderRadius: theme.radius.control,
                        borderColor: (selected ? cv('var(--border-str)', BORDER_STR) : cv('var(--border)', BORDER)) as any,
                        backgroundColor: pressed ? cv('var(--panel-raised)', theme.colors.surfaceAlt) as any as any : 'transparent',
                      })}
                    >
                      <Text style={{ fontFamily: SANS, fontSize: 14, fontWeight: selected ? '600' : '400', color: cv('var(--fg)', FG) as any }}>
                        {c.profiles.display_name}
                      </Text>
                      {selected && (
                        <Text style={{ fontFamily: MONO_LABEL, fontSize: 10, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--fg)', FG) as any }}>
                          SELECTED
                        </Text>
                      )}
                    </Pressable>
                  )
                })}
              </View>
            )}

            {!!transferError && (
              <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any, marginBottom: 14 }}>
                {transferError}
              </Text>
            )}

            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
              <ModalBtn label="CANCEL" variant="secondary" onPress={() => setShowTransferModal(false)} disabled={transferring} />
              <MonoChip
                label={transferring ? 'TRANSFERRING…' : 'TRANSFER'}
                onPress={handleTransferOwnership}
                variant="confirmDanger"
                disabled={transferring || !transferTarget}
              />
            </View>
</ModalSheet>

      {/* ── Role & permissions (a student: any adult) / Backup admin (a mentor:
          the team admin). Migration 166: mentors hold every permission by
          role, so they have no toggles. Everything here is a draft until
          SAVE; Cancel or ✕ discards it. ───────────────────────────────────── */}
      <ModalSheet
        visible={!!accessMember}
        onClose={closeAccess}
        busy={!!accessSaving}
        closeButton
        title={accessMember
          ? `${accessMember.profiles.display_name}: ${accessMember.role === 'student' ? 'Role & Permissions' : 'Backup Admin'}`
          : ''}
        error={accessError || null}
        footer={<>
          <ModalBtn label="CANCEL" variant="secondary" onPress={closeAccess} disabled={!!accessSaving} />
          <ModalBtn label="SAVE" variant="neutral" onPress={saveDraft} loading={!!accessSaving} disabled={!draftDirty} />
        </>}
      >
            <ModalBody>
              {accessMember?.role === 'student'
                ? 'A student lead can be given permissions to help run the team. Turn on only what they need. Adults-only responsibilities (parent contact addresses, approving mentors, safety alerts, exporting or deleting team data) can never be given to a student.'
                : 'Mentors can do everything that runs the team. The backup admin also becomes team admin if your membership ends.'}
            </ModalBody>
            {accessMember && draft && (() => {
              const isStudent = accessMember.role === 'student'
              const wasLead = isStudent && accessMember.is_student_lead === true
              const busy = !!accessSaving
              const heldNow = heldPermissions(accessMember)
              const heldNames = PERMISSIONS.filter((p) => heldNow.includes(p.key)).map((p) => p.label).join(', ')
              return (
              <View style={{ marginTop: 12, marginBottom: 4, gap: 8 }}>
                {isStudent && (
                  <View testID="roster-student-role" style={{ gap: 8, marginBottom: 4 }}>
                    <Text style={{ fontFamily: SANS, fontSize: 14, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>Role</Text>
                    <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'flex-start' }}>
                      <MonoChip
                        testID="roster-role-student"
                        label="STUDENT"
                        active={!draft.lead}
                        disabled={busy}
                        onPress={() => setDraft((d) => (d ? { ...d, lead: false } : d))}
                      />
                      <MonoChip
                        testID="roster-role-student-lead"
                        label="STUDENT LEAD"
                        active={draft.lead}
                        disabled={busy}
                        onPress={() => setDraft((d) => (d ? { ...d, lead: true } : d))}
                      />
                    </View>
                    <Text style={{ fontFamily: SANS, fontSize: 12, lineHeight: 17, color: cv('var(--muted)', MUTED) as any }}>
                      A student lead is a student with a title. They can do only what their permissions allow.
                    </Text>
                    {wasLead && !draft.lead && heldNow.length > 0 && (
                      <Text testID="roster-lead-revert-note" style={{ fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--fg)', FG) as any }}>
                        {`When you save, ${accessMember.profiles.display_name} goes back to Student and their permissions (${heldNames}) are removed.`}
                      </Text>
                    )}
                  </View>
                )}
                {isStudent && draft.lead && PERMISSIONS.map((p) => (
                  <PermissionToggle
                    key={p.key}
                    testID={`perm-${p.key}`}
                    label={p.label}
                    help={p.help}
                    on={draft.perms[p.key]}
                    disabled={busy}
                    onToggle={() => setDraft((d) => (d ? { ...d, perms: { ...d.perms, [p.key]: !d.perms[p.key] } } : d))}
                  />
                ))}
                {accessMember.role === 'mentor' && isTeamAdmin && (
                  <PermissionToggle
                    testID="perm-backup-admin"
                    label="Backup Admin"
                    help="Becomes team admin if you leave or your membership ends. Adults only; one per team."
                    on={draft.backup}
                    disabled={busy}
                    onToggle={() => setDraft((d) => (d ? { ...d, backup: !d.backup } : d))}
                  />
                )}
                {isStudent && isTeamAdmin && (
                  <View testID="roster-mentor-offer" style={{ marginTop: 8, gap: 8, borderTopWidth: 1, borderTopColor: cv('var(--border)', BORDER) as any, paddingTop: 12 }}>
                    <Text style={{ fontFamily: SANS, fontSize: 14, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>Change to Mentor</Text>
                    <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', MUTED) as any }}>
                      {accessMember.mentor_offered_at
                        ? `Offer sent. ${accessMember.profiles.display_name} becomes a mentor once they confirm on their own account that they are 18 or older.`
                        : `Mentors must be adults. ${accessMember.profiles.display_name} becomes a mentor only after confirming on their own account that they are 18 or older. Their history keeps their name.`}
                    </Text>
                    <View style={{ flexDirection: 'row' }}>
                      <MonoChip
                        testID={accessMember.mentor_offered_at ? 'roster-mentor-offer-withdraw' : 'roster-mentor-offer-send'}
                        label={accessMember.mentor_offered_at ? 'WITHDRAW OFFER' : 'CHANGE TO MENTOR'}
                        onPress={() => saveMentorOffer(accessMember, !accessMember.mentor_offered_at)}
                        disabled={busy}
                      />
                    </View>
                  </View>
                )}
              </View>
              )
            })()}
</ModalSheet>

      {/* ── Approve / Reject confirm modal ───────────────────────────────────── */}
      <ModalSheet visible={!!actionTarget} onClose={() => { if (!actionLoading && !actionDone) { setActionTarget(null); setActionError('') } }}
        title={shownAction?._action === 'approve' ? 'Approve Mentor Request' : 'Reject Mentor Request'}
      >
            <ModalBody style={{ marginBottom: 24 }}>
              {shownAction?._action === 'approve'
                ? `Approve ${shownAction.profiles.display_name} as a mentor? Mentors must be adults. As a mentor they can run the schedule, projects and scouting, the roster, the budget, and parent contacts and messages.`
                : `Remove ${shownAction?.profiles.display_name} from the team? This cannot be undone.`}
            </ModalBody>
            {!!actionError && <ModalError>{actionError}</ModalError>}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, justifyContent: 'flex-end' }}>
              <ModalBtn label="CANCEL" variant="secondary" onPress={() => { setActionTarget(null); setActionError('') }} disabled={actionLoading || actionDone} />
              {/* Same dialog button as CANCEL, so the pair matches: neutral for
                  Approve, the red-outlined final confirm for Reject (it removes
                  the member). Pressed -> spinner -> ✓ + one pulse -> close. */}
              <ModalBtn
                label={shownAction?._action === 'approve'
                  ? (actionDone ? '✓ APPROVED' : 'APPROVE')
                  : (actionDone ? '✓ REMOVED' : 'REJECT')}
                onPress={() => { if (actionTarget && !actionDone) handleApproveReject(actionTarget) }}
                variant={shownAction?._action === 'approve' ? 'neutral' : 'destructive'}
                loading={actionLoading}
                pulse={actionDone}
              />
            </View>
</ModalSheet>

      {/* ── Rotate confirm modal ─────────────────────────────────────────────── */}
      <ModalSheet visible={!!rotateTarget} onClose={() => setRotateTarget(null)}
        title="Rotate Code?"
      >
            <ModalBody style={{ marginBottom: 24 }}>
              The current {rotateTarget ? CODE_TYPE_LABELS[rotateTarget.type].toLowerCase() : ''} ({rotateTarget?.code}) will stop working immediately. Anyone with it will need the new code.
            </ModalBody>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, justifyContent: 'flex-end' }}>
              <ModalBtn label="CANCEL" variant="secondary" onPress={() => setRotateTarget(null)} disabled={rotateLoading} />
              <MonoChip
                label="ROTATE"
                onPress={handleRotateConfirm}
                busy={rotateLoading}
              />
            </View>
</ModalSheet>

    </View>
  )
}
