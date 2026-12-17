import { AuditorsPanel } from '../ui/AuditorsPanel'
import { PasswordReveal, REVEAL_PAD } from '../ui/PasswordReveal'
import { AVATAR_MSG, avatarUploadMessage, checkPickedPhoto } from '../../lib/avatarErrors'
import { deleteQueue, queuedFor } from '../../lib/offline/queue'
import { deviceSignOut } from '../../lib/deviceSignOut'
import { useSignOutFlow } from '../ui/SignOutFlow'
import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { ModalBtn } from '../../components/ui/ModalBtn'
import { SkeletonBar } from '../ui/SkeletonBar'
import { SwapIn } from '../ui/SwapIn'
import { ModalSheet, ModalTitle, ModalBody, ModalFooter, ModalError } from '../../components/ui/ModalSheet'
import { EmailCodeStep } from '../../components/ui/EmailCodeStep'
import { DeleteConfirmModal } from '../../components/ui/DeleteConfirmModal'
import { RoleBadge } from '../../components/ui/RoleBadge'
import { BarePanel as Panel } from '../../components/ui/Panel'
import { MONO_DATA, MONO_LABEL, SANS, SANS_MED } from '../../lib/fonts'
import { EmptyRow } from '../../components/ui/EmptyState'
import { TeamDataPanel } from '../../components/ui/TeamDataPanel'
import { SafetyContactsPanel } from '../../components/ui/SafetyContactsPanel'
import { EventReplayPanel } from '../../components/ui/EventReplayPanel'
import { useSetupDismissed } from '../../components/ui/SetupChecklist'
import { AttendancePinPanel, KioskPinSettingPanel } from '../../components/ui/AttendanceSettings'
import React, { useEffect, useRef, useState } from 'react'
import {
  Linking, Modal, Platform,
  Pressable, StyleProp, Text, TextInput, View, ViewStyle,
} from 'react-native'
import { router, usePathname } from 'expo-router'
import { PageTitle } from '../ui/PageTitle'
import { OnOffTrack, SettingsChip, SettingsRow } from '../ui/SettingsRow'
import { FeatureControls } from './FeatureControls'
import { LocationsPanel } from './LocationsPanel'
import { OpenKioskSettingsPanel } from './OpenKioskSettingsPanel'
import { KioskLocationPanel } from './KioskLocationPanel'
import { useTeamModules } from '../../lib/teamModules'
import { READABLE_WIDTH, titleInset } from '../../lib/pageHeader'
import { supabase } from '../../lib/supabase'
import { LEGAL_URL, SOURCE_URL } from '../../lib/origins'
import { buildMyDataExport } from '../../lib/myDataExport'
import { openExternal, SupportText } from '../../components/ui/ExternalLink'
import { useTeam } from '../../lib/useTeam'
import { accessOf, clearCachedAccess } from '../../lib/access'
import { useProfile } from '../../lib/useProfile'
import { guardContent, guardContentError } from '../../lib/contentGuard'
import { readFnPayload } from '../../lib/fnError'
import { otpErrorMessage } from '../../lib/otp'
import { theme } from '../../lib/theme'
import { useHydrated, useSsrSafeWindowDimensions } from '../../lib/useHydrated'
import { Avatar, AvatarCropModal, Input, PageContainer, SectionLabel, Spinner } from '../../components/ui'
import { clearScopeDC } from '../../lib/dataCache'
import { clearScopeSK } from '../../lib/skeletonCache'
import { clearTeamPageState, usePageLoading, usePageState } from '../../lib/pageState'
import { invalidateAvatarCache } from '../../lib/avatars'
import { webFieldName } from '../../lib/webFieldName'
import { PAGE_TITLE } from '../../lib/pageHeader'
import { kv } from '../../lib/kv'
import { cv } from '../../lib/cv'
import { formatDurationMinutes } from '../../supabase/functions/_shared/duration'

/** Largest photo the avatar picker accepts; only its 512px crop is uploaded. */
export const AVATAR_PICK_MAX_BYTES = 25 * 1024 * 1024
const IS_WEB    = Platform.OS === 'web'

const BG          = '#1A1D23'
const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const BORDER      = '#2C3540'
const BORDER_STR  = '#3B4652'
const LIVE        = '#58A6FF'
const PANEL       = '#21282F'
const PANEL_INSET = '#161A20'
const SURFACE_ALT = '#262E37'
const DANGER      = '#CC3333'
const DANGER_10   = 'rgba(204,51,51,0.10)'
const MUTED_50    = 'rgba(138,144,153,0.50)'
const LIVE_10     = 'rgba(88,166,255,0.10)'
const LIVE_40     = 'rgba(88,166,255,0.40)'


// Everything season_rollover() (migration 095/102) deletes for the team, in the
// order the confirmation lists it. Keys are the dry-run's would_wipe keys, so each
// count comes straight from the server. What carries forward is stated in the
// dialog text itself: roster, sub-teams, sub-team members, inventory, team profile.
const ROLLOVER_WIPES: { key: string; label: string }[] = [
  { key: 'meetings', label: 'Meetings' },
  { key: 'meeting_rsvps', label: 'Meeting RSVPs' },
  { key: 'signins', label: 'Sign-ins' },
  { key: 'hour_adjustments', label: 'Hour adjustments' },
  { key: 'channels', label: 'Chat channels' },
  { key: 'messages', label: 'Messages' },
  { key: 'announcements', label: 'Announcements' },
  { key: 'polls', label: 'Polls' },
  { key: 'notifications', label: 'Notifications' },
  { key: 'build_log_entries', label: 'Build log entries' },
  { key: 'scouting_entries', label: 'Scouting entries' },
  { key: 'scouting_assignments', label: 'Scouting assignments' },
  { key: 'picklists', label: 'Pick lists' },
  { key: 'pit_scouting', label: 'Pit scouting' },
  { key: 'our_robot', label: 'Robot data' },
  { key: 'team_strategic_notes', label: 'Strategic notes' },
  { key: 'idea_cards', label: 'Idea cards' },
  { key: 'idea_todos', label: 'Idea to-dos' },
  { key: 'projects', label: 'Projects' },
  { key: 'project_tasks', label: 'Project tasks' },
  { key: 'part_requests', label: 'Part requests' },
  { key: 'budget_funding', label: 'Budget funding' },
  { key: 'budget_expenses', label: 'Budget expenses' },
  { key: 'budget_categories', label: 'Budget categories' },
]

// First/Last Name fields: override the shared Input component's default
// Material-underline treatment (asymmetric top-highlight border + only-top-
// rounded corners + thicker bottom border) with the flat, uniformly-bordered
// box style used by team-lookup.tsx's search field — same panel-inset
// background, just without the bevel highlight that was reading as a blue
// glow behind the text. Input's base style only sets paddingTop:4 (no
// paddingBottom), which left the value text sitting low/off-center inside
// the fixed 52px-tall box. Text vertical position is controlled by the
// paddingTop/paddingBottom split (not transform, so the border box itself
// never moves relative to the label above it) — measured empirically at
// 10.5/14.5, landing the text midway between the too-low default and an
// earlier too-high attempt.
const nameInputStyle = {
  backgroundColor: cv('var(--panel-inset)', PANEL_INSET) as any,
  borderWidth: 1,
  borderTopColor: cv('var(--border)', BORDER) as any,
  borderLeftColor: cv('var(--border)', BORDER) as any,
  borderRightColor: cv('var(--border)', BORDER) as any,
  borderTopLeftRadius: theme.radius.control,
  borderTopRightRadius: theme.radius.control,
  borderBottomLeftRadius: theme.radius.control,
  borderBottomRightRadius: theme.radius.control,
  paddingTop: 10.5,
  paddingBottom: 14.5,
}


// Section label: the shared tick + label + hairline (SectionLabel), as on
// Roster and Schedule. It sits straight in PageContainer's 16px gap, so the
// -8 bottom margin binds it to the panel below it (8px), with more room above
// than below (A1, polish v2; it had 26px under it).
function SLabel({ children, style }: { children: string; style?: any }) {
  return <SectionLabel style={{ marginBottom: -8, ...style }}>{children}</SectionLabel>
}

// ── Season archive expanded-row helpers (rich display, all 6 data
// sections) — one shared label/row/empty-state style so BUDGET/PROJECTS/
// INVENTORY read identically to the pre-existing HOURS/SCOUTING sections
// rather than each section inventing its own treatment.
function ArchiveSectionLabel({ children }: { children: string }) {
  return (
    <Text style={{ fontFamily: MONO_LABEL, fontSize: 10, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>
      {children}
    </Text>
  )
}

function ArchiveDataRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
      <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--fg)', FG) as any }} numberOfLines={1}>{label}</Text>
      <Text style={{ fontFamily: MONO_DATA, fontSize: 13, color: cv('var(--muted)', MUTED) as any }}>{value}</Text>
    </View>
  )
}


// Delete triggers a confirm modal — neutral at rest/hover, the modal itself
// signals the destructive intent (matches CLAUDE.md's destructive-controls rule).
function BuildLogDeleteBtn({ onPress }: { onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => ({ marginLeft: 12, paddingHorizontal: 8, paddingVertical: 4, borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.tag, borderColor: BUTTON_EDGE, opacity: pressed ? 0.7 : 1 })}
    >
      <Text style={{ fontFamily: MONO_LABEL, fontSize: 10, fontWeight: '700', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>
        DELETE
      </Text>
    </Pressable>
  )
}

// Confirm chip for Settings' dialogs. A danger confirm is the dialog's final
// destructive button: red text and a full red outline at rest (polish v2).
function ConfirmChip({ label, onPress, busy, danger, testID }: {
  label: string; onPress: () => void; busy: boolean; danger?: boolean; testID?: string
}) {
  const [pressing, setPressing] = useState(false)
  const hot = danger && pressing
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={busy}
      onPressIn={() => setPressing(true)}
      onPressOut={() => setPressing(false)}
      style={{
        flexGrow: 1, flexShrink: 0, flexBasis: 'auto', paddingHorizontal: 16, paddingVertical: 10, alignItems: 'center',
        borderWidth: 1, borderRadius: theme.radius.control,
        // B4: a danger confirm is red at rest (text + red-40 outline), full red
        // outline while pressed, never filled.
        borderColor: (danger ? cv('var(--danger)', DANGER) : cv('var(--border-str)', BORDER_STR)) as any,
        backgroundColor: BUTTON_FILL,
        opacity: busy ? 0.7 : pressing ? 0.7 : 1,
      }}
    >
      {busy ? (
        <Spinner size="small" />
      ) : (
        <Text style={{
          fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
          color: (danger ? cv('var(--danger)', DANGER) : cv('var(--fg)', FG)) as any,
        }}>
          {label}
        </Text>
      )}
    </Pressable>
  )
}


