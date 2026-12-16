import { BUTTON_FILL } from '../../lib/buttonStyles'
import { EventChip } from '../../components/ui/EventChip'
import { ratingOf, type Rating, type StatsResponse } from '../../lib/teamRating'
import { ModalSheet, ModalTitle, ModalBody, ModalFooter, ModalError } from '../../components/ui/ModalSheet'
import { PageTitle } from '../../components/ui/PageTitle'
import { ActionChipPlain as ActionChip } from '../../components/ui/ActionChip'
import { BarePanel as Panel } from '../../components/ui/Panel'
import { CAPS_LABEL, MONO_DATA, MONO_LABEL, SANS, TAG_TEXT } from '../../lib/fonts'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { attachHoldDrag } from '../../lib/holdDrag'
import { Animated, FlatList, Modal, Platform, Pressable, StyleProp, Text, TextInput, View, ViewStyle } from 'react-native'
import { useSsrSafeWindowDimensions } from '../../lib/useHydrated'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { useTeam } from '../../lib/useTeam'
import { accessOf } from '../../lib/access'
import { guardContent } from '../../lib/contentGuard'
import { useEventNames } from '../../lib/useEventNames'
import { usePicklist, type PicklistEntry, PRESEASON_KEY } from '../../lib/useScoutingData'
import { useSeasonConfig } from '../../lib/useSeasonConfig'
import { computeTeamStatsFor, type TeamStats } from '../../lib/scoutingScoring'
import { useTeamFormVersions } from '../../lib/useTeamFormVersions'
import { viewOfEntry, type EntryView } from '../../lib/formEntry'
import { formSeason } from '../../lib/matchForm'
import { theme } from '../../lib/theme'
import { NoteInput, SkeletonBar, Spinner } from '../../components/ui'
import { MonoChip } from '../../components/ui/MonoChip'
import { PAGE_TITLE, titleInset } from '../../lib/pageHeader'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'
const BG          = '#1A1D23'
const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const MUTED_50    = MUTED + '80'
const BORDER      = '#2C3540'
const PANEL       = '#21282F'
const PANEL_INSET = '#161A20'
const SURFACE_ALT = '#262E37'
const TEXT_LOW    = '#636C78'
const BORDER_STR  = '#3B4652'
const DANGER      = '#CC3333'
const DANGER_40   = DANGER + '66'
const DANGER_10   = DANGER + '1A'


type PanelProps = {
  style?: React.CSSProperties
  children: React.ReactNode
  // Drop-target wiring — web only, used by the Pick Board drag-to-reorder.
  onDragOver?: (e: any) => void
  onDragLeave?: (e: any) => void
  onDrop?: (e: any) => void
}


// Expand/collapse chevron at the far right of a Pick Board card header.
// Single glyph, rotated via transform rather than swapped for a different
// Unicode character per state: '›' and '˅' are visually unrelated glyphs at
// the same font-size (the "down" character in particular renders as a thin,
// stretched vertical stroke in this font, not a clean chevron) — rotating
// one glyph inside a fixed-size box keeps its rendered dimensions identical
// in both states.
function ExpandIndicator({ expanded, compact = false }: { expanded: boolean; compact?: boolean }) {
  return (
    <View style={{ width: 22, height: compact ? 24 : 32, flexShrink: 0, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: 15, height: 15, alignItems: 'center', justifyContent: 'center', transform: [{ rotate: expanded ? '90deg' : '0deg' }] }}>
        <Text style={{ fontFamily: MONO_LABEL, fontSize: 15, lineHeight: 15, color: cv('var(--muted)', MUTED) as any }}>
          ›
        </Text>
      </View>
    </View>
  )
}

