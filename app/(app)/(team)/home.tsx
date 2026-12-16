import { usePageState } from '../../../lib/pageState'
import { ScrollBox } from '../../../components/ui/ScrollBox'
import { CAPS_LABEL } from '../../../lib/fonts'
import { PANEL_TITLE } from '../../../components/ui/Panel'
import { H1 } from '../../../lib/a11y'
import { ElevatedClippedPanel as Panel } from '../../../components/ui/Panel'
import { MONO_DATA, MONO_LABEL, SANS, SANS_MED, VALUE_TEXT, TAG_TEXT, BUTTON_TEXT } from '../../../lib/fonts'
import { PAGE_TITLE, PAGE_SUBTITLE, titleInset } from '../../../lib/pageHeader'
﻿import React, { useCallback, useEffect, useRef, useState } from 'react'
import { FlatList, Platform, Pressable, ScrollView, StyleProp, Text, View, ViewStyle } from 'react-native'
import { router, useFocusEffect } from 'expo-router'
import { theme } from '../../../lib/theme'
import { COMPETITION_KEYS, useTeamModules } from '../../../lib/teamModules'
import { useTeam } from '../../../lib/useTeam'
import { accessOf, isAdultRole, readCachedAccess } from '../../../lib/access'
import { ExtendMeeting } from '../../../components/ui/ExtendMeeting'
import { useAuth } from '../../../lib/AuthContext'
import { useSsrSafeWindowDimensions } from '../../../lib/useHydrated'
import { useScrollMemory } from '../../../lib/pageState'
import { useIsoLayoutEffect } from '../../../lib/localScope'
import { useSeasonConfig } from '../../../lib/useSeasonConfig'
import { meetingOpenedAt, useActiveMeeting } from '../../../lib/useMeetings'
import type { Meeting } from '../../../lib/useMeetings'
import { supabase } from '../../../lib/supabase'
import { formatHours, useMySignins, useTeamSignins } from '../../../lib/useHours'
import { FORMER_MEMBER } from '../../../lib/formerMember'
import { fetchMemberNames } from '../../../lib/memberNames'
import type { Signin } from '../../../lib/useHours'
import { useActiveEvent } from '../../../lib/useActiveEvent'
import { EVENTS_UNAVAILABLE_MESSAGE } from '../../../lib/teamEvents'
import { usePersonalNotifications } from '../../../lib/usePersonalNotifications'
import type { NotificationKind, PersonalNotification } from '../../../lib/usePersonalNotifications'
import { NOTIFICATION_KIND_LABEL, NOTIFICATION_TAG_WIDTH } from '../../../lib/notificationKinds'
import { buttonStyles } from '../../../lib/buttonStyles'
import {
  ClockIcon, UsersIcon, CalendarIcon, MapPinIcon, ArrowUpRightIcon,
} from '../../../components/ui/Icons'
import { SetupChecklist, useSetupChecklist } from '../../../components/ui/SetupChecklist'
import { HomeScreenHint } from '../../../components/ui/HomeScreenHint'
import { Avatar, DashCell, DashGrid, EmptyNote, SkeletonBar, TeamTabNav } from '../../../components/ui'
import { useFirstReveal } from '../../../lib/motion'
import { Reveal } from '../../../components/ui/Reveal'
import { kv } from '../../../lib/kv'
import { cv } from '../../../lib/cv'

const IS_WEB = Platform.OS === 'web'

// MONO_LABEL: tiny tracked labels, tags, timestamps — Monaspace Krypton
// MONO_DATA: large numeric/data readouts — stat cells, timers, scores — Monaspace Neon
// SANS_MED: the sub-12px substitute for the mono face, per docs/design.md's
// type policy (Krypton is only permitted at >=12px).



// ── Hex fallbacks (native) ────────────────────────────────────────────────────
const BG           = '#1A1D23'
const BORDER_STR   = '#44484C'
const FG           = '#E7ECF2'
const MUTED        = '#8A9099'
const BORDER       = '#2C3540'
const LIVE         = '#58A6FF'
const DANGER       = '#E53935'
const WARN         = '#E8920A'
const PANEL_INSET  = '#161A20'
const PANEL_HI     = theme.colors.surfaceAlt

const MUTED_50 = MUTED + '80'
const MUTED_40 = MUTED + '66'
const MUTED_60 = MUTED + '99'
const LIVE_40  = LIVE  + '66'
const LIVE_10  = LIVE  + '1A'
const BG_40    = 'rgba(26,29,35,0.4)'


// ── Web-native div helpers ────────────────────────────────────────────────────
// RN Web's View.pickProps() silently strips className — use React.createElement('div')
// directly so CSS classes (gradients, borders, hover states) actually reach the DOM.


function ControlBtn({
  style, children, onClick, onMouseEnter, onMouseLeave,
}: {
  style?: React.CSSProperties
  children: React.ReactNode
  onClick?: () => void
  onMouseEnter?: () => void
  onMouseLeave?: () => void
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
    onMouseEnter, onMouseLeave,
  }, children)
}

function HoverRow({
  rowClass, style, children, onMouseEnter, onMouseLeave, onClick, domRef, dataAttrs,
}: {
  rowClass: 'meet-row' | 'act-row'
  style?: React.CSSProperties
  children: React.ReactNode
  onMouseEnter?: () => void
  onMouseLeave?: () => void
  onClick?: () => void
  /** Web only — lets a caller (NotificationsPanel's IntersectionObserver) get the underlying DOM node. */
  domRef?: (el: HTMLElement | null) => void
  /** Web only — e.g. { 'data-notif-id': id } so an IntersectionObserver callback can map a DOM node back to an item. */
  dataAttrs?: Record<string, string>
}) {
  if (!IS_WEB) {
    return (
      <Pressable style={({ pressed }) => [style as any, pressed && { opacity: 0.7 }]} onPress={onClick}>
        {children}
      </Pressable>
    )
  }
  return React.createElement('div', {
    className: rowClass,
    style: { display: 'flex', ...style },
    onMouseEnter, onMouseLeave, onClick,
    ref: domRef,
    ...dataAttrs,
  }, children)
}

// ── Static reference data ─────────────────────────────────────────────────────
function mtgDayAbbr(iso: string) { return new Date(iso).toLocaleDateString('en-US', { weekday: 'short' }).toUpperCase() }
function mtgDayNum(iso: string) { return String(new Date(iso).getDate()) }
function mtgDateLabel(iso: string) { return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: '2-digit' }).toUpperCase() }
function mtgTimeRange(startsAt: string, endsAt: string | null): string {
  const fmt = (d: Date) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })
  const s = fmt(new Date(startsAt))
  return endsAt ? `${s} — ${fmt(new Date(endsAt))}` : s
}
function mtgTypeLabel(m: Meeting): string { return m.recurrence_rule ? 'RECURRING' : 'MEETING' }

// Notification feed kind chip config — item 3c (2026-09 notification system
// session) supersedes design.md's "blue accent on activity feed type labels"
// exception for THIS panel specifically: a bordered muted/colored chip
// replaces the old blue-text + icon treatment now that the panel covers 16
// kinds, not 4. See design.md's own note for the full supersession record.
// The chip TEXT comes from lib/notificationKinds.ts (shared with
// app/(app)/notifications.tsx); only the color is local to this screen.
const KIND_COLOR: Record<NotificationKind, 'danger' | 'warn' | 'live'> = {
  scout_assigned:         'live',
  hours_decided:          'live',
  announcement:           'live',
  meeting_soon:           'live',
  project_added:          'live',
  project_status_changed: 'live',
  task_added:             'live',
  task_overdue:           'danger',
  task_due_soon:          'warn',
  added_to_sub_team:      'live',
  removed_from_sub_team:  'live',
  role_changed:           'live',
  permissions_changed:    'live',
  treasurer_appointed:    'live',
  member_joined_as_lead:  'live',
  pending_mentor_request: 'live',
  minor_joined_as_lead:   'live',
  mentor_approved:        'live',
  mentor_rejected:        'danger',
  safety_flag:            'danger',
  mentor_offer:           'warn',
}

// Krypton's own type floor (docs/design.md) is 12px, not the 10px the
// session brief asked for — "Nothing in the app renders below 11px, ever"
// and "the mono face is only permitted at >=12px" are both explicit, so
// this uses the floor value instead of the literal 10px requested.
function chipColorFor(color: 'danger' | 'warn' | 'live'): string {
  if (color === 'danger') return cv('var(--danger)', DANGER)
  if (color === 'warn') return cv('var(--warn)', WARN)
  return cv('var(--live)', LIVE)
}

