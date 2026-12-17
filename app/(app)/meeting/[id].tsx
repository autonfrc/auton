import { ModalBtn } from '../../../components/ui/ModalBtn'
import { fillFormerAuthors } from '../../../lib/memberNames'
import { ModalSheet, ModalTitle, ModalBody, ModalFooter, ModalError } from '../../../components/ui/ModalSheet'
import { MonoChipRoomy as MonoChip } from '../../../components/ui/MonoChip'
import { MONO_DATA, MONO_LABEL, SANS, TAG_TEXT, BUTTON_TEXT, CAPS_LABEL } from '../../../lib/fonts'
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Modal,
  Platform,
  Pressable,
  Text,
  View,
} from 'react-native'
import { useSsrSafeWindowDimensions } from '../../../lib/useHydrated'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { supabase } from '../../../lib/supabase'
import { useTeam } from '../../../lib/useTeam'
import { useTeamModules } from '../../../lib/teamModules'
import { accessOf } from '../../../lib/access'
import { guardContent } from '../../../lib/contentGuard'
import { getMeetingStatus, type Meeting, type MeetingCode, type MeetingStatus } from '../../../lib/useMeetings'
import { computeHours, formatHours } from '../../../lib/useHours'
import { FORMER_MEMBER } from '../../../lib/formerMember'
import { theme } from '../../../lib/theme'
import { Avatar, EmptyNote, NoteInput, PageContainer, Panel, ReadoutCell, StatusLED, TeamTabNav } from '../../../components/ui'
import { RsvpChips, isRsvpOpen, upsertRsvp, type RsvpResponse } from '../../../components/ui/RsvpChips'
import { ArrowUpRightIcon } from '../../../components/ui/Icons'
import { ExtendMeeting } from '../../../components/ui/ExtendMeeting'
import { startKiosk } from '../../../lib/kiosk'
import { useKioskLocationPick, useTeamLocations } from '../../../lib/locations'
import { FieldLabel } from '../../../components/ui/FieldLabel'
import { PickChip } from '../../../components/ui/PickChip'
import { PAGE_TITLE, titleInset } from '../../../lib/pageHeader'
import { PageTitle } from '../../../components/ui/PageTitle'
import { cv } from '../../../lib/cv'
import { usePageLoading, usePageState } from '../../../lib/pageState'

const IS_WEB = Platform.OS === 'web'


const BG          = '#1A1D23'
const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const BORDER      = '#2C3540'
const BORDER_STR  = '#3B4652'
const LIVE        = '#58A6FF'
const LIVE_40     = LIVE + '66'
const LIVE_10     = LIVE + '1A'
const MUTED_40    = MUTED + '66'
const MUTED_50    = MUTED + '80'
const DANGER      = '#CC3333'
const WARN        = theme.colors.warn

// Notes panel is given a fixed height budget instead of growing with content,
// so it matches the Attendance panel's own size at a practical max (~40
// sign-ins) rather than the two columns drifting apart based on live data.
// 525 was measured live (Playwright, 1440px viewport, the same 1:1 two-column
// width this page uses) by rendering the Attendance panel with 40 real
// sign-in chips and reading its actual box height — not a guess. Long note
// text scrolls internally within this budget (NoteInput's `fill` mode)
// rather than growing the panel further.
const NOTES_PANEL_HEIGHT = 525

type Rsvp = {
  user_id: string
  response: RsvpResponse
  profiles: { display_name: string | null } | null
}

type Attendance = {
  id: string
  user_id: string | null   // NULL once the person's account is deleted (migration 146)
  clock_in_at: string
  clock_out_at: string | null
  auto_closed: boolean
  profiles: { display_name: string } | null
}

// A running kiosk for this meeting (migration 160). Never the token.
type RunningKiosk = { id: string; started_by: string | null; created_at: string }

// Generate 6-digit alphanumeric meeting code (no ambiguous chars)
const CODE_CHARSET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
function generateMeetingCode(): string {
  const limit = 256 - (256 % CODE_CHARSET.length)
  const result: string[] = []
  while (result.length < 6) {
    const bytes = crypto.getRandomValues(new Uint8Array(12))
    for (const b of bytes) {
      if (b < limit) {
        result.push(CODE_CHARSET[b % CODE_CHARSET.length])
        if (result.length === 6) break
      }
    }
  }
  return result.join('')
}

function fmtMeetingMeta(iso: string): string {
  const d = new Date(iso)
  const wd = d.toLocaleDateString('en-US', { weekday: 'short' }).toUpperCase()
  const md = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }).toUpperCase()
  const t  = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  return `${wd} · ${md} · ${t}`
}

function fmtElapsedShort(ms: number): string {
  const totalMin = Math.floor(Math.max(0, ms) / 60_000)
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  return `${h}:${String(m).padStart(2, '0')}`
}

// Exact reproduction of home.tsx's ControlBtn (the beveled hardware-control
// button used for Clock In there) — CLOCK IN here must match that button's
// style/size/arrow icon exactly, not the page's own MonoChip treatment.
function ControlBtn({
  style, children, onClick,
}: {
  style?: React.CSSProperties
  children: React.ReactNode
  onClick?: () => void
}) {
  if (!IS_WEB) {
    return (
      <Pressable
        style={({ pressed }) => [
          { backgroundColor: '#252D37', borderWidth: 1, borderColor: cv('var(--border-str)', theme.colors.borderHighlight) as any, borderRadius: theme.radius.control, opacity: pressed ? 0.7 : 1 },
          style as any,
        ]}
        onPress={onClick}
      >
        {children}
      </Pressable>
    )
  }
  return React.createElement('div', {
    className: 'control',
    style: { display: 'flex', cursor: 'pointer', ...style },
    onClick: (e: any) => { e.stopPropagation(); onClick?.() },
  }, children)
}

