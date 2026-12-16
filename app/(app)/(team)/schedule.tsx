import { BUTTON_EDGE, BUTTON_FILL, BUTTON_FILL_ACTIVE } from '../../../lib/buttonStyles'
import { H1 } from '../../../lib/a11y'
import { ModalSheet, ModalTitle, ModalBody, ModalFooter, ModalError } from '../../../components/ui/ModalSheet'
import { DeleteConfirmModal } from '../../../components/ui/DeleteConfirmModal'
import { FieldLabel } from '../../../components/ui/FieldLabel'
import { MONO_LABEL, SANS, SANS_MED, VALUE_TEXT, BUTTON_TEXT } from '../../../lib/fonts'
import React, { useCallback, useEffect, useState } from 'react'
import {
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native'
import { useSsrSafeWindowDimensions } from '../../../lib/useHydrated'
import { router, useFocusEffect } from 'expo-router'
import { kv } from '../../../lib/kv'
import { meetingCloseTime } from '../../../lib/meetingExtend'
import { supabase } from '../../../lib/supabase'
import { EVENTS_UNAVAILABLE_MESSAGE, fetchTeamEvents } from '../../../lib/teamEvents'
import { useTeam } from '../../../lib/useTeam'
import { useTeamModules } from '../../../lib/teamModules'
import { accessOf, readCachedAccess } from '../../../lib/access'
import { guardContent, guardContentError } from '../../../lib/contentGuard'
import { getMeetingStatus, type Meeting, useMeetings } from '../../../lib/useMeetings'
import { theme } from '../../../lib/theme'
import { PageContainer, Panel, SectionLabel, Spinner, TeamTabNav } from '../../../components/ui'
import { DateField, TimeField } from '../../../components/ui/DateField'
import { SegmentedControl } from '../../../components/ui/SegmentedControl'
import { RsvpChips, isRsvpOpen, upsertRsvp, type RsvpResponse } from '../../../components/ui/RsvpChips'
import { useCachedCount } from '../../../lib/skeletonCache'
import { readDC, readDCSync, writeDC } from '../../../lib/dataCache'
import { readLocalScope, useIsoLayoutEffect, useLocalScope } from '../../../lib/localScope'
import { usePageState } from '../../../lib/pageState'
import { formatDateInput, formatTimeInput, isValidDateString, isValidTimeString } from '../../../lib/dateTimeInput'
import { PAGE_TITLE, titleInset } from '../../../lib/pageHeader'
import { useFirstReveal } from '../../../lib/motion'
import { Reveal } from '../../../components/ui/Reveal'
import { cv } from '../../../lib/cv'

// ── Design tokens ──────────────────────────────────────────────────────────────

const IS_WEB   = Platform.OS === 'web'
const ID_BOLD  = IS_WEB ? "'Monaspace Neon', ui-sans-serif, sans-serif" : theme.fonts.identity


const BG          = '#1A1D23'
const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const BORDER      = '#2C3540'
const BORDER_STR  = '#3B4652'
const LIVE        = '#58A6FF'
const LIVE_40     = 'rgba(88,166,255,0.40)'
const LIVE_10     = 'rgba(88,166,255,0.10)'
const PANEL       = '#21282F'
const PANEL_INSET = '#161A20'
const SURFACE_ALT = '#262E37'
const TEXT_LOW    = '#636C78'
const MUTED_40    = 'rgba(138,144,153,0.40)'
const MUTED_50    = MUTED + '80'
const DANGER      = '#CC3333'

const SHORT_DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']

// Designed empty state — bordered Panel, no emoji icon, bordered mono-chip action
// (never the old white-pill Button). Matches the pattern used app-wide.
function ScheduleEmptyState({ title, caption, action }: {
  title: string; caption: string; action?: { label: string; onPress: () => void }
}) {
  return (
    <Panel>
      <View style={{ padding: 20, alignItems: 'center' }}>
        <Text style={{ fontFamily: SANS, fontSize: 15, fontWeight: '600', color: cv('var(--fg)', FG) as any, marginBottom: 6 }}>
          {title}
        </Text>
        <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any, textAlign: 'center', lineHeight: 19, marginBottom: action ? 16 : 0 }}>
          {caption}
        </Text>
        {action && (
          <Pressable
            onPress={action.onPress}
            style={{
              paddingVertical: 10, paddingHorizontal: 16, borderWidth: 1, borderRadius: theme.radius.control,
              borderColor: BUTTON_EDGE,
              backgroundColor: BUTTON_FILL,
            }}
          >
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>
              {action.label.toUpperCase()}
            </Text>
          </Pressable>
        )}
      </View>
    </Panel>
  )
}

// ── Types ──────────────────────────────────────────────────────────────────────

type Filter = 'all' | 'meetings' | 'events'

type TBAEvent = {
  key: string
  name: string
  short_name: string | null
  event_type_string: string
  start_date: string
  end_date: string
  city: string | null
  state_prov: string | null
  country: string | null
  timezone: string | null
  week: number | null
}

type ScheduleItem =
  | { kind: 'meeting'; data: Meeting; sortKey: number }
  | { kind: 'event';   data: TBAEvent; sortKey: number }

const EVENT_KEY_STORAGE  = 'auton:selectedEventKey'
const EVENT_NAME_KEY     = 'auton:selectedEventName'
const EVENT_END_KEY      = 'auton:selectedEventEnd'

// ── Helpers ────────────────────────────────────────────────────────────────────

