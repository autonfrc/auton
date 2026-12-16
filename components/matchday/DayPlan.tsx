// Match Day: the Day Plan and My Schedule tabs (owner, 2026-11-19; migration
// 176). Day Plan layout (owner, 2026-12-03, round 2 approved):
//   - 1200 and wider, a grid of equal, flexible lanes (no sideways scrolling),
//     100px an hour, from the first block to the last;
//   - blocks never sit side by side: overlapping blocks become one full-width
//     group, each block one line at its own time (lib/dayPlan.ts layoutUnits);
//   - blocks under 30 minutes are one line, title then start time (the time
//     is never cut); neutral lanes and blocks, blue only for the now line;
//   - a tap shows the details beside the block on a raised surface with a
//     pointer (DetailsPopover), or the standard dialog in the list view;
//   - narrower, one list in time order with hour headings.
// Editing: the team admin, mentors and student leads with Projects &
// Scouting (the database enforces the same rule). Our matches come from the
// event schedule and scouting from Assignments: shown here, never copied.
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Platform, Pressable, ScrollView, Text, View } from 'react-native'
import { router } from 'expo-router'
import { theme } from '../../lib/theme'
import { SANS, MONO_DATA, MONO_LABEL, BUTTON_TEXT, TAG_TEXT, FIELD_LABEL_TEXT, CAPS_TITLE, CAPS_LABEL, VALUE_TEXT } from '../../lib/fonts'
import { MotionModal } from '../ui/MotionModal'
import { useSsrSafeWindowDimensions } from '../../lib/useHydrated'
import { BUTTON_EDGE, BUTTON_FILL, BUTTON_FILL_ACTIVE } from '../../lib/buttonStyles'
import { PANEL_TITLE } from '../ui/Panel'
import { ModalSheet } from '../ui/ModalSheet'
import { ModalBtn } from '../ui/ModalBtn'
import { TextInput } from '../ui/TextInput'
import { MemberPicker } from '../ui/MemberPicker'
import { roleLabel } from '../../lib/access'
import { SkeletonBar } from '../ui/SkeletonBar'
import {
  GROUP_BY_KEY, PLAN_GROUPS, axisRange, clock, conflictsFor, dateInZone, dayChip, firstName, layoutUnits,
  minutesInZone, nowAndNext, parseClock, peopleSummary, personDay, scoutingWindows, stationOf, zonedToIso,
  type AssignmentLite, type DayItem, type GroupRow, type LaneUnit, type MatchLite, type PlanBlock, type PlanGroup,
} from '../../lib/dayPlan'
import { CONTENT_BLOCKED, type useDayPlan } from '../../lib/useDayPlan'
import { cv } from '../../lib/cv'
import { formatDurationMinutes } from '../../supabase/functions/_shared/duration'
type ViewRef_View = React.ComponentRef<typeof View>

const IS_WEB = Platform.OS === 'web'
const FG = cv('var(--fg)', '#E3E5E6') as any
const MUTED = cv('var(--muted)', '#9A9EA3') as any
const LOW = cv('var(--text-low)', '#808488') as any
const BORDER = cv('var(--border)', '#2C2E31') as any
const BORDER_STR = cv('var(--border-str)', '#44484C') as any
const PANEL = cv('var(--panel)', '#181A1C') as any
const RAISED = cv('var(--panel-raised)', '#1E2123') as any
const INSET = cv('var(--bg)', '#0C0D0F') as any
const SELECTED = cv('var(--secondary)', '#2E3640') as any
const LIVE = cv('var(--live)', '#58A6FF') as any
const WARN = cv('var(--warn)', '#E8920A') as any
const SUNK = cv('var(--panel-sunk)', '#111315') as any
// Floating details (owner, 2026-12-03): lighter than the panel and the blocks.
const FLOAT = cv('var(--panel-float)', '#26292D') as any
const RED = '#CC3333'
const BLUE = '#2266CC'

export type Plan = ReturnType<typeof useDayPlan>


type LaneEntry = {
  id: string; start: number; end: number
  kind: 'block' | 'match' | 'scouting'
  block?: PlanBlock; match?: MatchLite; window?: ReturnType<typeof scoutingWindows>[number]
}

// ── Small pieces ──────────────────────────────────────────────────────────────

function Chip({ label, active, onPress, testID, dot, disabled }: { label: string; active?: boolean; onPress: () => void; testID?: string; dot?: string; disabled?: boolean }) {
  return (
    <Pressable
      onPress={disabled ? undefined : onPress}
      disabled={disabled}
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected: !!active, disabled: !!disabled }}
      style={({ hovered }: any) => ({
        height: 34, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 6,
        borderWidth: 1, borderColor: BUTTON_EDGE, borderRadius: theme.radius.control,
        backgroundColor: active ? BUTTON_FILL_ACTIVE : BUTTON_FILL, opacity: disabled ? 0.5 : 1,
        ...(hovered && !active ? { filter: 'brightness(1.12)' } as object : null),
      })}
    >
      {!!dot && <View style={{ width: 8, height: 8, borderRadius: theme.radius.full, backgroundColor: dot }} />}
      <Text style={{ ...BUTTON_TEXT, textTransform: 'uppercase', color: active ? FG : MUTED }} numberOfLines={1}>{label}</Text>
    </Pressable>
  )
}

function Dot({ color }: { color: string }) {
  return <View style={{ width: 8, height: 8, borderRadius: theme.radius.full, backgroundColor: color, flexShrink: 0 }} />
}

function AllianceBar({ station }: { station?: string | null }) {
  const red = (station ?? '').startsWith('Red')
  return <View style={{ width: 4, height: 16, borderRadius: theme.radius.tag, backgroundColor: red ? RED : BLUE, flexShrink: 0 }} />
}

function PanelHead({ title, right, live }: { title: string; right?: string; live?: boolean }) {
  return (
    <View style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: 16, backgroundColor: RAISED, borderBottomWidth: 1, borderBottomColor: BORDER }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 1, minWidth: 0 }}>
        {live && <View style={{ width: 8, height: 8, borderRadius: theme.radius.full, backgroundColor: LIVE }} />}
        <Text style={PANEL_TITLE} numberOfLines={1}>{title}</Text>
      </View>
      {!!right && <Text style={{ fontFamily: MONO_DATA, fontSize: 12, color: MUTED, flexShrink: 0 }} numberOfLines={1}>{right}</Text>}
    </View>
  )
}

function Box({ children, style }: { children: React.ReactNode; style?: object }) {
  return (
    <View style={[{ backgroundColor: PANEL, borderWidth: 1, borderColor: BORDER, borderRadius: theme.radius.panel, overflow: 'hidden' }, style]}>
      {children}
    </View>
  )
}