// Email-notification preference row — checkbox pattern (bordered box,
// border-str + checkmark when on), not a blue pill — blue is reserved for
// live/status signals app-wide.
function NotifToggleRow({
  label, value, onToggle, last,
}: {
  label: string; value: boolean; onToggle: () => void; last?: boolean
}) {
  const [hovered, setHovered] = useState(false)
  return (
    <Pressable
      onPress={onToggle}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => ({
        flexDirection: 'row' as const, alignItems: 'center' as const,
        justifyContent: 'space-between' as const,
        paddingHorizontal: 20, paddingVertical: 14,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: cv('var(--border)', BORDER) as any,
        backgroundColor: (pressed || hovered) ? cv('var(--panel-raised)', theme.colors.surfaceAlt) as any : 'transparent',
      })}
    >
      <Text style={{ fontFamily: SANS, fontSize: 15, color: cv('var(--fg)', FG) as any }}>
        {label}
      </Text>
      <View style={{
        width: 20, height: 20, borderRadius: theme.radius.tag, borderWidth: 1,
        borderColor: (value ? cv('var(--border-str)', BORDER_STR) : cv('var(--border)', BORDER)) as any,
        backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
        alignItems: 'center', justifyContent: 'center',
      }}>
        {value && (
          <Text style={{ fontFamily: SANS, fontSize: 12, fontWeight: '700', color: cv('var(--fg)', FG) as any }}>
            ✓
          </Text>
        )}
      </View>
    </Pressable>
  )
}

function ListRow({
  label, onPress, danger, last, testID,
}: {
  label: string; onPress: () => void; danger?: boolean; last?: boolean; testID?: string
}) {
  const [hovered, setHovered] = useState(false)
  const labelColor = danger
    ? (cv('var(--muted)', MUTED) as string)
    : (cv('var(--fg)', FG) as string)
  return (
    <Pressable
      style={({ pressed }) => ({
        flexDirection: 'row' as const, alignItems: 'center' as const,
        justifyContent: 'space-between' as const,
        paddingHorizontal: 20, paddingVertical: 14,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: cv('var(--border)', BORDER) as any,
        backgroundColor: (pressed || hovered) ? cv('var(--panel-raised)', theme.colors.surfaceAlt) as any : 'transparent',
      })}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      testID={testID}
    >
      <Text style={{ fontFamily: SANS, fontSize: 15, color: labelColor as any }}>
        {label}
      </Text>
      <Text style={{ fontFamily: MONO_LABEL, fontSize: 16, color: cv('var(--muted)', MUTED) as any, lineHeight: 20 }}>
        ›
      </Text>
    </Pressable>
  )
}

// START NEW SEASON reddens on press only, never resting — matches the
// app-wide destructive-action convention (CLAUDE.md's danger token rule).
function SeasonRolloverConfirmBtn({ onPress, disabled, label }: { onPress: () => void; disabled: boolean; label: string }) {
  const [hovered, setHovered] = useState(false)
  const lit = hovered && !disabled
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => ({
        flex: 1, paddingVertical: 10, alignItems: 'center' as const,
        borderWidth: 1, borderRadius: theme.radius.control,
        borderColor: lit ? DANGER : BUTTON_EDGE,
        backgroundColor: lit ? DANGER_10 : BUTTON_FILL,
        opacity: disabled || pressed ? 0.6 : 1,
      })}
    >
      <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, letterSpacing: 0.5, color: lit ? DANGER : cv('var(--muted)', MUTED) as any }}>
        {label}
      </Text>
    </Pressable>
  )
}

type Profile     = { display_name: string; timezone_override: string | null; avatar_url: string | null; first_name: string | null; last_name: string | null }
type MyBuildLog  = { id: string; title: string; created_at: string; mod_status: string }
type ConfirmState = { title: string; body: string; actionLabel: string; danger?: boolean; onConfirm: () => Promise<void> } | null
type SeasonArchive = {
  id: string
  season: number
  archived_at: string
  title: string | null
  hours_by_member: { user_id: string; display_name: string; total_minutes: number }[]
  build_log_entries: { title: string; created_at: string }[]
  scouting_counts_by_member: { user_id: string; display_name: string; matches_scouted: number }[]
  budget_summary: { total_funding: number; total_expenses: number; remaining: number } | null
  project_summary: { total: number; complete: number; completion_rate: number } | null
  inventory_summary: { item_count: number; total_quantity: number } | null
}

// Settings v3 sections (owner-approved; docs/settings-redesign.md). Each has
// its own route, /settings/<key>; the order is the list's order.
type SectionKey = 'profile' | 'account' | 'notifications' | 'attendance' | 'team' | 'features' | 'safety' | 'team-data' | 'leave'
const SECTION_DEFS: { key: SectionKey; label: string; short: string; description: string }[] = [
  { key: 'profile',       label: 'Profile',            short: 'How you appear to your team.',          description: 'How you appear to your team.' },
  { key: 'account',       label: 'Account & Security', short: 'Your sign-in. It stays yours.',         description: 'Your sign-in. It stays yours if you change teams or schools.' },
  { key: 'notifications', label: 'Notifications',      short: 'Which emails AUTON sends you.',         description: 'Which emails AUTON sends you.' },
  { key: 'attendance',    label: 'Hours & Attendance', short: 'Locations, kiosk PIN and sign-in.',      description: "Where your team signs in, and the attendance PIN for the team's sign-in kiosk." },
  { key: 'team',          label: 'Team',               short: 'Your role and the team.',               description: 'Your role and how the team is run.' },
  { key: 'features',      label: 'Features',           short: 'Turn parts of AUTON on or off.',        description: "Turn off the parts of AUTON your team doesn't use." },
  { key: 'safety',        label: 'Safety',             short: 'Alerts, contacts and where to get help.', description: 'Who is alerted when AUTON flags a message, and where to get help.' },
  { key: 'team-data',     label: 'Team Data',          short: 'Records and the school agreement.',     description: "Your team's records and the school agreement." },
  { key: 'leave',         label: 'Leave & Delete',     short: 'Leave the team, delete team data, or delete your account.', description: 'Leave the team, delete team data, or delete your account.' },
]

function FooterLink({ label, onPress }: { label: string; onPress: () => void }) {
  const [hovered, setHovered] = useState(false)
  return (
    <Pressable onPress={onPress} accessibilityRole="link" hitSlop={8} onHoverIn={() => setHovered(true)} onHoverOut={() => setHovered(false)}>
      <Text style={{
        fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
        color: (hovered ? cv('var(--fg)', FG) : cv('var(--muted)', theme.colors.textMid)) as any,
        ...(Platform.OS === 'web' ? ({ textDecorationLine: hovered ? 'underline' : 'none' } as object) : null),
      }}>{label}</Text>
    </Pressable>
  )
}