function fmtTime(iso: string): string {
  const d = new Date(iso)
  const h = d.getHours(); const m = d.getMinutes()
  const ampm = h >= 12 ? 'PM' : 'AM'
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${ampm}`
}

function formatDateRange(start: string, end: string): string {
  const s = new Date(start + 'T12:00:00')
  const e = new Date(end + 'T12:00:00')
  const opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }
  if (s.getMonth() === e.getMonth() && s.getFullYear() === e.getFullYear()) {
    return `${s.toLocaleDateString(undefined, opts)} – ${e.getDate()}`
  }
  return `${s.toLocaleDateString(undefined, opts)} – ${e.toLocaleDateString(undefined, opts)}`
}

function isEventUpcoming(e: TBAEvent): boolean {
  return new Date(e.end_date + 'T23:59:59') >= new Date()
}

function eventTypeColor(type: string): string {
  return (type === 'Offseason' || type === 'Preseason') ? MUTED_50 : LIVE
}

const CODE_CHARSET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
function generateMeetingCode(): string {
  const limit = 256 - (256 % CODE_CHARSET.length)
  const result: string[] = []
  while (result.length < 6) {
    const bytes = crypto.getRandomValues(new Uint8Array(12))
    for (const b of bytes) {
      if (b < limit) { result.push(CODE_CHARSET[b % CODE_CHARSET.length]); if (result.length === 6) break }
    }
  }
  return result.join('')
}

// Typed date and time fields use the shared formatters in lib/dateTimeInput,
// which refuse impossible values as they are typed (month 14, hour 25).
function parseLocalDateTime(date: string, time: string): string | null {
  if (!isValidDateString(date) || !isValidTimeString(time)) return null
  const dt = new Date(`${date.trim()}T${time.trim()}:00`)
  return isNaN(dt.getTime()) ? null : dt.toISOString()
}

// ── MeetingRow ─────────────────────────────────────────────────────────────────
// isFirst controls the top-separator border — pass true to suppress it (for mixed panels).

function MeetingRow({
  meeting, isFirst, isAdmin, onPress, onDots, rsvp, onRsvp,
}: {
  meeting: Meeting; isFirst: boolean; isAdmin: boolean
  onPress: () => void; onDots: () => void
  /** Viewer's current response, or null. Undefined = RSVP not applicable here. */
  rsvp?: RsvpResponse | null
  onRsvp?: (r: RsvpResponse) => void
}) {
  const [hovered, setHovered] = useState(false)
  const rsvpOn     = useTeamModules().isOn('rsvps')  // feature controls (202)
  const status     = getMeetingStatus(meeting)
  const isOpen     = status === 'open'
  const isUpcoming = status === 'upcoming'

  const date    = new Date(meeting.starts_at)
  const dayAbbr = SHORT_DAYS[date.getDay()]
  const dayNum  = date.getDate()
  const monthAbbr = date.toLocaleDateString('en-US', { month: 'short' })

  // Every meeting closes by itself at its end time, or 6 hours after it started
  // with no end time (migration 191). The hourly run does it, so a meeting can
  // still read as open for up to an hour past that. Say so instead of OPEN.
  const closingSoon = isOpen && meetingCloseTime(meeting) <= Date.now()
  const statusLabel = closingSoon ? 'CLOSING SOON...' : isOpen ? 'OPEN' : isUpcoming ? 'UPCOMING' : 'ENDED'
  const statusColor = isOpen ? cv('var(--live)', LIVE) as string : MUTED_40
  const rowBg = isOpen ? cv('var(--live-10)', LIVE_10) as string : hovered ? cv('var(--panel-raised)', SURFACE_ALT) as string : 'transparent'

  return (
    <Pressable
      style={({ pressed }) => ({
        flexDirection: 'row' as const, alignItems: 'center' as const,
        gap: 14, paddingVertical: 12, paddingLeft: isOpen ? 14 : 16, paddingRight: 16,
        borderTopWidth: isFirst ? 0 : 1, borderTopColor: cv('var(--border)', BORDER) as string,
        backgroundColor: pressed ? cv('var(--panel-raised)', SURFACE_ALT) as string : rowBg,
        position: 'relative' as const,
      })}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
    >
      {isOpen && (
        <View style={{
          position: 'absolute', left: 0, top: 0, bottom: 0, width: 2,
          backgroundColor: cv('var(--live)', LIVE) as any,
        }} />
      )}

      <View style={{
        width: 40, alignItems: 'center',
        borderWidth: 1,
        borderColor: cv('var(--border)', BORDER) as any,
        borderTopColor: cv('var(--border-str)', BORDER_STR) as any,
        borderRadius: theme.radius.control, paddingVertical: 5,
        backgroundColor: cv('var(--bg)', BG) as any,
        flexShrink: 0,
      }}>
        {/* Month above the day (owner, 2026-11-12), the weekday under it. */}
        <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--fg)', FG) as any, textTransform: 'uppercase' }}>
          {monthAbbr}
        </Text>
        <Text style={{ fontFamily: ID_BOLD, fontSize: 20, fontWeight: '700', color: cv('var(--fg)', FG) as any, lineHeight: 24 }}>
          {dayNum}
        </Text>
        <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any, textTransform: 'uppercase' }}>
          {dayAbbr}
        </Text>
      </View>

      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: 2 }}>
          {isOpen
            ? IS_WEB
              ? React.createElement('span', { className: 'led-live', style: { width: 6, height: 6, borderRadius: theme.radius.full } })
              : <View style={{ width: 6, height: 6, borderRadius: theme.radius.full, backgroundColor: cv('var(--live)', theme.colors.info) as any }} />
            : <View style={{ width: 6, height: 6, borderRadius: theme.radius.full, backgroundColor: MUTED_40 }} />
          }
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: statusColor as any, textTransform: 'uppercase' }}>
            {statusLabel}
          </Text>
        </View>
        <Text style={{ fontFamily: SANS, fontSize: 14, fontWeight: '600', color: cv('var(--fg)', FG) as any, lineHeight: 18 }} numberOfLines={1}>
          {meeting.title}
        </Text>
        <Text style={{ ...VALUE_TEXT, fontSize: 12, color: cv('var(--muted)', MUTED) as any, marginTop: 1 }}>
          {fmtTime(meeting.starts_at)}
        </Text>
        {/* RSVP only where it can still be answered — upcoming, enabled, and
            before the deadline. The chips stop the row's own onPress so
            answering doesn't also navigate into the meeting. */}
        {!!onRsvp && rsvpOn && isRsvpOpen(meeting) && (
          <View style={{ marginTop: 8 }}>
            <RsvpChips response={rsvp ?? null} onRespond={onRsvp} />
          </View>
        )}
      </View>

      {isAdmin && (
        <Pressable
          style={({ pressed }) => ({
            width: 28, height: 28, borderWidth: 1, borderRadius: theme.radius.tag,
            borderColor: BUTTON_EDGE as string,
            backgroundColor: pressed ? cv('var(--panel-raised)', SURFACE_ALT) as string : BUTTON_FILL,
            alignItems: 'center', justifyContent: 'center',
          })}
          onPress={e => { e.stopPropagation?.(); onDots() }}
          hitSlop={8}
        >
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 14, color: cv('var(--muted)', MUTED) as any, lineHeight: 16 }}>⋯</Text>
        </Pressable>
      )}
    </Pressable>
  )
}

// ── EventRow ───────────────────────────────────────────────────────────────────
// last controls the bottom-separator border — pass true to suppress it (for mixed panels).

function EventRow({ event, last }: { event: TBAEvent; last: boolean }) {
  const [hovered, setHovered] = useState(false)
  const color    = eventTypeColor(event.event_type_string)
  const loc      = [event.city, event.state_prov].filter(Boolean).join(', ')
  const upcoming = isEventUpcoming(event)

  const handlePress = async () => {
    if (upcoming) {
      kv.set(EVENT_KEY_STORAGE, event.key)
      kv.set(EVENT_NAME_KEY, event.name)
      kv.set(EVENT_END_KEY, event.end_date)
      router.push('/(app)/competition')
    } else {
      Linking.openURL(`https://www.thebluealliance.com/event/${event.key}`)
    }
  }

  return (
    <Pressable
      onPress={handlePress}
      style={({ pressed }) => ({
        flexDirection: 'row' as const, alignItems: 'flex-start' as const,
        padding: 16, gap: 12,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: cv('var(--border)', BORDER) as any,
        backgroundColor: (hovered || pressed)
          ? cv('rgba(255,255,255,0.025)', 'rgba(255,255,255,0.03)') as any
          : 'transparent' as any,
      })}
      {...(IS_WEB ? { onMouseEnter: () => setHovered(true), onMouseLeave: () => setHovered(false) } : {})}
    >
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: color as any, textTransform: 'uppercase' }}>
          {event.event_type_string}
        </Text>
        <Text style={{ fontFamily: SANS, fontSize: 14, fontWeight: '600', color: cv('var(--fg)', FG) as any }} numberOfLines={2}>
          {event.short_name ?? event.name}
        </Text>
        {!!loc && (
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.4, color: cv('var(--muted)', MUTED) as any }}>
            {loc}
          </Text>
        )}
      </View>
      <View style={{ alignItems: 'flex-end', gap: 3, paddingTop: 2, flexShrink: 0 }}>
        <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.4, color: cv('var(--muted)', MUTED) as any, textAlign: 'right' }}>
          {formatDateRange(event.start_date, event.end_date)}
        </Text>
        {event.week !== null && (
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.4, color: cv('var(--muted-50)', MUTED_50) as any }}>
            Wk {event.week + 1}
          </Text>
        )}
      </View>
    </Pressable>
  )
}

