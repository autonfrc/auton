import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { ScrollBox } from './ScrollBox'
import React, { useEffect, useRef, useState } from 'react'
import { Modal, Platform, Pressable, ScrollView, Text, View } from 'react-native'
import { router } from 'expo-router'
import { useCloseOnRouteChange } from '../../lib/routeChange'
import { Panel } from './Panel'
import { StatusChip } from './StatusChip'
import { SubTeamDot } from './SubTeamDot'
import { Z } from '../../lib/zIndex'
import { theme } from '../../lib/theme'
import { cv } from '../../lib/cv'

// ── GANTT timeline (extracted from schedule.tsx in Phase 2, then rebuilt) ─────
// Shared by app/(app)/(team)/schedule.tsx and app/(app)/projects.tsx.
const IS_WEB = Platform.OS === 'web'
const MONO_LABEL = IS_WEB ? "'Monaspace Krypton', ui-monospace, monospace" : 'MonaspaceKrypton_400Regular'
const SANS       = IS_WEB ? "'Mona Sans', ui-sans-serif, system-ui, sans-serif" : 'MonaSans_400Regular'
const SANS_MED   = IS_WEB ? "'Mona Sans', ui-sans-serif, system-ui, sans-serif" : 'MonaSans_500Medium'


const BORDER      = '#2C3540'
const BORDER_STR  = '#3B4652'
const MUTED       = '#8A9099'
const MUTED_50    = MUTED + '80'
const FG          = '#E7ECF2'
const PANEL       = '#21282F'
const WARN        = '#E8920A'
const STEEL       = '#5B9BD5'

// Web-only, loaded lazily so the module still evaluates fine on native (no
// react-dom there). require() rather than a static import so Metro's native
// bundle never has to resolve the package at all. Typed `any` — this repo
// has no @types/react-dom, and adding one is out of this session's scope
// for a single createPortal call.
const ReactDOM: any = IS_WEB ? require('react-dom') : null

// (3a) Removed: windowSize/weekView state and the −/+ range expander. The
// chart is always exactly 1 month; only monthOffset (‹/›/TODAY) remains.
const GANTT_LABEL_W = 120   // fixed left gutter — never scrolls
const GANTT_ROW_H   = 52
const GANTT_BAR_H   = 26
// (3b) Bumped 22 -> 32 to fit the day/week tick labels along the top axis
// (was a month-label strip only; there's no month-boundary line to draw any
// more now that the window is always a single month).
const GANTT_HEAD_H  = 32
// Pinned "TASKS" row above the project bars — team-wide task-due counts by
// day, independent of any one project/sub-team. Shorter than a project row
// (GANTT_ROW_H): it's a summary strip, not a row with its own bar.
const GANTT_TASKS_ROW_H = 34
// Below this, a day column reads as an unlabeled sliver rather than a date —
// the axis scrolls horizontally instead of compressing further.
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const GANTT_MIN_DAY_WIDTH = 20
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
const TOOLTIP_W = 210

// Bar fill/border both carry the SUB-TEAM color now (GanttChart fix
// session, item 5) — fill at 0.85 opacity, border at full opacity, same
// hue. This supersedes the prior "border carries STATUS, fill carries
// SUB-TEAM" split; status is still shown in the tooltip's status chip.
export type GanttStatus = 'planning' | 'in_progress' | 'complete' | 'on_hold'
const STATUS_META: Record<GanttStatus, { label: string; varName: string; hex: string }> = {
  planning:    { label: 'PLANNING',    varName: 'var(--status-planning)', hex: '#5B8DEF' },
  in_progress: { label: 'IN PROGRESS', varName: 'var(--status-progress)', hex: '#58A6FF' },
  complete:    { label: 'COMPLETE',    varName: 'var(--status-complete)', hex: '#2ECC88' },
  on_hold:     { label: 'ON HOLD',     varName: 'var(--status-hold)',     hex: '#E8920A' },
}

export type GanttRow = {
  id: string
  title: string
  /** Sub-team color, or null when the project has no sub-team at all —
   *  GanttChart falls back to --steel in that case. Callers resolve a
   *  color-less sub-team through lib/theme.ts's getSubTeamColor() before
   *  building this row, so a non-null value here is always the final,
   *  already-ramp-resolved color to paint. */
  color: string | null
  /** Real dates, not day offsets — the window moves, so offsets are computed
   *  per render inside GanttChart rather than baked in here. */
  start: Date
  end: Date
  rangeLabel: string
  status: GanttStatus
  subTeamName: string | null
  taskDone: number
  taskTotal: number
}

/** One task in the TASKS row's day popover — status uses project_tasks'
 *  own vocabulary ('not_started'/'in_progress'/'complete'), not
 *  GanttStatus (project statuses), which is why this isn't GanttRow. */
export type GanttDayTask = {
  id: string
  title: string
  project_id: string
  project_title: string
  status: 'not_started' | 'in_progress' | 'complete'
}

/** Parse a bare `YYYY-MM-DD` (a Postgres `date`) as LOCAL components. Passing
 *  it to `new Date(string)` treats it as UTC midnight, which renders the
 *  previous day for anyone west of Greenwich — the same trap fmtDateRange in
 *  projects.tsx documents. */
export function parseDateOnly(d: string): Date | null {
  const [y, m, day] = d.split('-').map(Number)
  if (!y || !m || !day) return null
  return new Date(y, m - 1, day)
}

/** "Jun 1" / "Aug 15" — the tooltip's date range. */
export function fmtGanttDate(d: Date): string {
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export function daysBetween(a: Date, b: Date): number {
  return Math.round((b.getTime() - a.getTime()) / 86400000)
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n))
}