export default function Settings() {
  const { width } = useSsrSafeWindowDimensions()
  const pathname = usePathname()
  // Set when a section is opened from the phone's section list, so the ‹ goes
  // back through history (the list) rather than stacking a second list entry.
  const cameFromList = useRef(false)
  const { memberships, currentTeamNumber, currentTeam, currentMembership, reload: reloadTeam, loading: teamLoading } = useTeam()
  // Automated notices to students turned off by the team admin (migration 203).
  const settingsModules = useTeamModules()
  const studentNoticesOff = currentMembership?.role === 'student' && !settingsModules.isOn('notifications.students')
  // The shared profile (BottomNav's sidebar reads it). This screen keeps its own
  // richer local copy below (first/last name), so every write to `profiles`
  // here must also call reloadSharedProfile() or the sidebar stays stale.
  const { reload: reloadSharedProfile } = useProfile()
  // Remembered in MEMORY only per user and team (owner, 2026-11-27; never in
  // sessionStorage): a return visit paints at once, the loads below refresh it.
  const [profile, setProfile]               = usePageState<Profile | null>('settings:profile', null)
  const [firstName, setFirstName]           = usePageState('settings:firstName', '')
  const [lastName, setLastName]             = usePageState('settings:lastName', '')
  // Storage path (e.g. '<uid>/avatar.png'), NOT a URL — the avatars bucket
  // is private (migration 050); <Avatar> resolves a signed URL from this
  // internally. Only used here to drive the CHANGE/UPLOAD/REMOVE chip labels.
  const [avatarPath, setAvatarPath]         = usePageState('settings:avatarPath', '')
  const [saving, setSaving]                 = useState(false)
  const [saveMsg, setSaveMsg]               = useState('')
  const [saveErr, setSaveErr]               = useState('')
  const [loading, setLoading]               = usePageLoading('settings')
  const [myBuildLog, setMyBuildLog]         = usePageState<MyBuildLog[]>('settings:myBuildLog', [])
  const [myUserId, setMyUserId]             = usePageState<string | null>('settings:myUserId', null)
  const [myEmail, setMyEmail]               = usePageState('settings:myEmail', '')
  const [deleteModal, setDeleteModal]       = useState(false)
  // Change password
  const [pwModal, setPwModal]               = useState(false)
  const [pwCurrent, setPwCurrent]           = useState('')
  const [pwNew, setPwNew]                   = useState('')
  const [pwConfirm, setPwConfirm]           = useState('')
  const [pwFocus, setPwFocus]               = useState<string | null>(null)
  const [pwErr, setPwErr]                   = useState('')
  const [pwSaving, setPwSaving]             = useState(false)
  const [pwMsg, setPwMsg]                   = useState('')
  // Set when the dry run says the user is the team admin: they must transfer
  // the role before the account can be deleted (CTO correction 3).
  const [deleteBlocked, setDeleteBlocked] = useState('')
  const [deleting, setDeleting]             = useState(false)
  const [deleteErr, setDeleteErr]           = useState('')
  const [leaveLoading, setLeaveLoading]     = useState(false)
  const [leaveErr, setLeaveErr]             = useState('')
  const [exporting, setExporting]           = useState(false)
  const [exportErr, setExportErr]           = useState('')
  // Change of the login email (Supabase's change-email flow, with confirmation).
  const [pendingEmail, setPendingEmail]     = usePageState('settings:pendingEmail', '')
  const [emailModal, setEmailModal]         = useState(false)
  const [newEmail, setNewEmail]             = useState('')
  const [emailFocus, setEmailFocus]         = useState(false)
  const [emailSaving, setEmailSaving]       = useState(false)
  const [emailErr, setEmailErr]             = useState('')
  const [emailMsg, setEmailMsg]             = useState('')
  // Change Email by code (owner, 2026-11-19): 'enter' = type the new address,
  // 'code' = enter the code(s). emailConfirmed = the address whose code was
  // accepted first when Auth sends one to each address.
  const [emailStep, setEmailStep]           = useState<'enter' | 'code'>('enter')
  const [emailSentNow, setEmailSentNow]     = useState(false)
  const [emailConfirmed, setEmailConfirmed] = useState('')
  // Student -> mentor (migration 159): the team admin's offer, waiting for this
  // student to confirm they are 18 or older.
  const [mentorOffer, setMentorOffer]       = usePageState('settings:mentorOffer', false)
  const [mentorAdult, setMentorAdult]       = useState(false)
  const [mentorBusy, setMentorBusy]         = useState(false)
  const [mentorErr, setMentorErr]           = useState('')
  const [avatarErr, setAvatarErr]           = useState('')
  const [cropFile, setCropFile]             = useState<File | null>(null)
  const [confirmState, setConfirmState]     = useState<ConfirmState>(null)
  const [deleteEntryId, setDeleteEntryId]   = useState<string | null>(null)
  const [confirming, setConfirming]         = useState(false)
  const [notifErr, setNotifErr]                             = useState('')
  const [emailAnnouncements, setEmailAnnouncements]         = usePageState('settings:emailAnnouncements', false)
  const [emailMeetingReminders, setEmailMeetingReminders]   = usePageState('settings:emailMeetingReminders', false)
  // Weekly check-in (owner, 2026-12-08): null = not set, which means on for the
  // team admin and off for a mentor (weekly-checkin reads the same rule).
  const [weeklyCheckinPref, setWeeklyCheckinPref]           = usePageState<boolean | null>('settings:weeklyCheckin', null)

  // Season rollover — mentor_admin only. dryRunCounts is fetched before the
  // modal opens so the confirm screen can show exactly what will be wiped;
  // the actual wipe only ever fires from confirmSeasonRollover (dry_run:false).
  const [seasonModal, setSeasonModal]                 = useState(false)
  const [seasonDryRunCounts, setSeasonDryRunCounts]   = useState<Record<string, number> | null>(null)
  const [seasonDryRunLoading, setSeasonDryRunLoading] = useState(false)
  const [seasonRolling, setSeasonRolling]             = useState(false)
  const [seasonError, setSeasonError]                 = useState('')
  const [rolloverTitle, setRolloverTitle]             = useState('')
  const [seasonArchives, setSeasonArchives]           = usePageState<SeasonArchive[]>('settings:seasonArchives', [])
  const [archivesLoading, setArchivesLoading]         = usePageLoading('settings:archives')
  // Team admin and backup admin (migration 148) — fetched for the current team
  // so the Team section can show them and, for the team admin only, offer a
  // transfer.
  const [ownerRow, setOwnerRow]                       = useState<{ user_id: string; display_name: string } | null>(null)
  const [backupRow, setBackupRow]                     = useState<{ user_id: string; display_name: string } | null>(null)
  const [isOwner, setIsOwner]                         = useState(false)
  const [transferCandidates, setTransferCandidates]   = useState<{ user_id: string; display_name: string }[]>([])
  const [transferModal, setTransferModal]             = useState(false)
  const [transferTarget, setTransferTarget]           = useState<string | null>(null)
  const [transferring, setTransferring]               = useState(false)
  const [transferError, setTransferError]             = useState('')
  const [transferSuccess, setTransferSuccess]         = useState(false)
  // Keyed by archive id, not season — migration 101 allows multiple
  // archives per season, so a season number can no longer uniquely identify
  // which row to expand (expanding one would have expanded every archive
  // that happens to share that season).
  const [expandedArchives, setExpandedArchives]       = useState<Set<string>>(new Set())

  useEffect(() => {
    supabase.auth.getUser().then(async ({ data }) => {
      if (!data.user) return
      const uid = data.user.id
      setMyUserId(uid)
      // The account email lives on auth.users, not profiles. It changes through
      // Supabase's change-email flow (CHANGE EMAIL below), which waits for the
      // 6-digit code; new_email is the address waiting to be confirmed.
      setMyEmail(data.user.email ?? '')
      setPendingEmail((data.user as { new_email?: string }).new_email ?? '')
      const [profileRes, blRes, prefsRes] = await Promise.all([
        supabase.from('profiles')
          .select('display_name, timezone_override, avatar_url, first_name, last_name')
          .eq('id', uid).single(),
        supabase.from('build_log_entries')
          .select('id, title, created_at, mod_status')
          .eq('author_id', uid)
          .order('created_at', { ascending: false })
          .limit(50),
        supabase.from('notification_prefs').select('prefs').eq('user_id', uid).maybeSingle(),
      ])
      if (profileRes.data) {
        const p = profileRes.data as Profile
        setProfile(p)
        setFirstName(p.first_name ?? '')
        setLastName(p.last_name ?? '')
        setAvatarPath(p.avatar_url ?? '')
      }
      setMyBuildLog((blRes.data ?? []) as MyBuildLog[])
      const prefs = (prefsRes.data?.prefs ?? {}) as Record<string, unknown>
      setEmailAnnouncements(prefs.email_announcements === true)
      setEmailMeetingReminders(prefs.email_meeting_reminders === true)
      setWeeklyCheckinPref(typeof prefs.weekly_checkin === 'boolean' ? prefs.weekly_checkin : null)
      setLoading(false)
    })
  }, [])

  // notification_prefs already has a row per user (auto-inserted on signup,
  // migration 002) but upsert is the safe write regardless — never assumes
  // the row exists.
  async function updateNotifPref(key: 'email_announcements' | 'email_meeting_reminders' | 'weekly_checkin', value: boolean) {
    if (!myUserId) return
    const prevCheckin = weeklyCheckinPref
    const setToggle = (v: boolean) => (key === 'email_announcements' ? setEmailAnnouncements(v)
      : key === 'email_meeting_reminders' ? setEmailMeetingReminders(v)
      : setWeeklyCheckinPref(v === value ? v : prevCheckin)) // a failed save puts back what was there (null: the role default)
    setToggle(value)
    setNotifErr('')

    // Both calls are checked. The read matters as much as the write: if it fails
    // and we carry on, prevPrefs becomes {} and the upsert below REPLACES the whole
    // prefs object with just this one key — silently wiping the user's other
    // notification settings (including the minor defaults set at signup).
    const { data, error: readErr } = await supabase
      .from('notification_prefs').select('prefs').eq('user_id', myUserId).maybeSingle()
    if (readErr) { setToggle(!value); setNotifErr(`Could not save that setting: ${readErr.message}`); return }

    const prevPrefs = (data?.prefs ?? {}) as Record<string, unknown>
    const { error: upErr } = await supabase.from('notification_prefs')
      .upsert({ user_id: myUserId, prefs: { ...prevPrefs, [key]: value } }, { onConflict: 'user_id' })
    if (upErr) { setToggle(!value); setNotifErr(`Could not save that setting: ${upErr.message}`) }
  }

  async function deleteBuildLogEntry(id: string) {
    if (!myUserId) return
    await supabase.from('build_log_entries').delete().eq('id', id).eq('author_id', myUserId)
    setMyBuildLog((prev) => prev.filter((e) => e.id !== id))
  }

  async function handleSave() {
    if (!firstName.trim()) { setSaveErr('First name cannot be empty.'); return }
    if (!lastName.trim()) { setSaveErr('Last name cannot be empty.'); return }
    if (!(await guardContent(firstName, lastName))) return
    setSaving(true); setSaveErr(''); setSaveMsg('')
    const trimFirst = firstName.trim(); const trimLast = lastName.trim()
    const newDisplayName = `${trimFirst} ${trimLast}`
    const { error } = await supabase.from('profiles').update({
      first_name: trimFirst, last_name: trimLast, display_name: newDisplayName,
    }).eq('id', (await supabase.auth.getUser()).data.user!.id)
    setSaving(false)
    if (error) { setSaveErr(guardContentError(error) ? '' : error.message); return }
    setProfile((p) => p ? { ...p, display_name: newDisplayName, first_name: trimFirst, last_name: trimLast } : p)
    reloadSharedProfile()
    setSaveMsg('Saved.'); setTimeout(() => setSaveMsg(''), 2000)
  }

  const nameDirty =
    firstName.trim() !== (profile?.first_name ?? '') ||
    lastName.trim() !== (profile?.last_name ?? '')

  // Choose step — selecting a file does NOT save. It just opens the crop
  // preview (setCropFile); the modal's own CANCEL/SAVE decide what happens
  // to it from there. See AvatarCropModal for crop/rotate + the upload step.
  function pickAvatar() {
    if (Platform.OS !== 'web') return
    // iOS Safari (owner's iPhone report, 2026-12-15): a file input that is not
    // in the document can be garbage-collected while the photo picker is open,
    // so confirming a photo (the picker's ✓) delivered nothing. The input stays
    // in the page, hidden, until the pick is done or cancelled.
    const input = document.createElement('input') as HTMLInputElement
    input.type = 'file'; input.accept = 'image/jpeg,image/png,image/webp'
    input.setAttribute('aria-hidden', 'true')
    input.tabIndex = -1
    Object.assign(input.style, { position: 'fixed', left: '-9999px', top: '0', width: '1px', height: '1px', opacity: '0' })
    document.body.appendChild(input)
    const done = () => { input.remove() }
    input.addEventListener('cancel', done)
    input.onchange = () => {
      const file = input.files?.[0]
      done()
      if (!file) return
      // Only the 512px crop is uploaded (well under the bucket's 2 MB), so the
      // original can be a full-size phone photo; the cap only spares the
      // browser from decoding something huge (owner's bug report 2026-12-03:
      // a 5 MB limit refused ordinary phone photos).
      const refused = checkPickedPhoto(file, AVATAR_PICK_MAX_BYTES)
      if (refused) { setAvatarErr(refused); return }
      setAvatarErr('')
      setCropFile(file)
    }
    input.click()
  }

  // Save step — called by AvatarCropModal with the already-cropped square
  // PNG blob. Throws on failure so the modal can show the error inline
  // instead of silently closing.
  // Every failure becomes a plain message the dialog shows (owner, 2026-12-03:
  // never silent, never raw storage text); the dialog stays open to retry.
  async function uploadCroppedAvatar(blob: Blob) {
    let user: { id: string } | null = null
    try { user = (await supabase.auth.getUser()).data.user } catch (e) { throw new Error(avatarUploadMessage(e)) }
    if (!user) throw new Error(AVATAR_MSG.signedOut)
    const path = `${user.id}/avatar.png`
    let uploadErr: unknown = null
    try { uploadErr = (await supabase.storage.from('avatars').upload(path, blob, { upsert: true, contentType: 'image/png' })).error } catch (e) { uploadErr = e }
    if (uploadErr) throw new Error(avatarUploadMessage(uploadErr))
    // avatars bucket is private (migration 050) — store the bare path, not a
    // public URL. <Avatar> resolves a signed URL from it on render.
    let dbErr: unknown = null
    try { dbErr = (await supabase.from('profiles').update({ avatar_url: path }).eq('id', user.id)).error } catch (e) { dbErr = e }
    if (dbErr) throw new Error(avatarUploadMessage(dbErr, 'profile'))
    invalidateAvatarCache(user.id) // so <Avatar> picks up the new photo immediately, not after the TTL
    setAvatarPath(path)
    reloadSharedProfile()
  }

  async function removeAvatar() {
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return
    const { error } = await supabase.from('profiles').update({ avatar_url: null }).eq('id', user.id)
    if (!error) { invalidateAvatarCache(user.id); setAvatarPath(''); reloadSharedProfile() }
  }

  async function promptLeaveTeam() {
    if (!currentTeamNumber) return
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return

    // The team admin cannot leave until they hand the role to another adult
    // (CTO correction 3): the database refuses it too (members_self_leave and
    // team_members_admin_delete_protect, migration 148).
    if (accessOf(currentMembership).isTeamAdmin) {
      setConfirmState({
        title: 'Transfer the team admin role first',
        body: `You're the team admin of Team ${currentTeamNumber}. Transfer the role to another adult mentor before leaving: Settings → Team Admin → Transfer. If there is no other adult on the team, contact support@autonfrc.com.`,
        actionLabel: 'Got it',
        danger: false,
        onConfirm: async () => {},
      })
      return
    }

    const waitingEntries = (await queuedFor(user.id)).length
    setConfirmState({
      title: `Leave Team ${currentTeamNumber}?`,
      body: `You will lose access to Team ${currentTeamNumber} — ${currentTeam?.name}. Your posts stay with the team. An account that is not on a team is deleted after 30 days, unless you join a team with a code before then.`
        + (waitingEntries ? ` ${waitingEntries} scouting ${waitingEntries === 1 ? 'entry hasn’t' : 'entries haven’t'} uploaded yet and will be deleted from this phone.` : ''),
      actionLabel: 'Leave',
      danger: true,
      onConfirm: async () => {
        setLeaveLoading(true)
        setLeaveErr('')
        // .select('user_id') and a length check, not a bare delete: a delete
        // that RLS filters to zero rows returns no error, which is how this
        // button silently did nothing for members until migration 144 added
        // members_self_leave.
        const { data: left, error: leaveError } = await supabase.from('team_members').delete()
          .eq('team_number', currentTeamNumber).eq('user_id', user.id)
          .select('user_id')
        if (leaveError || !left || left.length === 0) {
          setLeaveLoading(false)
          setLeaveErr(`Couldn't leave Team ${currentTeamNumber}. Nothing was changed. Try again, or contact support@autonfrc.com.`)
          return
        }
        // Same cache-invalidation as season rollover (see confirmSeasonRollover
        // below) — without this, a stale cached role/count for this team
        // number can linger in storage. Harmless while the user has no way
        // back to this team's screens, but would surface as a stale role
        // flash if they ever rejoined the same team number later.
        await clearScopeDC(user.id, currentTeamNumber)
        await deleteQueue(user.id)
        clearTeamPageState(user.id, currentTeamNumber)
        await clearScopeSK(currentTeamNumber)
        try { kv.remove(`auton:role:${currentTeamNumber}`) } catch {}
        clearCachedAccess(currentTeamNumber)
        setLeaveLoading(false)
        // Awaited: app/(app)/_layout.tsx's "single-team enforcement" guard
        // reads memberships from the same TeamContext this repopulates, and
        // it runs on every navigation. Firing router.replace before this
        // resolves left a window where memberships was still the stale
        // pre-leave value — a subsequent navigation to /join inside that
        // window got bounced straight back to /home by that guard, since it
        // still saw a membership that had already been deleted server-side.
        await reloadTeam()
        router.replace('/home')
      },
    })
  }

  // After "Delete all team data": the team is gone and this account is on no
  // team, so it goes the way Leave Team does (caches cleared, then /entry via
  // the layout's teamless guard, which shows the account's deletion date).
  async function afterTeamWiped() {
    const { data: { user } } = await supabase.auth.getUser()
    if (user && currentTeamNumber) {
      await clearScopeDC(user.id, currentTeamNumber)
      clearTeamPageState(user.id, currentTeamNumber)
      await clearScopeSK(currentTeamNumber)
      try { kv.remove(`auton:role:${currentTeamNumber}`) } catch {}
      clearCachedAccess(currentTeamNumber)
    }
    await reloadTeam()
    router.replace('/entry')
  }

  // Is there a mentor offer waiting for this student? (Own row; RLS allows it.)
  useEffect(() => {
    let live = true
    if (!myUserId || !currentTeamNumber || currentMembership?.role !== 'student') { setMentorOffer(false); return }
    supabase.from('team_members').select('mentor_offered_at')
      .eq('team_number', currentTeamNumber).eq('user_id', myUserId).maybeSingle()
      .then(({ data }) => { if (live) setMentorOffer(!!data?.mentor_offered_at) })
    return () => { live = false }
  }, [myUserId, currentTeamNumber, currentMembership?.role])

  async function answerMentorOffer(accept: boolean) {
    if (!currentTeamNumber) return
    if (accept && !mentorAdult) { setMentorErr('Mentors must be adults. Confirm that you are 18 or older.'); return }
    setMentorBusy(true)
    setMentorErr('')
    const { data, error } = await supabase.functions.invoke('accept-mentor-role', {
      body: accept ? { team_number: currentTeamNumber, adult_confirmed: true } : { team_number: currentTeamNumber, decline: true },
    })
    const payload = await readFnPayload(data, error)
    setMentorBusy(false)
    if (!payload?.ok) { setMentorErr(payload?.error ?? 'Could not save your answer. Try again.'); return }
    setMentorOffer(false)
    if (accept) clearCachedAccess(currentTeamNumber)
    await reloadTeam()
  }

  async function handleChangeEmail() {
    const next = newEmail.trim().toLowerCase()
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(next)) { setEmailErr('Enter a valid email address.'); return }
    if (next === myEmail.toLowerCase()) { setEmailErr('That is already your email address.'); return }
    setEmailSaving(true)
    setEmailErr('')
    // The email carries a 6-digit code and no link (school mail filters open
    // links before the person does), so no emailRedirectTo.
    const { error } = await supabase.auth.updateUser({ email: next })
    setEmailSaving(false)
    if (error) {
      const e = error as { status?: number; code?: string; message: string }
      setEmailErr(e.code === 'email_exists' ? 'That address is already used by another AUTON account.'
        : (e.status === 429 || /rate limit|too many/i.test(e.message)) ? otpErrorMessage(error) : e.message)
      return
    }
    setPendingEmail(next)
    setNewEmail(next)
    setEmailConfirmed('')
    setEmailSentNow(true)
    setEmailStep('code')
    setEmailMsg('')
  }

  function openEmailModal() {
    setEmailErr(''); setEmailConfirmed('')
    // A change already waiting: go straight to its code.
    if (pendingEmail) { setNewEmail(pendingEmail); setEmailSentNow(false); setEmailStep('code') }
    else { setNewEmail(''); setEmailStep('enter') }
    setEmailModal(true)
  }

  async function emailChangeDone() {
    const { data } = await supabase.auth.getUser()
    const now = data.user?.email ?? newEmail
    setMyEmail(now)
    setPendingEmail((data.user as { new_email?: string } | null)?.new_email ?? '')
    setEmailModal(false)
    setEmailStep('enter')
    setEmailMsg(`Your sign-in email is now ${now}.`)
  }

  // Account data only: see lib/myDataExport.ts (no team content).
  async function handleExport() {
    if (Platform.OS !== 'web') return
    setExporting(true)
    setExportErr('')
    try {
      const exportData = await buildMyDataExport()
      const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a'); a.href = url
      a.download = `auton-my-data-${new Date().toISOString().split('T')[0]}.json`; a.click()
      URL.revokeObjectURL(url)
    } catch (e) {
      setExportErr(e instanceof Error ? e.message : 'Could not prepare your data. Try again.')
    }
    setExporting(false)
  }

  function openPwModal() {
    setPwCurrent(''); setPwNew(''); setPwConfirm('')
    setPwErr(''); setPwMsg(''); setPwModal(true)
  }

  async function handleChangePassword() {
    if (!pwCurrent) { setPwErr('Enter your current password.'); return }
    if (pwNew.length < 8) { setPwErr('New password must be at least 8 characters.'); return }
    if (pwNew !== pwConfirm) { setPwErr('New passwords do not match.'); return }

    setPwErr('')
    setPwSaving(true)
    // Supabase updates the password from the active session and does not
    // verify the current one, so pwCurrent is a UX confirmation step only --
    // it deliberately has no server-side check behind it.
    const { error } = await supabase.auth.updateUser({ password: pwNew })
    setPwSaving(false)

    if (error) { setPwErr(error.message); return }
    setPwModal(false)
    setPwMsg('Password updated')
    setTimeout(() => setPwMsg(''), 4000)
  }

  const signOutFlow = useSignOutFlow()

  async function openDeleteModal() {
    setDeleteErr(''); setDeleteBlocked(''); setDeleteModal(true)
    // confirm:false is a dry run. A team admin gets 409 team_admin_must_transfer.
    const { data, error } = await supabase.functions.invoke('delete-account', { body: { confirm: false } })
    const payload = await readFnPayload(data, error)
    if (payload?.code === 'team_admin_must_transfer') setDeleteBlocked(payload.error ?? 'Transfer the team admin role first.')
  }

  async function confirmDelete() {
    setDeleting(true); setDeleteErr('')
    const { data, error } = await supabase.functions.invoke('delete-account', { body: { confirm: true } })
    const payload = await readFnPayload(data, error)
    setDeleting(false)
    if (error) { setDeleteErr(payload?.error ?? 'Failed to delete account.'); return }
    await deviceSignOut()
    router.replace('/(auth)/login' as any)
  }

  const activeTeams = Array.from(
    new Map(memberships.filter((m) => m.role !== 'pending_mentor').map((m) => [m.team_number, m])).values(),
  )
  // Migration 148: the season archive and the team admin / backup rows are for
  // adults; starting a new season is the team admin's alone.
  const settingsAccess = accessOf(currentMembership)
  const isMentorAdminOfCurrentTeam = !!currentTeamNumber && settingsAccess.isAdult
  const isTeamAdminOfCurrentTeam = !!currentTeamNumber && settingsAccess.isTeamAdmin
  const setupState = useSetupDismissed(currentTeamNumber ?? null, isTeamAdminOfCurrentTeam)
  const [setupErr, setSetupErr] = useState('')

  // The "Student lead" label on the current team (migration 163), read on its
  // own so Settings still loads, without the label, if the column is missing.
  const [isStudentLead, setIsStudentLead] = useState(false)
  const leadUserId = currentMembership?.role === 'student' ? currentMembership.user_id : null
  useEffect(() => {
    if (!currentTeamNumber || !leadUserId) { setIsStudentLead(false); return }
    let live = true
    supabase
      .from('team_members')
      .select('is_student_lead')
      .eq('team_number', currentTeamNumber)
      .eq('user_id', leadUserId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (live) setIsStudentLead(!error && (data as { is_student_lead?: boolean } | null)?.is_student_lead === true)
      })
    return () => { live = false }
  }, [currentTeamNumber, leadUserId])

  async function loadSeasonArchives() {
    if (!currentTeamNumber) return
    setArchivesLoading(true)
    const { data } = await supabase
      .from('season_archive')
      .select('id, season, archived_at, title, hours_by_member, build_log_entries, scouting_counts_by_member, budget_summary, project_summary, inventory_summary')
      .eq('team_number', currentTeamNumber)
      // archived_at, not season — migration 101 dropped season_archive's
      // unique(team_number, season) constraint so a team can have more than
      // one archive in the same calendar year; season is no longer a valid
      // sort key on its own (ties would render in unspecified order).
      // Matches the season_archive_team_archived_idx index added by 101.
      .order('archived_at', { ascending: false })
    setSeasonArchives((data ?? []) as SeasonArchive[])
    setArchivesLoading(false)
  }

  useEffect(() => {
    if (isMentorAdminOfCurrentTeam) loadSeasonArchives()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTeamNumber, isMentorAdminOfCurrentTeam])

  async function loadTeamOwner() {
    if (!currentTeamNumber) return
    const { data: rows } = await supabase
      .from('team_members')
      .select('user_id, role, is_backup_admin, profiles!user_id(display_name)')
      .eq('team_number', currentTeamNumber)
      .in('role', ['team_admin', 'mentor'])
    const adults = (rows ?? []) as unknown as {
      user_id: string; role: string; is_backup_admin: boolean; profiles: { display_name: string } | null
    }[]
    const nameOf = (m: { profiles: { display_name: string } | null }) => m.profiles?.display_name ?? 'Unknown'
    const admin = adults.find((m) => m.role === 'team_admin')
    const backup = adults.find((m) => m.is_backup_admin)
    setOwnerRow(admin ? { user_id: admin.user_id, display_name: nameOf(admin) } : null)
    setBackupRow(backup ? { user_id: backup.user_id, display_name: nameOf(backup) } : null)
    // Compared with the signed-in membership, not myUserId: that is set by a
    // separate getUser() call that can finish after this load, which left the
    // team admin without the Transfer control.
    setIsOwner(!!admin && !!currentMembership && admin.user_id === currentMembership.user_id)
    // Only an approved adult mentor can become team admin.
    setTransferCandidates(
      adults
        .filter((m) => m.role === 'mentor')
        .map((m) => ({ user_id: m.user_id, display_name: nameOf(m) })),
    )
  }

  useEffect(() => {
    if (isMentorAdminOfCurrentTeam) loadTeamOwner()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTeamNumber, isMentorAdminOfCurrentTeam, currentMembership?.user_id])

  useEffect(() => {
    if (!transferSuccess) return
    const id = setTimeout(() => setTransferSuccess(false), 4000)
    return () => clearTimeout(id)
  }, [transferSuccess])

  async function handleTransferOwnership() {
    if (!currentTeamNumber) return
    if (!transferTarget) { setTransferError('Select an adult mentor to transfer to.'); return }
    setTransferring(true)
    setTransferError('')
    const { data, error } = await supabase.functions.invoke('transfer-ownership', {
      body: { team_number: currentTeamNumber, target_user_id: transferTarget },
    })
    const payload = await readFnPayload(data, error)
    setTransferring(false)
    if (!payload?.transferred) {
      setTransferError(payload?.error ?? 'Could not transfer the team admin role.')
      return
    }
    setTransferModal(false)
    setTransferTarget(null)
    setTransferSuccess(true)
    await loadTeamOwner()
    reloadTeam()
  }

  async function invokeSeasonRollover(dryRun: boolean, title?: string) {
    if (!currentTeamNumber) return null
    const { data, error } = await supabase.functions.invoke('season-rollover', {
      body: { team_number: currentTeamNumber, dry_run: dryRun, title },
    })
    const payload = await readFnPayload(data, error)
    if (error) throw new Error(payload?.error ?? 'Season rollover request failed.')
    return payload
  }

  async function openSeasonModal() {
    setSeasonError('')
    setSeasonDryRunCounts(null)
    setRolloverTitle('')
    setSeasonModal(true)
    setSeasonDryRunLoading(true)
    try {
      const data = await invokeSeasonRollover(true)
      setSeasonDryRunCounts(data?.would_wipe ?? {})
    } catch (err: any) {
      setSeasonError(err.message ?? 'Failed to load season preview.')
    }
    setSeasonDryRunLoading(false)
  }

  async function confirmSeasonRollover() {
    // The archive title is shown in the team's season history.
    if (!(await guardContent(rolloverTitle))) return
    setSeasonRolling(true)
    setSeasonError('')
    try {
      await invokeSeasonRollover(false, rolloverTitle)
      // Season rollover wipes this team's meetings/build log/scouting/board/
      // budget/etc. server-side, but a Tier-2 dataCache entry scoped to this
      // team (schedule.tsx's 'meetings' cache is the confirmed case — see
      // docs/status.md — but this clears every dataType under the scope, not
      // just that one) still holds the pre-reset data. Same clearScopeDC
      // call the team-switch handler below already makes, on a new trigger:
      // without it, the next visit to a cached screen renders the old
      // season's data for one frame before the live fetch overwrites it.
      const { data: { session } } = await supabase.auth.getSession()
      if (session?.user?.id && currentTeamNumber) {
        await clearScopeDC(session.user.id, currentTeamNumber)
        clearTeamPageState(session.user.id, currentTeamNumber)
      }
      // clearScopeDC only sweeps lib/dataCache.ts's auton:dc:* namespace —
      // schedule.tsx's meetings skeleton row count lives in a separate
      // auton:sk:* namespace (lib/skeletonCache.ts) that isn't touched by
      // that call, and was still showing a stale count after a rollover.
      if (currentTeamNumber) await clearScopeSK(currentTeamNumber)
      setSeasonModal(false)
      loadSeasonArchives()
    } catch (err: any) {
      setSeasonError(err.message ?? 'Season rollover failed.')
    }
    setSeasonRolling(false)
  }

  function toggleArchiveExpanded(id: string) {
    setExpandedArchives((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  // ── Settings v3 (polish v2, A15; owner-approved) ─────────────────────────
  // Sections, each with its own route under /settings. Desktop/iPad (sidebar
  // showing): the section list on the left, ONLY the selected section on the
  // right at the readable width; /settings shows Profile. Phone: /settings is
  // the section list; a section is its own screen with the ‹ back chevron.
  // Who sees a section matches who saw its items before (docs/settings-redesign.md).
  const sections = SECTION_DEFS.filter((d) => {
    switch (d.key) {
      // Mentors see it for Locations (owner, 2026-12-16), which live under Hours.
      case 'attendance': return !!currentTeamNumber
        && (isTeamAdminOfCurrentTeam || settingsAccess.isStudent || (settingsAccess.isAdult && settingsModules.isOn('hours')))
      case 'team': return teamLoading || activeTeams.length > 0
      case 'team-data': return isTeamAdminOfCurrentTeam
      case 'features': return isTeamAdminOfCurrentTeam && !!currentTeamNumber
      default: return true
    }
  })
  const wide = width >= 768
  // The section comes from the URL only after hydration: the static HTML of
  // /settings/<section> is exported with the "[section]" placeholder, so it
  // shows the section list, and a first render that drew the section instead
  // raised React #418 on every direct load (CLAUDE.md, Hydration rule 2).
  const hydrated = useHydrated()
  const routeKey = hydrated && pathname.startsWith('/settings/') ? pathname.slice('/settings/'.length).split('/')[0] : null
  const known = sections.find((d) => d.key === routeKey) ?? null
  const section: SectionKey | null = known ? known.key : (wide ? 'profile' : null)
  // A section this viewer cannot see (or a mistyped one): back to the start.
  useEffect(() => {
    if (!routeKey || known || teamLoading) return
    router.replace((wide ? '/settings/profile' : '/settings') as any)
  }, [routeKey, known, teamLoading, wide])

  const openSection = (key: SectionKey) => {
    cameFromList.current = !wide
    router.push(`/settings/${key}` as any)
  }
  const backToList = () => {
    if (Platform.OS === 'web' && cameFromList.current) { cameFromList.current = false; window.history.back() }
    else router.replace('/settings' as any)
  }
  const def = section ? SECTION_DEFS.find((d) => d.key === section)! : null

  const sectionList = (
    <View style={{ gap: 12 }}>
      {/* The rows are cells: the rounded panel clips them (corner scale, 2026-11-15). */}
      <Panel style={{ overflow: 'hidden' }}>
        {sections.map((d, i) => {
          const on = wide && d.key === section
          return (
            <Pressable
              key={d.key}
              testID={`settings-nav-${d.key}`}
              onPress={() => openSection(d.key)}
              accessibilityRole="link"
              accessibilityState={{ selected: on }}
              style={({ pressed, hovered }: any) => ({
                flexDirection: 'row', alignItems: 'center', gap: 10,
                paddingVertical: wide ? 10 : 12, paddingHorizontal: wide ? 14 : 20,
                borderTopWidth: i === 0 ? 0 : 1, borderTopColor: cv('var(--border)', BORDER) as any,
                borderLeftWidth: wide ? 3 : 0,
                borderLeftColor: (on ? cv('var(--border-str)', BORDER_STR) : 'transparent') as any,
                backgroundColor: (on || hovered || pressed ? cv('var(--panel-raised)', theme.colors.surfaceAlt) : 'transparent') as any,
              })}
            >
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ fontFamily: SANS, fontSize: wide ? 14 : 15, fontWeight: on ? '600' : '500', color: (on || !wide ? cv('var(--fg)', FG) : cv('var(--muted)', MUTED)) as any }}>{d.label}</Text>
                <Text style={{ fontFamily: SANS, fontSize: 12, lineHeight: 16, color: cv('var(--muted)', theme.colors.textMid) as any, marginTop: 2 }}>
                  {d.key === 'team' && currentTeamNumber ? `Team ${currentTeamNumber}: your role and the team.` : d.short}
                </Text>
              </View>
              {!wide && <Text style={{ fontFamily: MONO_LABEL, fontSize: 16, color: cv('var(--muted)', MUTED) as any }}>›</Text>}
            </Pressable>
          )
        })}
      </Panel>
      <View style={{ flexDirection: 'row', gap: 16, paddingHorizontal: 4, flexWrap: 'wrap' }}>
        <FooterLink label="PRIVACY POLICY" onPress={() => openExternal(LEGAL_URL.privacy)} />
        <FooterLink label="TERMS OF SERVICE" onPress={() => openExternal(LEGAL_URL.terms)} />
        <FooterLink label="BUILT ON AUTON · OPEN SOURCE" onPress={() => openExternal(SOURCE_URL)} />
      </View>
    </View>
  )

  function renderSection(key: SectionKey) {
    switch (key) {
      case 'profile': return (
        <Panel>
          <SettingsRow first label="Photo" hint="Shown next to your name across the team.">
            {loading
              ? <Spinner size="small" />
              : <Avatar userId={myUserId ?? ''} displayName={`${firstName} ${lastName}`.trim() || 'New Member'} size={40} />}
            {Platform.OS === 'web' && <SettingsChip label={avatarPath ? 'CHANGE' : 'UPLOAD'} onPress={pickAvatar} />}
            {!!avatarPath && <SettingsChip label="REMOVE" onPress={removeAvatar} />}
          </SettingsRow>
          <AvatarCropModal
            visible={!!cropFile}
            file={cropFile}
            onCancel={() => setCropFile(null)}
            onSave={uploadCroppedAvatar}
            onSaved={() => setCropFile(null)}
          />
          {!!avatarErr && (
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any, paddingHorizontal: 20, paddingBottom: 12 }}>{avatarErr}</Text>
          )}
          <SettingsRow label="First name">
            <Input value={firstName} onChangeText={(t) => { setFirstName(t); setSaveErr(''); setSaveMsg('') }} autoCapitalize="words" maxLength={100} placeholder="First" containerStyle={{ width: 240, marginBottom: 0 }} style={nameInputStyle} />
          </SettingsRow>
          <SettingsRow label="Last name">
            <Input value={lastName} onChangeText={(t) => { setLastName(t); setSaveErr(''); setSaveMsg('') }} autoCapitalize="words" maxLength={100} placeholder="Last" containerStyle={{ width: 240, marginBottom: 0 }} style={nameInputStyle} />
          </SettingsRow>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 12, paddingHorizontal: 20, paddingVertical: 12, borderTopWidth: 1, borderTopColor: cv('var(--border)', BORDER) as any }}>
            {!!saveErr && <Text style={{ flex: 1, fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any }}>{saveErr}</Text>}
            {!!saveMsg && <Text style={{ flex: 1, fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--fg)', FG) as any }}>{saveMsg}</Text>}
            {/* A7/B8: SAVE -> spinner -> "✓ SAVED" with one pulse. */}
            <SettingsChip label={saveMsg ? '✓ SAVED' : 'SAVE'} strong onPress={handleSave} busy={saving} disabled={!nameDirty} pulse={!!saveMsg} />
          </View>
        </Panel>
      )
      case 'account': return (
        <Panel>
          <SettingsRow
            first
            label="Email"
            hint={pendingEmail
              ? <Text testID="settings-pending-email" style={{ fontFamily: SANS, fontSize: 13, lineHeight: 18, color: cv('var(--muted)', MUTED) as any }}>Waiting for confirmation: {pendingEmail}</Text>
              : 'A school address may stop working after you leave the school, so use one you will keep.'}
          >
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any }} numberOfLines={1}>{myEmail}</Text>
            <SettingsChip testID="settings-change-email" label={pendingEmail ? 'ENTER CODE' : 'CHANGE'} onPress={openEmailModal} />
          </SettingsRow>
          {!!emailMsg && (
            <Text testID="settings-email-msg" style={{ fontFamily: MONO_LABEL, fontSize: 11, lineHeight: 16, color: cv('var(--fg)', FG) as any, paddingHorizontal: 20, paddingBottom: 12 }}>{emailMsg}</Text>
          )}
          <SettingsRow label="Password" hint={pwMsg || undefined}>
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>••••••••</Text>
            <SettingsChip label="CHANGE" onPress={openPwModal} />
          </SettingsRow>
          <SettingsRow
            label="Download my data"
            hint={Platform.OS === 'web'
              ? 'Your account details and the teams you have been on. Team content belongs to the team; your team admin can export it.'
              : 'Data export is available on web.'}
          >
            {Platform.OS === 'web' && <SettingsChip testID="settings-download-data" label="DOWNLOAD" onPress={handleExport} busy={exporting} />}
          </SettingsRow>
          {!!exportErr && <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any, paddingHorizontal: 20, paddingBottom: 12 }}>{exportErr}</Text>}
          <SettingsRow label="Sign out">
            <SettingsChip testID="settings-sign-out" label="SIGN OUT" onPress={signOutFlow.signOut} />
          </SettingsRow>
        </Panel>
      )
      case 'notifications': return (
        <>
          {studentNoticesOff && (
            <Panel>
              <SettingsRow first label="Turned off by your team" hint="Your team admin has turned off automated emails and notifications to students. Notices about your own account and role still reach you. The settings below apply again if it's turned back on." testID="settings-notif-team-off" />
            </Panel>
          )}
          <Panel>
            <SettingsRow first label="Announcements" hint="An email when an announcement is posted to your team.">
              <OnOffTrack testID="settings-notif-announcements" value={emailAnnouncements} onChange={(v) => updateNotifPref('email_announcements', v)} />
            </SettingsRow>
            <SettingsRow label="Meeting reminders" hint="An email before a meeting you're expected at.">
              <OnOffTrack testID="settings-notif-meetings" value={emailMeetingReminders} onChange={(v) => updateNotifPref('email_meeting_reminders', v)} />
            </SettingsRow>
            {isMentorAdminOfCurrentTeam && (
              <SettingsRow
                label="Weekly check-in"
                hint={isTeamAdminOfCurrentTeam
                  ? "A Monday email, only when something needs you: mentors to approve, students waiting to confirm, setup steps, or a quiet team."
                  : "A Monday email, only when students are waiting to confirm their email or the team has been quiet for 14 days."}
              >
                <OnOffTrack testID="settings-notif-checkin" value={weeklyCheckinPref ?? isTeamAdminOfCurrentTeam} onChange={(v) => updateNotifPref('weekly_checkin', v)} />
              </SettingsRow>
            )}
          </Panel>
          {!!notifErr && <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any }}>{notifErr}</Text>}
        </>
      )
      case 'attendance': return (
        <View style={{ gap: 12 }}>
          {settingsAccess.isAdult && !!currentTeamNumber && settingsModules.isOn('hours') && <LocationsPanel teamNumber={currentTeamNumber} />}
          {isTeamAdminOfCurrentTeam && !!currentTeamNumber && settingsModules.isOn('hours') && <KioskLocationPanel teamNumber={currentTeamNumber} />}
          {isTeamAdminOfCurrentTeam && !!currentTeamNumber && settingsModules.isOn('hours') && <OpenKioskSettingsPanel teamNumber={currentTeamNumber} />}
          {isTeamAdminOfCurrentTeam && !!currentTeamNumber && <KioskPinSettingPanel teamNumber={currentTeamNumber} />}
          {settingsAccess.isStudent && !!currentTeamNumber && <AttendancePinPanel teamNumber={currentTeamNumber} />}
        </View>
      )
      case 'features': return currentTeamNumber ? <FeatureControls teamNumber={currentTeamNumber} /> : null
      case 'team': return (
        <>
        <Panel>
          {teamLoading ? (
            <View style={{ padding: 20, gap: 10 }}>
              {[0, 1].map((i) => <View key={i} style={{ height: 18, width: i ? '40%' : '60%', borderRadius: theme.radius.tag, backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any }} />)}
            </View>
          ) : (
            <>
              {activeTeams.map((m, i) => {
                const isCurrent = m.team_number === currentTeamNumber
                return (
                  // A plain row: an account belongs to one team (migration 144).
                  <SettingsRow key={m.team_number} first={i === 0} label={m.teams.name} hint={`Team ${m.team_number}`}>
                    <RoleBadge role={m.role} studentLead={isCurrent && isStudentLead} />
                  </SettingsRow>
                )
              })}
              {isMentorAdminOfCurrentTeam && !!ownerRow && (
                <SettingsRow
                  label="Team admin"
                  hint={<>
                    <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any }}>{ownerRow.display_name}{isOwner ? ' (you)' : ''}</Text>
                    {transferSuccess && <Text testID="settings-transfer-done" style={{ fontFamily: SANS, fontSize: 12, color: cv('var(--ok)', '#2ECC88') as any, marginTop: 4 }}>Team admin role transferred.</Text>}
                  </>}
                >
                  {isOwner && <SettingsChip label="TRANSFER" onPress={() => { setTransferError(''); setTransferTarget(null); setTransferModal(true) }} />}
                </SettingsRow>
              )}
              {isMentorAdminOfCurrentTeam && !!ownerRow && (
                <SettingsRow
                  label="Backup admin"
                  hint={<Text testID="settings-backup-admin" style={{ fontFamily: SANS, fontSize: 13, lineHeight: 18, color: cv('var(--muted)', MUTED) as any }}>
                    {backupRow ? backupRow.display_name : 'None named'}. Takes over as team admin if the team admin's membership ends.{isOwner ? ' Name one in Roster.' : ''}
                  </Text>}
                >
                  {isOwner && <SettingsChip label="ROSTER ›" onPress={() => router.push('/roster' as any)} />}
                </SettingsRow>
              )}
              {isMentorAdminOfCurrentTeam && (
                <SettingsRow label="Team profile" hint="Name, bio, logo and social links.">
                  <SettingsChip label="EDIT" onPress={() => router.push('/(app)/edit-team' as any)} />
                </SettingsRow>
              )}
              {/* Setup checklist (owner, 2026-11-24; migration 180): bring it back after Dismiss. */}
              {isTeamAdminOfCurrentTeam && setupState.dismissed !== null && (
                <SettingsRow label="Setup checklist" hint={setupState.dismissed
                  ? (setupErr || 'Hidden from Home for the whole team.')
                  : 'Shown on your Home until all five steps are done.'}>
                  {setupState.dismissed && <SettingsChip label="SHOW SETUP CHECKLIST" onPress={async () => setSetupErr(await setupState.show())} />}
                </SettingsRow>
              )}
              {isTeamAdminOfCurrentTeam && (
                <SettingsRow label="New season" hint="Archives this season's hours, scouting and build log, then clears them.">
                  <SettingsChip label="START" onPress={openSeasonModal} />
                </SettingsRow>
              )}
              {isMentorAdminOfCurrentTeam && (
                <SettingsRow stack label="Past seasons">
                  <View style={{ flex: 1 }}>
                {archivesLoading ? (
                  <Spinner size="small" />
                ) : seasonArchives.length === 0 ? (
                  <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>
                    NO PAST SEASONS YET
                  </Text>
                ) : (
                  seasonArchives.map((a) => {
                    const expanded = expandedArchives.has(a.id)
                    const scouted = a.scouting_counts_by_member.filter((s) => s.matches_scouted > 0)
                    return (
                      <View key={a.id} style={{ marginBottom: 8 }}>
                        <Pressable
                          onPress={() => toggleArchiveExpanded(a.id)}
                          style={({ pressed }) => ({
                            flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
                            paddingVertical: 12, paddingHorizontal: 14,
                            borderWidth: 1, borderRadius: theme.radius.control,
                            borderColor: cv('var(--border)', BORDER) as any,
                            backgroundColor: pressed ? cv('var(--panel-raised)', theme.colors.surfaceAlt) as any : 'transparent',
                          })}
                        >
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={{ fontFamily: SANS, fontSize: 14, fontWeight: '600', color: cv('var(--fg)', FG) as any }} numberOfLines={1}>
                              {a.title || `Season ${a.season}`}
                            </Text>
                            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any, marginTop: 2 }}>
                              {new Date(a.archived_at).toLocaleDateString()}
                            </Text>
                          </View>
                          <SwapIn k={expanded ? 'open' : 'closed'}>
                            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any }}>{expanded ? '˄' : '˅'}</Text>
                          </SwapIn>
                        </Pressable>
                        {expanded && (
                          <View {...({ dataSet: { reveal: '1' } } as object)} style={{ padding: 14, gap: 10 }}>
                            <ArchiveSectionLabel>HOURS BY MEMBER</ArchiveSectionLabel>
                            {a.hours_by_member.length === 0 ? (
                              <EmptyRow text="No hours logged." />
                            ) : a.hours_by_member.map((h) => (
                              <ArchiveDataRow key={h.user_id} label={h.display_name} value={formatDurationMinutes(h.total_minutes)} />
                            ))}

                            <ArchiveSectionLabel>SCOUTING BY MEMBER</ArchiveSectionLabel>
                            {scouted.length === 0 ? (
                              <EmptyRow text="No scouting entries." />
                            ) : scouted.map((s) => (
                              <ArchiveDataRow key={s.user_id} label={s.display_name} value={String(s.matches_scouted)} />
                            ))}

                            <ArchiveSectionLabel>BUILD LOG</ArchiveSectionLabel>
                            {a.build_log_entries.length === 0 ? (
                              <EmptyRow text="No build log entries." />
                            ) : a.build_log_entries.map((b, i) => (
                              <ArchiveDataRow key={`${b.title}-${i}`} label={b.title} value={new Date(b.created_at).toLocaleDateString()} />
                            ))}

                            <ArchiveSectionLabel>BUDGET</ArchiveSectionLabel>
                            <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any }}>
                              {a.budget_summary
                                ? `Funding: $${(a.budget_summary.total_funding ?? 0).toFixed(2)} · Expenses: $${(a.budget_summary.total_expenses ?? 0).toFixed(2)} · Remaining: $${(a.budget_summary.remaining ?? 0).toFixed(2)}`
                                : 'No budget data.'}
                            </Text>

                            <ArchiveSectionLabel>PROJECTS</ArchiveSectionLabel>
                            <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any }}>
                              {a.project_summary
                                ? `${a.project_summary.total ?? 0} total · ${a.project_summary.complete ?? 0} complete · ${a.project_summary.completion_rate ?? 0}% completion rate`
                                : 'No project data.'}
                            </Text>

                            <ArchiveSectionLabel>INVENTORY</ArchiveSectionLabel>
                            <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any }}>
                              {a.inventory_summary
                                ? `${a.inventory_summary.item_count ?? 0} items · ${a.inventory_summary.total_quantity ?? 0} total quantity`
                                : 'No inventory data.'}
                            </Text>
                          </View>
                        )}
                      </View>
                    )
                  })
                )}
                  </View>
                </SettingsRow>
              )}
              <SettingsRow stack label="Your build log posts">
                <View style={{ flex: 1, marginHorizontal: -20, marginBottom: -12 }}>
          {loading ? (
            <>
              {[0, 1, 2].map((i) => (
                <View key={i} style={{
                  height: 56,
                  backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any,
                  borderBottomWidth: 1,
                  borderBottomColor: cv('var(--border)', BORDER) as any,
                  marginHorizontal: 20,
                  borderTopLeftRadius: theme.radius.control, borderTopRightRadius: theme.radius.control,
                  borderBottomLeftRadius: theme.radius.control, borderBottomRightRadius: theme.radius.control,
                  marginTop: i === 0 ? 16 : 0, marginBottom: i === 2 ? 16 : 8,
                }} />
              ))}
            </>
          ) : myBuildLog.length === 0 ? (
            <View style={{ padding: 20 }}>
              <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>
                NO BUILD LOG ENTRIES YET
              </Text>
            </View>
          ) : (
            myBuildLog.map((e, i) => (
              <View key={e.id} style={{
                flexDirection: 'row', alignItems: 'center',
                paddingHorizontal: 20, paddingVertical: 14,
                borderBottomWidth: i < myBuildLog.length - 1 ? 1 : 0,
                borderBottomColor: cv('var(--border)', BORDER) as any,
              }}>
                <Pressable
                  style={({ pressed }) => ({ flex: 1, opacity: pressed ? 0.7 : 1 })}
                  onPress={() => router.push({ pathname: '/build-log/[id]', params: { id: e.id } })}
                >
                  <Text style={{ fontFamily: SANS, fontSize: 15, fontWeight: '500', color: cv('var(--fg)', FG) as any }} numberOfLines={1}>
                    {e.title}
                  </Text>
                  <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any, marginTop: 3 }}>
                    {new Date(e.created_at).toLocaleDateString()}
                    {e.mod_status !== 'approved' ? ` · ${e.mod_status}` : ''}
                  </Text>
                </Pressable>
                <BuildLogDeleteBtn onPress={() => setDeleteEntryId(e.id)} />
              </View>
            ))
          )}
                </View>
              </SettingsRow>
            </>
          )}
        </Panel>
        {/* Support only, test teams only (migration 179); renders nothing otherwise. */}
        {!!currentTeamNumber && <EventReplayPanel teamNumber={currentTeamNumber} />}
        </>
      )
      // Owner, 2026-11-13: wait for the role before drawing this section, so
      // an adult never sees the member layout first.
      case 'safety': return teamLoading ? (
        <Panel>
          <View style={{ padding: 20, gap: 10 }}>
            <SkeletonBar width="96%" />
            <SkeletonBar width="88%" />
            <SkeletonBar width="52%" />
          </View>
        </Panel>
      ) : (
        <View style={{ gap: 12 }}>
          {isMentorAdminOfCurrentTeam && !!currentTeamNumber && (
            <SafetyContactsPanel teamNumber={currentTeamNumber} isTeamAdmin={isTeamAdminOfCurrentTeam} />
          )}
          <Panel>
            <SettingsRow first label="Crisis support" hint="Text or call 988, any time.">
              <SettingsChip label="CALL ›" onPress={() => { Linking.openURL('tel:988').catch(() => {}) }} />
            </SettingsRow>
            <SettingsRow label="Safety" hint="How AUTON keeps members safe.">
              <SettingsChip label="OPEN ›" onPress={() => openExternal(LEGAL_URL.safety)} />
            </SettingsRow>
            <SettingsRow label="Community guidelines">
              <SettingsChip label="OPEN ›" onPress={() => openExternal(LEGAL_URL.guidelines)} />
            </SettingsRow>
          </Panel>
        </View>
      )
      case 'team-data': return currentTeamNumber
        ? (
          <View style={{ gap: 16 }}>
            <TeamDataPanel teamNumber={currentTeamNumber} onWiped={afterTeamWiped} part="records" />
            {isTeamAdminOfCurrentTeam && <AuditorsPanel teamNumber={currentTeamNumber} />}
          </View>
        )
        : null
      case 'leave': return (
        <Panel>
          {!!currentTeamNumber && (
            <SettingsRow
              first
              label={`Leave team ${currentTeamNumber}`}
              hint={isTeamAdminOfCurrentTeam ? 'As team admin, transfer the role first.' : 'Your posts stay with the team.'}
            >
              <SettingsChip testID="settings-leave-team" label="LEAVE TEAM" danger busy={leaveLoading} onPress={promptLeaveTeam} />
            </SettingsRow>
          )}
          {!!leaveErr && (
            <SupportText testID="leave-team-error" style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any, paddingHorizontal: 20, paddingBottom: 12 }}>
              {leaveErr}
            </SupportText>
          )}
          {isTeamAdminOfCurrentTeam && !!currentTeamNumber && (
            <TeamDataPanel teamNumber={currentTeamNumber} onWiped={afterTeamWiped} part="delete" />
          )}
          <SettingsRow first={!currentTeamNumber} label="Delete account" hint={'Your posts stay with your team as "Former member".'}>
            <SettingsChip testID="settings-delete-account" label="DELETE ACCOUNT" danger onPress={openDeleteModal} />
          </SettingsRow>
        </Panel>
      )
    }
  }

  // B16: a new section comes in from a quarter opacity (no blank frame); the
  // key remounts the pane when the section changes.
  const sectionPane = def && (
    <View key={def.key} {...({ dataSet: { swapin: '1' } } as object)} style={{ gap: 8 }}>
      {/* On a phone the page title already names the section. */}
      {wide && <SectionLabel style={{ marginBottom: 0 }}>{def.label}</SectionLabel>}
      <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', MUTED) as any, marginLeft: 10, marginBottom: 6 }}>
        {def.key === 'team' && currentTeamNumber ? `Team ${currentTeamNumber}: your role and how the team is run.` : def.description}
      </Text>
      {renderSection(def.key)}
    </View>
  )

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
      {/* ── Header ────────────────────────────────────────── */}
      <View style={{
        minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10, flexShrink: 0,
        flexDirection: 'row', alignItems: 'center',
        borderBottomWidth: 1,
        borderBottomColor: cv('var(--border)', BORDER) as any,
        paddingLeft: titleInset(width),
      }}>
        {!wide && def
          ? <PageTitle title={def.label} crumbs={[{ label: 'Settings', onPress: backToList }]} />
          : <PageTitle title="Settings" />}
      </View>

      {wide ? (
        <PageContainer>
          {mentorOffer && (
            <View testID="settings-mentor-offer" style={{
              borderWidth: 1, borderColor: cv('var(--border-str)', BORDER_STR) as any, borderRadius: theme.radius.panel,
              padding: 16, gap: 10,
            }}>
              <Text style={{ fontFamily: SANS, fontSize: 16, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>
                Your team admin asked to change you to a mentor
              </Text>
              <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', MUTED) as any }}>
                Mentors must be adults. You become a mentor only once you confirm it here. Your sign-ins, hours and posts keep your name.
              </Text>
              <Pressable
                testID="settings-mentor-adult"
                onPress={() => { setMentorAdult((v) => !v); setMentorErr('') }}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: mentorAdult }}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 }}
              >
                <View style={{
                  width: 20, height: 20, borderWidth: 1, borderRadius: theme.radius.tag, alignItems: 'center', justifyContent: 'center',
                  borderColor: (mentorAdult ? cv('var(--border-str)', BORDER_STR) : cv('var(--border)', BORDER)) as any,
                }}>
                  {mentorAdult ? <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', color: cv('var(--fg)', FG) as any }}>✓</Text> : null}
                </View>
                <Text style={{ flex: 1, fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--fg)', FG) as any }}>
                  I am 18 or older.
                </Text>
              </Pressable>
              {!!mentorErr && <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any }}>{mentorErr}</Text>}
              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                <ConfirmChip testID="settings-mentor-accept" label="BECOME A MENTOR" onPress={() => answerMentorOffer(true)} busy={mentorBusy} />
                <ConfirmChip testID="settings-mentor-decline" label="DECLINE" onPress={() => answerMentorOffer(false)} busy={mentorBusy} />
              </View>
            </View>
          )}
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 24 }}>
            <View
              // Window scrolling (lib/windowScroll.ts): sits just below the page
              // header, which is sticky too, and moves with it.
              {...({ dataSet: { wsBelow: '1' } } as object)}
              style={{ width: 248, flexShrink: 0, ...(Platform.OS === 'web' ? ({ position: 'sticky', top: 0 } as object) : null) }}
            >
              {sectionList}
            </View>
            <View style={{ flex: 1, minWidth: 0, maxWidth: READABLE_WIDTH }}>
              {sectionPane}
            </View>
          </View>
        </PageContainer>
      ) : (
        <PageContainer>
          {mentorOffer && (
            <View testID="settings-mentor-offer" style={{
              borderWidth: 1, borderColor: cv('var(--border-str)', BORDER_STR) as any, borderRadius: theme.radius.panel,
              padding: 16, gap: 10,
            }}>
              <Text style={{ fontFamily: SANS, fontSize: 16, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>
                Your team admin asked to change you to a mentor
              </Text>
              <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', MUTED) as any }}>
                Mentors must be adults. You become a mentor only once you confirm it here. Your sign-ins, hours and posts keep your name.
              </Text>
              <Pressable
                testID="settings-mentor-adult"
                onPress={() => { setMentorAdult((v) => !v); setMentorErr('') }}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: mentorAdult }}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 }}
              >
                <View style={{
                  width: 20, height: 20, borderWidth: 1, borderRadius: theme.radius.tag, alignItems: 'center', justifyContent: 'center',
                  borderColor: (mentorAdult ? cv('var(--border-str)', BORDER_STR) : cv('var(--border)', BORDER)) as any,
                }}>
                  {mentorAdult ? <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', color: cv('var(--fg)', FG) as any }}>✓</Text> : null}
                </View>
                <Text style={{ flex: 1, fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--fg)', FG) as any }}>
                  I am 18 or older.
                </Text>
              </Pressable>
              {!!mentorErr && <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any }}>{mentorErr}</Text>}
              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                <ConfirmChip testID="settings-mentor-accept" label="BECOME A MENTOR" onPress={() => answerMentorOffer(true)} busy={mentorBusy} />
                <ConfirmChip testID="settings-mentor-decline" label="DECLINE" onPress={() => answerMentorOffer(false)} busy={mentorBusy} />
              </View>
            </View>
          )}
          {def ? sectionPane : sectionList}
        </PageContainer>
      )}

      {/* ── Delete a build log entry (its own confirm, not the general one) ── */}
      <DeleteConfirmModal
        visible={!!deleteEntryId}
        title="Delete this entry?"
        onCancel={() => setDeleteEntryId(null)}
        onConfirm={async () => {
          if (deleteEntryId) await deleteBuildLogEntry(deleteEntryId)
          setDeleteEntryId(null)
        }}
      />

      {/* ── Offline scouting: entries not uploaded yet (lib/offline/queue.ts) ── */}
      {signOutFlow.dialog}

      {/* ── General confirm modal ─────────────────────────── */}
      {!!confirmState && (
        <ModalSheet visible={true} onClose={() => !confirming && setConfirmState(null)}>
              <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--muted)', theme.colors.textMid) as any, marginBottom: 12 }}>
                {confirmState.title}
              </Text>
              <ModalBody>{confirmState.body}</ModalBody>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                <ModalBtn label="CANCEL" variant="secondary" onPress={() => setConfirmState(null)} disabled={confirming} />
                <ConfirmChip
                  label={confirmState.actionLabel.toUpperCase()}
                  busy={confirming}
                  danger={confirmState.danger}
                  onPress={async () => {
                    setConfirming(true)
                    await confirmState.onConfirm()
                    setConfirming(false)
                    setConfirmState(null)
                  }}
                />
              </View>
</ModalSheet>
      )}

      {/* ── Transfer Team Admin — centered modal, never a bottom sheet. Team admin only. ── */}
      <ModalSheet visible={transferModal} onClose={() => !transferring && setTransferModal(false)}
        title="Transfer Team Admin"
      >
            <ModalBody>Select an adult mentor to become the team admin. You become a mentor. This cannot be undone without their cooperation.</ModalBody>

            {transferCandidates.length === 0 ? (
              <ModalBody style={{ marginBottom: 16 }}>
                No other adult mentors on this team yet. Approve a mentor first.
              </ModalBody>
            ) : (
              <View style={{ marginBottom: 16, gap: 6 }}>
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
                        backgroundColor: pressed ? cv('var(--panel-raised)', theme.colors.surfaceAlt) as any : 'transparent',
                      })}
                    >
                      <Text style={{ fontFamily: SANS, fontSize: 14, fontWeight: selected ? '600' : '400', color: cv('var(--fg)', FG) as any }}>
                        {c.display_name}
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
              <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any, marginBottom: 12 }}>
                {transferError}
              </Text>
            )}

            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              <ModalBtn label="CANCEL" variant="secondary" onPress={() => setTransferModal(false)} disabled={transferring} />
              <ConfirmChip
                label={transferring ? 'TRANSFERRING…' : 'TRANSFER'}
                busy={transferring}
                danger
                onPress={handleTransferOwnership}
              />
            </View>