// ── Mixed-panel row renderer ───────────────────────────────────────────────────
// Suppresses internal borders on each row and inserts an explicit separator View.

function MixedPanel({ items, isAdmin, rsvps, onRsvp, onMeetingPress, onDots, enter, offset = 0, swapKey, swapSet }: {
  /** B16: the panel remounts (and fades in from a quarter) when this changes. */
  swapKey?: string
  swapSet?: object
  /** First-load stagger (lib/motion.ts); offset continues the count from the lists above. */
  enter?: (i: number) => object
  offset?: number
  items: ScheduleItem[]
  isAdmin: boolean
  rsvps: Record<string, RsvpResponse>
  onRsvp: (m: Meeting, r: RsvpResponse) => void
  onMeetingPress: (m: Meeting) => void
  onDots: (m: Meeting) => void
}) {
  return (
    <View key={swapKey} {...swapSet}>
    <Panel noPadBody>
      {items.map((item, i) => (
        <View key={item.kind === 'meeting' ? item.data.id : item.data.key} {...(enter ? enter(offset + i) : null)}>
          {i > 0 && <View style={{ height: 1, backgroundColor: cv('var(--border)', BORDER) as any }} />}
          {item.kind === 'meeting'
            ? <MeetingRow
                meeting={item.data}
                isFirst={true}
                isAdmin={isAdmin}
                rsvp={rsvps[item.data.id] ?? null}
                onRsvp={r => onRsvp(item.data as Meeting, r)}
                onPress={() => onMeetingPress(item.data)}
                onDots={() => onDots(item.data)}
              />
            : <EventRow event={item.data} last={true} />
          }
        </View>
      ))}
    </Panel>
    </View>
  )
}

// ── Skeleton ───────────────────────────────────────────────────────────────────

function MeetingSkeletonRow({ isFirst }: { isFirst: boolean }) {
  return (
    <View style={{
      flexDirection: 'row', alignItems: 'center', gap: 14,
      paddingVertical: 12, paddingHorizontal: 16,
      borderTopWidth: isFirst ? 0 : 1, borderTopColor: cv('var(--border)', theme.colors.border) as any,
    }}>
      <View style={{ width: 40, height: 52, borderRadius: theme.radius.control, borderWidth: 1, borderColor: cv('var(--border)', theme.colors.border) as any, backgroundColor: cv('var(--bg)', theme.colors.bg) as any, flexShrink: 0 }} />
      <View style={{ flex: 1, gap: 5 }}>
        <View style={{ width: 64, height: 11, borderRadius: theme.radius.tag, backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any }} />
        <View style={{ width: '68%', height: 14, borderRadius: theme.radius.tag, backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any }} />
        <View style={{ width: 72, height: 11, borderRadius: theme.radius.tag, backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any }} />
      </View>
    </View>
  )
}

function EventSkeletonRow({ last }: { last: boolean }) {
  return (
    <View style={{
      flexDirection: 'row', alignItems: 'flex-start', padding: 16, gap: 12,
      borderBottomWidth: last ? 0 : 1, borderBottomColor: cv('var(--border)', theme.colors.border) as any,
    }}>
      <View style={{ flex: 1, gap: 6 }}>
        <View style={{ height: 11, width: 72, backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag }} />
        <View style={{ height: 14, width: '68%', backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag }} />
        <View style={{ height: 11, width: '44%', backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag }} />
      </View>
      <View style={{ alignItems: 'flex-end', gap: 4, paddingTop: 2, flexShrink: 0 }}>
        <View style={{ height: 11, width: 80, backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag }} />
        <View style={{ height: 11, width: 32, backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag }} />
      </View>
    </View>
  )
}

// ── ModalBtn ───────────────────────────────────────────────────────────────────

function ModalBtn({ label, onPress, variant = 'primary', loading: isLoading, monoFont }: {
  label: string; onPress: () => void
  variant?: 'primary' | 'secondary' | 'destructive'; loading?: boolean
  // Delete Meeting's DELETE button only (matches meeting/[id].tsx's END
  // MEETING font exactly) — Cancel/Save/Create keep the default Mona Sans.
  monoFont?: boolean
}) {
  const [hovered, setHovered] = useState(false)
  const isDestructive = variant === 'destructive'
  const isPrimary     = variant === 'primary'
  // Primary vs secondary is signaled by text weight/color only, never a blue
  // fill — LIVE is reserved for live/status signals, not "this is the main
  // button." Both share the same neutral bordered-chip treatment.
  // Destructive never changes border/background on hover — only the label
  // color reddens (matches meeting/[id].tsx's END MEETING button).
  const borderColor   = isDestructive ? BORDER : (hovered ? BORDER_STR : BORDER)
  return (
    <Pressable
      style={({ pressed }) => ({
        flex: 1, paddingVertical: 12, alignItems: 'center', justifyContent: 'center',
        borderWidth: 1, borderRadius: theme.radius.control, minHeight: 44,
        borderColor: pressed ? cv('var(--border-str)', theme.colors.borderHighlight) as any : borderColor,
        backgroundColor: pressed ? cv('var(--panel-raised)', SURFACE_ALT) as string : BUTTON_FILL,
      })}
      onPress={onPress} disabled={isLoading}
      onHoverIn={() => setHovered(true)} onHoverOut={() => setHovered(false)}
    >
      {() => {
        // Destructive label reddens on hover only, never resting or on press.
        const textColor = isDestructive ? (hovered ? DANGER : MUTED) : (isPrimary ? FG : MUTED)
        return isLoading
          ? <Spinner size="small" />
          // Every button: Krypton capitals (type roles, 2026-11-15).
          : <Text style={{ ...BUTTON_TEXT, textTransform: 'uppercase', color: textColor }}>{label}</Text>
      }}
    </Pressable>
  )
}