function pad2(n: number): string { return n < 10 ? `0${n}` : String(n) }

// (3e) Hover-capability detection, computed once at module load — the CSS
// "hover" media feature is the standard way to tell a mouse-driven browser
// apart from a touchscreen one (a touch-only phone/tablet browser reports
// hover:none even though IS_WEB is true there). Native has no such API and
// never has hover.
const HAS_HOVER = IS_WEB
  && typeof window !== 'undefined'
  && typeof window.matchMedia === 'function'
  && window.matchMedia('(hover: hover)').matches

// ── Tooltip content (shared by both render containers) ─────────────────────
function TooltipBody({ row, statusColor, statusLabel }: {
  row: GanttRow
  statusColor: string
  statusLabel: string
}) {
  return (
    <>
      <Text style={{ fontFamily: SANS, fontSize: 13, fontWeight: '600', color: cv('var(--fg)', FG) as any }} numberOfLines={2}>
        {row.title}
      </Text>
      <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>
        {row.rangeLabel}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
        <View style={{ paddingVertical: 2, paddingHorizontal: 6, borderWidth: 1, borderRadius: theme.radius.tag, borderColor: statusColor as any }}>
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: statusColor as any }}>
            {statusLabel}
          </Text>
        </View>
        {!!row.subTeamName && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 }}>
            <SubTeamDot color={row.color} size={7} />
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }} numberOfLines={1}>
              {row.subTeamName}
            </Text>
          </View>
        )}
      </View>
      <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>
        {row.taskTotal === 0 ? 'No tasks' : `${row.taskDone} of ${row.taskTotal} tasks complete`}
      </Text>
    </>
  )
}

const TOOLTIP_SHEET_STYLE = {
  width: TOOLTIP_W,
  padding: 10,
  gap: 4,
  borderWidth: 1,
  borderRadius: theme.radius.panel,
  borderColor: cv('var(--fg)', FG) as any,
  backgroundColor: cv('var(--panel)', PANEL) as any,
} as const