</ModalSheet>

      {/* ── Season rollover confirm — centered modal, dry-run counts shown
          before the mentor can confirm. START NEW SEASON reddens on
          hover/press only, never resting. ── */}
      <ModalSheet visible={seasonModal} onClose={() => !seasonRolling && setSeasonModal(false)}
        title="Start New Season?"
      >

            {seasonDryRunLoading ? (
              <Spinner size="small" />
            ) : seasonDryRunCounts && (
              <ModalBody>{`This permanently deletes: ${ROLLOVER_WIPES.map((w) => `${w.label} (${seasonDryRunCounts[w.key] ?? 0})`).join(', ')}. `
                  + 'Kept: the roster, sub-teams, sub-team members and inventory, plus the team profile. '
                  + 'A summary of hours, build log, scouting, budget and project totals is archived first. '
                  + 'Chat messages stay in the message archive for one year. '
                  + 'This cannot be undone.'}</ModalBody>
            )}

            {!!seasonError && (
              <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any, marginBottom: 12 }}>{seasonError}</Text>
            )}

            <View style={{ marginBottom: 16 }}>
              <Text style={{ fontFamily: SANS_MED, fontSize: 13, fontWeight: '500', color: cv('var(--muted)', MUTED) as any, marginBottom: 6 }}>
                Reset name (optional)
              </Text>
              <TextInput
                value={rolloverTitle}
                onChangeText={setRolloverTitle}
                editable={!seasonRolling}
                placeholder="e.g. Mid-Season Reset, End of 2026 Season"
                placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
                style={[{
                  fontFamily: SANS, fontSize: 15, height: 48, paddingHorizontal: 12,
                  color: cv('var(--fg)', FG) as any,
                  backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
                  borderWidth: 1, borderRadius: theme.radius.control,
                  borderColor: cv('var(--border)', BORDER) as any,
                }, IS_WEB && ({ outline: 'none' } as any)]}
              />
            </View>

            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              <ModalBtn label="CANCEL" variant="secondary" onPress={() => setSeasonModal(false)} disabled={seasonRolling} />
              <SeasonRolloverConfirmBtn
                onPress={confirmSeasonRollover}
                disabled={seasonRolling || seasonDryRunLoading}
                label={seasonRolling ? 'STARTING…' : 'START NEW SEASON'}
              />
            </View>