// The card header is the drag source for reordering — draggable anywhere in
// the heading, not just a small handle — while a plain tap/click still opens
// (or closes) the card. Web-only real drag (HTML5 DnD); native/touch keeps
// the card reorderable via the MOVE UP / MOVE DOWN chips in expanded actions.
// The one table that keeps its own grid (owner, 2026-11-12): its rows drag to
// reorder and expand, so it doesn't use DataTable, but it follows the same
// alignment rules. From 768px each card's header is a row of fixed-width
// columns (only TEAM takes the rest) under one header row offset by the card's
// 1px border so the labels sit exactly over their cells; numbers are
// right-aligned with tabular figures; every row is PICK_ROW_H tall with the
// same padding. The expanded detail is unchanged.
// SCOUTED (owner, 2026-12-08) shows how many of a team's matches we scouted.
const PICK_TRACKS = '56px minmax(200px, 1.6fr) 130px 110px 90px 90px minmax(140px, 1fr) 28px'
const PICK_ROW_H = 72
const PICK_HEAD = { fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600' as const, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }

function PickHeaderRow() {
  const cells = ['#', 'TEAM', 'RATING', 'WORLD RANK', 'WIN RATE', 'SCOUTED', 'NOTE', '']
  return React.createElement('div', {
    // 17px = the card header's 16px padding + the card's 1px border.
    style: { display: 'grid', gridTemplateColumns: PICK_TRACKS, columnGap: 12, alignItems: 'center', padding: '0 17px 8px' },
  }, ...cells.map((c, i) => React.createElement('div', { key: i, style: { textAlign: i === 0 ? 'center' : i >= 2 && i <= 5 ? 'right' : 'left', paddingLeft: i === 6 ? 24 : 0 } },
    <Text style={PICK_HEAD}>{c}</Text>)))
}

type TouchDrag = { start: () => void; over: (team: number | null) => void; end: (toTeam: number | null) => void }

/** The team whose card header is under (x, y), if any. */
function pickTeamAt(x: number, y: number): number | null {
  const el = document.elementFromPoint(x, y)?.closest?.('[data-pick-team]')
  const n = el ? Number(el.getAttribute('data-pick-team')) : NaN
  return Number.isFinite(n) ? n : null
}

function CardHeader({
  style, onPress, draggable, dragging, onDragStart, onDragEnd, team, touchDrag, children,
}: {
  style: any
  onPress: () => void
  draggable: boolean
  dragging: boolean
  onDragStart: (e: any) => void
  onDragEnd: () => void
  team: number
  touchDrag?: TouchDrag
  children: React.ReactNode
}) {
  const ref = useRef<HTMLDivElement | null>(null)
  const latest = useRef(touchDrag)
  latest.current = touchDrag
  // Touch screens drag after a 300 ms hold (lib/holdDrag.ts); the browser's own
  // drag-and-drop (mouse) stays off there so it cannot start a second drag at
  // the system long-press.
  const [coarse, setCoarse] = useState(false)
  useEffect(() => {
    if (!IS_WEB || typeof window.matchMedia !== 'function') return
    setCoarse(window.matchMedia('(pointer: coarse)').matches)
  }, [])
  useEffect(() => {
    const el = ref.current
    if (!IS_WEB || !el || !draggable || !coarse) return
    return attachHoldDrag(el, () => ({
      onStart: () => latest.current?.start(),
      onMove: (x, y) => latest.current?.over(pickTeamAt(x, y)),
      onEnd: (x, y) => latest.current?.end(x === null || y === null ? null : pickTeamAt(x, y)),
    }))
  }, [draggable, coarse])
  if (!IS_WEB) {
    return <Pressable style={style} onPress={onPress}>{children}</Pressable>
  }
  const mouseDrag = draggable && !coarse
  return React.createElement('div', {
    ref,
    'data-pick-team': team,
    draggable: mouseDrag || undefined,
    onDragStart: mouseDrag ? onDragStart : undefined,
    onDragEnd: mouseDrag ? onDragEnd : undefined,
    onClick: onPress,
    style: {
      ...style, display: style.display ?? 'flex', cursor: draggable ? (dragging ? 'grabbing' : 'grab') : 'pointer',
      ...(draggable && coarse ? { userSelect: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none' } : null),
    },
  }, children)
}

// Neutral bordered chip at rest and on hover — REMOVE is no exception; the
// confirmation modal's actual delete button carries the destructive red.

// Skeleton for the Statbotics strip — labels are real (known ahead of the fetch),
// only the value area is greyed. See CLAUDE.md "Skeleton chrome uses real colors."
// Mirrors the real statInsetCell chrome (bordered, backgrounded) so the layout
// doesn't shift when the fetch resolves.
function StatSkeletonRow() {
  const labels = ['RATING', 'WORLD RANK', 'WIN RATE']
  return (
    <View style={{ flexDirection: 'row' as const, gap: theme.space.s8, paddingHorizontal: 16, paddingVertical: 12 }}>
      {labels.map((l) => (
        <View key={l} style={{
          flex: 1, padding: 10, borderRadius: theme.radius.control, borderWidth: 1,
          backgroundColor: cv('var(--panel-inset)', PANEL_INSET) as any,
          borderColor: cv('var(--border)', BORDER) as any,
        }}>
          <Text style={{
            fontFamily: MONO_LABEL, fontSize: 10, fontWeight: '600', letterSpacing: 0.5,
            color: cv('var(--muted)', MUTED) as any, textTransform: 'uppercase' as const, marginBottom: 6,
          }}>
            {l}
          </Text>
          <View style={{ width: 40, height: 20, borderRadius: theme.radius.tag, backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any }} />
        </View>
      ))}
    </View>
  )
}

type TeamMeta = {
  name: string | null
  city: string | null
  state_prov: string | null
  statsLoading: boolean
  // statbotics-team's answer: Statbotics EPA (live or "as of" a stored copy),
  // or our OPR from TBA results when Statbotics has no data (lib/teamRating.ts).
  stats: StatsResponse | null
}

// The source of a rating, on every value (owner, 2026-12-08): EPA or OPR.
function SourceTag({ kind }: { kind: 'EPA' | 'OPR' }) {
  return (
    <View style={{
      borderWidth: 1, borderColor: cv('var(--border-str)', BORDER_STR) as any, borderRadius: theme.radius.tag,
      paddingHorizontal: 4, paddingVertical: 1,
    }}>
      <Text style={{ ...TAG_TEXT, fontSize: 10, color: cv('var(--muted)', MUTED) as any }}>{kind}</Text>
    </View>
  )
}

// How many of a team's matches we scouted, as one neutral tag (owner, 2026-12-10).
function ScoutedTag({ n }: { n: number }) {
  return (
    <View testID="scouted-tag" style={{
      borderWidth: 1, borderColor: cv('var(--border-str)', BORDER_STR) as any, borderRadius: theme.radius.tag,
      paddingHorizontal: 4, paddingVertical: 1,
    }}>
      <Text style={{ ...TAG_TEXT, fontSize: 10, color: cv('var(--muted)', MUTED) as any }}>{n > 0 ? `${n} SCOUTED` : 'NOT SCOUTED'}</Text>
    </View>
  )
}

// The rest of the rating, in the open card: the team's record, the OPR
// components and the source sentence (the rating, rank and win rate are
// already in the row or the card's strip; the sentence is shown once here,
// not under every row).
function RatingDetail({ rating, loading }: { rating: Rating; loading: boolean }) {
  const s = makeStyles()
  if (loading) return null
  const cells: { label: string; value: string }[] = []
  if (rating.record) cells.push({ label: 'RECORD (W-L-T)', value: rating.record })
  for (const c of rating.components) cells.push({ label: `${c.label} OPR`, value: c.value })
  if (cells.length === 0 && !rating.note) return null
  return (
    <View style={[s.insetCell, { marginBottom: theme.space.s8 }]} testID="rating-detail">
      <Text style={s.insetLabel}>{rating.kind === 'OPR' ? 'Rating · OPR' : 'Rating'}</Text>
      {cells.length > 0 && (
        <View style={[s.statInsetRow, { paddingHorizontal: 0, paddingVertical: 0, flexWrap: 'wrap' as const }]}>
          {cells.map((c) => (
            <View key={c.label} style={[s.statInsetCell, { flex: undefined, flexGrow: 1, flexBasis: '18%' as any, minWidth: 120 }]}>
              <Text style={s.statInsetLabel}>{c.label}</Text>
              <Text style={s.statInsetValue}>{c.value}</Text>
            </View>
          ))}
        </View>
      )}
      {!!rating.note && <Text style={[s.insetBodyMuted, cells.length > 0 && { marginTop: 8 }]}>{rating.note}</Text>}
    </View>
  )
}

// One line under the board saying what the tags mean, only when it matters.
function RatingLegend({ metas }: { metas: (TeamMeta | undefined)[] }) {
  const ratings = metas.filter((m): m is TeamMeta => !!m && !m.statsLoading).map((m) => ({ r: ratingOf(m.stats), stale: !!m.stats?.stale }))
  const anyOpr = ratings.some((x) => x.r.kind === 'OPR')
  const anyStale = ratings.some((x) => x.stale)
  if (!anyOpr && !anyStale) return null
  const parts = ['EPA from Statbotics.']
  if (anyOpr) parts.push('OPR calculated from TBA results when Statbotics has no data.')
  if (anyStale) parts.push("AS OF: Statbotics isn't responding, so its last value is shown.")
  return (
    <Text testID="rating-legend" style={{ fontFamily: SANS, fontSize: 12, lineHeight: 17, color: cv('var(--muted)', MUTED) as any, marginTop: 4 }}>
      {parts.join(' ')}
    </Text>
  )
}

export default function Picklist() {
  const { width } = useSsrSafeWindowDimensions()
  // Columns only where all eight fit beside the sidebar; narrower, cards.
  const pickColumns = IS_WEB && width >= 1200
  const { eventKey: rawEventKey } = useLocalSearchParams<{ eventKey: string }>()
  const isPreseason = !rawEventKey
  const eventKey = rawEventKey || PRESEASON_KEY
  const { currentTeamNumber, currentMembership, loading: teamLoading } = useTeam()
  const eventNames = useEventNames(currentTeamNumber, [eventKey])
  const [addTeamNum, setAddTeamNum] = useState('')
  const [showAdd, setShowAdd] = useState(false)
  const [removeTarget, setRemoveTarget] = useState<number | null>(null)
  const [addInputFocused, setAddInputFocused] = useState(false)
  const [addPreviewName, setAddPreviewName] = useState<string | null>(null)
  const [addPreviewChecked, setAddPreviewChecked] = useState(false)
  const [aiLoadingTeam, setAiLoadingTeam] = useState<number | null>(null)
  const [aiSummaries, setAiSummaries] = useState<Record<number, string>>({})
  const [aiErrors, setAiErrors] = useState<Record<number, string>>({})
  const [teamMeta, setTeamMeta] = useState<Record<number, TeamMeta>>({})
  const [draggingTeam, setDraggingTeam] = useState<number | null>(null)
  const [dragOverTeam, setDragOverTeam] = useState<number | null>(null)
  const [swapAnim, setSwapAnim] = useState<{ a: number; b: number } | null>(null)
  const rowHeightRef = useRef<Record<number, number>>({})
  const swapAnimA = useRef(new Animated.Value(0)).current
  const swapAnimB = useRef(new Animated.Value(0)).current

  useEffect(() => {
    supabase.auth.getUser()
  }, [])

  const { entries, loading, error, reload, save } = usePicklist(
    currentTeamNumber, eventKey ?? null,
  )
  const { config: seasonConfig, loading: seasonLoading } = useSeasonConfig()
  const sections = seasonConfig?.config.sections ?? null
  const scoring = seasonConfig?.config.scoring ?? {}
  // Match form versions (migration 182): each entry is scored with its own form.
  const { versions: formVersions, loaded: versionsLoaded } = useTeamFormVersions(currentTeamNumber)
  const [teamStats, setTeamStats] = useState<Record<number, TeamStats>>({})
  const statsLoadingRef = useRef<Set<number>>(new Set())

  useFocusEffect(useCallback(() => { reload() }, [reload]))

  // Hard numbers (matches scouted, avg auto/teleop, most-common endgame) come
  // straight from our own scouting_entries — no AI cost, so unlike the AI
  // blurb below they load eagerly for every card (mirrors the teamMeta/
  // Statbotics effect above) and work pre-season too, since scouting_entries
  // already carries PRESEASON_KEY as its event_key during pre-season.
  useEffect(() => {
    // Not before the season config: without its fields an entry doesn't count,
    // and the result is kept (a scouted team read NOT SCOUTED).
    if (!versionsLoaded || seasonLoading || !currentTeamNumber) return
    const missing = entries.map((e) => e.team).filter((t) => !(t in teamStats) && !statsLoadingRef.current.has(t))
    if (missing.length === 0) return
    missing.forEach((t) => statsLoadingRef.current.add(t))
    Promise.all(missing.map(async (team) => {
      let q = supabase
        .from('scouting_entries')
        .select('data, form_version_id')
        .eq('team_number', currentTeamNumber)
        .eq('target_team', team)
        .eq('event_key', eventKey)
      // A real event key already fixes the season; pre-season entries carry
      // the season-config year or the year of the team's own form.
      if (!/^\d{4}/.test(eventKey ?? '')) q = q.in('season', [...new Set([seasonConfig?.season ?? new Date().getFullYear(), formSeason()])])
      const { data } = await q
      const views = ((data ?? []) as { data: Record<string, unknown>; form_version_id: string | null }[])
        .map((e) => viewOfEntry(e, formVersions, sections, scoring))
        .filter((v): v is EntryView => !!v)
      const stats = computeTeamStatsFor(views)
      statsLoadingRef.current.delete(team)
      setTeamStats((prev) => ({ ...prev, [team]: stats }))
    }))
  }, [entries, currentTeamNumber, eventKey, sections, scoring, versionsLoaded, seasonLoading, formVersions, seasonConfig?.season])

  const isAdminOrLead =
    accessOf(currentMembership).manageProjectsScouting

  // Resolve team name + Statbotics stats for any newly-added board entries, all
  // in parallel — never blocks the list render; each card shows its own skeleton
  // until its fetch resolves. Existing entries already in teamMeta are skipped.
  useEffect(() => {
    const missing = entries.map((e) => e.team).filter((t) => !teamMeta[t])
    if (missing.length === 0 || !currentTeamNumber) return
    setTeamMeta((prev) => {
      const next = { ...prev }
      missing.forEach((t) => { next[t] = { name: null, city: null, state_prov: null, statsLoading: true, stats: null } })
      return next
    })
    // At an event, that event's EPA (cached per team and event); pre-season,
    // the season's.
    const atEvent = !isPreseason && /^\d{4}/.test(eventKey)
    const year = atEvent ? Number(eventKey.slice(0, 4)) : new Date().getFullYear()
    Promise.all(missing.map(async (team) => {
      const [teamRes, statsRes] = await Promise.all([
        supabase.from('teams').select('name, city, state_prov').eq('team_number', team).maybeSingle(),
        supabase.functions.invoke('statbotics-team', {
          body: { team_number: currentTeamNumber, target_team: team, year, ...(atEvent ? { event_key: eventKey } : {}) },
        }).catch(() => ({ data: { stats: null, source: 'unavailable' } })),
      ])
      const teamRow = teamRes.data as { name: string; city: string | null; state_prov: string | null } | null
      setTeamMeta((prev) => ({
        ...prev,
        [team]: {
          name: teamRow?.name ?? null,
          city: teamRow?.city ?? null,
          state_prov: teamRow?.state_prov ?? null,
          statsLoading: false,
          stats: ((statsRes as any)?.data ?? { stats: null, source: 'unavailable' }) as StatsResponse,
        },
      }))
    }))
  }, [entries, currentTeamNumber, eventKey, isPreseason])

  // Add-team preview: resolve the name from `teams` as the number is typed.
  useEffect(() => {
    const num = parseInt(addTeamNum.trim(), 10)
    if (isNaN(num)) { setAddPreviewName(null); setAddPreviewChecked(false); return }
    setAddPreviewChecked(false)
    const t = setTimeout(async () => {
      const { data } = await supabase.from('teams').select('name').eq('team_number', num).maybeSingle()
      setAddPreviewName((data as { name: string } | null)?.name ?? null)
      setAddPreviewChecked(true)
    }, 350)
    return () => clearTimeout(t)
  }, [addTeamNum])

  async function addTeam() {
    const num = parseInt(addTeamNum.trim(), 10)
    if (isNaN(num) || entries.some((e) => e.team === num)) return
    const updated: PicklistEntry[] = [
      ...entries,
      { team: num, note: '', crossed_off: false, conviction: 'medium' },
    ]
    await save(updated)
    setAddTeamNum('')
    setAddPreviewName(null)
    setAddPreviewChecked(false)
    setShowAdd(false)
  }

  async function toggleCrossOff(team: number) {
    const updated = entries.map((e) =>
      e.team === team ? { ...e, crossed_off: !e.crossed_off } : e
    )
    await save(updated)
  }

  async function setNote(team: number, note: string) {
    // Throws after the notice so NoteInput keeps RETRY and the draft.
    if (!(await guardContent(note))) throw new Error('Content not allowed')
    const updated = entries.map((e) =>
      e.team === team ? { ...e, note } : e
    )
    const err = await save(updated)
    if (err) throw err
  }

  const SWAP_GAP = theme.space.s12
  const SWAP_DURATION = 200

  // MOVE UP / MOVE DOWN slide the two swapping cards toward each other's slot
  // (translateY, ~card-height, ~200ms) before the actual reorder lands — a
  // visual cue that something moved rather than an instant snap. Distance is
  // each card's live measured height (via onLayout in renderItem) so it holds
  // up whether the neighbor is collapsed or expanded.
  async function animatedMove(team: number, direction: 'up' | 'down') {
    const idx = entries.findIndex((e) => e.team === team)
    const neighborIdx = direction === 'up' ? idx - 1 : idx + 1
    if (idx === -1 || neighborIdx < 0 || neighborIdx >= entries.length) return
    const neighbor = entries[neighborIdx]
    const aHeight = rowHeightRef.current[team] ?? 80
    const bHeight = rowHeightRef.current[neighbor.team] ?? 80
    const sign = direction === 'up' ? -1 : 1
    const aDist = sign * (bHeight + SWAP_GAP)
    const bDist = -sign * (aHeight + SWAP_GAP)

    setSwapAnim({ a: team, b: neighbor.team })
    swapAnimA.setValue(0)
    swapAnimB.setValue(0)

    await new Promise<void>((resolve) => {
      Animated.parallel([
        Animated.timing(swapAnimA, { toValue: aDist, duration: SWAP_DURATION, useNativeDriver: true }),
        Animated.timing(swapAnimB, { toValue: bDist, duration: SWAP_DURATION, useNativeDriver: true }),
      ]).start(() => resolve())
    })

    const updated = [...entries]
    const tmp = updated[idx]
    updated[idx] = updated[neighborIdx]
    updated[neighborIdx] = tmp
    await save(updated)

    swapAnimA.setValue(0)
    swapAnimB.setValue(0)
    setSwapAnim(null)
  }

  async function removeTeam(team: number) {
    const updated = entries.filter((e) => e.team !== team)
    await save(updated)
  }

  async function confirmRemoveTeam() {
    if (removeTarget === null) return
    const team = removeTarget
    setRemoveTarget(null)
    await removeTeam(team)
  }

  // Drag-to-reorder (web, mouse-driven). The card header is dragged and
  // dropped onto another card; that card's index becomes the dropped team's
  // new position. MOVE UP / MOVE DOWN remain as the touch/keyboard-safe
  // fallback since HTML5 drag-and-drop has no touch support.
  async function reorderTeam(team: number, toIndex: number) {
    const fromIndex = entries.findIndex((e) => e.team === team)
    if (fromIndex === -1 || fromIndex === toIndex) return
    const updated = [...entries]
    const [moved] = updated.splice(fromIndex, 1)
    updated.splice(toIndex, 0, moved)
    await save(updated)
  }

  function handleDragStart(e: any, team: number) {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', String(team))
    setDraggingTeam(team)
  }

  function handleDragEnd() {
    setDraggingTeam(null)
    setDragOverTeam(null)
  }

  function handleDragOver(e: any, team: number) {
    e.preventDefault()
    if (team !== draggingTeam) setDragOverTeam(team)
  }

  function handleDragLeave(team: number) {
    setDragOverTeam((prev) => (prev === team ? null : prev))
  }

  function handleDrop(e: any, team: number) {
    e.preventDefault()
    const draggedNum = parseInt(e.dataTransfer.getData('text/plain'), 10)
    setDraggingTeam(null)
    setDragOverTeam(null)
    if (isNaN(draggedNum) || draggedNum === team) return
    const toIndex = entries.findIndex((en) => en.team === team)
    if (toIndex === -1) return
    reorderTeam(draggedNum, toIndex)
  }

  async function generateAI(targetTeam: number) {
    // Needs real match data at a real event — nothing to summarize pre-season.
    if (!currentTeamNumber || !eventKey || isPreseason) return
    setAiLoadingTeam(targetTeam)
    setAiErrors((prev) => { const next = { ...prev }; delete next[targetTeam]; return next })
    try {
      const { data, error: fnErr } = await supabase.functions.invoke('generate-ai-summary', {
        body: {
          team_number: currentTeamNumber,
          target_team: targetTeam,
          event_key: eventKey,
          season: new Date().getFullYear(),
        },
      })
      if (fnErr) {
        setAiErrors((prev) => ({ ...prev, [targetTeam]: fnErr.message ?? 'Failed to generate summary' }))
        setAiLoadingTeam(null)
        return
      }
      setAiSummaries((prev) => ({ ...prev, [targetTeam]: data.summary }))
    } catch {
      setAiErrors((prev) => ({ ...prev, [targetTeam]: 'Network error' }))
    }
    setAiLoadingTeam(null)
  }

  const styles = makeStyles()

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
      <View style={styles.container}>
        {/* Header */}
        <View style={styles.header}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: width < 768 ? 6 : theme.space.s12, flex: 1, minWidth: 0, paddingLeft: titleInset(width) }}>
            <View style={[styles.headerText, { paddingLeft: 0 }]}>
              <PageTitle title="Pick Board" crumbs={[{ label: 'COMPETITION', onPress: () => router.push('/(app)/competition' as any) }]} />
            </View>
          </View>
          {isAdminOrLead && (
            <Pressable onPress={() => setShowAdd(true)} style={styles.addBtn}>
              <Text style={styles.addBtnLabel}>+ ADD</Text>
            </Pressable>
          )}
        </View>

        <FlatList
          {...({ dataSet: { wsPage: '1' } } as object)}
          data={entries}
          keyExtractor={(e) => String(e.team)}
          ListHeaderComponent={
            <>
              <EventChip teamNumber={currentTeamNumber} name={isPreseason ? 'Pre-season' : (eventNames[eventKey] || eventKey)}
                onChange={(ev) => router.setParams({ eventKey: ev.key } as any)} />
              {pickColumns && entries.length > 0 ? <PickHeaderRow /> : null}
            </>
          }
          style={styles.entriesList}
          renderItem={({ item, index }) => {
            // MOVE UP/DOWN is only reachable from the expanded actions row, so
            // the moving card ('a') is virtually always taller than its
            // collapsed neighbor ('b') mid-swap. translateY doesn't change DOM
            // stacking order, so without an explicit zIndex the later-in-list
            // neighbor would paint over the moving card during the overlap —
            // keep the card the lead actually triggered on top.
            const animatedStyle = swapAnim?.a === item.team
              ? { transform: [{ translateY: swapAnimA }], zIndex: 2, position: 'relative' as const }
              : swapAnim?.b === item.team
              ? { transform: [{ translateY: swapAnimB }], zIndex: 1, position: 'relative' as const }
              : undefined
            return (
              <Animated.View
                style={animatedStyle}
                onLayout={(e) => { rowHeightRef.current[item.team] = e.nativeEvent.layout.height }}
              >
                <PickRow
                  entry={item}
                  rank={index + 1}
                  meta={teamMeta[item.team]}
                  scoutStats={teamStats[item.team]}
                  isAdminOrLead={isAdminOrLead}
                  onToggle={() => toggleCrossOff(item.team)}
                  onMoveUp={() => animatedMove(item.team, 'up')}
                  onMoveDown={() => animatedMove(item.team, 'down')}
                  onRemove={() => setRemoveTarget(item.team)}
                  onAI={() => generateAI(item.team)}
                  canAI={!isPreseason}
                  aiLoading={aiLoadingTeam === item.team}
                  aiSummary={aiSummaries[item.team]}
                  aiError={aiErrors[item.team]}
                  onNoteChange={(note) => setNote(item.team, note)}
                  onAssign={() => router.push({ pathname: '/(app)/assignments', params: { eventKey: isPreseason ? '' : eventKey } })}
                  isFirst={index === 0}
                  isLast={index === entries.length - 1}
                  isDragging={draggingTeam === item.team}
                  isDragOver={dragOverTeam === item.team}
                  onDragStart={(e) => handleDragStart(e, item.team)}
                  onDragEnd={handleDragEnd}
                  onDragOverCard={(e) => handleDragOver(e, item.team)}
                  onDragLeaveCard={() => handleDragLeave(item.team)}
                  onDropCard={(e) => handleDrop(e, item.team)}
                  columns={pickColumns}
                  touchDrag={{
                    start: () => { setDraggingTeam(item.team); setDragOverTeam(null) },
                    over: (t) => setDragOverTeam(t !== null && t !== item.team ? t : null),
                    end: (t) => {
                      setDraggingTeam(null); setDragOverTeam(null)
                      if (t === null || t === item.team) return
                      const toIndex = entries.findIndex((en) => en.team === t)
                      if (toIndex !== -1) reorderTeam(item.team, toIndex)
                    },
                  }}
                />
              </Animated.View>
            )
          }}
          ListEmptyComponent={() => {
            if (loading || teamLoading) return (
              <View>
                {[0, 1, 2, 3].map(i => (
                  <View key={i} style={{
                    flexDirection: 'row', alignItems: 'center', gap: theme.space.s12,
                    paddingVertical: 14, paddingHorizontal: 16,
                    borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any, borderRadius: theme.radius.panel,
                    marginBottom: theme.space.s8,
                  }}>
                    <View style={{
                      width: 52, height: 52, borderRadius: theme.radius.control, borderWidth: 1,
                      borderColor: cv('var(--border)', BORDER) as any,
                      backgroundColor: cv('var(--panel-inset)', PANEL_INSET) as any,
                    }} />
                    <View style={{ flex: 1, gap: 6 }}>
                      <SkeletonBar height={20} width={70} />
                      <SkeletonBar height={14} width="45%" />
                    </View>
                  </View>
                ))}
              </View>
            )
            if (error) return (
              <View style={styles.centered}>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            )
            return (
              <View>
                <Panel>
                  <View style={{ padding: 20, alignItems: 'center' }}>
                    <Text style={{ fontFamily: SANS, fontSize: 15, fontWeight: '600', color: cv('var(--fg)', FG) as any, marginBottom: 6 }}>
                      No teams on the board
                    </Text>
                    <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any, textAlign: 'center', lineHeight: 19, marginBottom: isAdminOrLead ? 16 : 0 }}>
                      {isAdminOrLead
                        ? (isPreseason
                            ? 'Add teams you’re scouting on paper — from a district list, past results, or word of mouth. Rank and note them now; carries over once a real event is selected.'
                            : 'Add teams to start building your alliance selection strategy.')
                        : 'The members who plan your scouting will add teams to the pick board before alliance selection.'}
                    </Text>
                    {isAdminOrLead && (
                      <Pressable onPress={() => setShowAdd(true)} style={styles.addTeamChip}>
                        <Text style={styles.addBtnLabel}>+ ADD TEAM</Text>
                      </Pressable>
                    )}
                  </View>
                </Panel>
              </View>
            )
          }}
          ListFooterComponent={<RatingLegend metas={entries.map((e) => teamMeta[e.team])} />}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
        />

        {/* Add team modal */}
        <ModalSheet visible={showAdd} onClose={() => setShowAdd(false)}>
              <Text style={styles.modalTitle}>Add Team</Text>
              <TextInput
                style={[styles.modalInput, IS_WEB && ({ outline: 'none' } as any), addInputFocused && styles.modalInputFocused]}
                placeholder="TEAM NUMBER…"
                placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
                value={addTeamNum}
                onChangeText={setAddTeamNum}
                onFocus={() => setAddInputFocused(true)}
                onBlur={() => setAddInputFocused(false)}
                keyboardType="number-pad"
                onSubmitEditing={addTeam}
                autoFocus
              />
              {addPreviewChecked && (
                <ModalBody style={{ marginBottom: theme.space.s16 }}>
                  {addPreviewName ? `→ ${addPreviewName}` : 'Team not found — you can still add it by number.'}
                </ModalBody>
              )}
              <View style={styles.modalActions}>
                <Pressable onPress={() => setShowAdd(false)} style={[styles.modalBtn, styles.modalBtnGhost]}>
                  <Text style={styles.modalBtnGhostLabel}>Cancel</Text>
                </Pressable>
                <Pressable onPress={addTeam} style={[styles.modalBtn, styles.modalBtnPrimary]}>
                  <Text style={styles.modalBtnPrimaryLabel}>Add</Text>
                </Pressable>
              </View>