function DayChips({ days, day, setDay, onAddDay }: { days: string[]; day: string; setDay: (d: string) => void; onAddDay?: (d: string) => void }) {
  const [picking, setPicking] = useState(false)
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
      {days.map((d) => <Chip key={d} label={dayChip(d)} active={d === day} onPress={() => setDay(d)} testID={`plan-day-${d}`} />)}
      {/* No event (owner, 2026-11-19): plan any date. */}
      {!!onAddDay && (picking && IS_WEB
        ? React.createElement('input', {
            type: 'date', autoFocus: true, 'aria-label': 'Plan date',
            onChange: (e: { target: { value: string } }) => { if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) { onAddDay(e.target.value); setPicking(false) } },
            onBlur: () => setPicking(false),
            style: { height: 32, padding: '0 8px', fontFamily: 'inherit', fontSize: 14, color: 'var(--fg)', background: 'var(--panel-inset)', border: '1px solid var(--border-str)', borderRadius: theme.radius.control, colorScheme: 'dark' },
          })
        : <Chip label="+ OTHER DATE" onPress={() => setPicking(true)} testID="plan-day-other" />)}
    </View>
  )
}

/** The days to offer and the one to show first: today if it is an event day. */
export function usePlanDay(plan: Plan): [string[], string, (d: string) => void, (d: string) => void] {
  const today = dateInZone(Date.now(), plan.event.tz)
  const [extra, setExtra] = useState<string[]>([])
  // With no event, today is always offered, plus any date picked (owner, 2026-11-19).
  const base = plan.days.length ? plan.days : [today]
  const days = Array.from(new Set([...base, ...extra, ...(plan.event.start ? [] : [today])])).sort()
  const [day, setDay] = useState<string>('')
  const shown = day && days.includes(day) ? day : (days.includes(today) ? today : days[0])
  const addDay = (d: string) => { setExtra((x) => (x.includes(d) ? x : [...x, d])); setDay(d) }
  return [days, shown, setDay, addDay]
}

function useNow(ms = 30_000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(t) }, [ms])
  return now
}

// ── Day Plan tab ──────────────────────────────────────────────────────────────

export function DayPlanTab({ plan, matches, ourTeam, canEdit, width, eventKey }: {
  plan: Plan; matches: MatchLite[]; ourTeam: number; canEdit: boolean; width: number; eventKey: string
}) {
  const [days, day, setDay, addDay] = usePlanDay(plan)
  const tz = plan.event.tz
  // The grid needs room for its lanes: below 1200 (phones and iPads beside the
  // sidebar) the agenda list reads better than a sideways-scrolling grid.
  const phone = width < 1200
  const rail = canEdit && width >= 1280
  const [editing, setEditing] = useState<{ block: PlanBlock | null; startMin?: number; grp?: PlanGroup } | null>(null)
  const [viewing, setViewing] = useState<LaneEntry | null>(null)
  const [anchor, setAnchor] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const [filter, setFilter] = useState<PlanGroup | 'all'>('all')
  const [copyErr, setCopyErr] = useState('')
  const [copying, setCopying] = useState(false)
  const now = useNow()

  const dayBlocks = useMemo(() => plan.blocks.filter((b) => b.day === day), [plan.blocks, day])
  const ourMatches = useMemo(() => matches.filter((m) => m.time && dateInZone(m.time * 1000, tz) === day && (m.red.includes(`frc${ourTeam}`) || m.blue.includes(`frc${ourTeam}`))), [matches, tz, day, ourTeam])
  const windows = useMemo(() => scoutingWindows(plan.assignments, matches, day, tz), [plan.assignments, matches, day, tz])

  const lanes = useMemo(() => {
    const byLane: Record<string, LaneEntry[]> = {}
    for (const g of PLAN_GROUPS) byLane[g.key] = []
    for (const b of dayBlocks) byLane[b.grp].push({ id: b.id, start: minutesInZone(b.starts_at, tz), end: Math.max(minutesInZone(b.starts_at, tz) + 1, minutesInZone(b.ends_at, tz) || 1440), kind: 'block', block: b })
    for (const m of ourMatches) { const s = minutesInZone(m.time! * 1000, tz); byLane.drive.push({ id: `match:${m.key}`, start: s, end: s + 8, kind: 'match', match: m }) }
    windows.forEach((w, i) => { const s = minutesInZone(w.start, tz); byLane.scouting.push({ id: `scout:${i}`, start: s, end: s + Math.max(10, Math.round((w.end - w.start) / 60000)), kind: 'scouting', window: w }) })
    return byLane
  }, [dayBlocks, ourMatches, windows, tz])

  const axis = useMemo(() => axisRange(Object.values(lanes).flat()), [lanes])
  const prevDay = days[days.indexOf(day) - 1]
  const canCopy = canEdit && !!prevDay && plan.blocks.some((b) => b.day === prevDay) && dayBlocks.length === 0

  // A tap shows the details (owner, 2026-12-03): beside the block on the grid,
  // the standard dialog in the list; editors go on to EDIT from there.
  const open = (e: LaneEntry, el?: ViewRef_View | null) => {
    setEditing(null)
    if (!phone && el && typeof (el as any).measureInWindow === 'function') {
      ;(el as any).measureInWindow((x: number, y: number, w: number, h: number) => { setAnchor({ x, y, w, h }); setViewing(e) })
    } else { setAnchor(null); setViewing(e) }
  }
  const closeDetails = () => { setViewing(null); setAnchor(null) }
  const detailsFooter = viewing ? (
    <>
      {canEdit && viewing.kind === 'block' && <ModalBtn label="EDIT" variant="secondary" onPress={() => { const b = viewing.block!; closeDetails(); setEditing({ block: b }) }} />}
      <ModalBtn label="CLOSE" variant="secondary" onPress={closeDetails} />
    </>
  ) : null

  const shownLanes = PLAN_GROUPS.filter((g) => g.key !== 'other' || lanes.other.length > 0)
  const nowMin = dateInZone(now, tz) === day ? minutesInZone(now, tz) : null

  return (
    <View style={{ gap: 16 }} testID="day-plan">
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <DayChips days={days} day={day} setDay={setDay} onAddDay={plan.event.start ? undefined : addDay} />
        {canEdit && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {canCopy && <Chip label={copying ? 'COPYING…' : `COPY FROM ${dayChip(prevDay!)}`} disabled={copying} onPress={async () => {
              setCopying(true); setCopyErr(''); const e = await plan.copyDay(prevDay!, day); setCopying(false); if (e && e !== CONTENT_BLOCKED) setCopyErr(e)
            }} testID="plan-copy-day" />}
            <Chip label="+ ADD BLOCK" onPress={() => setEditing({ block: null })} testID="plan-add-block" />
          </View>
        )}
      </View>
      {!!copyErr && <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--danger)', '#E53935') as any }}>{copyErr}</Text>}
      {!!plan.error && <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--danger)', '#E53935') as any }}>{plan.error}</Text>}

      {phone ? (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 8 }}>
            <Chip label="ALL" active={filter === 'all'} onPress={() => setFilter('all')} />
            {shownLanes.filter((g) => g.key !== 'team').map((g) => <Chip key={g.key} label={g.short} active={filter === g.key} onPress={() => setFilter(g.key)} />)}
          </View>
          <Agenda lanes={lanes} filter={filter} nameOf={plan.nameOf} nowMin={nowMin} loading={plan.loading} onOpen={open} day={day} ourTeam={ourTeam} />
        </>
      ) : (
        <View style={{ flexDirection: 'row', gap: 16, alignItems: 'flex-start' }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Grid lanes={lanes} shown={shownLanes} axis={axis} nameOf={plan.nameOf} nowMin={nowMin} onOpen={open} loading={plan.loading}
              selectedId={viewing?.id ?? editing?.block?.id ?? null} ourTeam={ourTeam} />
            <Unassigned plan={plan} dayBlocks={dayBlocks} />
          </View>
          {rail && editing && (
            <Box style={{ width: 360, flexShrink: 0 }}>
              <PanelHead title={editing.block ? 'Edit Block' : 'New Block'} />
              <View style={{ padding: 16 }}>
                <BlockEditor key={editing.block?.id ?? 'new'} plan={plan} block={editing.block} day={day} matches={matches} onDone={() => setEditing(null)} />
              </View>
            </Box>
          )}
        </View>
      )}

      {!rail && (
        <ModalSheet visible={!!editing} onClose={() => setEditing(null)} title={editing?.block ? 'Edit Block' : 'New Block'} closeButton>
          {!!editing && <BlockEditor key={editing.block?.id ?? 'new'} plan={plan} block={editing.block} day={day} matches={matches} onDone={() => setEditing(null)} />}
        </ModalSheet>
      )}
      {phone ? (
        <ModalSheet visible={!!viewing} onClose={closeDetails} title={viewing ? entryTitle(viewing) : ''} footer={detailsFooter}>
          {!!viewing && <EntryDetails entry={viewing} plan={plan} matches={matches} tz={tz} eventKey={eventKey} canEdit={canEdit} />}
        </ModalSheet>
      ) : (
        <DetailsPopover entry={viewing} anchor={anchor} onClose={closeDetails} footer={detailsFooter}>
          {!!viewing && <EntryDetails entry={viewing} plan={plan} matches={matches} tz={tz} eventKey={eventKey} canEdit={canEdit} />}
        </DetailsPopover>
      )}
    </View>
  )
}