</ModalSheet>

      {/* ── Change email modal (Supabase change-email flow, by 6-digit code) ── */}
      <ModalSheet visible={emailModal} onClose={() => !emailSaving && setEmailModal(false)}>
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--fg)', FG) as any }}>
              CHANGE EMAIL
            </Text>
            {emailStep === 'code' ? (
              <EmailCodeStep
                key={emailConfirmed || 'first'}
                type="email_change"
                email={emailConfirmed && emailConfirmed.toLowerCase() === newEmail.toLowerCase() ? myEmail : newEmail}
                altEmail={emailConfirmed ? (emailConfirmed.toLowerCase() === newEmail.toLowerCase() ? newEmail : myEmail) : myEmail}
                sentNow={emailSentNow && !emailConfirmed}
                intro={emailConfirmed
                  ? `That code worked. Now enter the code we emailed to ${emailConfirmed.toLowerCase() === newEmail.toLowerCase() ? `your current address, ${myEmail}` : newEmail}. Your sign-in email changes once both are entered.`
                  : `Enter the 6-digit code we emailed to ${newEmail}. If a code also went to your current address, ${myEmail}, you'll be asked for it next. Your sign-in email changes once you do.`}
                onPartial={(confirmed) => setEmailConfirmed(confirmed)}
                onVerified={emailChangeDone}
                startAgainLabel="Use a different address"
                onStartAgain={() => { setEmailStep('enter'); setNewEmail(''); setEmailConfirmed(''); setEmailErr('') }}
              />
            ) : (<>
            <ModalBody>
              We email a 6-digit code to the new address. Your sign-in email changes once you enter it. Choose an address you will keep: a school email may stop working after you leave the school.
            </ModalBody>
            <TextInput
              testID="settings-new-email"
              value={newEmail}
              onChangeText={(t) => { setNewEmail(t); setEmailErr('') }}
              onFocus={() => setEmailFocus(true)}
              onBlur={() => setEmailFocus(false)}
              placeholder="New email address"
              placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
              autoCapitalize="none"
              keyboardType="email-address"
              autoComplete="email"
              style={[{
                fontFamily: SANS, fontSize: 15, height: 48, paddingHorizontal: 12,
                color: cv('var(--fg)', FG) as any,
                backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
                borderWidth: 1, borderRadius: theme.radius.control,
                borderColor: (emailFocus ? cv('var(--fg)', FG) : cv('var(--border-str)', theme.colors.borderHighlight)) as any,
              }, IS_WEB && ({ outline: 'none' } as any)]}
            />
            {!!emailErr && <ModalError>{emailErr}</ModalError>}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' }}>
              <ModalBtn label="CANCEL" variant="secondary" onPress={() => setEmailModal(false)} disabled={emailSaving} />
              <ConfirmChip testID="settings-send-email-change" label="SEND CODE" onPress={handleChangeEmail} busy={emailSaving} />
            </View>
            </>)}