export function GanttChart({ rows, skippedNoDates, chartWidth, from, tasksByDate }: {
  rows: GanttRow[]
  skippedNoDates: number
  /** Usable width for the whole chart, label gutter included. */
  chartWidth: number
  /** Appended as ?from=<from> on the project-detail link this chart's bars
   *  navigate to, so the back button there knows where to return (item 5,
   *  Phase 2 nav-origin tracking). Each caller passes its own screen name —
   *  e.g. "schedule" or "projects". */
  from: string
  /** Team-wide tasks due on a given day (bare YYYY-MM-DD key), independent
   *  of which project/sub-team they belong to — powers the pinned TASKS
   *  row above the project bars. Optional: omit it and the row still
   *  renders, just with every day showing zero. project_id/status make
   *  each task in the day popover clickable (navigates to its project,
   *  highlighted) and let it show a status chip. */
  tasksByDate?: Record<string, GanttDayTask[]>
}) {
  const [monthOffset, setMonthOffset] = useState(0)
  const [openTip, setOpenTip] = useState<string | null>(null)
  // Portal/overlay tooltip positioning (GanttChart fix session, item 3).
  // Web: screen-space rect from getBoundingClientRect(), rendered via
  // ReactDOM.createPortal to document.body. Native: screen-space rect from
  // measureInWindow (the same primitive this app's other anchored popovers
  // already use — see scouting-data.tsx's EntryMenu — rather than onLayout,
  // which only reports LOCAL coordinates and can't position a root overlay).
  const [tipRect, setTipRect] = useState<{ left: number; top: number; width: number; height: number } | null>(null)
  const barNodes = useRef<Record<string, any>>({})
  // Parallel ref map for the TASKS row's per-day boxes — same measurement
  // technique as barNodes, keyed by date string instead of row id.
  const dayNodes = useRef<Record<string, any>>({})
  // The currently-open tooltip/popover's own portaled DOM node (web only) —
  // bar tooltip and day popover share this one ref since openTip makes them
  // mutually exclusive (never both open at once).
  const popoverElRef = useRef<any>(null)

  function openTooltip(id: string) {
    const node = barNodes.current[id]
    if (IS_WEB && node?.getBoundingClientRect) {
      const r = node.getBoundingClientRect()
      setTipRect({ left: r.left, top: r.top, width: r.width, height: r.height })
      setOpenTip(id)
    } else if (!IS_WEB && node?.measureInWindow) {
      node.measureInWindow((x: number, y: number, width: number, height: number) => {
        setTipRect({ left: x, top: y, width, height })
      })
      setOpenTip(id)
    } else {
      setOpenTip(id)
    }
  }

  // Day-box keys are prefixed ("day:2026-09-18") so they can never collide
  // with a row id (a uuid) in the shared openTip/tipRect state — one popover
  // mechanism serves both the bar tooltip and the TASKS row's day list.
  function openDayTooltip(dateKey: string) {
    const node = dayNodes.current[dateKey]
    const key = `day:${dateKey}`
    if (IS_WEB && node?.getBoundingClientRect) {
      const r = node.getBoundingClientRect()
      setTipRect({ left: r.left, top: r.top, width: r.width, height: r.height })
      setOpenTip(key)
    } else if (!IS_WEB && node?.measureInWindow) {
      node.measureInWindow((x: number, y: number, width: number, height: number) => {
        setTipRect({ left: x, top: y, width, height })
      })
      setOpenTip(key)
    } else {
      setOpenTip(key)
    }
  }

  function closeTooltip() {
    setOpenTip(null)
    setTipRect(null)
  }
  // Any route change closes it (owner, 2026-11-10): Projects stays mounted
  // under the next page, so an open preview would float over it.
  useCloseOnRouteChange(!!openTip, closeTooltip)

  // Outside-click dismissal (bug fix — the bar tooltip and day popover are
  // portaled straight to document.body, outside this component's own View
  // tree, so nothing else in the app naturally closes them). Previously the
  // ONLY close paths were: re-tapping the same trigger, tapping inside this
  // chart's own wrapping Pressable, an explicit month-nav button press, or
  // navigating INTO a task (which calls onClose itself). Any click genuinely
  // outside all of those — another nav tab, the page header, a different
  // section of the same page — left the portal floating on screen. Worse,
  // switching nav tabs uses router.push() (components/ui/BottomNav.tsx),
  // which backgrounds this screen rather than unmounting it, so the portal
  // node kept rendering on top of whatever the user navigated to next. A
  // real document-level listener, closing on any mousedown that lands
  // outside both the open popover and its own trigger, fixes both: it makes
  // "click anywhere else on the site closes it" literally true, and it
  // clears the state before/at the moment a nav click is even processed.
  useEffect(() => {
    if (!IS_WEB || !openTip) return
    function handleOutsideDown(e: MouseEvent) {
      const target = e.target as Node
      if (popoverElRef.current?.contains?.(target)) return
      const barNode = barNodes.current[openTip as string]
      if (barNode?.contains?.(target)) return
      const dayKey = openTip && openTip.startsWith('day:') ? openTip.slice(4) : null
      const dayNode = dayKey ? dayNodes.current[dayKey] : null
      if (dayNode?.contains?.(target)) return
      closeTooltip()
    }
    document.addEventListener('mousedown', handleOutsideDown)
    return () => document.removeEventListener('mousedown', handleOutsideDown)
  }, [openTip])

  const now = new Date()
  const anchorY = now.getFullYear()
  const anchorM = now.getMonth() + monthOffset
  const winStart = new Date(anchorY, anchorM, 1)
  // Actual displayed year/month, normalized by Date() itself — anchorY/anchorM
  // above are raw and can fall outside [this year]/[0,11] when paging many
  // months back or forward; winStart's own getters are always correct.
  const year = winStart.getFullYear()
  const month = winStart.getMonth()

  // ── Single dayWidth source of truth (GanttChart fix session, item 2) ──────
  // daysInMonth via "day 0 of next month" is correct for every case,
  // including leap-year February (28 vs 29) — day 0 of a month is always
  // the last day of the month before it.
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const winEnd = new Date(year, month, daysInMonth)
  const lastDayIndex = daysInMonth - 1

  const labelW = GANTT_LABEL_W
  const trackWidth = chartWidth - labelW
  // Every x-position and width in this chart derives from this one value —
  // dayTicks, gridlines, weekend shading, week-boundary lines, the TODAY
  // marker, and every bar's left/width all multiply off dayWidth alone.
  // Divided by 31 (the longest possible month), not daysInMonth — a 31-day
  // month then fills trackWidth exactly and every shorter month leaves a
  // little unused space on the right, rather than each month recomputing
  // its own (slightly wider) per-day size. Floored at GANTT_MIN_DAY_WIDTH
  // (legible at font-size 10) instead of the old 1.6px floor, which was
  // small enough to always "fit" but unreadable — below the floor the axis
  // now scrolls horizontally instead of shrinking further.
  const dayWidth = Math.max(GANTT_MIN_DAY_WIDTH, trackWidth / 31)
  const axisW = daysInMonth * dayWidth

  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const todayIn = today >= winStart && today <= winEnd
  const todayDayIndex = today.getDate() - 1
  const todayX = todayIn ? todayDayIndex * dayWidth + dayWidth / 2 : -1

  // Bar clamping: startDayIndex/endDayIndex are both 0-based day-of-month
  // offsets, clamped to [0, daysInMonth-1] so a bar that starts before this
  // month or ends after it still renders partially rather than being
  // dropped or drawn past the axis.
  const visible = rows
    .map(r => {
      const s = daysBetween(winStart, r.start)
      const e = daysBetween(winStart, r.end)
      if (e < 0 || s > lastDayIndex) return null
      return {
        row: r,
        startDayIndex: clamp(s, 0, lastDayIndex),
        endDayIndex: clamp(e, 0, lastDayIndex),
        // The milestone diamond marks a real deadline, so it is only drawn
        // where end_date genuinely falls inside the window — a clamped edge
        // is not a milestone. "Continues" is the opposite case: the bar's
        // real end lands AFTER this month, so the right edge was clamped.
        endsInWindow: e >= 0 && e <= lastDayIndex,
        continuesPastMonth: e > lastDayIndex,
      }
    })
    .filter(Boolean) as {
      row: GanttRow; startDayIndex: number; endDayIndex: number
      endsInWindow: boolean; continuesPastMonth: boolean
    }[]

  const windowLabel = `${MONTHS[winStart.getMonth()]} ${winStart.getFullYear()}`
  const outOfWindow = rows.length - visible.length
  const note = [
    `${rows.length} project${rows.length === 1 ? '' : 's'} with dates`,
    skippedNoDates > 0 ? `${skippedNoDates} without` : null,
    outOfWindow > 0 ? `${outOfWindow} out of range` : null,
  ].filter(Boolean).join(' · ')

  // (3b) Responsive tick tiers.
  const tier: 'desktop' | 'mid' | 'phone' = chartWidth >= 768 ? 'desktop' : chartWidth >= 480 ? 'mid' : 'phone'
  const dayTicks: { dayIndex: number; x: number; label: string | null; isWeekend: boolean; isSaturday: boolean; isToday: boolean }[] = []
  for (let d = 0; d < daysInMonth; d++) {
    const dayNumber = d + 1
    const date = new Date(year, month, dayNumber)
    const dow = date.getDay() // 0 = Sun, 6 = Sat
    const isWeekend = dow === 0 || dow === 6
    const isSaturday = dow === 6
    // Today's own tick always shows its real day number, overriding
    // whatever the tier would otherwise do (including phone tier's W#
    // labels) — the highlighted TODAY marker (below) needs an actual date
    // to highlight, not a week label.
    const isToday = todayIn && d === todayDayIndex
    let label: string | null = null
    if (isToday) label = String(dayNumber)
    else if (tier === 'desktop') label = String(dayNumber)
    else if (tier === 'mid') label = d % 3 === 0 ? String(dayNumber) : null
    // Phone tier (iPhone round 2, owner): each week is labelled with the
    // date it starts, Monday, e.g. "Nov 9" (was a rough "W1/W2"). The label
    // starts at its tick and runs over the next days, so it reads at the
    // phone's 20px day width.
    else label = dow === 1 ? `${MONTHS_SHORT[month]} ${dayNumber}` : null
    dayTicks.push({ dayIndex: d, x: d * dayWidth, label, isWeekend, isSaturday, isToday })
  }
  // On a phone, today's tick carries the full date too; a week label it would
  // overlap (within ~2.5 days) steps aside so the two never collide.
  if (tier === 'phone' && todayIn) {
    const t = dayTicks[todayDayIndex]
    t.label = `${MONTHS_SHORT[month]} ${todayDayIndex + 1}`
    for (const w of dayTicks) {
      if (w === t || w.label === null) continue
      if (Math.abs(w.x - t.x) < dayWidth * 2.6) w.label = null
    }
  }
  // Weekend column shading covers both Saturday and Sunday; the stronger
  // separator line is drawn only at the Friday->Saturday transition (the
  // start of each weekend), matching a real calendar week boundary — not
  // the previous "every 7 days from the 1st" approximation.
  const weekendCols = dayTicks.filter(t => t.isWeekend)
  const saturdayBoundaries = dayTicks.filter(t => t.isSaturday)

  // (3f) Phone-portrait rotate hint — physical screen orientation, not the
  // app's layout viewport (useWindowDimensions), since a narrow chartWidth
  // alone doesn't distinguish "phone in portrait" from "phone in a narrow
  // split-screen window."
  const showRotateHint = IS_WEB
    && chartWidth < 480
    && typeof window !== 'undefined'
    && !!window.screen
    && window.screen.height > window.screen.width

  const openRow = visible.find(v => v.row.id === openTip) ?? null
  const openDayKey = openTip && openTip.startsWith('day:') ? openTip.slice(4) : null
  const openDayTasks = openDayKey ? (tasksByDate?.[openDayKey] ?? []) : []

  // TASKS row — one box per day, looked up from tasksByDate by the bare
  // YYYY-MM-DD key (matches project_tasks.due_date's own format).
  const taskDayBoxes = dayTicks.map(t => {
    const dateKey = `${year}-${pad2(month + 1)}-${pad2(t.dayIndex + 1)}`
    return { dayIndex: t.dayIndex, x: t.x, dateKey, tasks: tasksByDate?.[dateKey] ?? [] }
  })

  return (
    <View>
      {/* Window controls + count label — the −/+ range expander is gone
          (3a); paging (‹/›) and TODAY are all that's left. */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
        <Pressable
          onPress={() => { setMonthOffset(o => o - 1); closeTooltip() }}
          style={({ pressed }) => ({
            paddingVertical: 5, paddingHorizontal: 10, borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control,
            borderColor: BUTTON_EDGE, opacity: pressed ? 0.7 : 1,
          })}
        >
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--fg)', FG) as any }}>‹</Text>
        </Pressable>
        <Text style={{
          fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5,
          color: cv('var(--fg)', FG) as any,
        }}>
          {windowLabel}
        </Text>
        <Pressable
          onPress={() => { setMonthOffset(o => o + 1); closeTooltip() }}
          style={({ pressed }) => ({
            paddingVertical: 5, paddingHorizontal: 10, borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control,
            borderColor: BUTTON_EDGE, opacity: pressed ? 0.7 : 1,
          })}
        >
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--fg)', FG) as any }}>›</Text>
        </Pressable>
        {monthOffset !== 0 && (
          <Pressable
            onPress={() => { setMonthOffset(0); closeTooltip() }}
            style={({ pressed }) => ({
              paddingVertical: 5, paddingHorizontal: 10, borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control,
              borderColor: BUTTON_EDGE, opacity: pressed ? 0.7 : 1,
            })}
          >
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>TODAY</Text>
          </Pressable>
        )}
      </View>

      {showRotateHint && (
        <Text style={{
          fontFamily: SANS, fontSize: 12, color: cv('var(--muted)', MUTED) as any, marginBottom: 8,
        }}>
          ↻ Rotate for best view
        </Text>
      )}

      <Text style={{
        fontFamily: SANS_MED, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
        color: cv('var(--muted)', MUTED) as any, marginBottom: 2,
      }}>
        {note}
      </Text>
      <Text style={{
        fontFamily: SANS_MED, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
        color: cv('var(--muted)', MUTED) as any, marginBottom: 8,
      }}>
        Showing projects only · Meetings appear in List view
      </Text>

      {visible.length === 0 ? (
        <Panel>
          <Text style={{
            fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5,
            color: cv('var(--muted-50)', MUTED_50) as any,
          }}>
            {rows.length === 0
              ? 'No projects with start and end dates set'
              : 'No projects fall inside this window'}
          </Text>
        </Panel>
      ) : (
        <Panel noPadBody>
          {/* Dismiss-on-tap-elsewhere (3e) — the row Pressables below call
              e.stopPropagation() on their own bar taps, so this only fires
              when the tap lands on empty row space, not on a bar. */}
          <Pressable onPress={closeTooltip} style={{ flexDirection: 'row' }}>
            {/* Fixed label gutter */}
            <View style={{
              width: labelW, flexShrink: 0,
              borderRightWidth: 1, borderRightColor: cv('var(--border)', BORDER) as any,
            }}>
              {/* Y-axis label — "TIMELINE" (Projects tab rebuild, item 6b;
                  was "PROJECTS", now redundant since this chart only renders
                  inside the Projects tab's TIMELINE view). Rows here are
                  exactly the caller's own ganttRows builder output. */}
              <View style={{
                height: GANTT_HEAD_H, justifyContent: 'flex-end', paddingHorizontal: 10, paddingBottom: 9,
                borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
              }}>
                <Text style={{
                  fontFamily: MONO_LABEL, fontSize: 10, fontWeight: '600', letterSpacing: 0.5,
                  color: cv('var(--muted)', MUTED) as any,
                }}>
                  TIMELINE
                </Text>
              </View>
              {/* TASKS row label — the pinned row's counts are team-wide
                  task due-dates, not tied to any one project below. */}
              <View style={{
                height: GANTT_TASKS_ROW_H, flexDirection: 'row', alignItems: 'center',
                paddingHorizontal: 10,
                borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
              }}>
                <Text style={{
                  fontFamily: MONO_LABEL, fontSize: 10, fontWeight: '600', letterSpacing: 0.5,
                  color: cv('var(--muted)', MUTED) as any,
                }}>
                  TASKS
                </Text>
              </View>
              {visible.map((v, i) => (
                <View
                  key={v.row.id}
                  style={{
                    height: GANTT_ROW_H, flexDirection: 'row', alignItems: 'center', gap: 6,
                    paddingHorizontal: 10,
                    backgroundColor: (i % 2 === 1 ? cv('var(--bg-40)', 'rgba(26,29,35,0.4)') : 'transparent') as any,
                  }}
                >
                  <View style={{
                    width: 8, height: 8, borderRadius: theme.radius.full, flexShrink: 0,
                    backgroundColor: (v.row.color || cv('var(--steel)', STEEL)) as any,
                  }} />
                  <Text
                    style={{
                      fontFamily: SANS_MED, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
                      color: cv('var(--fg)', FG) as any, flex: 1, minWidth: 0,
                    }}
                    numberOfLines={1}
                    ellipsizeMode="tail"
                  >
                    {v.row.title}
                  </Text>
                </View>
              ))}
            </View>

            {/* Time axis — condensed to fit up to 31 days in trackWidth
                (see dayWidth above); when it still doesn't fit (a narrow
                viewport, or trackWidth under-estimating the real rendered
                width), this scrolls horizontally instead of clipping. */}
            <ScrollView
              horizontal
              // Window scrolling: a sideways flick at the axis's end stays here.
              {...({ dataSet: { wsContain: 'x' } } as object)}
              showsHorizontalScrollIndicator
              style={{ width: trackWidth }}
              contentContainerStyle={{ width: axisW }}
            >
            <View style={{ width: axisW }}>
              <View style={{
                height: GANTT_HEAD_H,
                borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
              }}>
                {dayTicks.map(t => t.label !== null && (
                  <Text
                    key={t.dayIndex}
                    numberOfLines={1}
                    style={{
                      position: 'absolute', top: 10,
                      // Phone tier: a dated week label starts at its tick and
                      // may run over the next days; other tiers centre a day number.
                      ...(tier === 'phone'
                        ? { left: t.x + 2, width: dayWidth * 3, textAlign: 'left' as const }
                        : { left: t.x, width: dayWidth, textAlign: 'center' as const }),
                      fontFamily: SANS, fontSize: 10, letterSpacing: 0.2,
                      // Today's date is white + bold instead of the usual
                      // muted grey — the highlight that used to be a
                      // full-height line is now carried by the date itself
                      // plus the column outline below.
                      fontWeight: t.isToday ? '700' : '400',
                      color: (t.isToday ? '#FFFFFF' : cv('var(--muted)', MUTED)) as any,
                    }}
                  >
                    {t.label}
                  </Text>
                ))}
              </View>

              {/* TASKS row — one box per day. Boxes with at least one task
                  due are bordered/filled and clickable, opening a popover
                  listing them; empty days render an inert, faintly-bordered
                  box with no number — never a Pressable, so there's nothing
                  to tap. */}
              <View style={{
                height: GANTT_TASKS_ROW_H,
                borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
              }}>
                {taskDayBoxes.map(d => {
                  const count = d.tasks.length
                  const hasCount = count > 0
                  const dayKey = `day:${d.dateKey}`
                  const isOpen = openTip === dayKey
                  const boxStyle = {
                    position: 'absolute' as const,
                    left: d.x + 2, top: 4, width: dayWidth - 4, bottom: 4,
                    borderWidth: 1, borderRadius: theme.radius.control,
                    borderColor: (hasCount ? cv('var(--border-str)', BORDER_STR) : cv('var(--border)', BORDER)) as any,
                    backgroundColor: (isOpen
                      ? 'rgba(255,255,255,0.12)'
                      : hasCount ? 'rgba(255,255,255,0.05)' : 'transparent') as any,
                    alignItems: 'center' as const, justifyContent: 'center' as const,
                  }
                  const countLabel = hasCount ? (
                    <Text style={{ fontFamily: MONO_LABEL, fontSize: 10, fontWeight: '700', color: cv('var(--fg)', FG) as any }}>
                      {count}
                    </Text>
                  ) : null
                  if (!hasCount) {
                    return <View key={d.dayIndex} style={boxStyle} />
                  }
                  return (
                    <Pressable
                      key={d.dayIndex}
                      ref={(node: any) => { dayNodes.current[d.dateKey] = node }}
                      onPress={(e: any) => {
                        e?.stopPropagation?.()
                        if (isOpen) closeTooltip()
                        else openDayTooltip(d.dateKey)
                      }}
                      style={boxStyle}
                    >
                      {countLabel}
                    </Pressable>
                  )
                })}
              </View>

              {/* Day gridlines + weekend shading + week-boundary lines +
                  zebra row striping — ONE pass below the header, spanning
                  every row continuously (not duplicated per row, not
                  clipped to a single row's height). Rows below render with
                  no background of their own so this is the only place
                  striping is drawn; bars/text still paint above it since
                  it comes first in source order and nothing here sets an
                  explicit zIndex. This overlay's own top stays at
                  GANTT_HEAD_H (not shifted for the TASKS row) so the
                  gridlines/weekend shading it draws extend continuously
                  through the TASKS row too — only the zebra stripes and row
                  divider below, which are keyed to PROJECT row index, are
                  offset by GANTT_TASKS_ROW_H to land on the actual project
                  rows, which start that much lower now. */}
              <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: GANTT_HEAD_H, bottom: 0 }}>
                {visible.map((v, i) => i % 2 === 1 && (
                  <View
                    key={`zebra-${v.row.id}`}
                    style={{
                      position: 'absolute', left: 0, right: 0,
                      top: GANTT_TASKS_ROW_H + i * GANTT_ROW_H, height: GANTT_ROW_H,
                      backgroundColor: cv('var(--bg-40)', 'rgba(26,29,35,0.4)') as any,
                    }}
                  />
                ))}
                {weekendCols.map(t => (
                  <View
                    key={`we-${t.dayIndex}`}
                    style={{
                      position: 'absolute', left: t.x, top: 0, bottom: 0, width: dayWidth,
                      backgroundColor: 'rgba(255,255,255,0.04)',
                    }}
                  />
                ))}
                {dayTicks.map(t => (
                  <View
                    key={`gl-${t.dayIndex}`}
                    style={{
                      position: 'absolute', left: t.x, top: 0, bottom: 0, width: 1,
                      backgroundColor: cv('var(--border)', BORDER) as any,
                    }}
                  />
                ))}
                {saturdayBoundaries.map(t => (
                  <View
                    key={`wk-${t.dayIndex}`}
                    style={{
                      position: 'absolute', left: t.x, top: 0, bottom: 0, width: 1,
                      backgroundColor: cv('var(--border-str)', BORDER_STR) as any,
                    }}
                  />
                ))}
                {/* Row divider — every row, matching the original per-row
                    borderBottomWidth:1 this replaces (no exception for the
                    last row there either). */}
                {visible.map((v, i) => (
                  <View
                    key={`rowline-${v.row.id}`}
                    style={{
                      position: 'absolute', left: 0, right: 0,
                      top: GANTT_TASKS_ROW_H + (i + 1) * GANTT_ROW_H - 1, height: 1,
                      backgroundColor: cv('var(--border)', BORDER) as any,
                    }}
                  />
                ))}
              </View>

              {visible.map((v, i) => {
                const x = v.startDayIndex * dayWidth
                const w = Math.max(4, (v.endDayIndex - v.startDayIndex + 1) * dayWidth)
                const pct = v.row.taskTotal === 0
                  ? 0
                  : Math.round((v.row.taskDone / v.row.taskTotal) * 100)
                const meta = STATUS_META[v.row.status]
                const statusColor = cv(meta.varName, meta.hex)
                const baseColor = v.row.color || cv('var(--steel)', STEEL)
                const open = openTip === v.row.id
                const href = `/(app)/project/${v.row.id}?from=${from}` as any
                return (
                  <Pressable
                    key={v.row.id}
                    onPress={closeTooltip}
                    style={{ height: GANTT_ROW_H }}
                  >
                    {/* Black outline wrapper (targeted fixes session, item
                        2) — a separate outer View rather than a boxShadow
                        (RN has no boxShadow on native). Sized 3px larger
                        than the bar on each axis and shifted -1.5px in
                        left/top: RN's border sizing shrinks the content box
                        by borderWidth on each side (border-box), so the
                        inner Pressable below — unchanged, still exactly
                        x/w/GANTT_BAR_H — lands in the exact same pixel rect
                        it always has, now ringed by a 1.5px black outline. */}
                    <View
                      style={{
                        position: 'absolute',
                        left: x - 1.5, width: w + 3,
                        top: (GANTT_ROW_H - GANTT_BAR_H) / 2 - 1.5,
                        height: GANTT_BAR_H + 3,
                        borderRadius: theme.radius.control + 1.5,
                        borderWidth: 1.5,
                        borderColor: 'rgba(0,0,0,0.6)',
                      }}
                    >
                      <Pressable
                        ref={(node: any) => { barNodes.current[v.row.id] = node }}
                        onPress={(e: any) => {
                          e?.stopPropagation?.()
                          // Desktop (real hover available): hover already
                          // shows the tooltip, so a click navigates straight
                          // through. Touch (mobile web or native): first tap
                          // shows the tooltip, a second tap on the same bar
                          // navigates; tapping elsewhere (the row's own
                          // onPress above) dismisses without navigating.
                          // Navigating from the bar closes its preview first.
                          if (HAS_HOVER) { closeTooltip(); router.push(href); return }
                          if (open) { closeTooltip(); router.push(href) }
                          else openTooltip(v.row.id)
                        }}
                        style={({ pressed }) => ({
                          width: '100%', height: '100%',
                          borderRadius: theme.radius.control,
                          // Fill + border both carry the SUB-TEAM color now
                          // (item 5) — border full opacity, fill 0.85. Status
                          // is shown in the tooltip's own chip instead.
                          borderWidth: 2,
                          borderColor: baseColor as any,
                          overflow: 'hidden',
                          opacity: pressed ? 0.75 : 1,
                        })}
                        {...(HAS_HOVER
                          ? { onMouseEnter: () => openTooltip(v.row.id), onMouseLeave: closeTooltip }
                          : null)}
                      >
                        <View style={{
                          position: 'absolute', left: 0, right: 0, top: 0, bottom: 0,
                          backgroundColor: baseColor as any, opacity: 0.85,
                        }} />
                        {pct > 0 && (
                          <View style={{
                            position: 'absolute', left: 0, top: 0, bottom: 0,
                            width: `${pct}%`,
                            backgroundColor: baseColor as any,
                          }} />
                        )}
                      </Pressable>
                    </View>

                    {v.endsInWindow && (
                      <Text
                        pointerEvents="none"
                        style={{
                          position: 'absolute', left: x + w - 6, top: 2,
                          fontSize: 12, lineHeight: 12,
                          color: cv('var(--warn)', WARN) as any,
                        }}
                      >
                        ◆
                      </Text>
                    )}

                    {/* "Continues" affordance (item 2) — the project's real
                        end_date is after this month's last day, so the bar
                        was clamped at the right edge. Distinct from the
                        milestone ◆ above (mutually exclusive: a bar either
                        ends in-window or continues past it, never both). */}
                    {v.continuesPastMonth && (
                      <Text
                        pointerEvents="none"
                        style={{
                          position: 'absolute',
                          left: x + w - 12,
                          top: (GANTT_ROW_H - GANTT_BAR_H) / 2,
                          height: GANTT_BAR_H, lineHeight: GANTT_BAR_H,
                          fontSize: 10,
                          color: cv('var(--fg)', FG) as any,
                        }}
                      >
                        ›
                      </Text>
                    )}
                  </Pressable>
                )
              })}

              {todayIn && (
                // Today's column is outlined in white instead of a
                // full-height line — the date number above (now white/bold)
                // already carries the "today" signal, so a floating TODAY
                // label would be redundant. left/width match dayTicks' own
                // x/dayWidth for this column exactly (todayX is the
                // column's CENTER, so this is todayX - dayWidth/2).
                <View
                  pointerEvents="none"
                  style={{
                    position: 'absolute',
                    left: todayX - dayWidth / 2, top: GANTT_HEAD_H, bottom: 0, width: dayWidth,
                    borderWidth: 2, borderColor: '#FFFFFF',
                  }}
                />
              )}
            </View>
            </ScrollView>
          </Pressable>
        </Panel>
      )}

      {/* Tooltip — portal/overlay render (item 3), never a child of the row's
          own stacking context, so it can never be clipped by Panel's
          overflow:hidden or painted over by a sibling row. */}
      {renderTooltipPortal(openRow, tipRect, closeTooltip, popoverElRef)}
      {!!openDayKey && renderDayTasksPopover(openDayKey, openDayTasks, tipRect, closeTooltip, from, popoverElRef)}
    </View>
  )
}