</ModalSheet>

        {/* Remove team confirmation modal */}
        <ModalSheet visible={removeTarget !== null} onClose={() => setRemoveTarget(null)}>
              <Text style={styles.modalTitle}>
                Remove {removeTarget !== null ? (teamMeta[removeTarget]?.name ?? `Team ${removeTarget}`) : ''} from pick list?
              </Text>
              <View style={styles.modalActions}>
                <Pressable onPress={() => setRemoveTarget(null)} style={[styles.modalBtn, styles.modalBtnGhost]}>
                  <Text style={styles.modalBtnGhostLabel}>Cancel</Text>
                </Pressable>
                <Pressable onPress={confirmRemoveTeam} style={[styles.modalBtn, styles.modalBtnDanger]}>
                  <Text style={styles.modalBtnDangerLabel}>Remove</Text>
                </Pressable>
              </View>
</ModalSheet>
      </View>
    </View>
  )
}

type PickRowProps = {
  entry: PicklistEntry
  rank: number
  meta?: TeamMeta
  scoutStats?: TeamStats
  isAdminOrLead: boolean
  isFirst: boolean
  isLast: boolean
  onToggle: () => void
  onMoveUp: () => void
  onMoveDown: () => void
  onRemove: () => void
  onAI: () => void
  canAI: boolean
  aiLoading: boolean
  aiSummary?: string
  aiError?: string
  onNoteChange: (note: string) => Promise<void>
  onAssign: () => void
  isDragging: boolean
  isDragOver: boolean
  onDragStart: (e: any) => void
  onDragEnd: () => void
  onDragOverCard: (e: any) => void
  onDragLeaveCard: () => void
  onDropCard: (e: any) => void
  /** Desktop: the header is a row of columns and the stats strip folds into it. */
  columns?: boolean
  touchDrag?: TouchDrag
}