</ModalSheet>

      {/* ── Change password modal ─────────────────────────── */}
      {/* Centered, per the standard confirm-modal shape. All three modals in
          this file (this, delete account, general confirm) now share it --
          the other two were bottom sheets, which CLAUDE.md bans. Do not
          reintroduce justifyContent:'flex-end' + borderTopWidth here. */}
      <ModalSheet visible={pwModal} onClose={() => !pwSaving && setPwModal(false)}>
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--fg)', FG) as any }}>
              CHANGE PASSWORD
            </Text>

            {([
              { key: 'current', label: 'CURRENT PASSWORD', value: pwCurrent, set: setPwCurrent },
              { key: 'new',     label: 'NEW PASSWORD',     value: pwNew,     set: setPwNew },
              { key: 'confirm', label: 'CONFIRM NEW PASSWORD', value: pwConfirm, set: setPwConfirm },
            ] as const).map((f) => (
              <View key={f.key}>
                <Text style={{
                  fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5,
                  color: cv('var(--muted)', MUTED) as any, marginBottom: 6,
                }}>
                  {f.label}
                </Text>
                <PasswordReveal>{(hidden) => (
                <TextInput
                  id={`pw-${f.key}`}
                  ref={webFieldName(`pw-${f.key}`)}
                  value={f.value}
                  onChangeText={(t) => { f.set(t); setPwErr('') }}
                  onFocus={() => setPwFocus(f.key)}
                  onBlur={() => setPwFocus(null)}
                  secureTextEntry={hidden}
                  autoCapitalize="none"
                  autoComplete="off"
                  style={[{
                    fontFamily: SANS, fontSize: 15, height: 48, paddingHorizontal: 12, paddingRight: REVEAL_PAD,
                    color: cv('var(--fg)', FG) as any,
                    backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
                    borderWidth: 1, borderRadius: theme.radius.control,
                    borderColor: (pwFocus === f.key ? cv('var(--fg)', FG) : cv('var(--border)', BORDER)) as any,
                  }, IS_WEB && ({ outline: 'none' } as any)]}
                />
                )}</PasswordReveal>
              </View>
            ))}

            {!!pwErr && (
              <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, lineHeight: 16, color: cv('var(--danger)', theme.colors.danger) as any }}>
                {pwErr}
              </Text>
            )}

            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' }}>
              <ModalBtn label="CANCEL" variant="secondary" onPress={() => setPwModal(false)} disabled={pwSaving} />
              <Pressable
                onPress={handleChangePassword}
                disabled={pwSaving}
                style={({ pressed }) => ({
                  minHeight: 44, justifyContent: 'center',
                  paddingVertical: 6, paddingHorizontal: 14,
                  borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control,
                  borderColor: cv('var(--border-str)', BORDER_STR) as any,
                  opacity: pwSaving ? 0.6 : pressed ? 0.7 : 1,
                })}
              >
                {pwSaving ? (
                  <Spinner size="small" />
                ) : (
                  <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--fg)', FG) as any }}>
                    SAVE
                  </Text>
                )}
              </Pressable>
            </View>