// ── MonoChip — standard bordered mono action chip ───────────────────────────────
// variant guide:
//   default — neutral border, muted text. The baseline every other variant
//             is judged against.
//   live    — steel-live border/text (CLOCK IN, ADD NOTE).
//   danger  — resting red border + red text. Reserved for genuinely
//             irreversible personal actions already used elsewhere on this
//             page (CLOCK OUT).
// The End Meeting confirmation modal's CANCEL/END MEETING buttons don't use
// MonoChip — they're local Pressables matching ideas/[cardId].tsx's
// DIALOG/MODAL_BTN treatment exactly (see the modal below).

// ── StatusPill — standard StatusLED chip (amber banned; UPCOMING = unlit) ──────
function StatusPill({ status, compact }: { status: MeetingStatus; compact?: boolean }) {
  const cfg = status === 'open'
    ? { label: 'OPEN',                          on: true,  pulse: true,  text: cv('var(--live)', LIVE) as any,      border: cv('var(--live-40)', LIVE_40) as any, bg: cv('var(--live-10)', LIVE_10) as any }
    : status === 'upcoming'
    ? { label: compact ? 'UPCOM' : 'UPCOMING',  on: false, pulse: false, text: cv('var(--muted)', MUTED) as any,     border: cv('var(--border)', BORDER) as any,   bg: 'transparent' as any }
    : { label: 'ENDED',                          on: false, pulse: false, text: cv('var(--muted-50)', MUTED_50) as any, border: cv('var(--border)', BORDER) as any, bg: 'transparent' as any }

  return (
    <View style={{
      flexDirection: 'row', alignItems: 'center', gap: 8,
      borderWidth: 1, borderRadius: theme.radius.tag, borderColor: cfg.border, backgroundColor: cfg.bg,
      paddingHorizontal: 8, paddingVertical: 5,
    }}>
      <StatusLED on={cfg.on} color={cv('var(--live)', LIVE)} offColor={MUTED} size={8} pulse={cfg.pulse} />
      <Text style={{ ...TAG_TEXT, color: cfg.text }}>
        {cfg.label}
      </Text>
    </View>
  )
}

// ── HeaderAction ─────────────────────────────────────────────────────────────
// A page-level action (Start / End Meeting, Write Build Log): neutral bordered
// caps, larger than the page's chips, with a hover lift and a soft press.
function HeaderAction({ label, onPress, disabled, lead, icon }: {
  label: string; onPress: () => void; disabled?: boolean; lead?: React.ReactNode; icon?: boolean
}) {
  const [hov, setHov] = useState(false)
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      onHoverIn={() => setHov(true)}
      onHoverOut={() => setHov(false)}
      accessibilityRole="button"
      style={({ pressed }) => ({
        flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10,
        minHeight: 40, paddingHorizontal: 16, paddingVertical: 8,
        borderWidth: 1.5, borderRadius: theme.radius.control,
        borderColor: (hov ? cv('var(--fg)', FG) : cv('var(--border-str)', BORDER_STR)) as any,
        backgroundColor: cv('var(--panel-raised)', '#1E2123') as any,
        opacity: disabled ? 0.6 : pressed ? 0.72 : 1,
        flexShrink: 0,
      })}
    >
      {lead}
      <Text numberOfLines={1} style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--fg)', FG) as any }}>
        {label}
      </Text>
      {icon && <ArrowUpRightIcon size={14} color={MUTED} />}
    </Pressable>
  )
}

// ── AttendanceChip ───────────────────────────────────────────────────────────────
// auto: signed out by End Meeting, the end-time auto-close or Sign Out Everyone,
// not by the person (signins.auto_closed). Their hours run to that moment.
function AttendanceChip({ userId, name, live, timeLabel, auto }: { userId: string; name: string; live: boolean; timeLabel: string | null; auto?: boolean }) {
  return (
    // C8 (polish v2): no box per person inside the panel; spacing groups them.
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 }}>
      <Avatar userId={userId} displayName={name} size={20} />
      {live && <StatusLED on color={cv('var(--live)', LIVE)} offColor={MUTED} size={6} pulse />}
      <Text style={{ fontFamily: SANS, fontSize: 14, fontWeight: '500', color: cv('var(--fg)', FG) as any }}>{name}</Text>
      {!!timeLabel && (
        <Text style={{ fontFamily: MONO_DATA, fontSize: 12, fontWeight: '600', color: live ? cv('var(--live)', LIVE) as any : cv('var(--muted)', MUTED) as any }}>
          {timeLabel}
        </Text>
      )}
      {auto && (
        <Text
          accessibilityLabel="Signed out automatically"
          style={{ fontFamily: MONO_LABEL, fontSize: 10, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--warn)', WARN) as any }}
        >
          AUTO
        </Text>
      )}
    </View>
  )
}

// ── RsvpPersonChip ───────────────────────────────────────────────────────────
// AttendanceChip's frame without the LED or elapsed readout. "Can't go" names
// render muted so the two groups read apart at a glance without a second color.
function RsvpPersonChip({ userId, name, muted }: { userId: string; name: string; muted: boolean }) {
  return (
    // C8 (polish v2): no box per person inside the panel; spacing groups them.
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 }}>
      <Avatar userId={userId} displayName={name} size={20} />
      <Text style={{
        fontFamily: SANS, fontSize: 14, fontWeight: '500',
        color: (muted ? cv('var(--muted)', MUTED) : cv('var(--fg)', FG)) as any,
      }}>
        {name}
      </Text>
    </View>
  )
}