function entryTitle(e: LaneEntry): string {
  if (e.kind === 'match') return `Our match ${e.match!.label}`
  if (e.kind === 'scouting') return `Scouting ${e.window!.first}–${e.window!.last}`
  return e.block!.title
}

function entryMeta(e: LaneEntry, nameOf: (id: string) => string): { line1: string; line2: string } {
  if (e.kind === 'match') return { line1: '', line2: '' }
  if (e.kind === 'scouting') return { line1: `${e.window!.matches} matches · ${e.window!.scouts} scouts`, line2: 'From Assignments' }
  const b = e.block!
  return { line1: peopleSummary(b.people.map(nameOf)), line2: b.location ?? '' }
}

// ── Grid (1200 and wider; owner, 2026-12-03, round 2 approved) ───────────────
// Equal, flexible lanes (no sideways scrolling), 100px an hour, the day from
// the first block to the last. Blocks never sit side by side: blocks whose
// boxes would overlap become one full-width group, each block one line at its
// own time (lib/dayPlan.ts layoutUnits). Neutral lanes; blue only for the now
// line. A tap shows the details beside the block (DetailsPopover).

const PX = 100 / 60     // px per minute (100px an hour)
const MIN_H = 28        // a block is never drawn shorter than this
const ROW_H = 28        // one line inside a group
const SHORT_MIN = 30    // blocks shorter than this are one line: title, then the start time
const TIME_COL = 56
const GRID_LINE = 'rgba(44,46,49,0.55)'
const GRID_HALF = 'rgba(44,46,49,0.28)'

function entryLabel(e: LaneEntry): string {
  if (e.kind === 'match') return e.match!.label
  if (e.kind === 'scouting') return `Scouting ${e.window!.first}–${e.window!.last}`
  return e.block!.title
}

function Grid({ lanes, shown, axis, nameOf, nowMin, onOpen, loading, selectedId, ourTeam }: {
  lanes: Record<string, LaneEntry[]>; shown: typeof PLAN_GROUPS; axis: { start: number; end: number }
  nameOf: (id: string) => string; nowMin: number | null; onOpen: (e: LaneEntry, anchor: ViewRef_View | null) => void; loading: boolean; selectedId: string | null; ourTeam: number
}) {
  const units = useMemo(() => Object.fromEntries(shown.map((g) => [g.key, layoutUnits(lanes[g.key], { axisStart: axis.start, pxPerMin: PX, minHeight: MIN_H, rowHeight: ROW_H })])), [lanes, shown, axis])
  // A group can grow past the axis end; the grid grows with it.
  const contentH = Math.max((axis.end - axis.start) * PX, ...Object.values(units).flat().map((u) => u.top + u.height + 8))
  const height = contentH
  const hours: number[] = []
  for (let h = axis.start; h <= axis.end; h += 30) hours.push(h)
  const showNow = nowMin !== null && nowMin >= axis.start && nowMin <= axis.end

  return (
    <Box>
      <View style={{ flexDirection: 'row' }}>
        <View style={{ width: TIME_COL, flexShrink: 0, borderRightWidth: 1, borderRightColor: BORDER }}>
          <View style={{ height: 44, backgroundColor: SUNK, borderBottomWidth: 1, borderBottomColor: BORDER }} />
          <View style={{ height: height + 24, position: 'relative' }}>
            {hours.filter((h) => h % 60 === 0 && (!showNow || Math.abs((h - nowMin!) * PX) >= 14)).map((h) => (
              <Text key={h} style={{ position: 'absolute', top: (h - axis.start) * PX + 12 - 7, right: 8, ...VALUE_TEXT, fontSize: 11, color: MUTED }}>{clock(h)}</Text>
            ))}
            {showNow && (
              <Text style={{ position: 'absolute', top: (nowMin! - axis.start) * PX + 12 - 7, right: 4, paddingHorizontal: 3, backgroundColor: PANEL, ...VALUE_TEXT, fontSize: 11, fontWeight: '500', color: LIVE }}>{clock(nowMin!)}</Text>
            )}
          </View>
        </View>
        {shown.map((g, gi) => {
          const count = lanes[g.key].filter((e) => e.kind !== 'match').length
          return (
            <View key={g.key} style={{ flex: 1, flexBasis: 0, minWidth: 0, borderLeftWidth: gi === 0 ? 0 : 1, borderLeftColor: BORDER }}>
              <View style={{ height: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 12, backgroundColor: SUNK, borderBottomWidth: 1, borderBottomColor: BORDER }}>
                <Text style={{ ...CAPS_TITLE, flexShrink: 1 }} numberOfLines={1}>{g.label}</Text>
                <Text style={{ ...CAPS_LABEL, color: MUTED }}>{count}</Text>
              </View>
              <View style={{ height: height + 24, position: 'relative' }}>
                {hours.map((h) => (
                  <View key={h} style={{ position: 'absolute', left: 0, right: 0, top: (h - axis.start) * PX + 12, borderTopWidth: 1, borderStyle: h % 60 === 0 ? 'solid' : 'dotted', borderTopColor: (h % 60 === 0 ? GRID_LINE : GRID_HALF) as any }} />
                ))}
                {/* Behind the blocks: it never crosses their text. */}
                {showNow && <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: (nowMin! - axis.start) * PX + 12, borderTopWidth: 1.5, borderTopColor: LIVE }} />}
                {loading && units[g.key].length === 0 && gi < 3 && (
                  <View style={{ position: 'absolute', left: 6, right: 6, top: 60 + gi * 40, gap: 6 }}><SkeletonBar height={12} width="70%" /><SkeletonBar height={10} width="45%" /></View>
                )}
                {units[g.key].map((u) => u.kind === 'single'
                  ? <GridBlock key={u.item.id} entry={u.item} top={u.top + 12} height={u.height} nameOf={nameOf} onOpen={onOpen} selected={selectedId === u.item.id} ourTeam={ourTeam} />
                  : <GroupBox key={u.rows[0].item.id} unit={u} top={u.top + 12} onOpen={onOpen} selectedId={selectedId} ourTeam={ourTeam} />)}
              </View>
            </View>
          )
        })}
      </View>
    </Box>
  )
}