</ModalSheet>

      {/* ── Delete account modal ──────────────────────────── */}
      <ModalSheet visible={deleteModal} onClose={() => !deleting && setDeleteModal(false)}>
            <Text style={{ textTransform: 'uppercase' as const, fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--danger)', theme.colors.danger) as any, marginBottom: 12 }}>
              Delete Account
            </Text>
            <ModalBody>This is permanent and cannot be undone. Your login, your profile and your avatar are deleted.</ModalBody>
            <ModalBody testID="delete-account-posts-note" style={{ marginTop: 10 }}>Your posts stay with your team as 'Former member.' Ask your team admin if you want them removed.</ModalBody>

            {!!deleteBlocked && (
              <View testID="delete-account-blocked" style={{
                backgroundColor: PANEL_INSET, borderWidth: 1, borderColor: cv('var(--warn)', theme.colors.warn) as any, borderRadius: theme.radius.control,
                padding: 14, marginTop: 12, marginBottom: 16,
              }}>
                <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--warn)', theme.colors.warn) as any, marginBottom: 8 }}>
                  TRANSFER FIRST
                </Text>
                <ModalBody>{deleteBlocked}</ModalBody>
              </View>
            )}

            {!!deleteErr && (
              <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any, marginBottom: 12 }}>{deleteErr}</Text>
            )}

            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              <ModalBtn label="CANCEL" variant="secondary" onPress={() => setDeleteModal(false)} disabled={deleting} />
              {/* Neutral at rest, danger only while pressed — the modal
                  itself carries the destructive signal, per CLAUDE.md's
                  destructive-controls rule. */}
              {!deleteBlocked && <ConfirmChip label="DELETE MY ACCOUNT" onPress={confirmDelete} busy={deleting} danger />}
            </View>
</ModalSheet>
    </View>
  )
}