function PickRow({
  entry, rank, meta, scoutStats, isAdminOrLead, isFirst, isLast,
  onToggle, onMoveUp, onMoveDown, onRemove, onAI, canAI,
  aiLoading, aiSummary, aiError, onNoteChange, onAssign,
  isDragging, isDragOver, onDragStart, onDragEnd, onDragOverCard, onDragLeaveCard, onDropCard, columns, touchDrag,
}: PickRowProps) {
  const [expanded, setExpanded] = useState(false)
  const styles = makeStyles()

  const location = meta ? [meta.city, meta.state_prov].filter(Boolean).join(', ') : ''
  const rating: Rating = ratingOf(meta?.stats)
  // Always three equal boxes on a phone card (owner, 2026-12-10); a missing
  // value (an OPR team has no world rank) shows a muted dash.
  const hasStats = !!(rating.kind && rating.value) || !!rating.worldRank || !!rating.winRate
  const statCells: { label: string; value: string | null }[] = [
    { label: 'RATING', value: rating.kind ? rating.value : null },
    { label: 'WORLD RANK', value: rating.worldRank },
    { label: 'WIN RATE', value: rating.winRate },
  ]
  const columnValue: Record<string, string | null> = {
    RATING: rating.value, 'WORLD RANK': rating.worldRank, 'WIN RATE': rating.winRate,
  }
  const scouted = scoutStats ? scoutStats.matchesScouted : null

  const cardStyle = {
    ...styles.pickCard,
    ...(entry.crossed_off ? styles.pickCardCrossed : null),
    ...(isDragging ? styles.pickCardDragging : null),
  }

  return (
    <Panel
      style={cardStyle as any}
      onDragOver={onDragOverCard}
      onDragLeave={onDragLeaveCard}
      onDrop={onDropCard}
    >
      {isDragOver && <View pointerEvents="none" style={styles.dragOverRing} />}
      {columns ? (
      <CardHeader
        style={{ ...styles.cardHeader, display: 'grid', gridTemplateColumns: PICK_TRACKS, columnGap: 12, gap: undefined, alignItems: 'center', minHeight: PICK_ROW_H, boxSizing: 'border-box' }}
        onPress={() => setExpanded(!expanded)}
        draggable={isAdminOrLead}
        dragging={isDragging}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        team={entry.team}
        touchDrag={touchDrag}
      >
        <View style={[styles.rankCol, { width: 56, minHeight: 44 }]}>
          <Text style={[styles.rankNum, { fontSize: 28, lineHeight: 32, fontVariant: ['tabular-nums'] }]}>{rank}</Text>
        </View>
        <View style={{ minWidth: 0 }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 10, minWidth: 0 }}>
            <Text style={[styles.teamNum, { fontVariant: ['tabular-nums'] }, entry.crossed_off && styles.crossedText]}>{entry.team}</Text>
            <Text style={[styles.teamName, { marginTop: 0, flexShrink: 1 }]} numberOfLines={1}>{meta?.name ?? `Team ${entry.team}`}</Text>
          </View>
          {!!location && <Text style={styles.teamLocation} numberOfLines={1}>{location}</Text>}
        </View>
        {['RATING', 'WORLD RANK', 'WIN RATE'].map(label => {
          const value = columnValue[label]
          return (
            <View key={label} style={{ alignItems: 'flex-end', justifyContent: 'center', gap: 2 }}>
              {meta?.statsLoading
                ? <SkeletonBar height={12} width={48} />
                : <>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      {label === 'RATING' && rating.kind && !!value && <SourceTag kind={rating.kind} />}
                      <Text style={{ fontFamily: MONO_DATA, fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'], textAlign: 'right', color: value ? cv('var(--fg)', FG) as any : cv('var(--muted)', MUTED) as any }}>{value ?? '—'}</Text>
                    </View>
                    {/* Where the rating comes from, in a few words (the full sentence is in the open card). */}
                    {label === 'RATING' && !!rating.short && <Text numberOfLines={1} style={{ ...CAPS_LABEL, fontSize: 10, color: cv('var(--muted)', MUTED) as any }}>{rating.short}</Text>}
                  </>}
            </View>
          )
        })}
        <View style={{ alignItems: 'flex-end' }}>
          {scouted === null
            ? <SkeletonBar height={12} width={24} />
            : <Text style={{ fontFamily: MONO_DATA, fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'], color: scouted ? cv('var(--fg)', FG) as any : cv('var(--muted)', MUTED) as any }}>{scouted || '—'}</Text>}
        </View>
        <Text numberOfLines={1} style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any, minWidth: 0, paddingLeft: 24 }}>
          {entry.note || '—'}
        </Text>
        <ExpandIndicator expanded={expanded} />
      </CardHeader>
      ) : (
      <CardHeader
        style={{ ...styles.cardHeader, gap: 10, paddingTop: 8, paddingBottom: 8, paddingLeft: 10, paddingRight: 12 }}
        onPress={() => setExpanded(!expanded)}
        draggable={isAdminOrLead}
        dragging={isDragging}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        team={entry.team}
        touchDrag={touchDrag}
      >
        <View style={[styles.rankCol, { width: 40, minHeight: 40 }]}>
          <Text style={[styles.rankNum, { fontSize: 24, lineHeight: 28 }]}>{rank}</Text>
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'baseline', gap: 8, minWidth: 0 }}>
              <Text style={[styles.teamNum, { fontSize: 17 }, entry.crossed_off && styles.crossedText]}>
                {entry.team}
              </Text>
              <Text style={[styles.teamName, { marginTop: 0, flexShrink: 1 }]} numberOfLines={1}>
                {meta?.name ?? `Team ${entry.team}`}
              </Text>
            </View>
            <ExpandIndicator expanded={expanded} compact />
          </View>
          {/* Line 2: the location, and the scouted count as one tag, always
              right-aligned under the chevron (owner, 2026-12-10). */}
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, minWidth: 0 }}>
            <Text style={[styles.teamLocation, { marginTop: 0, flexShrink: 1 }]} numberOfLines={1}>{location}</Text>
            {scouted !== null && <ScoutedTag n={scouted} />}
          </View>
        </View>
      </CardHeader>
      )}

      {/* Rating strip, cards only (on desktop these are columns). Same height on
          every card: the source shows in a few words inside the rating cell; the
          full sentence and OPR components are in the open card (owner, 2026-12-08). */}
      {!columns && (
      <View style={styles.statsStrip}>
        {meta?.statsLoading ? (
          <StatSkeletonRow />
        ) : hasStats ? (
          <View style={[styles.statInsetRow, { gap: 6, paddingHorizontal: 10, paddingVertical: 8 }]}>
            {statCells.map((c) => (
              <View key={c.label} testID={`stat-${c.label}`} style={[styles.statInsetCell, { flex: 1, flexBasis: 0, paddingVertical: 6, paddingHorizontal: 8, minWidth: 0 }]}>
                {/* Label row: the label left, the source tag right (owner, 2026-12-10). */}
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4, minHeight: 16 }}>
                  <Text style={[styles.statInsetLabel, { marginBottom: 0, flexShrink: 1 }]} numberOfLines={1}>{c.label}</Text>
                  {c.label === 'RATING' && !!rating.kind && !!c.value && <SourceTag kind={rating.kind} />}
                </View>
                <Text style={[styles.statInsetValue, { fontSize: 15, marginTop: 2 }, !c.value && { color: cv('var(--muted)', MUTED) as any, fontWeight: '400' as const }]} numberOfLines={1}>{c.value ?? '—'}</Text>
              </View>
            ))}
          </View>
        ) : (
          <View style={styles.statsEmpty}>
            <Text style={styles.statsEmptyText}>
              {rating.empty ?? 'No Statbotics data or match results for this team yet.'}
            </Text>
          </View>
        )}
      </View>
      )}

      {expanded && (
        <View style={styles.summarySlotWrap}>
          <RatingDetail rating={rating} loading={!!meta?.statsLoading} />
          {!scoutStats ? (
            <View style={styles.insetCell}>
              <StatSkeletonRow />
            </View>
          ) : scoutStats.matchesScouted === 0 ? (
            <View style={[styles.insetCell, { gap: 10 }]} testID="no-scouting-data">
              <Text style={[styles.insetLabel, { marginBottom: 0 }]}>Our Scouting</Text>
              <Text style={styles.insetBody}>No scouting data yet.</Text>
              <Text style={styles.insetBodyMuted}>
                {isAdminOrLead
                  ? 'Assign scouts to this team\'s matches; averages and an AI read appear here once entries come in.'
                  : 'Your scouting leads assign scouts to its matches; averages appear here once entries come in.'}
              </Text>
              {isAdminOrLead && <View style={{ flexDirection: 'row' }}><ActionChip label="ASSIGN SCOUTS" onPress={onAssign} /></View>}
            </View>
          ) : (
            <>
              <View style={styles.insetCell}>
                <Text style={styles.insetLabel}>Our Scouting · {scoutStats.matchesScouted} {scoutStats.matchesScouted === 1 ? 'Match' : 'Matches'}</Text>
                <View style={[styles.statInsetRow, { paddingHorizontal: 0, paddingVertical: 0, flexWrap: 'wrap' as const }]}>
                  <View style={[styles.statInsetCell, styles.statInsetCellWrap]}>
                    <Text style={styles.statInsetLabel}>AVG AUTO</Text>
                    <Text style={styles.statInsetValue}>{scoutStats.avgAuto.toFixed(1)}</Text>
                  </View>
                  <View style={[styles.statInsetCell, styles.statInsetCellWrap]}>
                    <Text style={styles.statInsetLabel}>AVG TELEOP</Text>
                    <Text style={styles.statInsetValue}>{scoutStats.avgTeleop.toFixed(1)}</Text>
                  </View>
                  <View style={[styles.statInsetCell, styles.statInsetCellWrap]}>
                    <Text style={styles.statInsetLabel}>AVG TOTAL</Text>
                    <Text style={styles.statInsetValue}>{scoutStats.avgTotal.toFixed(1)}</Text>
                  </View>
                  {!!scoutStats.topEndgame && (
                    <View style={[styles.statInsetCell, styles.statInsetCellWrap]}>
                      <Text style={styles.statInsetLabel}>TOP ENDGAME</Text>
                      <Text style={styles.statInsetValue} numberOfLines={1}>{scoutStats.topEndgame}</Text>
                    </View>
                  )}
                </View>
              </View>
              <View style={[styles.insetCell, { marginTop: theme.space.s8 }]}>
                <Text style={styles.insetLabel}>AI Read</Text>
                {aiLoading ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Spinner size="small" />
                    <Text style={styles.insetBody}>Generating AI read…</Text>
                  </View>
                ) : aiError ? (
                  <Text style={[styles.insetBody, { color: cv('var(--danger)', theme.colors.danger) as any }]}>{aiError}</Text>
                ) : aiSummary ? (
                  <Text style={styles.insetBody}>{aiSummary}</Text>
                ) : (
                  <Text style={styles.insetBodyMuted}>
                    {canAI ? 'Tap AI SUMMARY below for a qualitative read on top of these numbers.' : 'AI reads are unavailable pre-season.'}
                  </Text>
                )}
              </View>
            </>
          )}
        </View>
      )}

      {expanded && isAdminOrLead && (
        <View style={styles.pickActions}>
          <Text style={styles.fieldLabel}>Note</Text>
          <View style={{ marginBottom: theme.space.s12 }}>
            <NoteInput
              value={entry.note}
              onSave={onNoteChange}
              placeholder="Add a scouting note…"
              alwaysShowChip
            />
          </View>

          <View style={styles.actionRow}>
            <ActionChip label={entry.crossed_off ? 'RESTORE' : 'CROSS OFF'} onPress={onToggle} />
            {canAI && <ActionChip label="AI SUMMARY" onPress={onAI} disabled={aiLoading} />}
            {!isFirst && <ActionChip label="MOVE UP" onPress={onMoveUp} />}
            {!isLast && <ActionChip label="MOVE DOWN" onPress={onMoveDown} />}
            {/* U1: the destructive action last, red at rest (B4). */}
            <MonoChip label="REMOVE" variant="danger" onPress={onRemove} />
          </View>
        </View>
      )}
    </Panel>
  )
}