/** Renders the open tooltip, if any, via a web portal or a native Modal —
 *  kept as a plain function (not a component) so it can return null cleanly
 *  and sit at the end of GanttChart's JSX without its own component
 *  boundary complicating the refs/state above. */
function renderTooltipPortal(
  openRow: { row: GanttRow; endsInWindow: boolean } | null,
  tipRect: { left: number; top: number; width: number; height: number } | null,
  onClose: () => void,
  popoverElRef: React.MutableRefObject<any>,
) {
  if (!openRow || !tipRect) return null
  const meta = STATUS_META[openRow.row.status]
  const statusColor = cv(meta.varName, meta.hex)

  if (IS_WEB) {
    if (!ReactDOM || typeof document === 'undefined') return null
    const winW = typeof window !== 'undefined' ? window.innerWidth : 1024
    const winH = typeof window !== 'undefined' ? window.innerHeight : 768
    const tooltipH = 100 // rough estimate — enough to clamp against the top edge
    // Vertical: prefer above the bar; if that would clip at the top, render
    // below it instead.
    const spaceAbove = tipRect.top
    const renderBelow = spaceAbove < tooltipH + 8
    const top = renderBelow ? tipRect.top + tipRect.height + 6 : tipRect.top - tooltipH - 6
    // Horizontal: start aligned with the bar's left edge; shift left if that
    // would clip at the right edge of the viewport.
    let left = tipRect.left
    if (left + TOOLTIP_W > winW - 8) left = winW - TOOLTIP_W - 8
    if (left < 8) left = 8
    // React.createElement('div', ...) rather than JSX <div> — matches this
    // codebase's established pattern for raw web-only DOM elements (see
    // projects.tsx's FeatureButton, BottomNav.tsx) rather than mixing RN
    // and DOM JSX tags in the same return.
    return ReactDOM.createPortal(
      React.createElement(
        'div',
        {
          ref: popoverElRef,
          'data-layer': 'pop', 'data-state': 'in',
          style: {
            position: 'fixed', left, top: Math.max(8, Math.min(top, winH - 8)),
            zIndex: Z.popover, pointerEvents: 'none',
          },
        },
        // Grows from the bar it describes (below it, or above it).
        <View {...({ dataSet: { pop: '1' } } as object)} style={[TOOLTIP_SHEET_STYLE as any, { transformOrigin: renderBelow ? 'top left' : 'bottom left' }]}>
          <TooltipBody row={openRow.row} statusColor={statusColor} statusLabel={meta.label} />
        </View>,
      ),
      document.body,
    )
  }

  // Native — a transparent, non-dismissing-on-its-own Modal (the row's own
  // onPress already handles dismiss-on-tap-elsewhere; this overlay itself
  // is non-interactive so taps pass through to it).
  return (
    <Modal transparent visible animationType="none" onRequestClose={onClose}>
      <View pointerEvents="box-none" style={{ flex: 1 }}>
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: Math.max(8, Math.min(tipRect.left, 400)),
            top: Math.max(8, tipRect.top - 108),
            ...TOOLTIP_SHEET_STYLE,
          }}
        >
          <TooltipBody row={openRow.row} statusColor={statusColor} statusLabel={meta.label} />
        </View>
      </View>
    </Modal>
  )
}