export default function MeetingDetail() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { currentMembership, currentTeamNumber } = useTeam()
  // The kiosk's location (migration 204): required once the team has any;
  // with one it is chosen.
  const { active: kioskLocations } = useTeamLocations(currentTeamNumber)
  // Students pick at the kiosk (206): the kiosk itself needs no location.
  const { pick: studentsPick } = useKioskLocationPick(currentTeamNumber)
  const [pickedKioskLocation, setPickedKioskLocation] = useState<string | null>(null)
  const kioskLocationId = pickedKioskLocation && kioskLocations.some((l) => l.id === pickedKioskLocation)
    ? pickedKioskLocation
    : kioskLocations.length === 1 ? kioskLocations[0].id : null
  const modules202 = useTeamModules()
  const { width } = useSsrSafeWindowDimensions()
  // 390 covers iPhone 12/13/14/15/16 base models, but the Pro line's CSS
  // viewport width is 402 (iPhone 14/15/16 Pro), not 390 — 402 is the
  // correct upper bound for "compact phone," not a guess.
  const compactHeader = width <= 402

  // Remembered in memory per user and team (lib/pageState.ts): a return visit
  // paints at once and the load below refreshes it (owner, 2026-11-27).
  // Not remembered: the sign-in code and your own live clock-in (always live).
  const [meeting, setMeeting] = usePageState<Meeting | null>(`meeting:${id}:meeting`, null)
  const [notFound, setNotFound] = useState(false)
  const [activeCode, setActiveCode] = useState<MeetingCode | null>(null)
  const [attendance, setAttendance] = usePageState<Attendance[]>(`meeting:${id}:attendance`, [])
  // Single upsert-on-conflict(meeting_id) note, not a comment feed — see 049 migration.
  const [noteBody, setNoteBody] = useState('')
  // The notes and the clock-in state are never remembered: their controls wait for
  // this visit's load (an editor opened empty could overwrite the saved notes).
  const [notesFor, setNotesFor] = useState<string | null>(null)
  const [sessionFor, setSessionFor] = useState<string | null>(null)
  const [savingNote, setSavingNote] = useState(false)
  const [loading, setLoading] = usePageLoading(`meeting:${id}`)
  const [actionLoading, setActionLoading] = useState(false)
  const [showCloseConfirm, setShowCloseConfirm] = useState(false)
  const [endMeetingHovered, setEndMeetingHovered] = useState(false)
  const [error, setError] = useState('')
  const [mySession, setMySession] = useState<{ id: string; clock_in_at: string } | null>(null)
  const [myUserId, setMyUserId] = useState<string | null>(null)
  const [now, setNow] = useState(() => new Date())
  const [rsvps, setRsvps] = usePageState<Rsvp[]>(`meeting:${id}:rsvps`, [])
  const [savingRsvp, setSavingRsvp] = useState(false)
  // Roster size, used only to derive the "no response" tally. Kept out of
  // `load` so that callback's deps stay [id] — it changes with the team, not
  // with the meeting.
  const [memberCount, setMemberCount] = usePageState<number | null>(`meeting:${id}:memberCount`, null)
  const [kiosks, setKiosks] = usePageState<RunningKiosk[]>(`meeting:${id}:kiosks`, [])
  const [showKioskConfirm, setShowKioskConfirm] = useState(false)
  const [kioskBusy, setKioskBusy] = useState(false)
  const [kioskError, setKioskError] = useState('')
  const [showSignOutAll, setShowSignOutAll] = useState(false)

  // Three different questions (migration 148), each matching its RLS exactly:
  //   isAdultMember  adults do not clock in; mentor notes are adults-only
  //                  (meeting_notes RLS is is_team_adult)
  //   canManage      the meeting code and opening/closing the meeting
  //                  (meeting_codes / meetings RLS: manage_schedule)
  //   canWriteBuildLog  the build log form's own gate (manage_projects_scouting)
  const meetingAccess = accessOf(currentMembership)
  const isAdultMember = meetingAccess.isAdult
  // An open-hours record (migration 205) is only the attendance of an open-kiosk
  // day: no code, no start/end, no kiosk of its own, no notes or build log; it
  // closes by itself. The database refuses those changes anyway.
  const isOpenHours = meeting?.kind === 'open'
  const canManage = meetingAccess.manageSchedule && !isOpenHours
  // Meeting notes (migration 167): adults, and a student lead holding Schedule.
  const canNotes = (isAdultMember || meetingAccess.manageSchedule) && !isOpenHours
  const canWriteBuildLog = meetingAccess.manageProjectsScouting && !isOpenHours
  // Kiosk (migration 160): starting one needs manage_schedule (the team admin
  // holds it); stopping one or signing everyone out is also open to any adult.
  const canStartKiosk = meetingAccess.manageSchedule && !isOpenHours
  const canSignOutAll = (meetingAccess.manageSchedule || isAdultMember) && !isOpenHours

  const load = useCallback(async () => {
    if (!id) return
    setLoading(true)

    const [meetingRes, codesRes, attendanceRes, notesRes, rsvpRes, userRes] = await Promise.all([
      supabase.from('meetings').select('*').eq('id', id).single(),
      supabase
        .from('meeting_codes')
        .select('*')
        .eq('meeting_id', id)
        .eq('active', true)
        .order('generated_at', { ascending: false })
        .limit(1),
      supabase
        .from('signins')
        // signins has two FKs to profiles (user_id, adjusted_by) — pin to
        // user_id or PostgREST rejects the join as ambiguous (PGRST201),
        // which was silently swallowed to an empty attendance list.
        .select('id, user_id, clock_in_at, clock_out_at, auto_closed, profiles!user_id(display_name)')
        .eq('meeting_id', id)
        .order('clock_in_at'),
      supabase
        .from('meeting_notes')
        .select('body')
        .eq('meeting_id', id)
        .maybeSingle(),
      supabase
        .from('meeting_rsvps')
        // Only one FK to profiles here (user_id), so no ambiguity — the hint
        // is kept explicit anyway to match the signins select above.
        .select('user_id, response, profiles!user_id(display_name)')
        .eq('meeting_id', id),
      supabase.auth.getUser(),
    ])

    if (meetingRes.error || !meetingRes.data) { setNotFound(true); setLoading(false); return }

    setMeeting(meetingRes.data as Meeting)
    // Running kiosks: RLS shows them only to people who could start or stop one.
    supabase.from('kiosk_sessions').select('id, started_by, created_at')
      .eq('meeting_id', id).is('ended_at', null).order('created_at')
      .then(({ data }) => setKiosks((data as RunningKiosk[] | null) ?? []))
    setActiveCode((codesRes.data as MeetingCode[])?.[0] ?? null)
    // People who left keep their name (member_display_names, migration 159).
    const [attendanceRows, rsvpRows] = await Promise.all([
      fillFormerAuthors(((attendanceRes.data as unknown as Attendance[]) ?? []), 'user_id' as keyof Attendance, 'profiles' as keyof Attendance),
      fillFormerAuthors(((rsvpRes.data as unknown as Rsvp[]) ?? []), 'user_id' as keyof Rsvp, 'profiles' as keyof Rsvp),
    ])
    setAttendance(attendanceRows)
    if (!notesRes.error) {
      setNoteBody((notesRes.data as { body: string } | null)?.body ?? '')
      setNotesFor(id)
    }
    setRsvps(rsvpRows)

    const uid = userRes.data.user?.id
    if (uid) {
      setMyUserId(uid)
      const open = (attendanceRes.data as unknown as Attendance[])?.find(
        (s) => s.user_id === uid && s.clock_out_at === null,
      )
      setMySession(open ? { id: open.id, clock_in_at: open.clock_in_at } : null)
      if (!attendanceRes.error) setSessionFor(id)
    }

    setLoading(false)
  }, [id])

  useFocusEffect(useCallback(() => { load() }, [load]))

  useEffect(() => {
    if (!currentTeamNumber) return
    let cancelled = false
    supabase
      .from('team_members')
      .select('user_id', { count: 'exact', head: true })
      .eq('team_number', currentTeamNumber)
      .then(({ count }) => { if (!cancelled) setMemberCount(count ?? null) })
    return () => { cancelled = true }
  }, [currentTeamNumber])

  const myRsvp = myUserId ? rsvps.find(r => r.user_id === myUserId)?.response ?? null : null

  async function handleRsvp(response: RsvpResponse) {
    if (!myUserId || !currentTeamNumber) return
    setSavingRsvp(true)
    const err = await upsertRsvp(id!, currentTeamNumber, myUserId, response)
    setSavingRsvp(false)
    if (err) { setError(err); return }
    // Reload rather than patch state locally: the list below shows everyone's
    // response, so a local patch would need to synthesise this user's own
    // profile row anyway.
    load()
  }

  const status = meeting ? getMeetingStatus(meeting) : 'upcoming'
  const isOpen = status === 'open'
  const hasClockedOutBefore = !!myUserId && attendance.some(
    (a) => a.user_id === myUserId && a.clock_out_at !== null,
  )

  // Elapsed clock-in times tick every 30s — chip list, second-level precision not needed.
  useEffect(() => {
    if (!isOpen) return
    const tick = setInterval(() => setNow(new Date()), 30_000)
    return () => clearInterval(tick)
  }, [isOpen])

  async function handleRegenCode() {
    if (!id || !currentMembership) return
    setActionLoading(true)
    setError('')

    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return

    if (activeCode) {
      await supabase.from('meeting_codes').update({ active: false }).eq('id', activeCode.id)
    }

    const { error: err } = await supabase.from('meeting_codes').insert({
      meeting_id: id,
      code: generateMeetingCode(),
      active: true,
      generated_by: user.id,
    })

    if (err) setError(err.message)
    setActionLoading(false)
    load()
  }

  async function handleStartNow() {
    if (!meeting) return
    setActionLoading(true)
    setError('')

    // starts_at is left untouched — it's the scheduled time, not the actual
    // start time. started_at alone is what getMeetingStatus checks.
    const { error: err } = await supabase
      .from('meetings')
      .update({ started_at: new Date().toISOString() })
      .eq('id', meeting.id)

    setActionLoading(false)
    if (err) { setError(err.message); return }
    load()
  }

  async function handleClose() {
    if (!meeting) return
    setActionLoading(true)
    setError('')

    const { error: err } = await supabase
      .from('meetings')
      .update({ closed_at: new Date().toISOString() })
      .eq('id', meeting.id)

    setActionLoading(false)
    setShowCloseConfirm(false)

    if (err) { setError(err.message); return }
    load()
  }

  async function handleStartKiosk() {
    if (!meeting) return
    setKioskError('')
    if (!studentsPick && kioskLocations.length > 0 && !kioskLocationId) { setKioskError('Pick the location this kiosk is at.'); return }
    setKioskBusy(true)
    const r = await startKiosk(meeting.id, studentsPick ? null : kioskLocationId)
    setKioskBusy(false)
    if (!r.ok) { setKioskError(r.error); return }
    setShowKioskConfirm(false)
    router.replace('/kiosk')
  }

  async function handleStopKiosk(kioskId: string) {
    setError('')
    const { data, error: err } = await supabase.rpc('kiosk_stop', { p_kiosk: kioskId })
    if (err || !(data as { ok?: boolean } | null)?.ok) { setError('Could not stop the kiosk. Try again.'); return }
    setKiosks((prev) => prev.filter((k) => k.id !== kioskId))
  }

  async function handleSignOutAll() {
    if (!meeting) return
    setActionLoading(true)
    setError('')
    const { data, error: err } = await supabase.rpc('meeting_sign_out_all', { p_meeting: meeting.id })
    setActionLoading(false)
    setShowSignOutAll(false)
    if (err || !(data as { ok?: boolean } | null)?.ok) { setError('Could not sign everyone out. Try again.'); return }
    load()
  }

  async function handleClockOut() {
    if (!mySession) return
    setActionLoading(true)
    const { error: err } = await supabase
      .from('signins')
      .update({ clock_out_at: new Date().toISOString() })
      .eq('id', mySession.id)
    setActionLoading(false)
    if (err) { setError(err.message); return }
    setMySession(null)
    load()
  }

  // Explicit-save single note (NoteInput), not an append-only feed —
  // upserts on the meeting_notes_meeting_id_unique constraint (migration 049).
  async function saveNote(text: string) {
    if (!id) return
    // Throws (after guardContent has shown the notice) so NoteInput treats it as a
    // failed save — chip stays on RETRY and the draft is kept — instead of
    // reporting SAVED for text that was never stored.
    if (!(await guardContent(text))) throw new Error('Content not allowed')
    setSavingNote(true)
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { setSavingNote(false); throw new Error('Not signed in') }
    const { error: err } = await supabase
      .from('meeting_notes')
      .upsert({ meeting_id: id, author_id: user.id, body: text }, { onConflict: 'meeting_id' })
    setSavingNote(false)
    if (err) throw new Error(err.message)
    setNoteBody(text)
  }

  const totalAttendees = attendance.filter((a) => a.clock_out_at !== null).length
  const currentlyIn = attendance.filter((a) => a.clock_out_at === null).length

  const chips = useMemo(() => attendance.map((a) => {
    const name = a.profiles?.display_name ?? FORMER_MEMBER
    const live = a.clock_out_at === null
    const timeLabel = live
      ? fmtElapsedShort(now.getTime() - new Date(a.clock_in_at).getTime())
      : formatHours(computeHours(a.clock_in_at, a.clock_out_at!))
    return { id: a.id, userId: a.user_id ?? '', name, live, timeLabel, auto: a.auto_closed }
  }), [attendance, now])

  // ── Not-found ──────────────────────────────────────────────────────────────
  if (!loading && notFound) {
    return (
      <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
        <View style={{
          minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10, flexShrink: 0,
          flexDirection: 'row', alignItems: 'center',
          borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
        }}>
          <View style={{ flex: 1, minWidth: 0, paddingLeft: titleInset(width) }}>
            <PageTitle title="Meeting" crumbs={[{ label: 'SCHEDULE', onPress: () => router.push('/schedule' as any) }]} />
          </View>
        </View>
        {/* Same mount as the main return below — a dead meeting link is exactly
            where a user most needs a way out, and GO BACK alone only offers the
            one destination they came from. */}
        <TeamTabNav />
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 32 }}>
          <Text style={{ fontFamily: SANS, fontSize: 14, color: cv('var(--danger)', theme.colors.danger) as any, marginBottom: 16, textAlign: 'center' }}>
            Meeting not found.
          </Text>
          <MonoChip label="GO BACK" onPress={() => router.canGoBack() ? router.back() : router.replace('/(app)/schedule' as any)} />
        </View>
      </View>
    )
  }

  // Same breakpoint + 1:1 column ratio as the Team overview page's own
  // two-column grid (app/(app)/(team)/home.tsx) — this page's columns must
  // match that reference exactly, not use their own ad-hoc ratio.
  // Two columns only when there is something for the right column (Notes or
  // the Kiosk panel); otherwise the page is one column with no empty half.
  const wide = IS_WEB && width >= 1024
  // Feature controls (202): with Hours off there is no sign-in (no code,
  // attendance or kiosk); with Build Log off no Write Build Log.
  const hoursOn = modules202.isOn('hours')
  const kioskShown = hoursOn && !!meeting && !meeting.closed_at && (canStartKiosk || (canSignOutAll && kiosks.length > 0))
  const buildLogShown = canWriteBuildLog && !!meeting && modules202.isOn('build_log')
  const hasRight = canNotes || buildLogShown
  const twoCol = wide && hasRight

  const attendancePanel = hoursOn && (
    <Panel
      label="Attendance"
      // A8: sizes to its content. It used to stretch to Notes' bottom edge;
      // with the kiosk in the right column too (live feedback #7) that made a
      // mostly empty panel taller than the screen.
      right={isOpen && !isAdultMember && sessionFor === id ? (
        mySession ? (
          <MonoChip label="CLOCK OUT" onPress={handleClockOut} variant="danger" disabled={actionLoading} />
        ) : (
          <ControlBtn
            style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 12, paddingRight: 12, paddingTop: 8, paddingBottom: 8 }}
            onClick={() => router.push('/(app)/clock-in')}
          >
            <Text style={{ ...BUTTON_TEXT, color: cv('var(--fg)', FG) as any }}>
              {hasClockedOutBefore ? 'RE-CLOCK IN' : 'CLOCK IN'}
            </Text>
            <ArrowUpRightIcon size={14} color={LIVE} />
          </ControlBtn>
        )
      ) : undefined}
    >
      <>
      {!meeting ? (
        // Same shape as the loaded names: avatar, name, time.
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 24, rowGap: 4 }}>
          {[72, 96, 64, 84].map((w, i) => (
            <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 4 }}>
              <View style={{ width: 20, height: 20, borderRadius: theme.radius.full, backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any }} />
              <View style={{ height: 12, width: w, backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag }} />
            </View>
          ))}
        </View>
      ) : chips.length === 0 ? (
        <EmptyNote label="NO SIGN-INS YET" text="Students who sign in with the meeting code or the kiosk show up here." />
      ) : (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 24, rowGap: 4 }}>
          {chips.map((c) => (
            <AttendanceChip key={c.id} userId={c.userId} name={c.name} live={c.live} timeLabel={c.timeLabel} auto={c.auto} />
          ))}
        </View>
      )}
      {chips.some((c) => c.auto) && (
        <Text style={{ fontFamily: SANS, fontSize: 12, color: cv('var(--muted)', MUTED) as any, marginTop: 10 }}>
          AUTO: signed out automatically (End Meeting, the end-time close or Sign Out Everyone), not by the student.
        </Text>
      )}
      {!!meeting && !meeting.closed_at && canSignOutAll && currentlyIn > 0 && (
        <View style={{ flexDirection: 'row', marginTop: 12 }}>
          <MonoChip label={`SIGN OUT EVERYONE STILL HERE (${currentlyIn})`} onPress={() => setShowSignOutAll(true)} disabled={actionLoading} />
        </View>
      )}
      </>
    </Panel>
  )

  // Kiosk (migration 160): start one on this device, or stop one running elsewhere.
  const kioskPanel = kioskShown && (
    <Panel label="Kiosk">
      <View style={{ gap: 12 }}>
        <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', MUTED) as any }}>
          Turn a shared phone, tablet or laptop into a sign-in screen for this meeting. Students find their name and tap Sign In or Sign Out. It works from 30 minutes before the start until 2 hours after the end.
        </Text>
        {!!kioskError && !showKioskConfirm && (
          <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--danger)', theme.colors.danger) as any }}>{kioskError}</Text>
        )}
        {kiosks.map((k) => (
          <View key={k.id} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 }}>
              <StatusLED on color={cv('var(--live)', LIVE)} offColor={MUTED} size={6} pulse />
              <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--fg)', FG) as any }}>
                {`RUNNING · STARTED ${new Date(k.created_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`}
              </Text>
            </View>
            <MonoChip label="STOP" onPress={() => handleStopKiosk(k.id)} />
          </View>
        ))}
        {canStartKiosk && (
          <View style={{ flexDirection: 'row' }}>
            <MonoChip label="START KIOSK ON THIS DEVICE" onPress={() => { setKioskError(''); setShowKioskConfirm(true) }} />
          </View>
        )}
      </View>
    </Panel>
  )

  // ── RSVP ───────────────────────────────────────────────────────────────────
  const yesRsvps = rsvps.filter(r => r.response === 'yes')
  const noRsvps  = rsvps.filter(r => r.response === 'no')
  // Roster size minus everyone who answered. Omitted entirely (rather than
  // shown as 0) until the count query resolves, so the line never reads wrong.
  const noResponse = memberCount === null ? null : Math.max(0, memberCount - rsvps.length)
  const rsvpOpen   = !!meeting && isRsvpOpen(meeting)
  const rsvpFeatureOn = modules202.isOn('rsvps')  // feature controls (202)

  // Hidden only when RSVP was switched off AND nobody ever answered — a
  // disabled meeting that already collected responses still shows them.
  const rsvpPanel = !!meeting && rsvpFeatureOn && (meeting.rsvp_enabled !== false || rsvps.length > 0) && (
    <Panel
      label="RSVP"
      right={rsvpOpen ? (
        <RsvpChips response={myRsvp} onRespond={handleRsvp} disabled={savingRsvp} />
      ) : undefined}
    >
      <View style={{ gap: 12 }}>
        <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any }}>
          {`${yesRsvps.length} going · ${noRsvps.length} can't go`}
          {noResponse !== null ? ` · ${noResponse} no response` : ''}
        </Text>

        {rsvps.length === 0 ? null : (
          <>
            {yesRsvps.length > 0 && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 24, rowGap: 4 }}>
                {yesRsvps.map(r => (
                  <RsvpPersonChip key={r.user_id} userId={r.user_id} name={r.profiles?.display_name ?? FORMER_MEMBER} muted={false} />
                ))}
              </View>
            )}
            {noRsvps.length > 0 && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 24, rowGap: 4 }}>
                {noRsvps.map(r => (
                  <RsvpPersonChip key={r.user_id} userId={r.user_id} name={r.profiles?.display_name ?? FORMER_MEMBER} muted />
                ))}
              </View>
            )}
          </>
        )}
      </View>
    </Panel>
  )

  // Meeting Code generation/regeneration needs manage_schedule
  // (meeting_codes_admin_* RLS, migration 148).
  const codePanel = isOpen && canManage && (
    <Panel label={hoursOn ? 'Meeting Code' : 'Meeting Time'}>
      {hoursOn && <View style={{ alignItems: 'center', gap: 12 }}>
        {/* C7: the code is what students type at the door, so it is the largest thing on the page. */}
        {activeCode ? (
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 40, lineHeight: 48, fontWeight: '700', letterSpacing: 8, color: cv('var(--fg)', FG) as any }} selectable>
            {activeCode.code}
          </Text>
        ) : (
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 40, lineHeight: 48, fontWeight: '700', letterSpacing: 8, color: cv('var(--muted-50)', MUTED_50) as any }}>
            ——————
          </Text>
        )}
        <MonoChip label="REGENERATE" onPress={handleRegenCode} disabled={actionLoading} />
      </View>}
      {/* Extend (owner, 2026-12-10): the meeting closes by itself at its end. */}
      {!!meeting && (
        <View style={hoursOn ? { marginTop: 16, paddingTop: 12, borderTopWidth: 1, borderTopColor: cv('var(--border)', theme.colors.border) as any } : undefined}>
          <ExtendMeeting meeting={meeting} onExtended={(endsAt) => setMeeting({ ...meeting, ends_at: endsAt })} />
        </View>
      )}
    </Panel>
  )

  // The build log is the record of what the meeting did, so it is attached to
  // the meeting's notes (owner, 2026-11-13), never a lone button under the page.
  const buildLogRow = buildLogShown && (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap', justifyContent: 'space-between' }}>
      <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', MUTED) as any, flexShrink: 1, minWidth: 180 }}>
        Record what the team built at this meeting.
      </Text>
      <HeaderAction label="WRITE BUILD LOG" icon onPress={() => router.push(`/build-log/new?meeting=${meeting!.id}` as any)} />
    </View>
  )

  const notesPanel = canNotes && (
    // Fixed height (see NOTES_PANEL_HEIGHT) + bodyStyle flex:1 so NoteInput's
    // `fill` mode can stretch to occupy exactly that budget, scrolling
    // internally past it. No local padding number — inherits Panel's own
    // single shared default (20px) exactly like Attendance and Meeting Code.
    <Panel label="Notes" style={{ height: NOTES_PANEL_HEIGHT + (buildLogShown ? 72 : 0) }} bodyStyle={{ flex: 1, gap: 16 }}>
      {!meeting || notesFor !== id ? (
        <View style={{ gap: 10 }}>
          <View style={{ height: 14, width: '88%', backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag }} />
          <View style={{ height: 14, width: '65%', backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag }} />
        </View>
      ) : (
        <NoteInput fill value={noteBody} onSave={saveNote} saving={savingNote} placeholder="Add meeting notes…" alwaysShowChip />
      )}
      {buildLogShown && (
        <View style={{ borderTopWidth: 1, borderTopColor: cv('var(--border)', BORDER) as any, paddingTop: 16 }}>
          {buildLogRow}
        </View>
      )}
    </Panel>
  )
  // Without notes access, the build log action still sits in the right column.
  const buildLogPanel = !canNotes && buildLogShown && (
    <Panel label="After the Meeting">{buildLogRow}</Panel>
  )

  // Left: Meeting Code, Attendance, then the Kiosk panel (owner, 2026-11-13:
  // it balances the two columns). Right: Notes with the build log action.
  const leftColumn = (
    <View style={{ flex: 1, flexDirection: 'column', gap: 16 }}>
      {codePanel}
      {attendancePanel}
      {kioskPanel}
    </View>
  )
  const rightColumn = hasRight && (
    <View style={{ flexDirection: 'column', gap: 16 }}>
      {notesPanel}
      {buildLogPanel}
    </View>
  )

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>

      {/* Header — no paddingHorizontal on the View; flush with sidebar divider */}
      <View style={{
        minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10, flexShrink: 0,
        flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
        borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
      }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: width < 768 ? 6 : theme.space.s12, flex: 1, minWidth: 0, paddingLeft: titleInset(width) }}>
          {/* Back (polish v2): desktop breadcrumb "SCHEDULE / <meeting>", phone
              ‹ chevron; both go to Schedule, as the old chip did. */}
          <PageTitle
            title={meeting?.title ?? ''}
            crumbs={[{ label: 'SCHEDULE', onPress: () => router.push('/schedule' as any) }]}
            titleLeft={!meeting ? (
              <View style={{ gap: 6, flex: 1 }}>
                <View style={{ height: 20, width: '40%', backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag }} />
                <View style={{ height: 11, width: 160, backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag }} />
              </View>
            ) : null}
          />
        </View>

        {!!meeting && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0 }}>
            {/* Closing a meeting is mentor_admin-only (see meetings_admin_update RLS,
                migration 051). While OPEN, the mentor's status indicator and close
                trigger merge into one button (dot + End/End Meeting) instead of a
                separate StatusPill + CLOSE MEETING chip — same treatment at every
                width, only the label text shortens at <=390px. Members (who can't
                close) and non-open statuses keep the plain StatusPill. */}
            {isOpen && canManage ? (
              // Sized to match StatusChip's 'sm' variant (components/ui/
              // StatusChip.tsx) — the project card status tag in projects.tsx
              // — since this button reads as too small next to it otherwise.
              // C10/C11: the page's primary action in the neutral tier, like
              // Start Meeting; the pulsing LED is the live signal.
              <HeaderAction
                label={compactHeader ? 'END' : 'END MEETING'}
                onPress={() => setShowCloseConfirm(true)}
                lead={<StatusLED on color={cv('var(--live)', LIVE)} offColor={MUTED} size={8} pulse />}
              />
            ) : status === 'upcoming' && canManage ? (
              // Neutral bordered chip, not blue/--live — this is a primary
              // action, not a live/status signal (see CLAUDE.md's color-token
              // binding rule). A mentor may open a meeting ahead of its
              // scheduled starts_at at any time; this does not touch
              // starts_at itself, only started_at (migration 111).
              // Owner, 2026-11-13: the page's main action, so it is the largest
              // control in the header.
              <HeaderAction
                label={actionLoading ? 'STARTING…' : compactHeader ? 'START' : 'START MEETING'}
                onPress={handleStartNow}
                disabled={actionLoading}
                lead={<Text style={{ fontSize: 10, color: cv('var(--fg)', FG) as any }}>▶</Text>}
              />
            ) : (
              <StatusPill status={status} compact={compactHeader} />
            )}
          </View>
        )}
      </View>

      {/* This screen sits OUTSIDE app/(app)/(team)/, but that no longer makes it
          a special case: every Team screen mounts TeamTabNav itself, directly
          below its own header. SCHEDULE is the chip that stays lit here
          (TeamTabNav's SCHEDULE predicate owns /meeting/*), matching the route
          the user arrived through. */}
      <TeamTabNav />

      <PageContainer>
        {!!meeting && <Text style={{ ...CAPS_LABEL, textTransform: 'uppercase', color: cv('var(--muted)', theme.colors.textMid) as any }}>{fmtMeetingMeta(meeting.starts_at)}</Text>}
        {!!error && (
          <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--danger)', theme.colors.danger) as any }}>{error}</Text>
        )}

        {/* Stats strip */}
        <Panel noPadBody style={{ flexShrink: 0 }}>
          <View style={{ flexDirection: 'row' }}>
            <ReadoutCell label="CLOCKED IN" value={meeting ? String(currentlyIn) : '—'} />
            <ReadoutCell label="COMPLETED"  value={meeting ? String(totalAttendees) : '—'} last />
          </View>
        </Panel>

        {/* Full width above the columns — RSVP is about the meeting as a whole,
            not a peer of Attendance/Notes, and its chips must not land inside
            the mentor-only right column. */}
        {rsvpPanel}

        {twoCol ? (
          // Each column is as tall as its own panels (A8).
          <View style={{ flexDirection: 'row', gap: 16, alignItems: 'flex-start' }}>
            <View style={{ flex: 1 }}>{leftColumn}</View>
            <View style={{ flex: 1 }}>{rightColumn}</View>
          </View>
        ) : (
          <>
            {leftColumn}
            {rightColumn}
          </>
        )}

      </PageContainer>

      {/* Close meeting confirmation */}
      <ModalSheet
        visible={showCloseConfirm}
        onClose={() => setShowCloseConfirm(false)}
        busy={actionLoading}
        title="End Meeting?"
        footer={(
          <>
            <ModalBtn label="CANCEL" variant="secondary" onPress={() => setShowCloseConfirm(false)} disabled={actionLoading} />
            <ModalBtn label={actionLoading ? 'ENDING…' : 'END MEETING'} variant="destructive" onPress={handleClose} disabled={actionLoading} loading={actionLoading} />
          </>
        )}
      >
        <ModalBody>Everyone still clocked in will be automatically clocked out. This cannot be undone.</ModalBody>
      </ModalSheet>

      {/* Start a kiosk on this device */}
      <ModalSheet
        visible={showKioskConfirm}
        onClose={() => setShowKioskConfirm(false)}
        busy={kioskBusy}
        title="Start Kiosk on This Device?"
        error={kioskError || null}
        footer={(
          <>
            <ModalBtn label="CANCEL" variant="secondary" onPress={() => setShowKioskConfirm(false)} disabled={kioskBusy} />
            <ModalBtn label={kioskBusy ? 'STARTING…' : 'START KIOSK'} variant="destructive" onPress={handleStartKiosk} disabled={kioskBusy} loading={kioskBusy} />
          </>
        )}
      >
        <ModalBody>
          You will be signed out here, and this device will only sign students in and out of {meeting?.title ?? 'this meeting'}. Leaving kiosk mode needs your password. The kiosk closes by itself 2 hours after the meeting ends.
        </ModalBody>
        {kioskLocations.length > 0 && studentsPick && (
          <ModalBody>Each student picks their location when they sign in.</ModalBody>
        )}
        {kioskLocations.length > 0 && !studentsPick && (
          <View style={{ gap: 6 }}>
            <FieldLabel>Location</FieldLabel>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {kioskLocations.map((l) => (
                <PickChip key={l.id} label={l.name} active={kioskLocationId === l.id}
                  onPress={() => { setPickedKioskLocation(l.id); setKioskError('') }} />
              ))}
            </View>
          </View>
        )}
      </ModalSheet>

      {/* Sign out everyone still here */}
      <ModalSheet
        visible={showSignOutAll}
        onClose={() => setShowSignOutAll(false)}
        busy={actionLoading}
        title="Sign Out Everyone?"
        footer={(
          <>
            <ModalBtn label="CANCEL" variant="secondary" onPress={() => setShowSignOutAll(false)} disabled={actionLoading} />
            <ModalBtn label={actionLoading ? 'SIGNING OUT…' : 'SIGN OUT EVERYONE'} variant="destructive" onPress={handleSignOutAll} disabled={actionLoading} loading={actionLoading} />
          </>
        )}
      >
        <ModalBody>
          {`${currentlyIn} ${currentlyIn === 1 ? 'person is' : 'people are'} still signed in. They will be signed out now and marked AUTO in attendance and hours. The meeting stays open.`}
        </ModalBody>
      </ModalSheet>
    </View>
  )
}