// ── FilterChip ─────────────────────────────────────────────────────────────────

// Filter active states are not live/status signals — neutral border only,
// no fill, no blue. (Distinct from a "sort chip," which is the one
// documented exception allowed to keep a live-tinted active border.)
function FilterChip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center',
        paddingVertical: 4, paddingHorizontal: 10,
        borderWidth: 1, borderRadius: theme.radius.control,
        borderColor: active ? cv('var(--border-str)', BORDER_STR) as any : BUTTON_EDGE,
        backgroundColor: ((active) ? BUTTON_FILL_ACTIVE : BUTTON_FILL) as any,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Text style={{
        ...BUTTON_TEXT,
        color: active ? cv('var(--fg)', FG) as any : cv('var(--muted)', MUTED) as any,
      }}>
        {label}
      </Text>
    </Pressable>
  )
}

// ── Schedule (main screen) ─────────────────────────────────────────────────────

export default function Schedule() {
  const { width } = useSsrSafeWindowDimensions()
  const currentYear = new Date().getFullYear()
  const { currentTeamNumber, currentMembership, loading: teamLoading } = useTeam()
  // Group 5 (stale-while-revalidate): the user and team this browser last
  // stored, so the cached schedule shows and the queries start without
  // waiting for the team lookup (lib/localScope.ts; RLS still decides).
  const scope = useLocalScope()
  const queryTeam = currentTeamNumber ?? scope?.teamNumber ?? null
  const { meetings: liveMeetings, loading: meetingsLoading, reload: reloadMeetings } = useMeetings(queryTeam)

  const [events, setEvents]           = useState<TBAEvent[]>([])
  const [eventsLoading, setEventsLoading] = useState(true)
  const [eventsError, setEventsError]     = useState('')
  const [filter, setFilter]           = usePageState<Filter>('schedule:filter', 'all', { persist: true })
  // B16: set once the filter has been changed, so the panels' swap fade plays
  // on a filter change and never on the first load.
  const [filterChanged, setFilterChanged] = useState(false)
  const swapSet = filterChanged ? ({ dataSet: { swapin: '1' } } as object) : {}

  const [skeletonCount, persistCount]       = useCachedCount('meetings:' + (currentTeamNumber ?? 'x'))
  // Remembered in memory per user and team (lib/pageState.ts), so a return visit
  // paints the last schedule on its first render; the queries refresh it.
  const [cachedMeetings, setCachedMeetings] = usePageState<Meeting[] | null>('schedule:meetings', null)
  const [cachedEvents, setCachedEvents]     = usePageState<TBAEvent[] | null>('schedule:events', null)
  const [userId, setUserId]                 = useState<string | null>(null)
  const [hasMeetingsFlag, setHasMeetingsFlag] = usePageState<boolean | null>('schedule:hasMeetings', null)
  const [rsvps, setRsvps]                   = useState<Record<string, RsvpResponse>>({})

  const [menuMeeting, setMenuMeeting]     = useState<Meeting | null>(null)
  const [menuDeleteHovered, setMenuDeleteHovered] = useState(false)
  const [renameMeeting, setRenameMeeting] = useState<Meeting | null>(null)
  const [newTitle, setNewTitle]           = useState('')
  const [renameTitleFocused, setRenameTitleFocused] = useState(false)
  const [renaming, setRenaming]           = useState(false)
  const [renameError, setRenameError]     = useState<string | null>(null)
  const [deleteMeeting, setDeleteMeeting] = useState<Meeting | null>(null)
  const [deleting, setDeleting]           = useState(false)
  const [deleteError, setDeleteError]     = useState<string | null>(null)
  const [showCreate, setShowCreate]       = useState(false)

  // Meeting create/rename/delete are mentor_admin-only (leads can view and clock
  // in, nothing more) — mirrors the meetings_admin_* / meeting_codes_admin_*
  // RLS policies (migration 051). Do not widen this to include 'lead'.
  // Creating and managing meetings needs manage_schedule (migration 148).
  // While the team loads, the access this browser cached for it (cleared on
  // sign-out) decides layout only (+ NEW MEETING, row menus, empty-state
  // text), so nothing changes size when the membership lands. RLS decides
  // every action.
  const [cachedAdmin, setCachedAdmin] = useState<boolean | null>(null)
  useIsoLayoutEffect(() => { const a = readCachedAccess(); if (a) setCachedAdmin(!!a.manageSchedule) }, [])
  const isAdmin = (teamLoading && cachedAdmin !== null) ? cachedAdmin : accessOf(currentMembership).manageSchedule

  // ── Auth + Tier-2 cache (meetings) ─────────────────────────────────────────
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => setUserId(session?.user?.id ?? null))
  }, [])

  // The last schedule this user saw for this team (an empty one included), so
  // a repeat visit shows it at once; the skeleton is for a true first load.
  const cacheUser = userId ?? scope?.userId ?? null
  // In the pass that hydrates the page, before the first paint (with
  // PageContainer's holdUntilHydrated): no skeleton is painted and then replaced.
  useIsoLayoutEffect(() => {
    const sc = readLocalScope()
    if (!sc) return
    const m = readDCSync<Meeting[]>(sc.userId, sc.teamNumber, 'meetings'); if (m) setCachedMeetings(m)
    const e = readDCSync<TBAEvent[]>(sc.userId, sc.teamNumber, 'events'); if (e) setCachedEvents(e)
    const h = readDCSync<boolean>(sc.userId, sc.teamNumber, 'hasMeetings'); if (h !== null) setHasMeetingsFlag(h)
  }, [])
  // Again once the live user and team are known (normally the same entry).
  useEffect(() => {
    if (!cacheUser || !queryTeam) return
    readDC<Meeting[]>(cacheUser, queryTeam, 'meetings').then(c => { if (c) setCachedMeetings(c) })
    readDC<TBAEvent[]>(cacheUser, queryTeam, 'events').then(e => { if (e) setCachedEvents(e) })
    readDC<boolean>(cacheUser, queryTeam, 'hasMeetings').then(v => {
      if (v !== null) setHasMeetingsFlag(v)
    })
  }, [cacheUser, queryTeam])

  useEffect(() => {
    if (meetingsLoading || teamLoading || !userId || !currentTeamNumber) return
    const has = liveMeetings.length > 0
    setHasMeetingsFlag(has)
    writeDC(userId, currentTeamNumber, 'hasMeetings', has)
    writeDC(userId, currentTeamNumber, 'meetings', liveMeetings)
    setCachedMeetings(liveMeetings)
  }, [meetingsLoading, teamLoading, liveMeetings, userId, currentTeamNumber])

  useEffect(() => { if (!meetingsLoading) persistCount(liveMeetings.length) }, [meetingsLoading, liveMeetings.length])

  // ── RSVPs (viewer's own) ───────────────────────────────────────────────────
  // One query for the whole list, keyed by meeting id — this is exactly why
  // RsvpChips is presentational: a self-fetching chip would fire one request
  // per row. No team filter is needed; the map is keyed by meeting id, so a
  // row from another team can never be read by a meeting on this one, and RLS
  // already limits the result to teams the viewer belongs to.
  const loadRsvps = useCallback(async () => {
    if (!userId) { setRsvps({}); return }
    const { data } = await supabase
      .from('meeting_rsvps')
      .select('meeting_id, response')
      .eq('user_id', userId)
    const map: Record<string, RsvpResponse> = {}
    for (const r of (data as { meeting_id: string; response: RsvpResponse }[]) ?? []) {
      map[r.meeting_id] = r.response
    }
    setRsvps(map)
  }, [userId])

  useEffect(() => { loadRsvps() }, [loadRsvps])

  const handleRsvp = useCallback(async (m: Meeting, response: RsvpResponse) => {
    if (!userId || !currentTeamNumber) return
    const prev = rsvps[m.id]
    setRsvps(r => ({ ...r, [m.id]: response }))
    const err = await upsertRsvp(m.id, currentTeamNumber, userId, response)
    // Roll back on failure — a chip must never show a response the server
    // never took. Reverts to the prior answer, or to unanswered if there
    // wasn't one.
    if (err) {
      setRsvps(r => {
        const next = { ...r }
        if (prev) next[m.id] = prev; else delete next[m.id]
        return next
      })
    }
  }, [userId, currentTeamNumber, rsvps])

  // ── Events (TBA) ───────────────────────────────────────────────────────────
  // The season's event list (names and dates, not live match data) is cached
  // per user and team like the meetings (owner, 2026-11-11).
  const loadEvents = useCallback(async () => {
    // No team yet: wait (the effect below ends loading once the lookup says none).
    if (!queryTeam) return
    setEventsLoading(true); setEventsError('')
    try {
      const fetched = await fetchTeamEvents<TBAEvent>(queryTeam, currentYear)
      if (fetched.unavailable) { setEventsError(EVENTS_UNAVAILABLE_MESSAGE); setEventsLoading(false); return }
      const sorted = fetched.events.sort(
        (a, b) => new Date(a.start_date).getTime() - new Date(b.start_date).getTime()
      )
      setEvents(sorted)
      if (cacheUser) { writeDC(cacheUser, queryTeam, 'events', sorted); setCachedEvents(sorted) }
    } catch { setEventsError(EVENTS_UNAVAILABLE_MESSAGE) }
    setEventsLoading(false)
  }, [queryTeam, currentYear, cacheUser])

  useEffect(() => {
    if (!teamLoading && !queryTeam) setEventsLoading(false)
  }, [teamLoading, queryTeam])

  useFocusEffect(useCallback(() => { reloadMeetings(); loadEvents() }, [reloadMeetings, loadEvents]))

  // ── Derived data ───────────────────────────────────────────────────────────
  const meetings = ((meetingsLoading || teamLoading) && cachedMeetings !== null) ? cachedMeetings : liveMeetings

  // Scope meetings to the current season by their stored season field
  const yearMeetings = meetings.filter(m => m.season === currentYear)

  const openMeetings     = yearMeetings.filter(m => getMeetingStatus(m) === 'open')
  const upcomingMeetings = yearMeetings.filter(m => getMeetingStatus(m) === 'upcoming')
  const pastMeetings     = yearMeetings.filter(m => getMeetingStatus(m) === 'closed')

  const shownEvents    = ((eventsLoading || teamLoading) && cachedEvents !== null) ? cachedEvents : events
  const upcomingEvents = shownEvents.filter(isEventUpcoming)
  const pastEvents     = shownEvents.filter(e => !isEventUpcoming(e))

  const upcomingItems: ScheduleItem[] = [
    ...upcomingMeetings.map(m => ({ kind: 'meeting' as const, data: m, sortKey: new Date(m.starts_at).getTime() })),
    ...upcomingEvents.map(e  => ({ kind: 'event'   as const, data: e, sortKey: new Date(e.start_date + 'T12:00:00').getTime() })),
  ].sort((a, b) => a.sortKey - b.sortKey)

  const pastItems: ScheduleItem[] = [
    ...pastMeetings.map(m => ({ kind: 'meeting' as const, data: m, sortKey: new Date(m.starts_at).getTime() })),
    ...pastEvents.map(e  => ({ kind: 'event'   as const, data: e, sortKey: new Date(e.start_date + 'T12:00:00').getTime() })),
  ].sort((a, b) => b.sortKey - a.sortKey)

  // Filter
  const filterItems = (items: ScheduleItem[]) => {
    if (filter === 'meetings') return items.filter(i => i.kind === 'meeting')
    if (filter === 'events')   return items.filter(i => i.kind === 'event')
    return items
  }

  const visibleOpen     = filter === 'events' ? [] : openMeetings
  const visibleUpcoming = filterItems(upcomingItems)
  const visiblePast     = filterItems(pastItems)

  const showSkeleton = (meetingsLoading || teamLoading || hasMeetingsFlag !== false)
    && cachedMeetings === null
    && cachedEvents === null
    && eventsLoading

  const enter = useFirstReveal(showSkeleton)

  const noContent = !showSkeleton
    && visibleOpen.length === 0
    && visibleUpcoming.length === 0
    && visiblePast.length === 0

  // Which list header carries the filter: the first section on screen.
  const filterAt: 'open' | 'upcoming' | 'past' | null =
    visibleOpen.length > 0 ? 'open'
      : visibleUpcoming.length > 0 ? 'upcoming'
        : visiblePast.length > 0 ? 'past'
          : null
  const filterControl = (
    <SegmentedControl
      size="sm"
      // It moves to whichever list header comes first, so it is re-created
      // as the filter changes; the name lets the key slide from where it was.
      memoryKey="schedule-filter"
      accessibilityLabel="Show"
      segments={[
        { key: 'all', label: 'ALL', testID: 'schedule-filter-all' },
        { key: 'meetings', label: 'MEETINGS', testID: 'schedule-filter-meetings' },
        { key: 'events', label: 'EVENTS', testID: 'schedule-filter-events' },
      ]}
      active={filter}
      onChange={(k) => { setFilterChanged(true); setFilter(k as Filter) }}
    />
  )

  // ── Modal actions ──────────────────────────────────────────────────────────
  async function handleRename() {
    const title = newTitle.trim()
    if (!title || !renameMeeting) return
    if (!(await guardContent(title))) return
    setRenaming(true); setRenameError(null)
    const { error } = await supabase.from('meetings').update({ title }).eq('id', renameMeeting.id)
    setRenaming(false)
    if (error) { setRenameError(guardContentError(error) ? null : error.message); return }
    setRenameMeeting(null); reloadMeetings()
  }

  async function handleDelete() {
    if (!deleteMeeting) return
    setDeleting(true); setDeleteError(null)
    const { error } = await supabase.from('meetings').delete().eq('id', deleteMeeting.id)
    setDeleting(false)
    if (error) { setDeleteError(error.message); return }
    setDeleteMeeting(null); reloadMeetings()
  }

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>

      {/* ── Header ── */}
      <View style={{
        minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10, flexShrink: 0,
        flexDirection: 'row', alignItems: 'center', gap: 10,
        borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
      }}>
        <Text {...H1} style={{
          ...PAGE_TITLE, flex: 1,
          paddingLeft: titleInset(width),
        }}>
          Schedule
        </Text>

        {/* + NEW MEETING — leads/mentors only */}
        {isAdmin && (
          <Pressable
            style={({ pressed }) => ({
              minHeight: 44, justifyContent: 'center',
              paddingVertical: 5, paddingHorizontal: 10,
              borderWidth: 1, borderRadius: theme.radius.control,
              // C10: the page's primary action (strong border, faint fill, --fg).
              borderColor: cv('var(--border-str)', BORDER_STR) as string,
              backgroundColor: 'rgba(255,255,255,0.05)',
              opacity: pressed ? 0.75 : 1,
            })}
            onPress={() => setShowCreate(true)}
          >
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--fg)', FG) as any }}>
              + NEW MEETING
            </Text>
          </Pressable>
        )}
      </View>

      <TeamTabNav />

      {/* ── Content ── */}
      <PageContainer holdUntilHydrated>

        {/* The ALL/MEETINGS/EVENTS filter sits at the right end of the first
            list header (filterAt), never on its own row under the page tabs
            (polish v2: tabs navigate, filters filter). With nothing to show, it
            stays on the Upcoming header so a filter can be undone. */}
        {showSkeleton ? (
          <View>
            <SectionLabel right={filterControl}>Upcoming</SectionLabel>
            <Panel noPadBody>
              {Array.from({ length: Math.max(1, skeletonCount) }).map((_, i) => (
                <MeetingSkeletonRow key={i} isFirst={i === 0} />
              ))}
            </Panel>
            <SectionLabel>Events</SectionLabel>
            <Panel noPadBody>
              {[0, 1, 2].map(i => <EventSkeletonRow key={i} last={i === 2} />)}
            </Panel>
          </View>
        ) : (
          <>
            {/* OPEN section — meetings only (events don't have an "open" state) */}
            {visibleOpen.length > 0 && (
              <View>
                <SectionLabel right={filterAt === 'open' ? filterControl : undefined}>Open</SectionLabel>
                <Panel noPadBody>
                  {/* rsvp/onRsvp are passed for consistency, but never render
                      here: isRsvpOpen falls back to starts_at as the deadline,
                      and an OPEN meeting has already started. Attendance is
                      tracked by clock-in from that point on. */}
                  {visibleOpen.map((m, i) => (
                    <Reveal key={m.id} enter={enter} i={i}>
                    <MeetingRow
                      meeting={m} isFirst={i === 0} isAdmin={isAdmin}
                      rsvp={rsvps[m.id] ?? null}
                      onRsvp={r => handleRsvp(m, r)}
                      onPress={() => router.push(`/(app)/meeting/${m.id}` as any)}
                      onDots={() => setMenuMeeting(m)}
                    />
                    </Reveal>
                  ))}
                </Panel>
              </View>
            )}

            {/* UPCOMING — meetings + events interleaved by date */}
            {visibleUpcoming.length > 0 && (
              <View>
                <SectionLabel right={filterAt === 'upcoming' ? filterControl : undefined}>Upcoming</SectionLabel>
                <MixedPanel
                  enter={enter} offset={visibleOpen.length} swapKey={filter} swapSet={swapSet}
                  items={visibleUpcoming}
                  isAdmin={isAdmin}
                  rsvps={rsvps}
                  onRsvp={handleRsvp}
                  onMeetingPress={m => router.push(`/(app)/meeting/${m.id}` as any)}
                  onDots={m => setMenuMeeting(m)}
                />
              </View>
            )}

            {/* PAST — meetings + events interleaved by date (most recent first) */}
            {visiblePast.length > 0 && (
              <View>
                <SectionLabel right={filterAt === 'past' ? filterControl : undefined}>Past</SectionLabel>
                <MixedPanel
                  enter={enter} offset={visibleOpen.length + visibleUpcoming.length} swapKey={filter} swapSet={swapSet}
                  items={visiblePast}
                  isAdmin={isAdmin}
                  rsvps={rsvps}
                  onRsvp={handleRsvp}
                  onMeetingPress={m => router.push(`/(app)/meeting/${m.id}` as any)}
                  onDots={m => setMenuMeeting(m)}
                />
              </View>
            )}

            {/* Empty states */}
            {/* iPhone round 2 (owner): the sections keep their names whatever
                the filter; with nothing to show, the filter stays on the
                Upcoming header (never a "Meetings & Events" heading). */}
            {noContent && <SectionLabel right={filterControl} style={{ marginBottom: -8 }}>Upcoming</SectionLabel>}
            {noContent && filter === 'all' && (
              <ScheduleEmptyState
                title="Nothing scheduled"
                caption={
                  isAdmin
                    ? `No meetings or events for ${currentYear}. Schedule a meeting to get started.`
                    : `No meetings or events for ${currentYear}.`
                }
                action={isAdmin ? { label: 'New Meeting', onPress: () => setShowCreate(true) } : undefined}
              />
            )}
            {noContent && filter === 'meetings' && (
              <ScheduleEmptyState
                title="No meetings"
                caption={isAdmin ? `No meetings for ${currentYear}.` : `No meetings scheduled for ${currentYear}.`}
                action={isAdmin ? { label: 'New Meeting', onPress: () => setShowCreate(true) } : undefined}
              />
            )}
            {noContent && filter === 'events' && (
              <ScheduleEmptyState
                title="No events"
                caption={`Team ${currentTeamNumber} has no registered events for ${currentYear}.`}
              />
            )}

            {/* Events error inline (meetings still show above) */}
            {!!eventsError && !eventsLoading && filter !== 'meetings' && (
              <Panel noPadBody>
                <View style={{ paddingHorizontal: 16, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.4, color: cv('var(--danger)', theme.colors.danger) as any, flex: 1 }}>
                    {eventsError}
                  </Text>
                  <Pressable
                    onPress={loadEvents}
                    style={{ paddingVertical: 4, paddingHorizontal: 10, borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.tag, borderColor: BUTTON_EDGE }}
                  >
                    <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any }}>RETRY</Text>
                  </Pressable>
                </View>
              </Panel>
            )}
          </>
        )}

        {/* TBA attribution */}
        {filter !== 'meetings' && (
          <Text style={{
            fontFamily: SANS, fontSize: 12,
            color: cv('var(--muted)', MUTED) as any, textAlign: 'center',
          }}>
            Event data from The Blue Alliance
          </Text>
        )}

      </PageContainer>

      {/* ── Create modal ── */}
      {showCreate && currentTeamNumber && (
        <CreateMeetingModal
          teamNumber={currentTeamNumber}
          onClose={() => setShowCreate(false)}
          onCreated={() => { setShowCreate(false); reloadMeetings() }}
        />
      )}

      {/* ── ⋯ options modal — centered, not a bottom sheet (banned, see
          CLAUDE.md). Dark panel surface, sharp corners, Krypton chips. ── */}
      <ModalSheet visible={!!menuMeeting} onClose={() => setMenuMeeting(null)} sheetStyle={{ padding: 0, width: 260 }}>
            <Pressable
              style={{ paddingVertical: 14, paddingHorizontal: 20, borderBottomWidth: 1, borderBottomColor: cv('var(--border)', theme.colors.border) as any }}
              onPress={() => { const m = menuMeeting!; setMenuMeeting(null); setNewTitle(m.title); setRenameError(null); setRenameMeeting(m) }}
            >
              <Text style={{ fontFamily: SANS, fontSize: 15, color: cv('var(--fg)', theme.colors.textHi) as any }}>Rename</Text>
            </Pressable>
            <Pressable
              style={{ paddingVertical: 14, paddingHorizontal: 20 }}
              onPress={() => { const m = menuMeeting!; setMenuMeeting(null); setDeleteError(null); setDeleteMeeting(m) }}
              onHoverIn={() => setMenuDeleteHovered(true)}
              onHoverOut={() => setMenuDeleteHovered(false)}
            >
              <Text style={{ fontFamily: SANS, fontSize: 15, color: menuDeleteHovered ? cv('var(--danger)', theme.colors.danger) as any : cv('var(--fg)', theme.colors.textHi) as any }}>Delete</Text>
            </Pressable>