function fmtRelTime(isoDate: string): string {
  const diffMs = Date.now() - new Date(isoDate).getTime()
  // Future timestamps (e.g. an upcoming meeting's start time) count down
  // instead of up — without this, Math.max(m,1) below would floor every
  // future date to the same "1M" regardless of how far out it actually is.
  if (diffMs < 0) {
    const mIn = Math.ceil(-diffMs / 60_000)
    if (mIn < 60) return `IN ${Math.max(mIn, 1)}M`
    const hIn = Math.ceil(mIn / 60)
    if (hIn < 24) return `IN ${hIn}H`
    return `IN ${Math.ceil(hIn / 24)}D`
  }
  const m = Math.floor(diffMs / 60_000)
  if (m < 60)  return `${Math.max(m, 1)}M`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}H`
  const d = Math.floor(h / 24)
  if (d < 7)  return `${d}D`
  return `${Math.floor(d / 7)}W`
}

// ── PanelHeader ───────────────────────────────────────────────────────────────
function PanelHeader({ label, code, right, rule }: { label: string; code?: string; right?: React.ReactNode; rule?: boolean }) {
  return (
    <View style={{
      flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
      paddingHorizontal: 16, paddingVertical: 12,
      borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
      backgroundColor: cv('var(--bg-40)', BG_40) as any,
    }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flex: rule ? 1 : undefined }}>
        <Text style={PANEL_TITLE}>
          {label}
        </Text>
        {!!code && (
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--muted-50)', MUTED_50) as any }}>
            {code}
          </Text>
        )}
        {/* Right-side rule: mirrors the label's left edge so it sits between two hairlines */}
        {rule && (
          <View style={{ flex: 1, height: 1, backgroundColor: cv('var(--border)', BORDER) as any }} />
        )}
      </View>
      {right}
    </View>
  )
}

// ── Season window ─────────────────────────────────────────────────────────────
// FRC season: kickoff (first Saturday of January) through April 30.
// Used purely for the header subtitle — no API call needed.
function isInSeason(d: Date): boolean {
  const y = d.getFullYear()
  const jan1Day = new Date(y, 0, 1).getDay() // 0=Sun … 6=Sat
  const kickoffDate = 1 + (jan1Day === 6 ? 0 : (6 - jan1Day))
  const kickoff = new Date(y, 0, kickoffDate)
  const seasonEnd = new Date(y, 3, 30, 23, 59, 59) // April 30 end-of-day
  return d >= kickoff && d <= seasonEnd
}

// ── Clock helpers ─────────────────────────────────────────────────────────────
function useClock() {
  const [now, setNow] = useState<Date | null>(null)
  useEffect(() => {
    setNow(new Date())
    const id = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(id)
  }, [])
  return now
}

function fmtDate(d: Date): string {
  const p = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: '2-digit' }).formatToParts(d)
  const wd = (p.find(x => x.type === 'weekday')?.value ?? '').toUpperCase()
  const mo = (p.find(x => x.type === 'month')?.value ?? '').toUpperCase()
  const da = p.find(x => x.type === 'day')?.value ?? ''
  return `${wd} · ${mo} ${da}`
}

function fmtTime(d: Date): string {
  const p = new Intl.DateTimeFormat('en-US', {
    hour: 'numeric', minute: '2-digit', hour12: true, timeZoneName: 'short',
  }).formatToParts(d)
  const hr = p.find(x => x.type === 'hour')?.value ?? ''
  const mi = p.find(x => x.type === 'minute')?.value ?? ''
  const ap = p.find(x => x.type === 'dayPeriod' || (x.type as string) === 'dayperiod')?.value ?? ''
  const tz = p.find(x => x.type === 'timeZoneName')?.value ?? ''
  return `${hr}:${mi} ${ap} ${tz}`
}

// ── Meeting format helpers ────────────────────────────────────────────────────
function fmtStarted(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })
}

function fmtElapsed(ms: number): string {
  const s = Math.floor(Math.max(0, ms) / 1000)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
}

function fmtCountdown(ms: number): string {
  const totalMin = Math.floor(Math.max(0, ms) / 60_000)
  const d = Math.floor(totalMin / 1440)
  const h = Math.floor((totalMin % 1440) / 60)
  const m = totalMin % 60
  if (d > 0) return `${d}D ${h}H`
  if (h > 0) return `${h}H ${m}M`
  return `${m}M`
}

// ── Topbar ────────────────────────────────────────────────────────────────────
function Topbar({ subtitle, dateStr, timeStr }: { subtitle: string; dateStr: string; timeStr: string }) {
  const { width } = useSsrSafeWindowDimensions()
  // Below this, "MON · AUG 10 | 6:08 PM EDT" eats enough width that the
  // title/subtitle column (flex:1, minWidth:0) gets squeezed hard enough to
  // clip "OFF-SEASON · TEAM 4456" mid-word. Dropping the date (keeping just
  // the live time) reclaims that space — verified at 375/390/768px.
  const narrow = width < 480
  // Header View itself must never carry paddingHorizontal (see CLAUDE.md) —
  // panels below stay edge-to-edge. Mobile edge spacing (title included) is
  // now handled once, at the root, by BottomNav.tsx's sidebar-less content
  // wrapper — do not reintroduce a per-title edgePad here, that would double it.
  return (
    <View style={{
      minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10, flexShrink: 0,
      flexDirection: 'row', alignItems: 'stretch', justifyContent: 'space-between',
      borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
    }}>
      {/* Title and subtitle are one block centred in the header height, like
          the sidebar's wordmark and its "FRC TEAM OPS" tag (A2). paddingLeft
          below 768px reserves space for BottomNav's floating hamburger
          overlay -- distinct from the general mobile edgePad this file
          already warns against re-adding above. */}
      <View style={{ flex: 1, minWidth: 0, justifyContent: 'center', paddingLeft: titleInset(width) }}>
        <Text {...H1} style={{ ...PAGE_TITLE }}>
          Overview
        </Text>
        <Text style={{ ...PAGE_SUBTITLE }} numberOfLines={1}>
          {subtitle}
        </Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16, flexShrink: 0 }}>
        {!narrow && !!dateStr && <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>{dateStr}</Text>}
        {!narrow && !!dateStr && !!timeStr && <View style={{ width: 1, height: 16, backgroundColor: cv('var(--border)', BORDER) as any }} />}
        {!!timeStr && <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--fg)', FG) as any }}>{timeStr}</Text>}
      </View>
    </View>
  )
}

// ── CornerTicks ───────────────────────────────────────────────────────────────
// 1px L-bracket registration marks at the four corners of the hero panel.
// Absolutely positioned — never affects layout.
function CornerTicks() {
  const N = 10 // arm length
  const O = 7  // inset from panel edge

  if (IS_WEB) {
    // rgba, not oklch: this string is handed straight to the DOM as a CSS
    // border, and Safari <15.4 / iOS <15.4 cannot parse oklch() — the whole
    // declaration would be dropped and the corner marks would vanish.
    // oklch(1 0 0 / 0.65) is pure white at 65% alpha; this is exact.
    const b = '1px solid rgba(255,255,255,0.65)'
    const base: React.CSSProperties = { position: 'absolute', width: N, height: N, pointerEvents: 'none' }
    return (
      <>
        {React.createElement('div', { key: 'tl', style: { ...base, top: O, left:  O, borderTop: b, borderLeft:  b } })}
        {React.createElement('div', { key: 'tr', style: { ...base, top: O, right: O, borderTop: b, borderRight: b } })}
        {React.createElement('div', { key: 'bl', style: { ...base, bottom: O, left:  O, borderBottom: b, borderLeft:  b } })}
        {React.createElement('div', { key: 'br', style: { ...base, bottom: O, right: O, borderBottom: b, borderRight: b } })}
      </>
    )
  }

  const C = 'rgba(255,255,255,0.55)' as const
  return (
    <>
      <View style={{ position: 'absolute', top: O, left: O, width: N, height: 1, backgroundColor: C }} />
      <View style={{ position: 'absolute', top: O, left: O, width: 1, height: N, backgroundColor: C }} />
      <View style={{ position: 'absolute', top: O, right: O, width: N, height: 1, backgroundColor: C }} />
      <View style={{ position: 'absolute', top: O, right: O, width: 1, height: N, backgroundColor: C }} />
      <View style={{ position: 'absolute', bottom: O, left: O, width: N, height: 1, backgroundColor: C }} />
      <View style={{ position: 'absolute', bottom: O, left: O, width: 1, height: N, backgroundColor: C }} />
      <View style={{ position: 'absolute', bottom: O, right: O, width: N, height: 1, backgroundColor: C }} />
      <View style={{ position: 'absolute', bottom: O, right: O, width: 1, height: N, backgroundColor: C }} />
    </>
  )
}

// ── MeetingDateBlock ─────────────────────────────────────────────────────────
// Schedule's date block (month / day / weekday), scaled up for the meeting
// panel. With no meeting it keeps the same size with dashes (no layout shift).
const DATE_MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
const DATE_DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']
function MeetingDateBlock({ iso, small, large }: { iso: string | null; small?: boolean; large?: boolean }) {
  const d = iso ? new Date(iso) : null
  const w = small ? 60 : large ? 88 : 76
  return (
    <View style={{
      width: w, alignItems: 'center',
      borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any,
      borderTopColor: cv('var(--border-str)', BORDER_STR) as any,
      // Inside a readout cell with 10px+ padding: one step down from the box (control).
      borderRadius: theme.radius.tag, paddingVertical: small ? 6 : large ? 10 : 8,
      // Three tones (owner, 2026-11-19): this tile is the darkest, the strip
      // around it the middle tone (--panel-sunk), the panel unchanged.
      backgroundColor: cv('var(--panel-inset)', PANEL_INSET) as any,
    }}>
      <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: (d ? cv('var(--fg)', FG) : cv('var(--muted-50)', MUTED_50)) as any }}>
        {d ? DATE_MONTHS[d.getMonth()] : ' '}
      </Text>
      <Text style={{ fontFamily: MONO_DATA, fontSize: small ? 28 : large ? 42 : 36, lineHeight: small ? 34 : large ? 48 : 42, fontWeight: '700', fontVariant: ['tabular-nums'], color: (d ? cv('var(--fg)', FG) : cv('var(--muted-50)', MUTED_50)) as any }}>
        {d ? String(d.getDate()) : '—'}
      </Text>
      <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>
        {d ? DATE_DAYS[d.getDay()] : ' '}
      </Text>
    </View>
  )
}

type Person = { id: string | null; name: string }

// ── PeopleGrid ────────────────────────────────────────────────────────────────
// Avatars and names in equal columns. With `fill` it shows as many rows as the
// space it is given holds; otherwise two rows. Past that, the last cell is "+N".
function PeopleGrid({ people, fill, small, wide }: { people: Person[]; fill: boolean; small: boolean; wide: boolean }) {
  const [box, setBox] = useState({ w: 0, h: 0 })
  const GAP = 8
  const ITEM_H = small ? 28 : wide ? 36 : 32
  const COL_W = small ? 140 : wide ? 210 : 170
  const cols = box.w > 0 ? Math.max(1, Math.floor((box.w + GAP) / (COL_W + GAP))) : 1
  // With `fill` the grid only takes the height the panel already has (its
  // cells are absolutely placed, so they never make the panel taller);
  // otherwise it is as tall as two rows at most.
  const needRows = Math.max(1, Math.ceil(people.length / cols))
  const rows = fill ? Math.max(1, Math.floor((box.h + GAP) / (ITEM_H + GAP))) : Math.min(2, needRows)
  const cap = cols * rows
  const shown = people.length > cap ? people.slice(0, Math.max(0, cap - 1)) : people
  const extra = people.length - shown.length
  // 1px of slack: a measured width can be a fraction over the real one, and an
  // exact fit then wraps the last column onto the next row.
  const itemW = box.w > 0 ? Math.floor((box.w - (cols - 1) * GAP) / cols) - 1 : 0
  const avatar = small ? 20 : wide ? 26 : 22
  const ownHeight = rows * ITEM_H + (rows - 1) * GAP
  return (
    <View
      onLayout={(e) => { const { width, height } = e.nativeEvent.layout; setBox({ w: Math.floor(width), h: Math.floor(height) }) }}
      // At least two rows of room, even when the panel beside it is short.
      style={fill ? { flex: 1, minHeight: Math.min(2, needRows) * ITEM_H + (Math.min(2, needRows) - 1) * GAP } : { height: ownHeight }}
    >
      <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, flexDirection: 'row', flexWrap: 'wrap', gap: GAP, alignContent: 'flex-start', overflow: 'hidden' }}>
        {box.w > 0 && shown.map((p, i) => (
          <View key={`${p.id ?? 'x'}-${i}`} style={{ width: itemW, height: ITEM_H, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Avatar userId={p.id ?? ''} displayName={p.name} size={avatar} />
            <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, fontFamily: SANS, fontSize: small ? 13 : wide ? 15 : 14, color: cv('var(--fg)', FG) as any }}>{p.name}</Text>
          </View>
        ))}
        {box.w > 0 && extra > 0 && (
          <View style={{ width: itemW, height: ITEM_H, justifyContent: 'center' }}>
            <Text style={{ ...VALUE_TEXT, fontSize: small ? 13 : 14, color: cv('var(--muted)', MUTED) as any }}>+{extra}</Text>
          </View>
        )}
      </View>
    </View>
  )
}

// ── LiveStatusPanel ───────────────────────────────────────────────────────────
function LiveStatusPanel({
  openMeeting, nextMeeting, loading, teamNumber, layoutAdult, now,
  openSession, signinKnown, onClockOut, clockOutLoading, compact = false, fill = false,
  canExtend = false, onExtended,
}: {
  /** Team admin, mentors, student leads with Schedule: +30 MIN / +1 HR. */
  canExtend?: boolean
  onExtended?: () => void
  /** Desktop dashboard: a shorter panel (one-line title, tighter readouts). */
  compact?: boolean
  /** Stretch to the row's shared height; extra space at the bottom. */
  fill?: boolean
  openMeeting: Meeting | null
  nextMeeting: Meeting | null
  loading: boolean
  teamNumber: number | null
  /** true adult, false student, null not known yet (show neither). */
  layoutAdult: boolean | null
  now: Date | null
  openSession: Signin | null
  /** The live sign-in state has loaded (openSession is never remembered). */
  signinKnown: boolean
  onClockOut: () => void
  clockOutLoading: boolean
}) {
  const [livePeople, setLivePeople] = useState<Person[]>([])
  const [goingPeople, setGoingPeople] = useState<Person[]>([])
  // The team's size (owner, 2026-12-02: never a dash): remembered between visits.
  const [rosterCount, setRosterCount] = usePageState<number | null>('home:rosterCount', null, { persist: true })
  // B6 (Group 3): when the meeting first loads, the title and the readout
  // values settle in one after another (30ms apart), never on a refresh.
  const settle = useFirstReveal(loading)

  // Fetch display names of currently clocked-in members for the open meeting
  useEffect(() => {
    if (!openMeeting) { setLivePeople([]); return }
    let active = true
    supabase
      .from('signins')
      .select('user_id, profiles!user_id(display_name)')
      .eq('meeting_id', openMeeting.id)
      .is('clock_out_at', null)
      .then(({ data }) => {
        if (!active) return
        setLivePeople(
          (data ?? []).map((s: any) => ({
            id: (s.user_id as string | null) ?? null,
            name: (s.profiles as { display_name: string } | null)?.display_name ?? FORMER_MEMBER,
          }))
        )
      })
    return () => { active = false }
  }, [openMeeting?.id])

  // Before the meeting starts, PRESENT lists who said they're going (RSVP yes).
  const goingMeetingId = !openMeeting && nextMeeting ? nextMeeting.id : null
  useEffect(() => {
    if (!goingMeetingId) { setGoingPeople([]); return }
    let active = true
    ;(async () => {
      const { data } = await supabase.from('meeting_rsvps').select('user_id').eq('meeting_id', goingMeetingId).eq('response', 'yes')
      const ids = ((data ?? []) as { user_id: string | null }[]).map((r) => r.user_id)
      const names = await fetchMemberNames(ids)
      if (!active) return
      setGoingPeople(ids.map((id) => ({ id, name: (id && names[id]?.display_name) || FORMER_MEMBER })))
    })().catch(() => {})
    return () => { active = false }
  }, [goingMeetingId])

  // Fetch active roster size (non-pending members)
  useEffect(() => {
    if (!teamNumber) return
    supabase
      .from('team_members')
      .select('user_id', { count: 'exact', head: true })
      .eq('team_number', teamNumber)
      .neq('role', 'pending_mentor')
      .then(({ count }) => { if (count !== null) setRosterCount(count) })
  }, [teamNumber])

  const { width: winWidth, height: winHeight } = useSsrSafeWindowDimensions()
  // At iPad landscape height (768px), this panel's natural height was
  // pushing Upcoming Meetings off-screen entirely. Cap the panel itself and
  // switch the PRESENT chip list from scrollable to a hard 3-chip cap with
  // a "+N more" count -- taller viewports keep the existing scrollable list.
  const isShortViewport = winHeight <= 768
  // Same isRealDesktop split as HomeScreen — a hardcoded <=1024 upper bound
  // here missed a 1180x820 landscape iPad (11th gen/A16) entirely, since
  // 1180 > 1024 but the device is nowhere near desktop-tall. See
  // HomeScreen's isRealDesktop comment for why a height-only cutoff can't
  // work (a real 1366x768 laptop is shorter than this iPad's 820px).
  const isRealDesktop = winWidth >= 1280 || (winWidth >= 1024 && winHeight >= 900)
  // iPad WIDTH band (768px up to wherever isRealDesktop kicks in) —
  // compact title/button/padding below, plus a tighter 220px hard cap so
  // Upcoming Meetings always has room without scrolling.
  const isIpadWidth = winWidth >= 768 && !isRealDesktop
  // Mobile phone band (<768, mutually exclusive with isIpadWidth above):
  // every text size in this panel drops 2px, every padding value drops 4px
  // from its desktop baseline.
  const isMobilePhone = winWidth < 768
  // Wide screens (1920+): the strip's type and spacing step up with the page;
  // it never stretches to fill height (owner, 2026-11-19).
  const isWide = winWidth >= 1920

  // Adults have no personal hours; while the role is unknown, show no clock-in.
  const isMentor = layoutAdult !== false
  const state: 'open' | 'next' | 'none' =
    openMeeting ? 'open' : nextMeeting ? 'next' : 'none'
  const activeMeeting = state === 'open' ? openMeeting : nextMeeting
  const myOpenSessionHere = !!openMeeting && openSession?.meeting_id === openMeeting.id

  // Elapsed and STARTED count from when the meeting actually opened (a meeting
  // started early opened at started_at, not its scheduled time).
  const elapsedMs = now && openMeeting ? now.getTime() - new Date(meetingOpenedAt(openMeeting)).getTime() : 0
  const countdownMs = now && nextMeeting ? new Date(nextMeeting.starts_at).getTime() - now.getTime() : 0
  const isStale = elapsedMs > 12 * 3_600_000
  const clockedIn = livePeople.length
  const rosterStr = rosterCount !== null ? `OF ${rosterCount} ROSTER` : 'OF … ROSTER'

  const pillPadH = isMobilePhone ? 4 : 8
  const pillPadV = isMobilePhone ? 0 : 4
  const pill = state === 'open' ? (
    <View style={{
      flexDirection: 'row', alignItems: 'center', gap: 8,
      borderWidth: 1, borderRadius: theme.radius.tag, borderColor: cv('var(--live-40)', LIVE_40) as any,
      backgroundColor: cv('var(--live-10)', LIVE_10) as any,
      paddingHorizontal: pillPadH, paddingVertical: pillPadV,
    }}>
      {IS_WEB
        ? React.createElement('span', { style: { display: 'inline-block', width: 8, height: 8, borderRadius: theme.radius.full, backgroundColor: cv('var(--live)', LIVE), flexShrink: 0 } })
        : <View style={{ width: 8, height: 8, borderRadius: theme.radius.full, backgroundColor: cv('var(--live)', LIVE) }} />
      }
      <Text style={{ ...TAG_TEXT, fontWeight: '600', color: cv('var(--live)', LIVE) as any }}>OPEN</Text>
    </View>
  ) : (
    /* State 'next' is visible; State 'none'/loading is opacity:0 placeholder — holds header height constant */
    <View style={{
      flexDirection: 'row', alignItems: 'center', gap: 8,
      borderWidth: 1, borderRadius: theme.radius.tag, borderColor: cv('var(--border)', BORDER) as any,
      paddingHorizontal: pillPadH, paddingVertical: pillPadV,
      opacity: state === 'next' ? 1 : 0,
    }}>
      <View style={{ width: 8, height: 8, borderRadius: theme.radius.full, backgroundColor: cv('var(--muted)', MUTED) as any }} />
      <Text style={{ ...TAG_TEXT, color: cv('var(--muted)', MUTED) as any }}>SCHEDULED</Text>
    </View>
  )

  const meetingHref = activeMeeting ? () => router.push(`/(app)/meeting/${activeMeeting.id}` as any) : undefined

  // iPad width band: smaller title, a fixed-height compact Clock In/Out
  // button, and tighter outer vertical padding so the whole hero panel
  // takes less height, leaving room for Upcoming Meetings below. Mobile
  // phone band: -2px text / -4px padding from the desktop baseline.
  const meetingTitleSize = compact ? 24 : isIpadWidth ? 28 : isMobilePhone ? 25 : 27
  const meetingTitleLineHeight = compact ? 30 : isIpadWidth ? 46 : isMobilePhone ? 34 : 36
  const controlBtnBoxStyle = isIpadWidth
    ? { height: 32, paddingLeft: 10, paddingRight: 10 }
    : isMobilePhone
      ? { paddingLeft: 8, paddingRight: 8, paddingTop: 4, paddingBottom: 4 }
      : { paddingLeft: 12, paddingRight: 12, paddingTop: 8, paddingBottom: 8 }
  const outerPadH = isMobilePhone ? 16 : 20
  const outerPadV = compact ? 16 : isIpadWidth ? 8 : isMobilePhone ? 16 : 20
  // The readout measures itself (owner's shots, 2026-11-13): beside the date
  // block a narrow readout (the 1440 dashboard column, a phone) drops the
  // cell icons, tightens tracking and gives the time cell more room, so
  // "6:00 PM", "STARTS IN 5D 19H" and "ELAPSED 01:23:45" stay on one line.
  const [readoutW, setReadoutW] = useState(0)
  const tight = readoutW > 0 && readoutW < 520
  const readoutPadH = isMobilePhone ? 12 : isWide ? 20 : 16
  const readoutPadV = compact ? (isWide ? 14 : 10) : isMobilePhone ? 10 : isWide ? 16 : 14
  const readoutValueSize = (compact ? 22 : isMobilePhone ? (tight ? 21 : 25) : tight ? 24 : 27) + (isWide ? 4 : 0)
  const readoutLabelSize = 11
  const readoutTrack = 0.5

  return (
    <Panel onClick={meetingHref} style={fill ? { flex: 1 } : undefined}>
      <CornerTicks />
      <PanelHeader label={state === 'open' ? 'Live Meeting' : 'Next Meeting'} right={pill} />

      {/* Single unified structure across all three states — same DOM, same natural height */}
      <View style={{ paddingHorizontal: outerPadH, paddingTop: outerPadV, paddingBottom: outerPadV, ...(fill ? { flex: 1 } : null) }}>
        {/* Title + Clock In row */}
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16 }}>
          {/* Group 5 (CLS): the same reserved height in every state, so nothing
              below moves when the meeting state arrives. */}
          <View style={{ flex: 1, minWidth: 0, minHeight: compact ? 30 : isIpadWidth ? 48 : isMobilePhone ? 72 : 76 }}>
            <Text
              {...settle(0)}
              style={{ fontFamily: SANS, fontSize: meetingTitleSize, lineHeight: meetingTitleLineHeight, fontWeight: '600', letterSpacing: -0.6, color: state === 'none' ? cv('var(--muted-50)', MUTED_50) as any : cv('var(--fg)', FG) as any }}
              numberOfLines={compact ? 1 : 2}
            >
              {activeMeeting ? activeMeeting.title : 'No meetings scheduled.'}
            </Text>
          </View>
          {!isMentor && (
            state === 'open' ? (
              // The meeting can be painted from memory (lib/pageState.ts); the
              // sign-in state is always live, so the button waits for it.
              <View style={signinKnown ? undefined : { opacity: 0 }} pointerEvents={signinKnown ? 'auto' : 'none'}>
              {myOpenSessionHere ? (
                <ControlBtn
                  style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, ...controlBtnBoxStyle, opacity: clockOutLoading ? 0.6 : 1 }}
                  onClick={() => { if (!clockOutLoading) onClockOut() }}
                >
                  <Text style={{ ...BUTTON_TEXT, color: cv('var(--fg)', FG) as any }}>
                    {clockOutLoading ? 'CLOCKING OUT…' : 'CLOCK OUT'}
                  </Text>
                </ControlBtn>
              ) : (
                <ControlBtn
                  style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, ...controlBtnBoxStyle }}
                  onClick={() => router.push('/(app)/clock-in' as any)}
                >
                  <Text style={{ ...BUTTON_TEXT, color: cv('var(--fg)', FG) as any }}>CLOCK IN</Text>
                  <ArrowUpRightIcon size={14} color={LIVE} />
                </ControlBtn>
              )}
              </View>
            ) : state === 'next' ? (
              <View style={{ opacity: 0.35 }}>
                <ControlBtn style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, ...controlBtnBoxStyle }}>
                  <Text style={{ ...BUTTON_TEXT, color: cv('var(--fg)', FG) as any }}>CLOCK IN</Text>
                  <ArrowUpRightIcon size={14} color={MUTED} />
                </ControlBtn>
              </View>
            ) : (
              /* State C / loading: invisible placeholder locks title width → consistent wrapping */
              <View style={{ opacity: 0 }} pointerEvents="none">
                <ControlBtn style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, ...controlBtnBoxStyle }}>
                  <Text style={{ ...BUTTON_TEXT, color: cv('var(--fg)', FG) as any }}>CLOCK IN</Text>
                  <ArrowUpRightIcon size={14} color={MUTED} />
                </ControlBtn>
              </View>
            )
          )}
        </View>

        {/* Readout strip (date / STARTED / CLOCKED IN): sized by its content and
            padding, never stretched; spare height goes to PRESENT below. */}
        <View onLayout={(e) => setReadoutW(Math.round(e.nativeEvent.layout.width))} style={{
          marginTop: compact ? 14 : isMobilePhone ? 16 : 20,
          marginBottom: isIpadWidth ? 8 : 0,
          flexDirection: 'row', gap: 1, backgroundColor: cv('var(--border)', BORDER) as any, overflow: 'hidden',
          // One rounded box; its cells stay square inside it (corner scale, 2026-11-15),
          // outlined so its corners are crisp against the panel (owner, 2026-11-16).
          borderRadius: theme.radius.control,
          borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any,
        }}>
          {/* Date cell (owner, 2026-11-13): Schedule's date block, scaled up. */}
          <View style={{ backgroundColor: cv('var(--panel-sunk)', theme.colors.panelSunk) as any, paddingHorizontal: tight ? 10 : readoutPadH, paddingVertical: readoutPadV, justifyContent: 'center' }}>
            <MeetingDateBlock iso={activeMeeting ? activeMeeting.starts_at : null} small={isMobilePhone} large={isWide} />
          </View>
          {/* Time cell */}
          <View style={{ flex: tight ? 1.3 : 1, backgroundColor: cv('var(--panel-sunk)', theme.colors.panelSunk) as any, paddingHorizontal: readoutPadH, paddingVertical: readoutPadV, justifyContent: 'center' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              {!tight && <ClockIcon size={14} color={MUTED} />}
              <Text style={{ fontFamily: MONO_LABEL, fontSize: readoutLabelSize, fontWeight: '500', letterSpacing: readoutTrack, color: cv('var(--muted)', MUTED) as any }}>
                {state === 'open' ? 'STARTED' : state === 'next' ? 'OPENS' : 'NEXT MEETING'}
              </Text>
            </View>
            <Text {...settle(1)} style={{ fontFamily: MONO_DATA, fontSize: readoutValueSize, fontWeight: '600', letterSpacing: -0.5, marginTop: 6, color: state === 'open' ? cv('var(--fg)', FG) as any : cv('var(--muted)', MUTED) as any }}>
              {/* The date block beside it carries the day, so the time stands alone. */}
              {state === 'open' ? fmtStarted(meetingOpenedAt(activeMeeting!)) : state === 'next' ? fmtStarted(activeMeeting!.starts_at) : '—'}
            </Text>
            <Text style={{ fontFamily: MONO_LABEL, fontSize: readoutLabelSize, fontWeight: '500', letterSpacing: readoutTrack, marginTop: 2, color: (state === 'open' && !isStale) ? cv('var(--live)', LIVE) as any : cv('var(--muted-50)', MUTED_50) as any }}>
              {state === 'open'
                ? (isStale ? `STALE ${fmtElapsed(elapsedMs)}` : `ELAPSED ${fmtElapsed(elapsedMs)}`)
                : state === 'next' ? `STARTS IN ${fmtCountdown(countdownMs)}`
                : 'NOT SCHEDULED'}
            </Text>
          </View>

          {/* Clocked-in cell */}
          <View style={{ flex: 1, backgroundColor: cv('var(--panel-sunk)', theme.colors.panelSunk) as any, paddingHorizontal: readoutPadH, paddingVertical: readoutPadV, justifyContent: 'center' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              {!tight && <UsersIcon size={14} color={MUTED} />}
              <Text style={{ fontFamily: MONO_LABEL, fontSize: readoutLabelSize, fontWeight: '500', letterSpacing: readoutTrack, color: cv('var(--muted)', MUTED) as any }}>CLOCKED IN</Text>
            </View>
            <Text {...settle(2)} style={{ fontFamily: MONO_DATA, fontSize: readoutValueSize, fontWeight: '600', letterSpacing: -0.5, marginTop: 6, color: (state === 'open' && clockedIn > 0) ? cv('var(--live)', LIVE) as any : cv('var(--muted)', MUTED) as any }}>
              {state === 'open' ? clockedIn : 0}
            </Text>
            <Text style={{ fontFamily: MONO_LABEL, fontSize: readoutLabelSize, fontWeight: '500', letterSpacing: readoutTrack, color: cv('var(--muted-50)', MUTED_50) as any, marginTop: 2 }}>
              {rosterStr}
            </Text>
          </View>
        </View>

        {/* PRESENT (owner, 2026-11-19): the panel's spare height. During a meeting,
            who is clocked in; before it, who said they're going; "+N" past what fits. */}
        <View style={{ marginTop: compact || isMobilePhone ? 12 : 16, ...(fill ? { flex: 1, minHeight: 0 } : null) }}>
          {(state === 'open' ? livePeople : state === 'next' ? goingPeople : []).length === 0 ? (
            // Nobody to list (owner, 2026-12-02): one balanced block in the middle.
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 16 }}>
              <Text style={{ ...CAPS_LABEL, color: cv('var(--muted)', MUTED) as any }}>{state === 'next' ? 'GOING' : 'PRESENT'}</Text>
              <Text style={{ ...VALUE_TEXT, fontSize: 20, fontWeight: '600', color: cv('var(--muted)', MUTED) as any }}>
                {state === 'open' ? `${clockedIn} / ${rosterCount ?? '…'}` : state === 'next' ? `${goingPeople.length} / ${rosterCount ?? '…'}` : `0 / ${rosterCount ?? '…'}`}
              </Text>
              <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 20, color: cv('var(--muted)', MUTED) as any, textAlign: 'center' }}>
                {state === 'none' ? 'No meeting in progress.' : state === 'next' ? "No one has said they're going yet." : 'No one clocked in yet.'}
              </Text>
            </View>
          ) : (<>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 }}>
            <Text style={{ fontFamily: MONO_LABEL, fontSize: readoutLabelSize, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>
              {state === 'next' ? 'GOING' : 'PRESENT'}
            </Text>
            <Text style={{ ...VALUE_TEXT, fontSize: readoutLabelSize + 1, fontWeight: '500', color: cv('var(--muted)', MUTED) as any }}>
              {state === 'open' ? `${clockedIn} / ${rosterCount ?? '…'}` : state === 'next' ? `${goingPeople.length} / ${rosterCount ?? '…'}` : `0 / ${rosterCount ?? '…'}`}
            </Text>
          </View>
          {(state === 'open' ? livePeople : state === 'next' ? goingPeople : []).length > 0 ? (
            <PeopleGrid
              people={state === 'open' ? livePeople : goingPeople}
              fill={fill}
              small={isMobilePhone}
              wide={isWide}
            />
          ) : (
            // C4/C13: a sentence, in the body font, without the decorative dash.
            <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 20, color: cv('var(--muted)', MUTED) as any }}>
              {state === 'none' ? 'No meeting in progress.' : state === 'next' ? "No one has said they're going yet." : 'No one clocked in yet.'}
            </Text>
          )}
          </>)}
        </View>
        {state === 'open' && canExtend && !!openMeeting && (
          <View style={{ marginTop: compact || isMobilePhone ? 12 : 16 }}>
            <ExtendMeeting meeting={openMeeting} onExtended={() => onExtended?.()} />
          </View>
        )}
      </View>
    </Panel>
  )
}

// ── HoursLeaderboard ──────────────────────────────────────────────────────────
// Replaces the old three-cell stats strip (TEAM HOURS / MEETINGS / AVG
// ATTENDANCE-or-PERSONAL HOURS). The viewer's own total survives as a footnote
// under the podium rather than as one of three headline numbers.
//
// Data comes from useTeamSignins — the same hook backing the full Hours-screen
// leaderboard — rather than a second query written here, so the two surfaces
// can never disagree about a total. Hours are never stored: that hook computes
// each member's season total as closed signins + approved hour_adjustments.
// Its member query is already `role in ('member','lead')`, so mentors are
// excluded from the ranking for free (they don't clock in), and its
// `season = currentYear` filter is what makes this reset on season rollover.
const PODIUM_SIZE = 3

// How many rows a Home panel had last time on this device (Group 5, CLS): read
// synchronously at first render so a skeleton is as tall as the panel will be,
// keyed by team like the app's other skeleton counts.
function readShapeCount(kind: string, fallback: number, max: number): number {
  try {
    const team = kv.get('auton:currentTeamNumber')
    const v = team ? kv.get(`auton:${kind}:${team}`) : null
    const n = v === null ? NaN : Number(v)
    return Number.isInteger(n) && n >= 0 && n <= max ? n : fallback
  } catch { return fallback }
}
function writeShapeCount(kind: string, team: number, n: number) {
  try { kv.set(`auton:${kind}:${team}`, String(n)) } catch { /* private mode */ }
}
// The remembered size, without breaking hydration: the first render always
// uses the default, as the static HTML does (expo-router may hydrate this
// screen in a later pass, so no "already hydrated" shortcut is safe), and the
// remembered size applies right after mount, before any data arrives.
function useShapeCount(kind: string, fallback: number, max: number): number {
  const [n, setN] = useState<number>(fallback)
  useEffect(() => { setN(readShapeCount(kind, fallback, max)) }, [kind, fallback, max])
  return n
}

function HoursLeaderboard({ teamNumber, layoutAdult, myHoursTotal, myHoursLoading, myUserId, fill = false, reserveHeight = true }: {
  reserveHeight?: boolean
  /** Stretch to the row's shared height (desktop dashboard); extra space at the bottom. */
  fill?: boolean
  myUserId: string | null
  teamNumber: number | null
  layoutAdult: boolean | null
  myHoursTotal: number
  myHoursLoading: boolean
}) {
  const { rows, loading: rowsLoading } = useTeamSignins(teamNumber)
  // Group 5 (CLS): until the team is known the hook has nothing to load and
  // says "not loading"; that read as "no hours" and flashed the empty state.
  const loading = rowsLoading || !teamNumber
  const enter = useFirstReveal(loading)
  // "Your hours" only for a known student (never a guess).
  const isMentor = layoutAdult !== false
  // The hook returns every member including zero-hour ones. A 0 h member
  // sitting in 3rd place reads as a placeholder rather than a standing, so
  // only members who actually have hours make the podium — which is also
  // exactly the "show only those who do" rule for a team with fewer than 3.
  const top = rows.filter(r => r.seasonTotal > 0).slice(0, PODIUM_SIZE)
  const isEmpty = !loading && top.length === 0
  // The skeleton has as many rows as the podium had last time on this device
  // (0-3), so the panel keeps its height when the real rows land. With none
  // remembered, three; with 0 remembered, the empty note itself.
  // Group 5 (CLS): the podium area is always three rows tall (skeleton,
  // fewer than three, or empty), so the panels below never move when the
  // hours land. Missing rows are invisible spacers; the empty note sits over them.
  // Desktop Home (Option B) puts nothing below this panel, so it sizes to its
  // rows there (reserveHeight false); the phone keeps the steady height.
  // Owner, 2026-11-12: any reserved or extra height goes at the bottom of the
  // panel, never between rows, so the spacers come after the "You" row.
  const spacers = loading || !reserveHeight || isEmpty ? 0 : PODIUM_SIZE - top.length
  // Your rank among members with hours (students only; adults have no hours).
  const ranked = rows.filter(r => r.seasonTotal > 0)
  const myIdx = myUserId ? ranked.findIndex(r => r.user_id === myUserId) : -1

  return (
    <Panel style={fill ? { flex: 1 } : { flexShrink: 0 }}>
      <PanelHeader
        label="Hours Leaderboard"
        right={
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>
            THIS SEASON
          </Text>
        }
      />

      {isEmpty && (
        // One line (owner, 2026-12-02), not placeholder rows.
        <View style={{ paddingHorizontal: 16, paddingVertical: 24, alignItems: 'center' }}>
          <Text style={{ fontFamily: SANS, fontSize: 14, lineHeight: 20, textAlign: 'center', color: cv('var(--muted)', MUTED) as any }}>
            No hours logged yet this season.
          </Text>
        </View>
      )}

      {/* Placeholder rows hold the panel's height steady through the fetch.
          Chrome (rank numeral, avatar ring) is real; only the name/total are dashed. */}
      {loading && Array.from({ length: PODIUM_SIZE }, (_, i) => i + 1).map(rank => (
        <LeaderboardRow key={`skeleton-${rank}`} rank={rank} last={rank === PODIUM_SIZE && isMentor} />
      ))}

      {!loading && top.map((row, i) => (
        <Reveal key={row.user_id} enter={enter} i={i}>
          <LeaderboardRow
            rank={i + 1}
            userId={row.user_id}
            name={row.display_name}
            total={row.seasonTotal}
            last={i === top.length - 1 && isMentor}
          />
        </Reveal>
      ))}

      {/* "You": your own hours and rank, directly under the podium. Adults have
          no hours, so they see the top 3 only. */}
      {!isMentor && (
        <View style={{
          flexDirection: 'row', alignItems: 'center', gap: 12,
          paddingHorizontal: 16, paddingVertical: 11,
          backgroundColor: cv('var(--panel-raised)', PANEL_HI) as any,
          borderTopWidth: isEmpty ? 1 : 0, borderTopColor: cv('var(--border)', BORDER) as any,
        }}>
          <Text style={{ fontFamily: MONO_DATA, fontSize: 16, fontWeight: '600', letterSpacing: -0.5, width: 20, textAlign: 'right', color: cv('var(--muted)', MUTED) as any }}>
            {loading || myIdx < 0 ? ' ' : myIdx + 1}
          </Text>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ fontFamily: SANS, fontSize: 15, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>You</Text>
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, marginTop: 2, color: cv('var(--muted)', MUTED) as any }}>
              {loading ? ' ' : myIdx >= 0 ? `RANK ${myIdx + 1} OF ${ranked.length}` : 'NO HOURS YET'}
            </Text>
          </View>
          <Text style={{ fontFamily: MONO_DATA, fontSize: 15, fontWeight: '600', flexShrink: 0, color: cv('var(--fg)', FG) as any }}>
            {myHoursLoading ? '—' : formatHours(myHoursTotal)}
          </Text>
        </View>
      )}

      {Array.from({ length: spacers }, (_, i) => top.length + i + 1).map(rank => (
        <View key={`spacer-${rank}`} style={{ opacity: 0 }} pointerEvents="none" aria-hidden>
          <LeaderboardRow rank={rank} last />
        </View>
      ))}
    </Panel>
  )
}

// One podium row. First place is one step up on every axis — larger avatar,
// larger numerals, brighter rank — without changing the row's structure, so
// the three still read as one ranked list rather than a hero plus two others.
function LeaderboardRow({ rank, userId, name, total, last }: {
  rank: number
  userId?: string
  name?: string
  total?: number
  last?: boolean
}) {
  const first = rank === 1
  const avatarSize = first ? 36 : 28
  const loading = !userId
  // Loading: grey bars where the name and hours go (no rings, no dashes).
  if (loading) {
    return (
      <View style={{
        flexDirection: 'row', alignItems: 'center', gap: 12,
        paddingHorizontal: 16, paddingVertical: first ? 14 : 11, minHeight: first ? 64 : 50,
        borderBottomWidth: last ? 0 : 1, borderBottomColor: cv('var(--border)', BORDER) as any,
      }}>
        <SkeletonBar height={14} width={first ? '46%' : '38%'} />
        <View style={{ flex: 1 }} />
        <SkeletonBar height={12} width={48} />
      </View>
    )
  }

  return (
    <View style={{
      flexDirection: 'row', alignItems: 'center', gap: 12,
      paddingHorizontal: 16, paddingVertical: first ? 14 : 11,
      borderBottomWidth: last ? 0 : 1,
      borderBottomColor: cv('var(--border)', BORDER) as any,
    }}>
      <Text style={{
        fontFamily: MONO_DATA, fontSize: first ? 20 : 16, fontWeight: '600',
        letterSpacing: -0.5, width: 20, textAlign: 'right',
        color: (first ? cv('var(--fg)', FG) : cv('var(--muted-50)', MUTED_50)) as any,
      }}>
        {rank}
      </Text>

      {loading ? (
        <View style={{
          width: avatarSize, height: avatarSize, borderRadius: avatarSize / 2,
          borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any, flexShrink: 0,
        }} />
      ) : (
        <Avatar userId={userId!} displayName={name ?? ''} size={avatarSize} />
      )}

      <Text
        numberOfLines={1}
        style={{
          flex: 1, minWidth: 0,
          fontFamily: SANS, fontSize: first ? 16 : 14, fontWeight: first ? '600' : '500',
          color: (loading ? cv('var(--text-low)', theme.colors.textLow) : cv('var(--fg)', FG)) as any,
        }}
      >
        {loading ? '—' : name}
      </Text>

      <Text style={{
        fontFamily: MONO_DATA, fontSize: first ? 15 : 13, fontWeight: '600',
        flexShrink: 0,
        color: (loading
          ? cv('var(--text-low)', theme.colors.textLow)
          : first ? cv('var(--fg)', FG) : cv('var(--muted)', MUTED)) as any,
      }}>
        {loading ? '—' : formatHours(total ?? 0)}
      </Text>
    </View>
  )
}

// ── UpcomingMeetings ──────────────────────────────────────────────────────────
function UpcomingMeetings({ futureMeetings, openMeeting, loading, fill, desktop, teamNumber }: {
  teamNumber: number | null
  futureMeetings: Meeting[]
  openMeeting: Meeting | null
  loading: boolean
  /** Stretch to the row's shared height (desktop dashboard); extra space at the bottom. */
  fill: boolean
  /** Desktop dashboard: up to 4 compact rows. Phone and narrow tablet: 3. */
  desktop: boolean
}) {
  const [hoveredRow, setHoveredRow] = useState<number | null>(null)
  const { width } = useSsrSafeWindowDimensions()
  const count = desktop ? 4 : 3
  // Phone-layout tablets only: from 1024 Home uses the desktop layout.
  const isIpadWidth = width >= 768 && width < 1024
  const meetingRowTitleSize = isIpadWidth ? 35 : 15
  const rowPadV = desktop ? 10 : 14
  const dateBox = desktop ? 40 : 48

  // State A (live meeting open): next N future. State B (no live): skip hero's [0], show next N.
  const items = openMeeting !== null ? futureMeetings.slice(0, count) : futureMeetings.slice(1, count + 1)

  // Last visit's row count on this device, so the skeleton is as tall as the list.
  const upcomingCount = useShapeCount('umc', 2, 10)
  useEffect(() => { if (!loading && teamNumber) writeShapeCount('umc', teamNumber, items.length) }, [loading, teamNumber, items.length])

  return (
    <Panel style={fill ? { flex: 1 } : { flexShrink: 0 }}>
      <PanelHeader
        label="Upcoming Meetings"
        right={
          items.length > 0 ? (
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>
              NEXT {items.length}
            </Text>
          ) : null
        }
      />

      {((!loading && items.length === 0) || (loading && upcomingCount === 0)) && (
        <View style={{ paddingVertical: 16, paddingHorizontal: 16 }}>
          <EmptyNote label="NO UPCOMING MEETINGS" text="Meetings show up here as soon as they're scheduled." />
        </View>
      )}

      {/* Group 5 (CLS): rows shaped like the real ones while loading. */}
      {loading && Array.from({ length: upcomingCount }, (_, i) => (
        <View key={`sk-${i}`} style={{
          flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 16, paddingVertical: 14,
          borderBottomWidth: i < upcomingCount - 1 ? 1 : 0, borderBottomColor: cv('var(--border)', BORDER) as any,
        }}>
          <View style={{ width: 48, height: 48, borderWidth: 1, borderRadius: theme.radius.control, borderColor: cv('var(--border)', BORDER) as any, backgroundColor: cv('var(--panel-inset)', PANEL_INSET) as any }} />
          <View style={{ flex: 1, minWidth: 0, gap: 8 }}>
            <SkeletonBar height={10} width="28%" />
            <SkeletonBar height={14} width={i % 2 ? '44%' : '58%'} />
          </View>
        </View>
      ))}

      {items.map((m, i) => {
        const hovered = hoveredRow === i
        return (
          <HoverRow
            key={m.id}
            rowClass="meet-row"
            style={{
              flexDirection: 'row', alignItems: 'center', gap: 16,
              paddingLeft: 16, paddingRight: 16, paddingTop: rowPadV, paddingBottom: rowPadV,
              borderBottomWidth: 1,
              borderBottomColor: cv('var(--border)', BORDER) as string,
            } as any}
            onMouseEnter={() => setHoveredRow(i)}
            onMouseLeave={() => setHoveredRow(null)}
            onClick={() => router.push(`/(app)/meeting/${m.id}` as any)}
          >
            {/* Date block: day-of-week abbreviation over day number */}
            <View style={{
              width: dateBox, height: dateBox, flexShrink: 0,
              alignItems: 'center', justifyContent: 'center',
              borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any, borderRadius: theme.radius.control,
              backgroundColor: cv('var(--panel-inset)', PANEL_INSET) as any,
            }}>
              <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>
                {mtgDayAbbr(m.starts_at)}
              </Text>
              <Text style={{ ...VALUE_TEXT, fontSize: 13, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>
                {mtgDayNum(m.starts_at)}
              </Text>
            </View>

            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--muted-50)', MUTED_50) as any }}>
                {mtgDateLabel(m.starts_at)}
              </Text>
              <Text style={{ fontFamily: SANS, fontSize: meetingRowTitleSize, color: cv('var(--fg)', FG) as any, marginTop: 2 }} numberOfLines={1}>
                {m.title}
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 2 }}>
                <ClockIcon size={12} color={MUTED} />
                <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>
                  {mtgTimeRange(m.starts_at, m.ends_at)}
                </Text>
              </View>
            </View>

            <ArrowUpRightIcon size={16} color={hovered ? LIVE : MUTED_40} />
          </HoverRow>
        )
      })}
      <View style={{ marginTop: 'auto', paddingHorizontal: 16, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>
          {!loading && futureMeetings.length > items.length + (openMeeting ? 0 : 1) ? `${futureMeetings.length - (openMeeting ? 0 : 1)} SCHEDULED` : ''}
        </Text>
        <Pressable
          onPress={() => router.push('/schedule' as any)}
          style={({ pressed }) => ({ ...buttonStyles.ghost.container, opacity: pressed ? 0.7 : 1 })}
        >
          <Text style={buttonStyles.ghost.text as any}>VIEW ALL</Text>
        </Pressable>
      </View>
    </Panel>
  )
}

// ── Event date / location helpers ─────────────────────────────────────────────
function fmtEventDates(startDate: string, endDate: string): string {
  const noon = (d: string) => new Date(d + 'T12:00:00')
  const startStr = noon(startDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }).toUpperCase()
  const endStr   = noon(endDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).toUpperCase()
  return `${startStr} — ${endStr}`
}

function fmtEventLocation(city: string | null, state: string | null): string {
  return [city, state].filter(Boolean).join(', ').toUpperCase()
}

// ── CompetitionPanel ──────────────────────────────────────────────────────────
const RECENT_EVENT_DAYS = 30

/** The season's last event if it ended within RECENT_EVENT_DAYS, else null. */
function recentPrevious(ev: ReturnType<typeof useActiveEvent>) {
  if (!ev.previous) return null
  const ended = new Date(ev.previous.end_date + 'T23:59:59').getTime()
  return Date.now() - ended <= RECENT_EVENT_DAYS * 86_400_000 ? ev.previous : null
}

/** Home shows the event row for a live, upcoming or recent event, or when the
 *  event list could not be loaded (which it says). Hidden while loading. */
function eventRowVisible(ev: ReturnType<typeof useActiveEvent>): boolean {
  if (ev.loading) return false
  return ev.unavailable || ev.state === 'live' || ev.state === 'next' || !!recentPrevious(ev)
}

function CompetitionPanel({ ev, wide = false }: { ev: ReturnType<typeof useActiveEvent>; wide?: boolean }) {
  const { state, event, ranking, daysUntil, loading, unavailable } = ev
  const isLive = state === 'live'
  // Owner, 2026-11-12: the live or next event, else an event that ended in the
  // last RECENT_EVENT_DAYS; with none of those Home hides this panel
  // (eventRowVisible). "No events scheduled" stays only as a fallback.
  const previous = recentPrevious(ev)
  const shown = event ?? previous
  const kind: 'live' | 'next' | 'previous' | 'none' =
    isLive ? 'live' : state === 'next' ? 'next' : previous ? 'previous' : 'none'
  const label = kind === 'live' ? 'Active Event' : kind === 'next' ? 'Next Event' : kind === 'previous' ? 'Last Event' : 'Events'

  const hubBtn = (
    <ControlBtn style={{
      flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
      gap: 8, paddingTop: 12, paddingBottom: 12, paddingLeft: 12, paddingRight: 12, ...(wide ? null : { marginTop: 20 }),
    }} onClick={() => router.push('/(app)/competition' as any)}>
      <Text style={{ fontFamily: MONO_LABEL, fontSize: 14, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--fg)', FG) as any }}>
        OPEN HUB
      </Text>
      <ArrowUpRightIcon size={14} color={LIVE} />
    </ControlBtn>
  )

  // The list could not be fetched: say so rather than "No events".
  if (!loading && unavailable) {
    return (
      <Panel>
        <PanelHeader label={label} rule />
        <View style={{ paddingHorizontal: 16, paddingVertical: 14, flexDirection: wide ? 'row' : 'column', alignItems: wide ? 'center' : 'stretch', gap: 12 }}>
          <Text style={{ flex: wide ? 1 : undefined, fontFamily: SANS, fontSize: 13, lineHeight: 20, color: cv('var(--muted)', MUTED) as any }}>
            {EVENTS_UNAVAILABLE_MESSAGE}
          </Text>
        </View>
      </Panel>
    )
  }

  if (!loading && kind === 'none') {
    return (
      <Panel>
        <PanelHeader label={label} rule />
        <View style={{ paddingHorizontal: 16, paddingVertical: wide ? 14 : 16, flexDirection: wide ? 'row' : 'column', alignItems: wide ? 'center' : 'stretch', gap: 12 }}>
          <View style={{ flex: wide ? 1 : undefined }}>
            <EmptyNote label="NO EVENTS SCHEDULED" text="Your team's events for this season show up here once they're registered with FIRST." />
          </View>
          {wide && hubBtn}
        </View>
      </Panel>
    )
  }

  const eventName  = (shown?.short_name ?? shown?.name) || ''
  const dateStr    = shown ? fmtEventDates(shown.start_date, shown.end_date) : '—'
  const locationStr = shown ? fmtEventLocation(shown.city, shown.state_prov) : '—'
  const caption = kind === 'next'
    ? `STARTS IN ${daysUntil} ${daysUntil === 1 ? 'DAY' : 'DAYS'}`
    : kind === 'previous' ? 'SEASON EVENT · FINISHED' : null

  // Mini-grid: real values when live + ranked; muted '—' before the event.
  const seed      = isLive && ranking.rank          != null ? String(ranking.rank)          : '—'
  const seedSub   = isLive && ranking.numTeams       != null ? `OF ${ranking.numTeams}`       : 'TBD'
  const matchVal  = isLive && ranking.matchesPlayed  != null ? String(ranking.matchesPlayed)  : '—'
  const rpVal     = isLive && ranking.rankingPoints  != null ? String(ranking.rankingPoints)  : '—'
  const showStats = kind === 'live' || kind === 'next' || loading

  const info = (
    <View style={{ flex: wide ? 1 : undefined, minWidth: 0 }}>
      <Text numberOfLines={wide ? 1 : undefined} style={{ fontFamily: SANS, fontSize: 23, fontWeight: '600', letterSpacing: -0.5, color: cv('var(--fg)', FG) as any }}>
        {loading ? '—' : eventName}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: wide ? 8 : 12 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <CalendarIcon size={14} color={MUTED} />
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 14, color: cv('var(--muted)', MUTED) as any }}>
            {loading ? '—' : dateStr}
          </Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <MapPinIcon size={14} color={MUTED} />
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 14, color: cv('var(--muted)', MUTED) as any }}>
            {loading ? '—' : locationStr}
          </Text>
        </View>
        {wide && !loading && !!caption && (
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--muted-50)', MUTED_50) as any, alignSelf: 'center' }}>
            {caption}
          </Text>
        )}
      </View>
      {!wide && !loading && !!caption && (
        <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--muted-50)', MUTED_50) as any, marginTop: 8 }}>
          {caption}
        </Text>
      )}
    </View>
  )

  const stats = showStats ? (
    <View style={{
      flexDirection: 'row', gap: 1, overflow: 'hidden',
      borderWidth: 1, borderRadius: theme.radius.control, borderColor: cv('var(--border)', BORDER) as any,
      backgroundColor: cv('var(--border)', BORDER) as any,
      ...(wide ? { width: 420, flexShrink: 0 } : { marginTop: 16 }),
    }}>
      <MiniStat label="SEED"     value={seed}     sub={seedSub} muted={!isLive} />
      <MiniStat label="MATCHES"  value={matchVal}  sub="QUALS"  muted={!isLive} />
      <MiniStat label="RANK PTS" value={rpVal}     sub="RP"     muted={!isLive} />
    </View>
  ) : null

  return (
    <Panel>
      <PanelHeader label={label} rule />
      {wide ? (
        <View style={{ paddingHorizontal: 16, paddingVertical: 16, flexDirection: 'row', alignItems: 'center', gap: 24 }}>
          {info}
          {stats}
          {hubBtn}
        </View>
      ) : (
        <View style={{ padding: 20 }}>
          {info}
          {stats}
          {hubBtn}
        </View>
      )}
    </Panel>
  )
}

function MiniStat({ label, value, sub, muted = false }: { label: string; value: string; sub: string; muted?: boolean }) {
  return (
    <View style={{ flex: 1, backgroundColor: cv('var(--panel-inset)', PANEL_INSET) as any, paddingHorizontal: 12, paddingVertical: 12 }}>
      <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>{label}</Text>
      <Text style={{ fontFamily: MONO_DATA, fontSize: 21, fontWeight: '600', color: muted ? cv('var(--muted)', MUTED) as any : cv('var(--fg)', FG) as any, marginTop: 4 }}>{value}</Text>
      <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--muted-60)', MUTED_60) as any }}>{sub}</Text>
    </View>
  )
}

// ── NotificationsPanel ──────────────────────────────────────────────────────────
// Desktop dashboard (owner, 2026-11-12): the panel shares its row's height and
// shows as many rows as fit (at least NOTIF_MIN_ROWS), then VIEW ALL; it never
// scrolls inside itself. Rows have a fixed height there so the count is exact.
const NOTIF_ROW_H = 54
const NOTIF_TAG_W = NOTIFICATION_TAG_WIDTH
const NOTIF_FOOT_H = 58
const NOTIF_MIN_ROWS = 5
const NOTIF_EMPTY_H = 84

function NotificationsPanel({ fit = false }: { fit?: boolean } = {}) {
  const { currentTeamNumber } = useTeam()
  const { items: allItems, loading, unreadCount } = usePersonalNotifications(currentTeamNumber)
  const [fitRows, setFitRows] = useState(NOTIF_MIN_ROWS)
  // The phone keeps the 7-day list in a 420px scroll region, unchanged.
  const items = fit ? allItems.slice(0, fitRows) : allItems
  const isCompact = !fit
  const isEmpty = !loading && items.length === 0

  // ── Visibility-based read marking ────────────────────────────────────────
  // Replaces mark-on-tap (there was none in this panel before — read_at was
  // never referenced here at all). A notification is marked read once at
  // least half its row has actually scrolled into view. meeting_soon is a
  // live-computed reminder with no backing notifications row (see
  // usePersonalNotifications.ts) and must never be sent in the UPDATE below.
  const markedRef = useRef<Set<string>>(new Set())
  const markRead = useCallback((item: PersonalNotification) => {
    if (item.kind === 'meeting_soon' || item.readAt !== null) return
    if (markedRef.current.has(item.id)) return
    markedRef.current.add(item.id)
    // .then() is load-bearing, not cleanup — supabase-js query builders are
    // lazy thenables whose fetch only runs inside their own .then(); a bare
    // statement with no .then()/await never sends the request at all (see
    // notifications.tsx's identical fix for the full explanation).
    supabase.from('notifications').update({ read_at: new Date().toISOString() }).in('id', item.ids ?? [item.id]).is('read_at', null).then(() => {})
  }, [])

  // Web: one shared IntersectionObserver for the whole list (not one per
  // row), re-created whenever the item set changes so newly-loaded rows get
  // observed too. threshold: 0.5 = at least half the row visible.
  const rowRefs = useRef<Record<string, HTMLElement | null>>({})
  useEffect(() => {
    if (!IS_WEB) return
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.intersectionRatio < 0.5) continue
        const id = (entry.target as HTMLElement).dataset.notifId
        const item = id ? items.find(x => x.id === id) : undefined
        if (item) markRead(item)
      }
    }, { threshold: 0.5 })
    for (const el of Object.values(rowRefs.current)) {
      if (el) observer.observe(el)
    }
    return () => observer.disconnect()
  }, [items, markRead])

  // Native: FlatList viewability. Refs held stable across renders — FlatList
  // expects onViewableItemsChanged/viewabilityConfig identity not to change.
  const onViewableItemsChanged = useRef(
    ({ viewableItems }: { viewableItems: Array<{ item: PersonalNotification; isViewable: boolean }> }) => {
      for (const v of viewableItems) {
        if (v.isViewable) markRead(v.item)
      }
    }
  ).current
  // RN's actual ViewabilityConfig field is itemVisiblePercentThreshold (not
  // itemVisibilityPercentThreshold) — confirmed via tsc, which rejects the
  // latter as sharing no properties with ViewabilityConfig.
  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 50 }).current

  function renderNotifRow(item: PersonalNotification, isLast: boolean) {
    const label = NOTIFICATION_KIND_LABEL[item.kind] ?? item.kind
    const chipColor = chipColorFor(KIND_COLOR[item.kind] ?? 'live')
    const hasRoute = !!item.route

    return (
      <HoverRow
        key={item.id}
        rowClass="act-row"
        domRef={IS_WEB ? (el) => { rowRefs.current[item.id] = el } : undefined}
        dataAttrs={IS_WEB ? { 'data-notif-id': item.id } : undefined}
        style={{
          flexDirection: 'row', alignItems: 'flex-start', gap: 12,
          // paddingLeft/paddingRight, not paddingHorizontal: HoverRow's web
          // branch renders a raw DOM <div> (React.createElement), not a React
          // Native View — paddingHorizontal/paddingVertical are RN-only
          // shorthands with no real CSS equivalent, so they're silently
          // dropped on a bare div. paddingTop/paddingBottom are real CSS
          // properties and were already working, which is why only the
          // horizontal gap was missing.
          paddingLeft: 16, paddingRight: 16,
          paddingTop: 8, paddingBottom: 8,
          ...(fit ? { height: NOTIF_ROW_H, boxSizing: 'border-box', overflow: 'hidden' } : null),
          borderBottomWidth: isLast && !fit ? 0 : 1,
          borderBottomColor: cv('var(--border)', BORDER) as string,
          cursor: hasRoute ? 'pointer' : 'default',
        } as any}
        onClick={() => { if (item.route) router.push(item.route as any) }}
      >
        {/* Kind label chip — bordered/colored text, no icon and no
            emoji (supersedes the old blue-text + Icon treatment; see
            the notification-kind comment above KIND_COLOR). --danger for
            task_overdue and mentor_rejected, --warn for task_due_soon,
            --live for every other kind. */}
        <View style={{
          flexShrink: 0, marginTop: 1, width: NOTIF_TAG_W, alignItems: 'center',
          paddingVertical: 3,
          borderWidth: 1, borderRadius: theme.radius.tag, borderColor: chipColor as any,
        }}>
          <Text style={{ ...TAG_TEXT, fontWeight: '600', color: chipColor as any }}>
            {label}
          </Text>
        </View>

        {/* Content */}
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8, minWidth: 0 }}>
            <Text style={{ flexShrink: 1, fontFamily: SANS, fontSize: 15, color: cv('var(--fg)', FG) as any }} numberOfLines={fit ? 1 : 2}>
              {item.title}
            </Text>
            {(item.count ?? 1) > 1 && (
              <Text style={{ ...VALUE_TEXT, fontSize: 13, flexShrink: 0, color: cv('var(--muted)', MUTED) as any }}>×{item.count}</Text>
            )}
            {/* The time belongs to the title line (owner, 2026-12-02): same baseline. */}
            <Text style={{ ...CAPS_LABEL, marginLeft: 'auto', paddingLeft: 8, flexShrink: 0, color: cv('var(--muted-60)', MUTED_60) as any }}>
              {fmtRelTime(item.createdAt)}
            </Text>
          </View>
          {!!item.detail && (
            // C4: the detail line is a sentence ("Review them in Roster."), so body font.
            <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 18, color: cv('var(--muted)', MUTED) as any, marginTop: 2 }} numberOfLines={1}>
              {item.detail}
            </Text>
          )}
        </View>

      </HoverRow>
    )
  }

  return (
    <Panel style={fit ? { flex: 1 } : { flexShrink: 0 }}>
      <PanelHeader
        label="Notifications"
        right={
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>
            {fit ? (unreadCount > 0 ? `${unreadCount} UNREAD` : 'LATEST') : 'LAST 7 DAYS'}
          </Text>
        }
      />

      {fit ? (
        // Fills the row's height; the rows and VIEW ALL sit at the top and any
        // extra space stays below them.
        <View
          // At least 5 rows when there are 5 to show; fewer (or the empty note)
          // when there aren't, so a quiet panel stays short.
          style={{ flex: 1, flexBasis: 0, minHeight: (isEmpty ? NOTIF_EMPTY_H : Math.min(NOTIF_MIN_ROWS, Math.max(allItems.length, 1)) * NOTIF_ROW_H) + NOTIF_FOOT_H }}
          onLayout={(e) => {
            const n = Math.max(NOTIF_MIN_ROWS, Math.floor((e.nativeEvent.layout.height - NOTIF_FOOT_H) / NOTIF_ROW_H))
            setFitRows(prev => (prev === n ? prev : n))
          }}
        >
          {isEmpty && (
            <View style={{ paddingVertical: 16, paddingHorizontal: 16 }}>
              <EmptyNote label="NO NOTIFICATIONS" text="New meetings, announcements and project assignments show up here." />
            </View>
          )}
          {items.map((item, i) => renderNotifRow(item, i === items.length - 1))}
          {/* VIEW ALL always sits at the bottom right (owner, 2026-12-02). */}
          <View style={{ flex: 1 }} />
          <View style={{
            paddingHorizontal: 16, paddingVertical: 12, alignItems: 'flex-end',
            borderTopWidth: fit ? 0 : 1, borderTopColor: cv('var(--border)', BORDER) as any,
          }}>
            <Pressable
              onPress={() => router.push('/(app)/notifications' as any)}
              style={({ pressed }) => ({
                ...buttonStyles.ghost.container,
                flexDirection: 'row', alignItems: 'center', gap: 8,
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <Text style={buttonStyles.ghost.text as any}>VIEW ALL</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <>
          {isEmpty && (
            <View style={{ paddingVertical: 16, paddingHorizontal: 16 }}>
              <EmptyNote label="NO NOTIFICATIONS" text="New meetings, announcements and project assignments show up here." />
            </View>
          )}

          {/* <=1200 (mobile through the narrow two-column band): scrolls
              internally within a fixed-height region instead of pushing the
              page's ScrollView (or, above 1024, the panel itself) to an
              unmanageable length. Real desktop (>1200) keeps the full,
              unscrolled list. Web uses the IntersectionObserver above (needs
              real DOM rows, not FlatList virtualization); native uses FlatList's
              own onViewableItemsChanged instead. */}
          {IS_WEB ? (
            isCompact
              ? <ScrollBox maxHeight={420}>
                  {items.map((item, i) => renderNotifRow(item, i === items.length - 1))}
                </ScrollBox>
              : items.map((item, i) => renderNotifRow(item, i === items.length - 1))
          ) : (
            !isEmpty && (
              <FlatList
                data={items}
                keyExtractor={(item) => item.id}
                renderItem={({ item, index }) => renderNotifRow(item, index === items.length - 1)}
                onViewableItemsChanged={onViewableItemsChanged}
                viewabilityConfig={viewabilityConfig}
                style={isCompact ? { maxHeight: 420 } : undefined}
                scrollEnabled={isCompact}
              />
            )
          )}

          {/* First reachable entry point to /notifications since feed.tsx (its
              only prior link) was frozen behind SOCIAL_ENABLED = false. */}
          <View style={{
            paddingHorizontal: 16, paddingVertical: 12, alignItems: 'flex-end',
            borderTopWidth: fit ? 0 : 1, borderTopColor: cv('var(--border)', BORDER) as any,
          }}>
            <Pressable
              onPress={() => router.push('/(app)/notifications' as any)}
              style={({ pressed }) => ({
                ...buttonStyles.ghost.container,
                flexDirection: 'row', alignItems: 'center', gap: 8,
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <Text style={buttonStyles.ghost.text as any}>VIEW ALL</Text>
            </Pressable>
          </View>
        </>
      )}
    </Panel>
  )
}

// ── HomeScreen ────────────────────────────────────────────────────────────────
export default function HomeScreen() {
  const { width } = useSsrSafeWindowDimensions()
  // Dashboard layout (owner, 2026-11-12; docs/design-system.md section 5): from
  // 1024px on the web, a fluid 12-column grid with no width cap, rows whose
  // panels share a height. From 1280: meeting (5) + notifications (7), the
  // event row (12), then Upcoming (7) + leaderboard (5): the split mirrors so
  // the gutters never line up into a cross. 1024-1279: row 1 stacks, row 2
  // halves. Below 1024 the phone stack is unchanged.
  const wide = IS_WEB && width >= 1024
  const staggered = wide && width >= 1280
  // Mobile edge spacing is handled once, at the root, by BottomNav.tsx's
  // sidebar-less content wrapper — do not add a body-wrapper pad here,
  // that would double it.

  const { currentTeamNumber, currentMembership } = useTeam()
  const { config: seasonConfig } = useSeasonConfig()
  const { openMeeting, nextMeeting, futureMeetings, loading: meetingLoading, reload: reloadMeetings } = useActiveMeeting(currentTeamNumber)
  // Extend a running meeting (owner, 2026-12-10): the live membership only, never a cached guess.
  const canExtend = accessOf(currentMembership).manageSchedule
  const activeEvent = useActiveEvent(currentTeamNumber)
  const showEventRaw = eventRowVisible(activeEvent)
  const now = useClock()

  // Stats data — from AuthContext (already resolved locally, no network round-trip)
  const { session } = useAuth()
  const userId = session?.user?.id ?? null
  const {
    openSession, seasonTotal: myHoursTotal, loading: myHoursLoading, live: mySigninsLive, reload: reloadMySignins,
  } = useMySignins(userId, currentTeamNumber)
  const role = currentMembership?.role ?? null
  // A11: until the membership loads, use the role cached on this device (written
  // after every load) so an adult never sees a student's Clock In or hours
  // for a moment. With no cache either, the role is unknown and neither the
  // student-only nor the adult-only parts show until it arrives.
  // Read after hydration (in a layout effect, before the first paint), never
  // in the first render: the static HTML has no cache, and a student's first
  // render differing from it was a hydration error (#418).
  const [cachedAdult, setCachedAdult] = useState<boolean | null>(null)
  useIsoLayoutEffect(() => { const c = readCachedAccess(); if (c && c.role) setCachedAdult(c.isAdult) }, [])
  const homeModules = useTeamModules()
  // Hours off: the meeting panel is drawn as for an adult (no Clock In/Out).
  const layoutAdultReal: boolean | null = role ? isAdultRole(role) : cachedAdult
  const layoutAdult: boolean | null = homeModules.isOn('hours') ? layoutAdultReal : true
  // "Set up your team" (owner, 2026-11-24): the team admin only, until all five are done.
  const setup = useSetupChecklist(currentTeamNumber, userId, role === 'team_admin')
  const [clockOutLoading, setClockOutLoading] = useState(false)

  // mySignins/openSession only load once on mount (deps are just
  // userId/teamNumber, which don't change on navigation) — refetch on focus
  // so clocking in/out via /clock-in or /meeting/[id] and returning here
  // reflects immediately instead of requiring a manual reload.
  useFocusEffect(useCallback(() => { reloadMySignins() }, [reloadMySignins]))

  async function handleClockOut() {
    if (!openSession) return
    setClockOutLoading(true)
    const { error } = await supabase
      .from('signins')
      .update({ clock_out_at: new Date().toISOString() })
      .eq('id', openSession.id)
    setClockOutLoading(false)
    if (!error) reloadMySignins()
  }

  const today = new Date()
  const game = seasonConfig?.config?.game?.toUpperCase() ?? null
  const teamNum = currentTeamNumber ?? null
  const subtitle = isInSeason(today) && game
    ? `SEASON ${today.getFullYear()} · ${game} · TEAM ${teamNum ?? '—'}`
    : `OFF-SEASON · TEAM ${teamNum ?? '—'}`
  const dateStr = now ? fmtDate(now) : ''
  const timeStr = now ? fmtTime(now) : ''

  const livePanel = (
      <LiveStatusPanel
        openMeeting={openMeeting}
        nextMeeting={nextMeeting}
        // Group 5 (CLS): no team yet means not loaded yet, not "no meetings".
        loading={meetingLoading || !currentTeamNumber}
        teamNumber={currentTeamNumber}
        layoutAdult={layoutAdult}
        now={now}
        openSession={openSession}
        signinKnown={mySigninsLive}
        onClockOut={handleClockOut}
        clockOutLoading={clockOutLoading}
        canExtend={canExtend}
        onExtended={() => reloadMeetings()}
        compact={wide}
        fill={wide}
      />
  )
  // Per-team modules (migration 194): with Hours off there is no clock-in and
  // no leaderboard, and Upcoming takes the full row.
  const hoursOn = homeModules.isOn('hours')
  // Feature controls (202): the event panel belongs to Competition.
  const showEvent = showEventRaw && homeModules.anyOn(COMPETITION_KEYS)
  const leaderboardPanel = !hoursOn ? null : (
      <HoursLeaderboard
        reserveHeight={!wide}
        fill={false}
        myUserId={userId}
        teamNumber={currentTeamNumber}
        layoutAdult={layoutAdult}
        myHoursTotal={myHoursTotal}
        myHoursLoading={myHoursLoading}
      />
  )
  const upcomingPanel = (
      <UpcomingMeetings
        futureMeetings={futureMeetings}
        openMeeting={openMeeting}
        loading={meetingLoading || !currentTeamNumber}
        fill={false}
        desktop={wide}
        teamNumber={currentTeamNumber}
      />
  )
  // Coming back to Overview puts the page back where it was (lib/pageState.ts).
  const homeScroll = useScrollMemory('scroll:/home')

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any, overflow: 'visible' }}>
      <Topbar subtitle={subtitle} dateStr={dateStr} timeStr={timeStr} />
      <TeamTabNav />
      {wide ? (
        <ScrollView {...homeScroll} {...({ dataSet: { wsPage: '1' } } as object)} style={{ flex: 1 }} contentContainerStyle={{ paddingTop: 16, paddingBottom: 24 }} showsVerticalScrollIndicator={false}>
          <DashGrid>
            {!!setup && <DashCell span={12}><SetupChecklist {...setup} grid /></DashCell>}
            <HomeScreenHint wrap={(c) => <DashCell span={12}>{c}</DashCell>} />
            {/* The one paired row (owner, 2026-12-03): spare height goes to more
                notification rows and more names under PRESENT / GOING. */}
            <DashCell span={staggered ? 5 : 12} pair={staggered}>{livePanel}</DashCell>
            <DashCell span={staggered ? 7 : 12} pair={staggered}><NotificationsPanel fit /></DashCell>
            {showEvent && <DashCell span={12}><CompetitionPanel ev={activeEvent} wide /></DashCell>}
            <DashCell span={hoursOn ? (staggered ? 7 : 6) : 12}>{upcomingPanel}</DashCell>
            {hoursOn && <DashCell span={staggered ? 5 : 6}>{leaderboardPanel}</DashCell>}
          </DashGrid>
        </ScrollView>
      ) : (
        // Phone and narrow tablet (<1024px): one column, unchanged.
        <ScrollView {...homeScroll} {...({ dataSet: { wsPage: '1' } } as object)} style={{ flex: 1 }} contentContainerStyle={{ gap: 16, paddingTop: 16, paddingBottom: 24 }} showsVerticalScrollIndicator={false}>
          <HomeScreenHint />
          {!!setup && <SetupChecklist {...setup} grid={false} />}
          {livePanel}{leaderboardPanel}{upcomingPanel}
          {showEvent && <CompetitionPanel ev={activeEvent} />}
          <NotificationsPanel />
        </ScrollView>
      )}
    </View>
  )
}