function makeStyles() {
  return {
    container: { flex: 1 },

    header: {
      minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10,
      flexDirection: 'row' as const,
      alignItems: 'center' as const,
      justifyContent: 'space-between' as const,
      gap: theme.space.s12,
      borderBottomWidth: 1,
      borderBottomColor: cv('var(--border)', BORDER) as any,
    },
    headerText: { flex: 1 },
    pageTitle: { ...PAGE_TITLE },
    // The same size as the back button beside it (PageTitle's BackButton: 32 tall).
    addBtn: {
      height: 32, minWidth: 44, alignItems: 'center' as const, justifyContent: 'center' as const,
      paddingHorizontal: 10, borderWidth: 1, borderRadius: theme.radius.control,
      borderColor: cv('var(--border-str)', BORDER_STR) as any,
      backgroundColor: BUTTON_FILL,
    },
    addBtnLabel: { fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, letterSpacing: 0.5, color: cv('var(--fg)', FG) as any },
    addTeamChip: {
      minHeight: 44, justifyContent: 'center' as const,
      paddingVertical: 10, paddingHorizontal: 16, borderWidth: 1, borderRadius: theme.radius.control,
      borderColor: cv('var(--border-str)', BORDER_STR) as any,
      backgroundColor: BUTTON_FILL,
    },

    centered: { flex: 1, justifyContent: 'center' as const, alignItems: 'center' as const, padding: theme.space.s24 },
    // FlatList had no `style` prop (only contentContainerStyle) — without a
    // bounded height it never became its own scroll region; on iPad Safari's
    // inconsistent viewport-height handling, expanded content below the fold
    // was unreachable. flex:1 here (inside the already-flex:1 `container`)
    // makes the list itself the bounded, scrollable area.
    entriesList: { flex: 1 },
    // Page edge alignment (A1): the nav wrapper already pads the page.
    listContent: { paddingTop: 20, paddingBottom: theme.space.s48 },
    errorText: { fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any },

    // Pick cards
    pickCard: { marginBottom: theme.space.s12 },
    pickCardCrossed: { opacity: 0.5 },
    pickCardDragging: { opacity: 0.5 },
    // Panel's CSS class sets border with !important on web, so a drop-target
    // highlight can't be shown by passing borderColor through Panel's style —
    // it silently loses to the CSS rule. See dragOverRing below instead.
    // White (colors.textHi), not blue — blue is reserved for live/status
    // signals app-wide, not drag/drop affordances.
    dragOverRing: {
      position: 'absolute' as const, top: 0, left: 0, right: 0, bottom: 0,
      borderWidth: 2, borderRadius: theme.radius.panel,
      borderColor: cv('var(--fg)', FG) as any,
    },
    cardHeader: {
      flexDirection: 'row' as const,
      alignItems: 'center' as const,
      gap: theme.space.s12,
      paddingTop: 14, paddingBottom: 14,
      paddingLeft: 16, paddingRight: 16,
    },
    rankCol: {
      width: 52, minHeight: 52, alignItems: 'center' as const, justifyContent: 'center' as const,
      backgroundColor: cv('var(--panel-inset)', PANEL_INSET) as any,
      borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any,
      borderRadius: theme.radius.control,
    },
    rankNum: { fontFamily: MONO_DATA, fontSize: 38, lineHeight: 42, fontWeight: '700' as const, color: cv('var(--fg)', FG) as any },
    teamNum: { fontFamily: MONO_DATA, fontSize: 20, fontWeight: '700' as const, color: cv('var(--fg)', FG) as any },
    teamName: { fontFamily: SANS, fontSize: 14, fontWeight: '500' as const, color: cv('var(--fg)', FG) as any, marginTop: 2 },
    teamLocation: { fontFamily: SANS, fontSize: 12, color: cv('var(--muted)', MUTED) as any, marginTop: 1 },
    crossedText: { textDecorationLine: 'line-through' as const, color: cv('var(--muted)', MUTED) as any },

    // Statbotics strip — each stat in its own bordered inset cell (matches the
    // Team page's stat-panel treatment), not plain text on the card surface.
    statsStrip: { borderTopWidth: 1, borderTopColor: cv('var(--border)', BORDER) as any },
    statInsetRow: { flexDirection: 'row' as const, gap: theme.space.s8, paddingHorizontal: 16, paddingVertical: 12 },
    statInsetCell: {
      flex: 1, padding: 10, borderRadius: theme.radius.control, borderWidth: 1,
      backgroundColor: cv('var(--panel-inset)', PANEL_INSET) as any,
      borderColor: cv('var(--border)', BORDER) as any,
    },
    // Hard-stats grid (4 cells) reuses statInsetCell's border/bg but needs to
    // wrap gracefully — statInsetCell's own flex:1 (built for the 3-cell
    // Statbotics strip) squeezes TOP ENDGAME's longer string on narrow rows.
    statInsetCellWrap: { flex: undefined, flexGrow: 1, flexBasis: '22%' as any, minWidth: 84 },
    statInsetLabel: {
      fontFamily: MONO_LABEL, fontSize: 10, fontWeight: '600' as const, letterSpacing: 0.5,
      color: cv('var(--muted)', MUTED) as any, textTransform: 'uppercase' as const, marginBottom: 4,
    },
    statInsetValue: { fontFamily: MONO_DATA, fontSize: 20, fontWeight: '700' as const, color: cv('var(--fg)', FG) as any },
    statsSourceNote: {
      fontFamily: SANS, fontSize: 12, color: cv('var(--muted-50)', MUTED_50) as any,
      paddingHorizontal: 16, paddingBottom: 12,
    },
    statsEmpty: { paddingVertical: 14, paddingHorizontal: 16 },
    statsEmptyText: { fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any, lineHeight: 18 },

    // Scouting summary slot
    summarySlotWrap: { paddingHorizontal: 16, paddingVertical: 12, borderTopWidth: 1, borderTopColor: cv('var(--border)', BORDER) as any },
    insetCell: {
      backgroundColor: cv('var(--panel-inset)', PANEL_INSET) as any,
      borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any,
      borderRadius: theme.radius.control, padding: 12,
    },
    // Section-label convention shared with the rest of the app's converted
    // screens (see scout.tsx sectionLabel / scouting-data.tsx countLabel):
    // Krypton, 11px, tracked 2.0, uppercase, muted.
    insetLabel: { textTransform: 'uppercase' as const,
      fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600' as const, letterSpacing: 0.5,
      color: cv('var(--muted)', MUTED) as any, marginBottom: 8,
    },
    insetBody: { fontFamily: SANS, fontSize: 13, color: cv('var(--fg)', FG) as any, lineHeight: 19 },
    insetBodyMuted: { fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any, lineHeight: 19 },

    // Expanded actions
    pickActions: {
      paddingHorizontal: 16, paddingTop: 14, paddingBottom: 16,
      borderTopWidth: 1, borderTopColor: cv('var(--border)', BORDER) as any,
    },
    fieldLabel: {
      fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600' as const, letterSpacing: 0.5,
      color: cv('var(--muted)', MUTED) as any, textTransform: 'uppercase' as const, marginBottom: 8,
    },
    // U1: one toolbar row of equal-height chips (B1), aligned.
    actionRow: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, alignItems: 'center' as const, gap: theme.space.s8 },

    // Modal — centered (not a bottom sheet — banned, see CLAUDE.md). Same
    // pattern as the hour-adjust / meeting-close confirm modals.
    modalOverlay: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.6)',
      justifyContent: 'center' as const,
      alignItems: 'center' as const,
      padding: theme.space.s24,
    },
    modalSheet: {
      backgroundColor: cv('var(--panel)', PANEL) as any,
      borderWidth: 1,
      borderColor: cv('var(--border)', BORDER) as any,
      borderRadius: theme.radius.panel,
      padding: theme.space.s24,
      width: 340,
      maxWidth: '100%' as const,
    },
    modalTitle: { fontFamily: SANS, fontSize: 18, fontWeight: '600' as const, color: cv('var(--fg)', FG) as any, marginBottom: theme.space.s16 },
    modalInput: {
      fontFamily: MONO_LABEL, fontSize: 15,
      backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
      borderWidth: 1,
      borderColor: cv('var(--border-str)', theme.colors.borderHighlight) as any,
      borderRadius: theme.radius.control,
      color: cv('var(--fg)', FG) as any,
      padding: theme.space.s12,
      marginBottom: theme.space.s8,
    },
    modalInputFocused: { borderColor: cv('var(--fg)', FG) as any },
    modalActions: { flexDirection: 'row' as const, gap: theme.space.s12 },
    modalBtn: { flex: 1, alignItems: 'center' as const, paddingVertical: 12 },
    modalBtnGhost: { borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any },
    modalBtnGhostLabel: { textTransform: 'uppercase' as const, fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, color: cv('var(--muted)', MUTED) as any },
    modalBtnPrimary: { borderWidth: 1, borderColor: cv('var(--border-str)', BORDER_STR) as any, backgroundColor: 'transparent' },
    modalBtnPrimaryLabel: { textTransform: 'uppercase' as const, fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, color: cv('var(--fg)', FG) as any },
    // A dialog's final destructive confirm: red outline and text at rest, never filled (polish v2).
    modalBtnDanger: { borderWidth: 1, borderColor: cv('var(--danger)', DANGER) as any, backgroundColor: 'transparent' },
    modalBtnDangerLabel: { textTransform: 'uppercase' as const, fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, color: cv('var(--danger)', DANGER) as any },
  }
}