</ModalSheet>

      {/* ── Rename modal — centered, white focus ring + outline:none. ── */}
      <ModalSheet visible={!!renameMeeting} onClose={() => setRenameMeeting(null)}
        footer={<><ModalBtn label="Cancel" variant="secondary" onPress={() => setRenameMeeting(null)} />
              <ModalBtn label={renaming ? '' : 'Save'} variant="primary" onPress={handleRename} loading={renaming} /></>}
        title="Rename Meeting"
      >
            <TextInput
              style={[
                {
                  backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any, borderWidth: 1,
                  borderColor: (renameTitleFocused ? cv('var(--fg)', FG) : cv('var(--border-str)', theme.colors.borderHighlight)) as any,
                  borderRadius: theme.radius.control, height: 48, paddingHorizontal: 16, fontSize: 16, color: cv('var(--fg)', theme.colors.textHi) as any, fontFamily: SANS,
                },
                IS_WEB && ({ outline: 'none' } as any),
              ]}
              value={newTitle} onChangeText={setNewTitle}
              onFocus={() => setRenameTitleFocused(true)} onBlur={() => setRenameTitleFocused(false)}
              placeholder="Meeting title" placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
              autoFocus maxLength={200} returnKeyType="done" onSubmitEditing={handleRename}
            />
            {!!renameError && <Text style={{ fontFamily: SANS_MED, fontSize: 12, color: cv('var(--danger)', theme.colors.danger) as any, marginTop: 8 }}>{renameError}</Text>}