const DAY_SHEET_W = 240

/** Renders the TASKS row's day popover — the same portal/Modal technique as
 *  renderTooltipPortal, but interactive (not pointerEvents:'none') and
 *  scrollable, since this is a click-triggered list a user might want to
 *  read through, not a hover preview. Kept as its own function rather than
 *  folded into renderTooltipPortal: the content and dismiss behavior are
 *  different enough (a scrollable task list vs. a single row's fixed-size
 *  info) that sharing one function would mean branching through most of it. */
function renderDayTasksPopover(
  dateKey: string,
  tasks: GanttDayTask[],
  tipRect: { left: number; top: number; width: number; height: number } | null,
  onClose: () => void,
  from: string,
  popoverElRef: React.MutableRefObject<any>,
) {
  if (!tipRect) return null
  const date = parseDateOnly(dateKey)
  const label = date ? fmtGanttDate(date) : dateKey

  function goToTask(t: GanttDayTask) {
    onClose()
    // highlightTask flashes and (on web) scrolls to that row on arrival —
    // see project/[id].tsx's TaskRow. from carries through the same
    // nav-origin tracking every other link off this chart already uses.
    router.push(`/(app)/project/${t.project_id}?from=${from}&highlightTask=${t.id}` as any)
  }

  const body = (
    <>
      <Text style={{ fontFamily: SANS, fontSize: 13, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>
        {label} · {tasks.length} task{tasks.length === 1 ? '' : 's'} due
      </Text>
      <View style={{ gap: 8, marginTop: 6 }}>
        {tasks.map(t => (
          <Pressable
            key={t.id}
            onPress={() => goToTask(t)}
            style={({ pressed }) => ({
              flexDirection: 'row', alignItems: 'center', gap: 8,
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ fontFamily: SANS, fontSize: 12, color: cv('var(--fg)', FG) as any }} numberOfLines={1}>
                {t.title}
              </Text>
              <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }} numberOfLines={1}>
                {t.project_title}
              </Text>
            </View>
            {/* Status shown to the right of the task — same StatusChip
                every other status badge in the app uses, not a one-off. */}
            <StatusChip status={t.status} />
          </Pressable>
        ))}
      </View>
    </>
  )

  const sheetStyle = {
    width: DAY_SHEET_W,
    maxHeight: 260,
    padding: 10,
    borderWidth: 1,
    borderRadius: theme.radius.panel,
    borderColor: cv('var(--fg)', FG) as any,
    backgroundColor: cv('var(--panel)', PANEL) as any,
  } as const

  if (IS_WEB) {
    if (!ReactDOM || typeof document === 'undefined') return null
    const winW = typeof window !== 'undefined' ? window.innerWidth : 1024
    const winH = typeof window !== 'undefined' ? window.innerHeight : 768
    const estH = Math.min(260, 50 + tasks.length * 34)
    const spaceAbove = tipRect.top
    const renderBelow = spaceAbove < estH + 8
    const top = renderBelow ? tipRect.top + tipRect.height + 6 : tipRect.top - estH - 6
    let left = tipRect.left
    if (left + DAY_SHEET_W > winW - 8) left = winW - DAY_SHEET_W - 8
    if (left < 8) left = 8
    return ReactDOM.createPortal(
      React.createElement(
        'div',
        { ref: popoverElRef, 'data-layer': 'pop', 'data-state': 'in', style: { position: 'fixed', left, top: Math.max(8, Math.min(top, winH - 8)), zIndex: Z.popover } },
        <View {...({ dataSet: { pop: '1' } } as object)} style={[sheetStyle as any, { maxHeight: undefined, transformOrigin: renderBelow ? 'top left' : 'bottom left' }]}><ScrollBox maxHeight={238}>{body}</ScrollBox></View>,
      ),
      document.body,
    )
  }

  // Native — unlike the bar tooltip, this popover IS the dismiss target:
  // there's no equivalent of "the row's own onPress already handles it,"
  // since tapping elsewhere on the TASKS row (an empty day) isn't wired to
  // close it. The outer Pressable closes on any outside tap; the inner one
  // stops that propagation so tapping the list itself doesn't dismiss it.
  return (
    <Modal transparent visible animationType="none" onRequestClose={onClose}>
      <Pressable style={{ flex: 1 }} onPress={onClose}>
        <Pressable
          onPress={(e: any) => e?.stopPropagation?.()}
          style={{
            position: 'absolute',
            left: Math.max(8, Math.min(tipRect.left, 400)),
            top: Math.max(8, tipRect.top - 120),
            ...sheetStyle,
          }}
        >
          <ScrollView>{body}</ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  )
}