/** "Q16 BLUE 1": the match label and our station as text (no red/blue bar; blue is the now line's). */
function MatchLine({ entry, ourTeam, size = 13 }: { entry: LaneEntry; ourTeam: number; size?: number }) {
  const st = stationOf(entry.match!, ourTeam)
  return (
    <>
      <Text style={{ ...VALUE_TEXT, fontSize: size, fontWeight: '600', color: FG, flexShrink: 0 }} numberOfLines={1}>{entry.match!.label}</Text>
      {!!st && <Text style={{ ...CAPS_LABEL, color: MUTED, flexShrink: 0 }} numberOfLines={1}>{st}</Text>}
    </>
  )
}

function GridBlock({ entry, top, height, nameOf, onOpen, selected, ourTeam }: {
  entry: LaneEntry; top: number; height: number; nameOf: (id: string) => string
  onOpen: (e: LaneEntry, anchor: ViewRef_View | null) => void; selected: boolean; ourTeam: number
}) {
  const ref = useRef<ViewRef_View>(null)
  const meta = entryMeta(entry, nameOf)
  const isMatch = entry.kind === 'match'
  const isScout = entry.kind === 'scouting'
  const short = entry.end - entry.start < SHORT_MIN || height < 44
  const title = entryLabel(entry)
  return (
    <Pressable
      ref={ref}
      onPress={() => onOpen(entry, ref.current)}
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${clock(entry.start)} to ${clock(entry.end)}`}
      testID={`plan-block-${entry.id}`}
      style={{ position: 'absolute', top: top + 2, height: height - 4, left: 4, right: 4 }}
    >
      {({ hovered }: any) => (
        <View style={{
          flex: 1, overflow: 'hidden', borderRadius: theme.radius.control,
          borderWidth: 1, borderStyle: isScout ? 'dashed' : 'solid',
          borderColor: selected ? FG : (isScout || isMatch) ? BORDER_STR : BORDER,
          backgroundColor: selected ? SELECTED : RAISED,
          paddingHorizontal: 8, paddingVertical: short ? 0 : 6,
          justifyContent: short ? 'center' : 'flex-start', gap: 2,
          ...(hovered ? { filter: 'brightness(1.12)' } as object : null),
        }}>
          {isMatch || short ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 0 }}>
              {isMatch
                ? <MatchLine entry={entry} ourTeam={ourTeam} />
                : <Text style={{ fontFamily: SANS, fontSize: 13, fontWeight: '600', lineHeight: 16, color: FG, flexShrink: 1, minWidth: 0 }} numberOfLines={1}>{title}</Text>}
              {/* The time is never cut: only the title gives way. */}
              <Text style={{ ...VALUE_TEXT, fontSize: 12, color: MUTED, marginLeft: 'auto' as any, flexShrink: 0 }}>{clock(entry.start)}</Text>
            </View>
          ) : (
            <>
              <Text style={{ fontFamily: SANS, fontSize: 13, fontWeight: '600', lineHeight: 17, color: FG }} numberOfLines={height >= 76 ? 2 : 1}>{title}</Text>
              {height >= 52 && !!meta.line1 && <Text style={{ fontFamily: SANS, fontSize: 12, lineHeight: 16, color: MUTED }} numberOfLines={1}>{meta.line1}</Text>}
              {height >= 70 && !!meta.line2 && <Text style={{ fontFamily: SANS, fontSize: 12, lineHeight: 16, color: MUTED }} numberOfLines={1}>{meta.line2}</Text>}
              {height >= 88 && <Text style={{ ...VALUE_TEXT, fontSize: 11, color: MUTED, marginTop: 'auto' as any }} numberOfLines={1}>{clock(entry.start)}–{clock(entry.end)}</Text>}
            </>
          )}
        </View>
      )}
    </Pressable>
  )
}

function GroupBox({ unit, top, onOpen, selectedId, ourTeam }: {
  unit: Extract<LaneUnit<LaneEntry>, { kind: 'group' }>; top: number
  onOpen: (e: LaneEntry, anchor: ViewRef_View | null) => void; selectedId: string | null; ourTeam: number
}) {
  return (
    <View style={{
      position: 'absolute', top: top + 2, height: unit.height - 4, left: 4, right: 4,
      borderRadius: theme.radius.control, borderWidth: 1, borderColor: BORDER_STR, backgroundColor: RAISED, overflow: 'hidden',
    }}>
      <View style={{ flex: 1, position: 'relative', paddingTop: 4 }}>
        {unit.rows.map((r) => r.long && (
          // A longer block: a thin bar from its row down to its end time.
          <View key={`bar-${r.item.id}`} pointerEvents="none" style={{ position: 'absolute', left: 0, top: r.y + 4, height: Math.max(ROW_H, (r.item.end - r.item.start) * PX - 4), borderLeftWidth: 2, borderLeftColor: MUTED }} />
        ))}
        {unit.rows.map((r) => <GroupRowLine key={r.item.id} row={r} onOpen={onOpen} selected={selectedId === r.item.id} ourTeam={ourTeam} />)}
      </View>
    </View>
  )
}

function GroupRowLine({ row, onOpen, selected, ourTeam }: { row: GroupRow<LaneEntry>; onOpen: (e: LaneEntry, anchor: ViewRef_View | null) => void; selected: boolean; ourTeam: number }) {
  const ref = useRef<ViewRef_View>(null)
  const e = row.item
  const isScout = e.kind === 'scouting'
  return (
    <Pressable
      ref={ref}
      onPress={() => onOpen(e, ref.current)}
      accessibilityRole="button"
      accessibilityLabel={`${entryLabel(e)}, ${clock(e.start)} to ${clock(e.end)}`}
      testID={`plan-block-${e.id}`}
      style={({ hovered }: any) => ({
        position: 'absolute', left: 0, right: 0, top: row.y + 4, height: ROW_H,
        flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 8, paddingRight: 8,
        borderLeftWidth: 1, borderLeftColor: isScout ? BORDER_STR : 'transparent', borderStyle: isScout ? 'dashed' : 'solid',
        backgroundColor: selected ? SELECTED : hovered ? 'rgba(255,255,255,0.04)' : 'transparent',
        ...(selected ? { outlineWidth: 1, outlineStyle: 'solid', outlineColor: FG, outlineOffset: -1 } as object : null),
      })}
    >
      {e.kind === 'match'
        ? <MatchLine entry={e} ourTeam={ourTeam} />
        : <Text style={{ fontFamily: SANS, fontSize: 13, fontWeight: row.long ? '600' : '500', lineHeight: 16, color: FG, flexShrink: 1, minWidth: 0 }} numberOfLines={1}>{entryLabel(e)}</Text>}
      <Text style={{ ...VALUE_TEXT, fontSize: 12, color: MUTED, marginLeft: 'auto' as any, flexShrink: 0 }}>{clock(e.start)}</Text>
    </Pressable>
  )
}

// ── Details beside the tapped block (owner, 2026-12-03) ───────────────────────
// A clearly raised surface (--panel-float: lighter than the blocks and the
// panel), a visible border and a soft shadow, with a pointer at the block. It
// opens to the right of the block, or to the left when there is no room.

const POP_W = 320
const POP_GAP = 14
const POP_M = 16

function DetailsPopover({ entry, anchor, onClose, children, footer }: {
  entry: LaneEntry | null; anchor: { x: number; y: number; w: number; h: number } | null
  onClose: () => void; children: React.ReactNode; footer: React.ReactNode
}) {
  const { width: vw, height: vh } = useSsrSafeWindowDimensions()
  const [popH, setPopH] = useState(0)
  if (!entry || !anchor) return null
  const right = anchor.x + anchor.w + POP_GAP + POP_W <= vw - POP_M
  const left = right ? anchor.x + anchor.w + POP_GAP : Math.max(POP_M, anchor.x - POP_GAP - POP_W)
  const centre = anchor.y + Math.min(anchor.h, 40) / 2
  const top = Math.max(POP_M, Math.min(centre - 28, vh - POP_M - (popH || 240)))
  const pointerTop = Math.max(14, Math.min(centre - top - 6, (popH || 240) - 26))
  return (
    <MotionModal visible kind="pop" onRequestClose={onClose}>
      <Pressable accessibilityRole="button" accessibilityLabel="Close details" onPress={onClose} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} {...(IS_WEB ? ({ tabIndex: -1 } as object) : null)} />
      <View
        onLayout={(ev) => setPopH(ev.nativeEvent.layout.height)}
        accessibilityViewIsModal
        {...(IS_WEB ? ({ role: 'dialog', 'aria-label': entryTitle(entry) } as object) : null)}
        testID="plan-details"
        style={{
          position: 'absolute', top, left, width: POP_W,
          backgroundColor: FLOAT, borderWidth: 1, borderColor: BORDER_STR, borderRadius: theme.radius.panel,
          paddingHorizontal: 16, paddingVertical: 14, gap: 12,
          ...(IS_WEB ? { boxShadow: '0 12px 32px rgba(0,0,0,0.55), 0 2px 6px rgba(0,0,0,0.35)' } as object : { elevation: 12 }),
        }}
      >
        <View pointerEvents="none" style={{
          position: 'absolute', top: pointerTop, width: 12, height: 12, backgroundColor: FLOAT,
          transform: [{ rotate: '45deg' }],
          ...(right
            ? { left: -7, borderLeftWidth: 1, borderBottomWidth: 1 }
            : { right: -7, borderRightWidth: 1, borderTopWidth: 1 }),
          borderColor: BORDER_STR,
        }} />
        <Text style={{ fontFamily: SANS, fontSize: 15, fontWeight: '600', lineHeight: 20, color: FG }}>{entryTitle(entry)}</Text>
        {children}
        <View style={{ flexDirection: 'row', gap: 8 }}>{footer}</View>
      </View>
    </MotionModal>
  )
}

function Unassigned({ plan, dayBlocks }: { plan: Plan; dayBlocks: PlanBlock[] }) {
  if (plan.loading || dayBlocks.length === 0) return null
  const busy = new Set(dayBlocks.flatMap((b) => b.people))
  const free = plan.members.filter((m) => m.role === 'student' && !busy.has(m.id))
  if (!free.length) return null
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingTop: 12, alignItems: 'baseline' }}>
      <Text style={{ ...TAG_TEXT, color: MUTED }}>Not on any block today</Text>
      <Text style={{ fontFamily: SANS, fontSize: 13, color: FG, flexShrink: 1 }}>{peopleSummary(free.map((m) => m.name), 6)}</Text>
    </View>
  )
}

// ── Agenda (phone) ────────────────────────────────────────────────────────────

function Agenda({ lanes, filter, nameOf, nowMin, loading, onOpen, day, ourTeam }: {
  lanes: Record<string, LaneEntry[]>; filter: PlanGroup | 'all'; nameOf: (id: string) => string; ourTeam: number
  nowMin: number | null; loading: boolean; onOpen: (e: LaneEntry) => void; day: string
}) {
  // One list in time order, hour headings, nothing side by side (owner, 2026-12-03).
  const rows = Object.entries(lanes)
    .filter(([k]) => filter === 'all' || k === filter)
    .flatMap(([k, v]) => v.map((e) => ({ e, grp: k as PlanGroup })))
    .sort((a, b) => a.e.start - b.e.start || a.e.end - b.e.end)
  const nowAt = nowMin === null ? -1 : rows.findIndex((r) => r.e.start > nowMin)
  let lastHour = -1
  return (
    <Box>
      <PanelHead title={dayChip(day)} right={`${rows.filter((r) => r.e.kind === 'block').length} blocks`} />
      {loading && rows.length === 0 ? (
        <View style={{ padding: 14, gap: 14 }}>{[0, 1, 2].map((i) => <View key={i} style={{ flexDirection: 'row', gap: 12 }}><SkeletonBar height={13} width={44} /><View style={{ flex: 1, gap: 6 }}><SkeletonBar height={14} width="60%" /><SkeletonBar height={12} width="40%" /></View></View>)}</View>
      ) : rows.length === 0 ? (
        <Text style={{ fontFamily: SANS, fontSize: 14, color: MUTED, padding: 16 }}>Nothing planned for this day yet.</Text>
      ) : rows.map(({ e, grp }, i) => {
        const meta = entryMeta(e, nameOf)
        const short = e.end - e.start < SHORT_MIN
        const past = nowMin !== null && e.end <= nowMin
        const hour = Math.floor(e.start / 60)
        const heading = hour !== lastHour
        lastHour = hour
        const tag = e.kind === 'match' ? GROUP_BY_KEY.drive.short : GROUP_BY_KEY[grp].short
        return (
          <React.Fragment key={e.id}>
            {i === nowAt && <NowRule nowMin={nowMin!} />}
            {heading && (
              <View style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: 4, borderTopWidth: i === 0 ? 0 : 1, borderTopColor: BORDER }}>
                <Text style={{ ...VALUE_TEXT, fontSize: 11, color: MUTED }}>{clock(hour * 60)}</Text>
              </View>
            )}
            <Pressable onPress={() => onOpen(e)} accessibilityRole="button" testID={`plan-row-${e.id}`}
              style={({ pressed }) => ({ flexDirection: 'row', gap: 12, alignItems: short ? 'center' : 'flex-start', paddingVertical: short ? 6 : 8, paddingHorizontal: 16, opacity: pressed ? 0.7 : past ? 0.55 : 1 })}>
              <View style={{ width: 44, flexShrink: 0 }}>
                <Text style={{ ...VALUE_TEXT, fontSize: 13, color: FG }}>{clock(e.start)}</Text>
                {!short && e.kind === 'block' && <Text style={{ ...VALUE_TEXT, fontSize: 12, color: MUTED }}>{clock(e.end)}</Text>}
              </View>
              <View style={{ flex: 1, minWidth: 0, gap: 2, ...(e.kind === 'scouting' ? { borderLeftWidth: 1, borderStyle: 'dashed', borderLeftColor: BORDER_STR, paddingLeft: 10 } : null) }}>
                {e.kind === 'match'
                  ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><MatchLine entry={e} ourTeam={ourTeam} size={14} /></View>
                  : <Text style={{ fontFamily: SANS, fontSize: 14, fontWeight: '600', lineHeight: 19, color: FG }} numberOfLines={1}>{entryTitle(e)}</Text>}
                {!short && !!meta.line1 && <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 18, color: MUTED }} numberOfLines={1}>{[meta.line1, meta.line2].filter(Boolean).join(' · ')}</Text>}
              </View>
              <View style={{ flexShrink: 0, paddingHorizontal: 6, paddingVertical: 2, borderWidth: 1, borderColor: BORDER, borderRadius: theme.radius.tag }}>
                <Text style={{ ...TAG_TEXT, color: MUTED }}>{tag}</Text>
              </View>
            </Pressable>
          </React.Fragment>
        )
      })}
      {nowAt === -1 && nowMin !== null && rows.length > 0 && rows[rows.length - 1].e.start <= nowMin && <NowRule nowMin={nowMin} />}
    </Box>
  )
}

function NowRule({ nowMin }: { nowMin: number }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, height: 22, borderTopWidth: 1, borderTopColor: BORDER }} accessibilityLabel={`Now, ${clock(nowMin)}`}>
      <Text style={{ fontFamily: MONO_DATA, fontSize: 11, color: LIVE }}>{clock(nowMin)}</Text>
      <View style={{ flex: 1, borderTopWidth: 1, borderTopColor: LIVE }} />
    </View>
  )
}

// ── Details (anyone) ──────────────────────────────────────────────────────────

function EntryDetails({ entry, plan, matches, tz, eventKey, canEdit }: { entry: LaneEntry; plan: Plan; matches: MatchLite[]; tz: string; eventKey: string; canEdit: boolean }) {
  if (entry.kind === 'block') {
    const b = entry.block!
    const g = GROUP_BY_KEY[b.grp]
    return (
      <View style={{ gap: 12 }}>
        <Line label="When" value={`${clock(minutesInZone(b.starts_at, tz))}–${clock(minutesInZone(b.ends_at, tz))}`} mono />
        <Text style={{ ...CAPS_LABEL, color: MUTED }}>{g.label}{b.location ? ` · ${b.location}` : ''}</Text>
        <Line label={`People (${b.people.length})`} value={b.people.length ? b.people.map(plan.nameOf).join(', ') : 'Nobody assigned'} />
        {!!b.note && <Line label="Note" value={b.note} />}
      </View>
    )
  }
  if (entry.kind === 'match') {
    const m = entry.match!
    return (
      <View style={{ gap: 12 }}>
        <Line label="Scheduled" value={clock(entry.start)} mono />
        <Line label="Red" value={m.red.map((k) => k.replace('frc', '')).join(', ')} mono />
        <Line label="Blue" value={m.blue.map((k) => k.replace('frc', '')).join(', ')} mono />
        <Text style={{ fontFamily: SANS, fontSize: 13, color: MUTED }}>Match times come from the event schedule and move with it.</Text>
      </View>
    )
  }
  const w = entry.window!
  const byKey = new Map(matches.map((m) => [m.key, m]))
  const rows = plan.assignments
    .map((a) => ({ a, m: byKey.get(a.match_key) }))
    .filter((r): r is { a: AssignmentLite; m: MatchLite } => !!r.m?.time && r.m.time * 1000 >= w.start && r.m.time * 1000 <= w.end)
    .sort((x, y) => (x.m.time ?? 0) - (y.m.time ?? 0))
  return (
    <View style={{ gap: 4 }}>
      {rows.map(({ a, m }) => (
        <View key={`${a.match_key}:${a.target_team}`} style={{ flexDirection: 'row', gap: 10, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: BORDER }}>
          <Text style={{ fontFamily: MONO_DATA, fontSize: 13, color: FG, width: 44 }}>{m.label}</Text>
          <Text style={{ fontFamily: MONO_DATA, fontSize: 13, color: MUTED, width: 44 }}>{clock(minutesInZone(m.time! * 1000, tz))}</Text>
          <Text style={{ fontFamily: MONO_DATA, fontSize: 13, color: MUTED, width: 52 }}>{a.target_team}</Text>
          <Text style={{ fontFamily: SANS, fontSize: 13, color: FG, flex: 1 }} numberOfLines={1}>{plan.nameOf(a.scout_id)}</Text>
        </View>
      ))}
      <Text style={{ fontFamily: SANS, fontSize: 13, color: MUTED, marginTop: 8 }}>These come from Assignments{canEdit ? '; change them there.' : '.'}</Text>
      <View style={{ flexDirection: 'row', marginTop: 8 }}>
        <Chip label="OPEN ASSIGNMENTS" onPress={() => router.push({ pathname: '/(app)/assignments', params: { eventKey } } as any)} />
      </View>
    </View>
  )
}

function Line({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <View style={{ gap: 2 }}>
      <Text style={{ ...FIELD_LABEL_TEXT, color: MUTED }}>{label}</Text>
      <Text style={{ fontFamily: mono ? MONO_DATA : SANS, fontSize: 15, lineHeight: 21, color: FG }}>{value}</Text>
    </View>
  )
}

// ── Block editor (team admin, mentors, student leads with Projects & Scouting) ─

function BlockEditor({ plan, block, day, matches, onDone }: { plan: Plan; block: PlanBlock | null; day: string; matches: MatchLite[]; onDone: () => void }) {
  const tz = plan.event.tz
  const [title, setTitle] = useState(block?.title ?? '')
  const [grp, setGrp] = useState<PlanGroup>(block?.grp ?? 'team')
  const [start, setStart] = useState(block ? clock(minutesInZone(block.starts_at, tz)) : '9:00')
  const [end, setEnd] = useState(block ? clock(minutesInZone(block.ends_at, tz)) : '10:00')
  const [where, setWhere] = useState(block?.location ?? '')
  const [note, setNote] = useState(block?.note ?? '')
  const [people, setPeople] = useState<string[]>(block?.people ?? [])
  const [picking, setPicking] = useState(false)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const s = parseClock(start), e = parseClock(end)
  const conflicts = useMemo(() => {
    if (s === null || e === null || e <= s || people.length === 0) return []
    return conflictsFor({
      blockId: block?.id ?? null, start: Date.parse(zonedToIso(day, s, tz)), end: Date.parse(zonedToIso(day, e, tz)), people,
      blocks: plan.blocks, assignments: plan.assignments, matches,
    })
  }, [s, e, people, day, tz, block?.id, plan.blocks, plan.assignments, matches])

  async function save() {
    if (!title.trim()) { setErr('Give the block a title.'); return }
    if (s === null || e === null) { setErr('Enter times like 9:30 or 13:05.'); return }
    if (e <= s) { setErr('The end time must be after the start time.'); return }
    setBusy(true); setErr('')
    const r = await plan.save({ id: block?.id ?? null, day, startMin: s, endMin: e, grp, title, location: where, note, people })
    setBusy(false)
    if (r === CONTENT_BLOCKED) return
    if (r) { setErr(r); return }
    onDone()
  }
  async function del() {
    if (!block) return
    setBusy(true); setErr('')
    const r = await plan.remove(block.id)
    setBusy(false)
    if (r) { setErr(r); return }
    onDone()
  }


  return (
    <View style={{ gap: 16 }} testID="plan-block-editor">
      <Field label="Title"><TextInput value={title} onChangeText={setTitle} placeholder="Pit crew shift B" maxLength={80} testID="plan-title" /></Field>
      <Field label="Group">
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 6 }}>
          {PLAN_GROUPS.map((g) => <Chip key={g.key} label={g.short} dot={g.color} active={grp === g.key} onPress={() => setGrp(g.key)} testID={`plan-grp-${g.key}`} />)}
        </View>
      </Field>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <View style={{ flex: 1 }}><Field label="Starts"><TextInput value={start} onChangeText={setStart} placeholder="9:00" maxLength={5} testID="plan-start" style={{ fontFamily: MONO_DATA }} /></Field></View>
        <View style={{ flex: 1 }}><Field label="Ends"><TextInput value={end} onChangeText={setEnd} placeholder="10:00" maxLength={5} testID="plan-end" style={{ fontFamily: MONO_DATA }} /></Field></View>
      </View>
      <Field label="Where"><TextInput value={where} onChangeText={setWhere} placeholder="Pit 42" maxLength={80} testID="plan-where" /></Field>
      <Field label={`People (${people.length})`}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 6 }}>
          {people.map((id) => {
            const conflict = conflicts.some((c) => c.userId === id)
            return (
              <View key={id} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, height: 32, paddingLeft: 10, paddingRight: 4, maxWidth: '100%' as any, borderWidth: 1, borderColor: conflict ? WARN : BORDER_STR, borderRadius: theme.radius.tag, backgroundColor: RAISED }}>
                <Text style={{ fontFamily: SANS, fontSize: 13, color: FG, flexShrink: 1 }} numberOfLines={1}>{plan.nameOf(id)}</Text>
                <Pressable onPress={() => setPeople(people.filter((p) => p !== id))} accessibilityRole="button" accessibilityLabel={`Remove ${plan.nameOf(id)}`}
                  style={{ width: 24, height: 24, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: BORDER_STR, borderRadius: theme.radius.tag, backgroundColor: PANEL }}>
                  <Text style={{ fontSize: 12, color: MUTED }}>✕</Text>
                </Pressable>
              </View>
            )
          })}
          {!picking && <Chip label="+ ADD PEOPLE" onPress={() => setPicking(true)} testID="plan-add-person" />}
        </View>
        {picking && (
          // Add People (owner, 2026-11-20): the shared multi-select picker. ADD (N)
          // puts them on the block; SAVE stores it.
          <View style={{ marginTop: 10 }}>
            <MemberPicker
              teamNumber={plan.teamNumber}
              people={plan.members.map((m) => ({ id: m.id, name: m.name, tag: roleLabel(m.role) }))}
              addedIds={people}
              onAdd={(ids) => { setPeople([...people, ...ids.filter((i) => !people.includes(i))]); setPicking(false) }}
              onCancel={() => setPicking(false)}
              testID="plan-person-picker"
            />
          </View>
        )}
      </Field>
      {conflicts.length > 0 && (
        <View style={{ borderWidth: 1, borderColor: WARN, borderRadius: theme.radius.control, padding: 12, gap: 4, backgroundColor: cv('var(--warn-10)', '#E8920A1A') as any }} testID="plan-conflicts">
          <Text style={{ ...TAG_TEXT, color: WARN }}>{conflicts.length === 1 ? 'Conflict' : `${conflicts.length} conflicts`}</Text>
          {conflicts.slice(0, 4).map((c, i) => (
            <Text key={i} style={{ fontFamily: SANS, fontSize: 13, lineHeight: 18, color: FG }}>
              {firstName(plan.nameOf(c.userId))} is also on {c.what} at {clock(minutesInZone(c.start, tz))}.
            </Text>
          ))}
          <Text style={{ fontFamily: SANS, fontSize: 12, color: MUTED }}>You can still save; scouting is changed in Assignments.</Text>
        </View>
      )}
      <Field label="Note for these people"><TextInput value={note} onChangeText={setNote} placeholder="Optional" maxLength={500} multiline testID="plan-note" style={{ minHeight: 64, textAlignVertical: 'top' } as any} /></Field>
      {!!err && <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--danger)', '#E53935') as any }}>{err}</Text>}
      {confirmDelete ? (
        <View style={{ gap: 8 }}>
          <Text style={{ fontFamily: SANS, fontSize: 14, color: FG }}>Delete "{block?.title}"? Its people lose it from My Schedule.</Text>
          <View style={{ flexDirection: 'row', gap: 8, justifyContent: 'flex-end' }}>
            <ModalBtn label="CANCEL" variant="secondary" onPress={() => setConfirmDelete(false)} disabled={busy} />
            <ModalBtn label="DELETE" variant="destructive" onPress={del} loading={busy} />
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          {!!block && <ModalBtn label="DELETE" variant="neutral" onPress={() => setConfirmDelete(true)} disabled={busy} />}
          <ModalBtn label="CANCEL" variant="secondary" onPress={onDone} disabled={busy} />
          <ModalBtn label="SAVE" onPress={save} loading={busy} />
        </View>
      )}
    </View>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View>
      <Text style={{ ...FIELD_LABEL_TEXT, color: MUTED, marginBottom: 6 }}>{label}</Text>
      {children}
    </View>
  )
}

// ── My Schedule ───────────────────────────────────────────────────────────────

export function MyScheduleTab({ plan, matches, ourTeam, userId, width, eventKey }: {
  plan: Plan; matches: MatchLite[]; ourTeam: number; userId: string | null; width: number; eventKey: string
}) {
  const [days, day, setDay, addDay] = usePlanDay(plan)
  const tz = plan.event.tz
  const now = useNow()
  const wide = width >= 1024
  const items = useMemo(() => userId ? personDay({ userId, teamNumber: ourTeam, day, tz, blocks: plan.blocks, assignments: plan.assignments, matches, names: plan.nameOf }) : [], [userId, ourTeam, day, tz, plan.blocks, plan.assignments, matches, plan.nameOf])
  const isToday = dateInZone(now, tz) === day
  const { now: current, next } = isToday ? nowAndNext(items, now) : { now: [], next: null }
  const primary = current.find((i) => i.kind === 'scout') ?? current[0] ?? null
  const myNextScout = isToday ? items.find((i) => i.kind === 'scout' && i.start > now - 5 * 60_000) : null

  const main = (
    <View style={{ gap: 16, minWidth: 0 }}>
      {isToday && (
        <Box>
          <PanelHead title="Now" live right={`${clock(minutesInZone(now, tz))}${primary ? ` · ${minsLeft(primary.end - now)} left` : ''}`} />
          <View style={{ padding: 16, gap: 14 }}>
            {primary ? <NowItem item={primary} now={now} tz={tz} /> : <Text style={{ fontFamily: SANS, fontSize: 15, color: MUTED }}>Nothing scheduled right now.</Text>}
            {current.filter((i) => i !== primary).map((i) => <SmallItem key={i.id} item={i} tz={tz} />)}
            {!!myNextScout && myNextScout !== primary && (
              <ScoutCard item={myNextScout} tz={tz} eventKey={eventKey} label="Your next match to scout" />
            )}
            {primary?.kind === 'scout' && <ScoutCard item={primary} tz={tz} eventKey={eventKey} label="Scouting now" />}
          </View>
        </Box>
      )}
      {isToday && (
        <Box>
          <PanelHead title="Next" right={next ? `in ${minsLeft(next.start - now)}` : undefined} />
          <View style={{ padding: 16 }}>
            {next ? <SmallItem item={next} tz={tz} big /> : <Text style={{ fontFamily: SANS, fontSize: 15, color: MUTED }}>Nothing else today.</Text>}
          </View>
        </Box>
      )}
    </View>
  )

  const list = (
    <Box>
      <PanelHead title={isToday ? 'Today' : dayChip(day)} right={`${items.length} ${items.length === 1 ? 'item' : 'items'}`} />
      {plan.loading && items.length === 0 ? (
        <View style={{ padding: 16, gap: 14 }}>{[0, 1, 2].map((i) => <View key={i} style={{ flexDirection: 'row', gap: 12 }}><SkeletonBar height={13} width={44} /><SkeletonBar height={14} width="60%" /></View>)}</View>
      ) : items.length === 0 ? (
        <Text style={{ fontFamily: SANS, fontSize: 14, lineHeight: 20, color: MUTED, padding: 16 }}>Nothing on your schedule for this day.</Text>
      ) : items.map((i, idx) => {
        const done = isToday && i.end <= now
        const on = isToday && i.start <= now && now < i.end
        return (
          <View key={i.id} testID={`my-row-${i.id}`} style={{ flexDirection: 'row', gap: 10, paddingVertical: 10, paddingHorizontal: 16, borderTopWidth: idx === 0 ? 0 : 1, borderTopColor: BORDER, backgroundColor: on ? SELECTED : 'transparent' }}>
            <Text style={{ fontFamily: MONO_DATA, fontSize: 13, lineHeight: 20, color: done ? LOW : FG, width: 46 }}>{clock(minutesInZone(i.start, tz))}</Text>
            <View style={{ paddingTop: 6 }}>{i.kind === 'match' ? <AllianceBar station={i.station} /> : <Dot color={i.grp === 'match' ? MUTED : GROUP_BY_KEY[i.grp].color} />}</View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={{ fontFamily: SANS, fontSize: 15, lineHeight: 20, fontWeight: on ? '600' : '400', color: done ? LOW : FG }} numberOfLines={2}>{i.title}</Text>
              {!!i.detail && <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 18, color: MUTED }} numberOfLines={2}>{i.detail}</Text>}
            </View>
          </View>
        )
      })}
    </Box>
  )

  return (
    <View style={{ gap: 16 }} testID="my-schedule">
      <DayChips days={days} day={day} setDay={setDay} onAddDay={plan.event.start ? undefined : addDay} />
      {wide ? (
        <View style={{ flexDirection: 'row', gap: 16, alignItems: 'flex-start' }}>
          <View style={{ flex: 2, minWidth: 0 }}>{isToday ? main : list}</View>
          <View style={{ flex: 1, minWidth: 360, maxWidth: 480 }}>{isToday ? list : null}</View>
        </View>
      ) : (
        <>{main}{list}</>
      )}
      <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 19, color: MUTED }}>Your blocks, your scouting assignments and the whole team's. Pull the page down or switch tabs to refresh.</Text>
    </View>
  )
}

function minsLeft(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60000))
  return formatDurationMinutes(m)
}

function NowItem({ item, now, tz }: { item: DayItem; now: number; tz: string }) {
  const pct = Math.min(100, Math.max(0, ((now - item.start) / Math.max(1, item.end - item.start)) * 100))
  const g = item.grp === 'match' ? null : GROUP_BY_KEY[item.grp]
  return (
    <View style={{ gap: 10 }}>
      <View>
        {!!g && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 }}><Dot color={g.color} /><Text style={{ ...TAG_TEXT, color: MUTED }}>{g.label}</Text></View>}
        <Text style={{ fontFamily: SANS, fontSize: 22, lineHeight: 28, fontWeight: '600', color: FG }} numberOfLines={3}>{item.title}</Text>
        <Text style={{ fontFamily: SANS, fontSize: 14, lineHeight: 20, color: MUTED, marginTop: 2 }} numberOfLines={3}>
          {clock(minutesInZone(item.start, tz))}–{clock(minutesInZone(item.end, tz))}{item.detail ? ` · ${item.detail}` : ''}
        </Text>
      </View>
      <View style={{ height: 6, borderRadius: theme.radius.full, backgroundColor: INSET, borderWidth: 1, borderColor: BORDER, overflow: 'hidden' }} accessibilityLabel={`${Math.round(pct)}% done`}>
        <View style={{ width: `${pct}%` as any, height: '100%' as any, backgroundColor: FG }} />
      </View>
    </View>
  )
}

function SmallItem({ item, tz, big }: { item: DayItem; tz: string; big?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', gap: 14, alignItems: 'flex-start' }}>
      <Text style={{ fontFamily: MONO_DATA, fontSize: big ? 18 : 14, fontWeight: '600', color: FG, width: big ? 58 : 46 }}>{clock(minutesInZone(item.start, tz))}</Text>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ fontFamily: SANS, fontSize: big ? 17 : 15, fontWeight: '600', lineHeight: big ? 22 : 20, color: FG }} numberOfLines={2}>{item.title}</Text>
        <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 18, color: MUTED }} numberOfLines={2}>
          {clock(minutesInZone(item.start, tz))}–{clock(minutesInZone(item.end, tz))}{item.detail ? ` · ${item.detail}` : ''}
        </Text>
      </View>
    </View>
  )
}

function ScoutCard({ item, tz, eventKey, label }: { item: DayItem; tz: string; eventKey: string; label: string }) {
  return (
    <View style={{ backgroundColor: INSET, borderWidth: 1, borderColor: BORDER, borderRadius: theme.radius.control, padding: 14, gap: 10 }} testID="my-scout-card">
      <Text style={{ ...TAG_TEXT, color: MUTED }}>{label}</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', gap: 10 }}>
        <Text style={{ fontFamily: MONO_DATA, fontSize: 26, fontWeight: '600', color: FG }}>{item.title.replace('Scout ', '')}</Text>
        {!!item.station && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><AllianceBar station={item.station} /><Text style={{ ...TAG_TEXT, color: FG }}>{item.station}</Text></View>}
        <Text style={{ fontFamily: SANS, fontSize: 15, color: FG }}>Team <Text style={{ fontFamily: MONO_DATA }}>{item.targetTeam}</Text></Text>
      </View>
      <Text style={{ fontFamily: SANS, fontSize: 13, color: MUTED }}>Scheduled <Text style={{ fontFamily: MONO_DATA }}>{clock(minutesInZone(item.start, tz))}</Text></Text>
      <View style={{ flexDirection: 'row' }}>
        <Chip label={`SCOUT ${item.title.replace('Scout ', '')}`} testID="my-scout-open" onPress={() => router.push({
          pathname: '/(app)/scout/[matchKey]',
          params: { matchKey: item.matchKey!, targetTeam: String(item.targetTeam), eventKey, mode: 'assigned' },
        } as any)} />
      </View>
    </View>
  )
}