</ModalSheet>

      <DeleteConfirmModal
        visible={!!deleteMeeting}
        title="Delete this meeting?"
        body={`"${deleteMeeting?.title ?? ''}" and all its sign-in records will be permanently deleted. This cannot be undone.`}
        busy={deleting}
        error={deleteError}
        onCancel={() => setDeleteMeeting(null)}
        onConfirm={handleDelete}
      />
    </View>
  )
}


// ── Create Meeting Modal ───────────────────────────────────────────────────────

function CreateMeetingModal({ teamNumber, onClose, onCreated }: { teamNumber: number; onClose: () => void; onCreated: () => void }) {
  const today = new Date()
  const stackTimes = useSsrSafeWindowDimensions().width < 420
  const [title, setTitle]         = useState('')
  const [date, setDate]           = useState(today.toISOString().slice(0, 10))
  const [time, setTime]           = useState(`${String(today.getHours()).padStart(2, '0')}:00`)
  // End time is optional (blank = not set). Every meeting closes by itself at
  // its end time, or 6 hours after it starts without one (migration 191).
  const [endTime, setEndTime]     = useState('')
  const [recurring, setRecurring] = useState(false)
  const [weeks, setWeeks]         = useState('8')
  // On by default, matching migration 084's `rsvp_enabled boolean not null
  // default true`. Sent explicitly anyway so the row says what the form said.
  const [rsvpEnabled, setRsvpEnabled] = useState(true)
  const [loading, setLoading]     = useState(false)
  const [error, setError]         = useState('')

  async function handleCreate() {
    if (!title.trim()) { setError('Title is required.'); return }
    if (!(await guardContent(title))) return
    const startsAt = parseLocalDateTime(date, time)
    if (!startsAt) { setError('Enter a valid date (YYYY-MM-DD) and time (HH:MM).'); return }
    // End time is same-day (parseLocalDateTime reuses the same date field),
    // optional, and only meaningful alongside a start time it comes after.
    let endsAt: string | null = null
    if (endTime.trim()) {
      endsAt = parseLocalDateTime(date, endTime)
      if (!endsAt) { setError('Enter a valid end time (HH:MM), or leave it blank.'); return }
      if (new Date(endsAt) <= new Date(startsAt)) { setError('End time must be after the start time.'); return }
    }
    const weeksCount = recurring ? Math.min(20, Math.max(1, parseInt(weeks, 10) || 1)) : 1
    setLoading(true); setError('')
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) { setLoading(false); setError('Not signed in.'); return }
    const dayName = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'][new Date(startsAt).getDay()]
    const rrule   = recurring ? `FREQ=WEEKLY;BYDAY=${dayName};COUNT=${weeksCount}` : null
    // Fixed duration, not a fixed end time — each week's instance keeps the
    // same start-to-end gap so a recurring meeting's end time shifts with it.
    const durationMs = endsAt ? new Date(endsAt).getTime() - new Date(startsAt).getTime() : null
    const rows = Array.from({ length: weeksCount }, (_, i) => {
      const dt = new Date(startsAt); dt.setDate(dt.getDate() + i * 7)
      const rowEndsAt = durationMs !== null ? new Date(dt.getTime() + durationMs).toISOString() : null
      return {
        team_number: teamNumber, title: title.trim(), starts_at: dt.toISOString(),
        ends_at: rowEndsAt, auto_close_at_end: rowEndsAt !== null,
        season: dt.getFullYear(), recurrence_rule: rrule, created_by: user.id, rsvp_enabled: rsvpEnabled,
      }
    })
    const { data: created, error: insertErr } = await supabase.from('meetings').insert(rows).select('id')
    if (insertErr) { setLoading(false); setError(guardContentError(insertErr) ? '' : insertErr.message); return }
    if (created && created.length > 0) {
      const codeRows = created.map((m: { id: string }) => ({ meeting_id: m.id, code: generateMeetingCode(), active: true, generated_by: user.id }))
      await supabase.from('meeting_codes').insert(codeRows)
    }
    setLoading(false); onCreated()
  }

  const inputStyle = { backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any, borderWidth: 1, borderColor: BORDER, borderRadius: theme.radius.control, height: 48, paddingHorizontal: 16, fontSize: 16, color: FG, fontFamily: SANS, ...(IS_WEB ? { outline: 'none' as any } : null) }


  return (
    // Centered, not a bottom sheet. This was the last `animationType="slide"` +
    // justifyContent:'flex-end' modal left in the app — the ⋯ / Rename / Delete
    // modals in this same file were converted earlier and this one was missed.
    // Reuses their MODAL_OVERLAY/MODAL_SHEET constants so the four agree.
    //
    // padding:0 with the padding moved onto the inner ScrollView: this form is
    // much taller than the other three (title, date, time, repeat toggle, week
    // count, error) and would overflow a fixed sheet on a short viewport. The
    // outer Pressable keeps the backdrop-dismiss the siblings have.
    <ModalSheet visible={true} onClose={onClose}
      footer={<>{/* ALL CAPS matches the app's action-button convention (SUBMIT /
                CANCEL / DELETE); these two were the odd Title Case pair.
                `loading ? '' : ...` was redundant — ModalBtn already swaps the
                label for a Spinner while loading. */}
            <ModalBtn label="CANCEL" variant="secondary" onPress={onClose} />
            <ModalBtn label="CREATE" variant="primary" onPress={handleCreate} loading={loading} /></>}
    >
          <View>  {/* one scroller per dialog: the sheet body scrolls (owner, 2026-12-03) */}
          <ModalTitle>New Meeting</ModalTitle>
          <FieldLabel spacing={{ top: 12, bottom: 4 }}>Title</FieldLabel>
          <TextInput style={inputStyle} value={title} onChangeText={setTitle} placeholder="e.g. Build Night" placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any} autoFocus />
          {/* iPhone round 2: the browser's own date and time pickers (an iPhone
              opens its native wheels); typed digits on native. Start and end sit
              side by side, stacked below ~420px like the project dates. */}
          <FieldLabel spacing={{ top: 12, bottom: 4 }}>Date</FieldLabel>
          <DateField value={date} onChange={setDate} testID="new-meeting-date" />
          <View style={{ flexDirection: stackTimes ? 'column' : 'row', gap: stackTimes ? 0 : 12 }}>
            <View style={{ flex: stackTimes ? undefined : 1, minWidth: 0 }}>
              <FieldLabel spacing={{ top: 12, bottom: 4 }}>Start</FieldLabel>
              <TimeField value={time} onChange={setTime} testID="new-meeting-start" />
            </View>
            <View style={{ flex: stackTimes ? undefined : 1, minWidth: 0 }}>
              <FieldLabel spacing={{ top: 12, bottom: 4 }}>End (optional)</FieldLabel>
              <TimeField
                value={endTime}
                onChange={setEndTime}
                testID="new-meeting-end"
              />
            </View>
          </View>
          <Text style={{ fontFamily: SANS, fontSize: 14, lineHeight: 20, color: cv('var(--muted)', theme.colors.textMid) as any, marginTop: 12 }}>
            The meeting closes at its end time, or 6 hours after it starts if there is none. Anyone still signed in is signed out then.
          </Text>
          <Pressable style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 16, marginBottom: 4 }} onPress={() => setRecurring(!recurring)}>
            <View style={{ width: 20, height: 20, borderRadius: theme.radius.tag, borderWidth: 1, borderColor: recurring ? cv('var(--border-str)', BORDER_STR) as any : BORDER, backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any, justifyContent: 'center', alignItems: 'center' }}>
              {recurring && <Text style={{ fontSize: 12, fontWeight: '700', color: cv('var(--fg)', FG) as any }}>✓</Text>}
            </View>
            <Text style={{ fontFamily: SANS, fontSize: 15, color: cv('var(--muted)', theme.colors.textMid) as any }}>Repeat weekly</Text>
          </Pressable>
          {recurring && (
            <View style={{ marginTop: 8 }}>
              <FieldLabel spacing={{ top: 12, bottom: 4 }}>Number of weeks</FieldLabel>
              <TextInput style={{ ...inputStyle, width: 80 }} value={weeks} onChangeText={setWeeks} keyboardType="number-pad" maxLength={2} />
            </View>
          )}
          {/* Same checkbox treatment as Repeat weekly above — deliberately not
              extracted into a shared component for two call sites in one modal. */}
          <Pressable style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 16, marginBottom: 4 }} onPress={() => setRsvpEnabled(!rsvpEnabled)}>
            <View style={{ width: 20, height: 20, borderRadius: theme.radius.tag, borderWidth: 1, borderColor: rsvpEnabled ? cv('var(--border-str)', BORDER_STR) as any : BORDER, backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any, justifyContent: 'center', alignItems: 'center' }}>
              {rsvpEnabled && <Text style={{ fontSize: 12, fontWeight: '700', color: cv('var(--fg)', FG) as any }}>✓</Text>}
            </View>
            <Text style={{ fontFamily: SANS, fontSize: 15, color: cv('var(--muted)', theme.colors.textMid) as any }}>Ask for RSVPs</Text>
          </Pressable>
          {!!error && <ModalError>{error}</ModalError>}
          </View>
</ModalSheet>
  )
}
