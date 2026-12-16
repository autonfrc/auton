import { ModalSheet, ModalTitle, ModalBody, ModalFooter, ModalError } from '../../components/ui/ModalSheet'
import { H1 } from '../../lib/a11y'
import { SwapIn } from '../../components/ui/SwapIn'
import { fetchMemberNames } from '../../lib/memberNames'
import { FORMER_MEMBER } from '../../lib/formerMember'
import { INPUT_BASE } from '../../components/ui/inputStyles'
import { MONO_DATA, MONO_LABEL, SANS, BUTTON_TEXT } from '../../lib/fonts'
import { DateField } from '../../components/ui/DateField'
import { EmptyNote, EmptyRow } from '../../components/ui/EmptyState'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import { router, useFocusEffect } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { useTeamModules } from '../../lib/teamModules'
import { useTeam } from '../../lib/useTeam'
import { accessOf } from '../../lib/access'
import { csvCell } from '../../lib/csv'
import { saveTextFile } from '../../lib/saveTextFile'
import { guardContent, guardContentError } from '../../lib/contentGuard'
import { theme, getSubTeamColor } from '../../lib/theme'
import { useSsrSafeWindowDimensions } from '../../lib/useHydrated'
import { buttonStyles, BUTTON_EDGE, BUTTON_FILL, BUTTON_FILL_ACTIVE } from '../../lib/buttonStyles'
import { ActionChip, GREY_ACTION_ROLE } from '../../components/ui/ActionChip'
import { FieldLabel } from '../../components/ui/FieldLabel'
import { ModalBtn } from '../../components/ui/ModalBtn'
import { PAGE_TITLE, titleInset } from '../../lib/pageHeader'
import { ts } from '../../lib/typeStep'
import { FadeScrollRow, PageTabChip, SUBNAV_SPACING } from '../../components/ui/TeamTabNav'
import { SegmentedControl as SegmentedTrack } from '../../components/ui/SegmentedControl'
export { FieldLabel, ModalBtn, INPUT_BASE }
export { ActionChip }
import { CardGrid, DataTable, PageContainer, Panel, ProjectProgressBar, SectionLabel, StatusChip, Spinner, TABLE_NUM, useTableMode } from '../../components/ui'
import type { DataColumn } from '../../components/ui'
import { SkeletonRows } from '../../components/ui/SkeletonRows'
import { SubTeamDot } from '../../components/ui/SubTeamDot'
import { invalidateSubTeamColors } from '../../lib/subTeamColors'
import { formatDateInput } from '../../lib/dateTimeInput'
import { GanttChart, parseDateOnly, fmtGanttDate, type GanttRow, type GanttDayTask } from '../../components/ui/GanttChart'
import { dueDateLabel } from '../../lib/dueDateLabel'
import { clampCurrencyInput, formatCurrencyOnBlur } from '../../lib/currency'
import { usePageLoading, usePageState } from '../../lib/pageState'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'

const BG          = '#1A1D23'
const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const MUTED_50    = MUTED + '80'
const TEXT_LOW    = '#636C78'
const BORDER      = '#2C3540'
const BORDER_STR  = '#3B4652'
const SURFACE_ALT = '#262E37'
const PANEL       = '#21282F'
const DANGER      = '#CC3333'
const OK          = '#3DBE85'
const SKELETON    = theme.colors.skeletonFill

// NOT --steel, despite the name. --steel now exists (lib/theme.ts, #4A7FA5) but
// it means ACTIVE / in-progress. Every use of this constant is the opposite —
// the NEUTRAL default when a sub-team has no color set, the "No color" swatch
// ring, and the Overview card rail. Coloring those steel-blue would make every
// uncolored sub-team read as in-progress, so they stay on --border-str, the
// app's real "stronger hairline". Named NEUTRAL_RAIL now so the two cannot be
// confused again; --muted would be wrong here too, being a TEXT color that
// reads far too bright as a 4px rule.
const NEUTRAL_RAIL     = BORDER_STR
const NEUTRAL_RAIL_VAR = 'var(--border-str)'

// Eight picks that hold up on this dark ground. Values are stored verbatim in
// sub_teams.color (text, nullable). null means no color has ever been
// explicitly chosen — getSubTeamColor() (lib/theme.ts) then falls back to a
// position-based ramp, NOT this file's own neutral rail; see
// ColorSwatchRow's comment for why that ruled out a "no color" swatch here.
// White is reserved for the permanent "General" sub-team (migrations
// 103/104) and deliberately absent from this list — no other sub-team can
// pick it.
// Deliberately NOT theme tokens: a sub-team color is user-chosen team data, not
// part of the design system, so it must never shift when the palette does.
export const SUB_TEAM_COLORS = [
  '#3B82F6', // vivid blue
  '#EF4444', // vivid red
  '#22C55E', // vivid green
  '#F59E0B', // vivid amber
  '#A855F7', // vivid purple
  '#06B6D4', // vivid cyan
  '#EC4899', // vivid pink
  '#EAB308', // vivid yellow
] as const

/** A sub-team's stored color, or the neutral default when it has none. */
function accent(color: string | null | undefined): string {
  return color || cv(NEUTRAL_RAIL_VAR, NEUTRAL_RAIL)
}

/** Filled circle in a sub-team's color. 8px on rows, 7px inline under a title. */
export function ColorDot({ color, size = 8 }: { color: string | null; size?: number }) {
  return <SubTeamDot color={color} size={size} />
}

// Circular 24px swatches. Selection is a white ring drawn as a separate outer
// border rather than a border on the swatch itself, so picking a color never
// changes the swatch's own size and the row cannot reflow as you tap across it.
export function ColorSwatchRow({ value, onChange }: {
  value: string | null
  onChange: (c: string | null) => void
}) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 10 }}>
      {SUB_TEAM_COLORS.map(c => (
        <Swatch key={c} color={c} selected={value === c} onPress={() => onChange(c)} />
      ))}
      {/* "No color" swatch removed — it previewed as a neutral ring but
          getSubTeamColor() doesn't actually fall back to neutral for a null
          color, it falls back to the position-based ramp (lib/theme.ts) —
          a deliberate choice from an earlier session so color-less
          sub-teams stay distinguishable on the GANTT. That made the ring a
          lie: picking it could silently produce ANY ramp color, reported
          as "black sets to blue." Every visible swatch now does exactly
          what it shows. A sub-team can still end up on a ramp color, but
          only as a genuine default before anyone has touched this row —
          never as the outcome of an explicit choice. */}
    </View>
  )
}

function Swatch({ color, selected, onPress }: {
  color: string | null; selected: boolean; onPress: () => void
}) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={color ?? 'No color'}
      style={({ pressed }) => ({
        width: 32, height: 32, borderRadius: theme.radius.full,
        alignItems: 'center', justifyContent: 'center',
        borderWidth: selected ? 2 : 1,
        borderColor: (selected
          ? cv('var(--fg)', FG)
          : 'transparent') as any,
        opacity: pressed ? 0.75 : 1,
      })}
    >
      {color ? (
        <View style={{ width: 24, height: 24, borderRadius: theme.radius.full, backgroundColor: color }} />
      ) : (
        // "No color" reads as an outlined ring in the same neutral the card
        // will actually use, so the choice previews its own result.
        <View style={{
          width: 24, height: 24, borderRadius: theme.radius.full,
          borderWidth: 2, borderColor: cv(NEUTRAL_RAIL_VAR, NEUTRAL_RAIL) as any,
        }} />
      )}
    </Pressable>
  )
}


// ── Projects view toggle ──────────────────────────────────────────────────────
// Remembered per user and team in lib/pageState.ts (it used to be a module
// variable shared by every account in the tab).
type ProjectsView = 'subteams' | 'board' | 'timeline'

/** One task on the team-wide board, with the project it belongs to. */
type BoardTask = {
  id: string
  title: string
  status: 'not_started' | 'in_progress' | 'complete'
  due_date: string | null
  project_id: string
  project_title: string
  project_color: string | null
  /** Drives swimlane grouping. null means the project has no sub-team — a
   *  state new projects can no longer reach (NO SUB-TEAM removed from
   *  ProjectModal); a task in that state is simply excluded from the board
   *  rather than shown in a lane (the Unassigned lane was removed too). */
  sub_team_id: string | null
}

// All three render side-by-side per lane, equal width — NOT STARTED ·
// IN PROGRESS · COMPLETE, so a task's full lifecycle has somewhere to go.
// (Previously only the first two rendered as columns; COMPLETE lived in a
// collapsed "Show completed" section instead. That collapse is gone.)
const BOARD_COLUMNS: { status: BoardTask['status']; label: string }[] = [
  { status: 'not_started', label: 'NOT STARTED' },
  { status: 'in_progress', label: 'IN PROGRESS' },
  { status: 'complete',    label: 'COMPLETE' },
]

// ── Team links ────────────────────────────────────────────────────────────────
// `teams.links` already exists — jsonb, NOT NULL, default '[]' — and is read
// and written by app/(app)/add-link.tsx, listed on app/(app)/files.tsx and
// displayed on app/(app)/profile/[teamNum].tsx. The Projects tab no longer
// shows a standalone team-links section of its own (GanttChart fix session,
// item 2 — team-wide links live only in /files now); this type stays exported
// here only because files.tsx still imports it from this file.
export type TeamLink = { label: string; url: string }

// ── Types (mirror migrations 081/082) ─────────────────────────────────────────
export type SubTeam = {
  id: string
  team_number: number
  name: string
  color: string | null
  created_at: string
  /** True for the one permanent, undeletable "General" catch-all sub-team
   *  per team (migration 103) — server-enforced (a trigger blocks
   *  deleting/renaming/recoloring it regardless of caller), but the UI
   *  still hides the affordances that would attempt it. */
  is_general: boolean
}

export type Project = {
  id: string
  team_number: number
  title: string
  description: string | null
  status: 'planning' | 'in_progress' | 'complete' | 'on_hold'
  sub_team_id: string | null
  start_date: string | null
  end_date: string | null
  position: number
  created_at: string
}

// ── Projects tab button system (recolor plan) ─────────────────────────────
// Three tiers, and only three:
//   white  — selection ONLY (the active segment in a toggle/tab/filter row).
//            Never an action chip — see SegmentChip/HubTabs/TaskFilterChip
//            instead, which own that treatment directly.
//   grey   — every standard action ("+ ADD X", EDIT, back buttons, overflow
//            menus, dropdown triggers). The workhorse; vast majority of
//            buttons on this surface. Subtle fill + border, not just a
//            border, so it reads as tactilely "a button" at rest, not only
//            on hover.
//   blue   — links only (+ ADD LINK, any open-link affordance). Reserved
//            and rare — this is what makes ADD LINK legible as categorically
//            different from ADD FILE.
// Was, before this pass: a 'white' bordered-not-filled variant applied to
// every "+ ADD X" create action (see git history) — that made white mean
// "this is a create action," which collided with white ALSO meaning
// "this is selected" in the segmented controls on this same page. White
// now means exactly one thing across this surface.
// Local to this file, not lib/buttonStyles.ts: that file's ghost/secondary/
// primary are shared with ModalBtn and every screen that imports it
// (files.tsx, inventory.tsx, schedule.tsx) — changing them would recolor
// buttons well outside the Projects tab, which this pass is scoped to.

// Modal footer button (Phase 1 design token pass, item 6). variant='primary'
// (Create/Save — the default) now uses buttonStyles.primary, a solid --live
// fill with dark text — a deliberate, confirmed exception to CLAUDE.md's
// blue-fill binding rule (see that rule's own text for the sign-off).
// variant='secondary' (Cancel) now uses buttonStyles.ghost, which is close to
// what this already looked like (bordered, muted text) — mostly a token-name
// alignment, not a visual overhaul. variant='destructive' is UNCHANGED: item
// 6 named only three roles (primary/secondary/ghost) and destructive isn't
// one of them — it keeps its own hover-only-reddens treatment.

// ── Shared form primitives (project / task / part-request modals) ─────────────
export const SANS_MED = IS_WEB ? "'Mona Sans', ui-sans-serif, system-ui, sans-serif" : theme.fonts.sansMedium



// Selected state is the app's neutral treatment — stronger border + white text.
// Never a blue fill: a selected option is not a live/status signal.
export function SelectChip({ label, active, onPress }: {
  label: string; active: boolean; onPress: () => void
}) {
  const [hovered, setHovered] = useState(false)
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => ({
        paddingVertical: 6, paddingHorizontal: 10,
        borderWidth: 1, borderRadius: theme.radius.control,
        borderColor: (active || hovered || pressed
          ? cv('var(--border-str)', BORDER_STR)
          : BUTTON_EDGE) as any,
        backgroundColor: ((active || hovered || pressed) ? BUTTON_FILL_ACTIVE : BUTTON_FILL) as any,
      })}
      {...(IS_WEB ? { onMouseEnter: () => setHovered(true), onMouseLeave: () => setHovered(false) } : null)}
    >
      <Text style={{
        fontFamily: MONO_LABEL, fontSize: 11, fontWeight: active ? '600' : '500',
        letterSpacing: 0.5,
        color: (active ? cv('var(--fg)', FG) : cv('var(--muted)', MUTED)) as any,
      }}>
        {label}
      </Text>
    </Pressable>
  )
}

// ── Segmented control (Projects upper nav, restyled to mirror TeamTabNav) ─────
// Was a pill/inset-track segmented control (a shared rounded panel-inset
// container with two rounded-fill chips inside). Restyled to match the Team
// tab's own upper nav (components/ui/TeamTabNav.tsx) exactly — bordered mono
// chips, same padding/radius/border/text treatment, same hover behavior —
// per an explicit request that Projects' upper nav mirror Team's. This is a
// LOCAL copy of that visual language, not an import of TeamTabNav itself:
// TeamTabNav's chips are router links between Team-section pages, while
// these three switch a view state within this one screen — same look,
// different mechanism, so sharing the component would mean threading a
// router-vs-state distinction into it for one caller.
// Mirrors components/ui/TeamTabNav.tsx's Chip exactly (Projects nav
// styling pass) — active = --border-str border + --fg text on a
// TRANSPARENT background, never a fill; inactive = --border border +
// --muted text, hovering brightens to --fg text + --panel-raised fill.
// Supersedes the recolor-plan session's white-filled active state
// (commit c4ee20f) — that was Projects inventing its own selection
// language instead of matching Team/Schedule's, which is what "selected"
// looks like everywhere else in the app.
function SegmentChip({ label, active, onPress }: {
  label: string; active: boolean; onPress: () => void
}) {
  // The one shared page-tab chip (fits its row on a phone; polish v2).
  return <PageTabChip label={label} active={active} onPress={onPress} />
}

// The shared section label (owner, 2026-11-10: one style everywhere). The
// zIndex keeps the task board's filter dropdown above the lanes below it.
function ProjectsSectionLabel({ children, right, style }: { children: string; right?: React.ReactNode; style?: any }) {
  return <SectionLabel right={right} style={{ zIndex: 20, ...(style ?? {}) }}>{children}</SectionLabel>
}

// ── First-run onboarding (item 11, site walkthrough) ───────────────────────────
// Shown only when the team has literally zero sub-teams AND zero projects —
// a sub-team that exists but happens to be empty still gets the plain
// "No sub-teams yet" copy elsewhere, never this. Reuses the same
// NewSubTeamModal the regular "+ NEW SUB-TEAM" chip opens; this is a second
// entry point to it, not a second modal.
function FirstRunPanel({ onCreate }: { onCreate: () => void }) {
  return (
    <Panel raised>
      <View style={{ alignItems: 'center', paddingVertical: 12, gap: 8 }}>
        <Text style={{
          fontFamily: SANS, fontSize: 16, fontWeight: '600',
          color: cv('var(--fg)', FG) as any, textAlign: 'center',
        }}>
          Get started with Projects
        </Text>
        <Text style={{
          fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any, textAlign: 'center',
        }}>
          Create your first sub-team to organize your projects and tasks
        </Text>
        <View style={{ marginTop: 8 }}>
          {/* Ghost, matching "+ NEW SUB-TEAM" below (targeted fixes session,
              item 3) — this is the same action's other entry point, not a
              separate button that was left un-named in that item's list. */}
          <ActionChip label="+ CREATE FIRST SUB-TEAM" onPress={onCreate} variant="ghost" />
        </View>
      </View>
    </Panel>
  )
}

// Horizontally scrollable row, gap/padding matching TeamTabNav exactly (8/8
// vertical, 8 gap) — never a horizontal RN ScrollView on web (CLAUDE.md: its
// contentContainer has no default alignItems there, so chips stretch to full
// container height). `hscroll-nobar` (app/+html.tsx) hides the scrollbar.
function SegmentedControl({ children }: { children: React.ReactNode }) {
  // Same row as TeamTabNav (scrolls with an edge fade when it overflows).
  if (IS_WEB) return <FadeScrollRow>{children}</FadeScrollRow>
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ flexGrow: 0, flexShrink: 0, ...SUBNAV_SPACING }}
      contentContainerStyle={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}
    >
      {children}
    </ScrollView>
  )
}

// Chip rows are a plain View with flexWrap — never a horizontal ScrollView,
// whose contentContainer has no default alignItems on web (CLAUDE.md).
export function ChipRow({ children }: { children: React.ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 6 }}>
      {children}
    </View>
  )
}

// Inline expanding dropdown. Deliberately NOT a nested <Modal> — a modal inside
// a modal stacks unpredictably on react-native-web; this expands in place
// inside the parent modal's own ScrollView.
export function Dropdown({ value, placeholder, options, onSelect }: {
  value: string | null
  placeholder: string
  options: { id: string | null; label: string }[]
  onSelect: (id: string | null) => void
}) {
  const [open, setOpen] = useState(false)
  const current = options.find(o => o.id === value)
  return (
    <View>
      <Pressable
        onPress={() => setOpen(o => !o)}
        style={{
          ...INPUT_BASE,
          height: 48,
          borderColor: (open ? cv('var(--fg)', FG) : cv('var(--border)', BORDER)) as any,
          flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
        }}
      >
        <Text style={{
          fontFamily: SANS, fontSize: 15,
          color: (current ? cv('var(--fg)', FG) : cv('var(--muted)', theme.colors.textMid)) as any,
        }} numberOfLines={1}>
          {current?.label ?? placeholder}
        </Text>
        <SwapIn k={open ? 'open' : 'closed'}>
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any }}>{open ? '˅' : '›'}</Text>
        </SwapIn>
      </Pressable>

      {open && (
        // In the flow under its button, not absolute (2026-11-19): both uses are
        // in dialogs, whose body is a scroll container, and an absolute list was
        // clipped at its edge (the sub-team Add Member list never appeared; the
        // expense category list covered the fields under it). In the flow, the
        // dialog grows or scrolls to show every option.
        <View {...({ dataSet: { popin: '1' } } as object)} testID="dropdown-options" style={{
          transformOrigin: 'top',
          marginTop: 4, borderWidth: 1,
          borderColor: cv('var(--border)', BORDER) as any,
          borderRadius: theme.radius.panel, overflow: 'hidden',
          backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
        }}>
          {options.map((o, i) => (
            <Pressable
              key={o.id ?? '__none__'}
              onPress={() => { onSelect(o.id); setOpen(false) }}
              style={({ pressed }) => ({
                paddingVertical: 12, paddingHorizontal: 12,
                borderBottomWidth: i === options.length - 1 ? 0 : 1,
                borderBottomColor: cv('var(--border)', BORDER) as any,
                backgroundColor: pressed ? cv('var(--panel)', PANEL) as any : 'transparent',
              })}
            >
              <Text style={{
                fontFamily: SANS, fontSize: 15,
                color: (o.id === value ? cv('var(--fg)', FG) : cv('var(--muted)', MUTED)) as any,
              }} numberOfLines={1}>
                {o.label}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  )
}


// ── Project create / edit modal ───────────────────────────────────────────────
export const PROJECT_STATUSES: { value: Project['status']; label: string }[] = [
  { value: 'planning',    label: 'PLANNING' },
  { value: 'in_progress', label: 'IN PROGRESS' },
  { value: 'complete',    label: 'COMPLETE' },
  { value: 'on_hold',     label: 'ON HOLD' },
]

// Bordered mono chip, neutral at rest, reddens on hover (web) or press
// (touch) only — never resting red (CLAUDE.md's destructive-chip rule).
function DeleteChip({ onPress }: { onPress: () => void }) {
  const [active, setActive] = useState(false)
  return (
    <Pressable
      onPress={onPress}
      onHoverIn={() => setActive(true)}
      onHoverOut={() => setActive(false)}
      onPressIn={() => setActive(true)}
      onPressOut={() => setActive(false)}
      onFocus={() => setActive(true)}
      onBlur={() => setActive(false)}
      style={{
        paddingVertical: 5, paddingHorizontal: 10,
        borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control,
        // Destructive trigger (polish v2): neutral at rest, red on hover,
        // focus or press. It opens the delete confirmation.
        borderColor: (active ? cv('var(--danger)', DANGER) : BUTTON_EDGE) as any,
      }}
    >
      <Text style={{
        fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
        color: (active ? cv('var(--danger)', DANGER) : cv('var(--muted)', MUTED)) as any,
      }}>
        DELETE
      </Text>
    </Pressable>
  )
}

// One component serves both create and edit — item 3's Edit action opens this
// same modal pre-filled, so building it twice would guarantee drift.
export function ProjectModal({
  teamNumber, subTeams, project, defaultSubTeamId, forceSubTeamId,
  onClose, onSaved, onDelete,
}: {
  teamNumber: number
  subTeams: SubTeam[]
  /** Present = edit mode; absent = create mode. */
  project?: Project | null
  /** Create mode only: pre-selects a sub-team when opened from its card. */
  defaultSubTeamId?: string | null
  /** Create mode only: LOCKS the sub-team (hides the chip row entirely,
   *  shows a fixed read-only field instead) — used by the sub-team hub's own
   *  + ADD PROJECT (site walkthrough item 5), where the sub-team is not a
   *  choice, it's the page you're on. Distinct from defaultSubTeamId, which
   *  only pre-selects and stays editable (the sub-team-card + ADD PROJECT
   *  case, unchanged). */
  forceSubTeamId?: string
  onClose: () => void
  onSaved: () => void
  /** Edit mode only — hands off to the caller's own delete-confirm modal
   *  (the same one the project's own ⋯ menu opens). */
  onDelete?: () => void
}) {
  const isEdit = !!project
  const narrowDates = useSsrSafeWindowDimensions().width < 420
  const [title, setTitle] = useState(project?.title ?? '')
  const [titleFocused, setTitleFocused] = useState(false)
  const [description, setDescription] = useState(project?.description ?? '')
  const [descFocused, setDescFocused] = useState(false)
  const [status, setStatus] = useState<Project['status']>(project?.status ?? 'planning')
  // Edit mode always wins over the default — a project being edited keeps its
  // own sub-team even if the modal was somehow opened from another card.
  // Create mode falls back to General (migration 103's permanent catch-all)
  // instead of null now that "NO SUB-TEAM" is no longer an option — a new
  // project always lands somewhere, never in the orphaned null state.
  const [subTeamId, setSubTeamId] = useState<string | null>(
    project ? project.sub_team_id : (forceSubTeamId ?? defaultSubTeamId ?? subTeams.find(s => s.is_general)?.id ?? null),
  )
  const [startDate, setStartDate] = useState(project?.start_date ?? '')
  const [endDate, setEndDate] = useState(project?.end_date ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const trimmed = title.trim()
  const datesInvalid = !!startDate && !!endDate && endDate < startDate
  const canSave = trimmed.length > 0 && !saving && !datesInvalid

  async function handleSave() {
    if (!canSave) return
    if (datesInvalid) { setError('End date must be after start date'); return }
    if (!(await guardContent(trimmed, description))) return
    setSaving(true)
    setError('')

    const payload = {
      title: trimmed,
      description: description.trim() || null,
      status,
      sub_team_id: subTeamId,
      start_date: startDate || null,
      end_date: endDate || null,
    }

    if (isEdit) {
      const { error: updErr } = await supabase
        .from('projects').update(payload).eq('id', project!.id)
      if (updErr) { setSaving(false); setError(guardContentError(updErr) ? '' : updErr.message); return }
    } else {
      const { data: { user } } = await supabase.auth.getUser()
      const { error: insErr } = await supabase
        .from('projects').insert({ ...payload, team_number: teamNumber, created_by: user?.id ?? null })
      if (insErr) { setSaving(false); setError(guardContentError(insErr) ? '' : insErr.message); return }
    }

    setSaving(false)
    onSaved()
    onClose()
  }

  return (
    <ModalSheet visible={true} onClose={onClose}
      footer={<><ModalBtn label="CANCEL" variant="secondary" onPress={onClose} />
              <ModalBtn
                label={isEdit ? 'SAVE' : 'CREATE'}
                onPress={handleSave}
                disabled={!canSave}
                loading={saving}
              /></>}
    >
          <View>  {/* one scroller per dialog: the sheet body scrolls (owner, 2026-12-03) */}
            <ModalTitle>{isEdit ? 'Edit Project' : 'New Project'}</ModalTitle>

            <FieldLabel topMargin>Title</FieldLabel>
            <TextInput
              style={[INPUT_BASE, { height: 44, borderColor: titleFocused ? cv('var(--fg)', theme.colors.textHi) as any : cv('var(--border-str)', theme.colors.borderHighlight) as any }]}
              value={title}
              onChangeText={setTitle}
              onFocus={() => setTitleFocused(true)}
              onBlur={() => setTitleFocused(false)}
              placeholder="Project title"
              placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
              autoFocus
              maxLength={120}
            />

            <FieldLabel topMargin>Description</FieldLabel>
            <TextInput
              style={[
                INPUT_BASE,
                {
                  minHeight: 76, paddingTop: 12, paddingBottom: 12,
                  textAlignVertical: 'top' as const,
                  borderColor: descFocused ? cv('var(--fg)', theme.colors.textHi) as any : cv('var(--border-str)', theme.colors.borderHighlight) as any,
                },
                IS_WEB && ({ resize: 'vertical' } as any),
              ]}
              value={description}
              onChangeText={setDescription}
              onFocus={() => setDescFocused(true)}
              onBlur={() => setDescFocused(false)}
              placeholder="What is this project about?"
              placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
              multiline
              numberOfLines={3}
              maxLength={2000}
            />

            <FieldLabel topMargin>Status</FieldLabel>
            <ChipRow>
              {PROJECT_STATUSES.map(s => (
                <SelectChip
                  key={s.value}
                  label={s.label}
                  active={status === s.value}
                  onPress={() => setStatus(s.value)}
                />
              ))}
            </ChipRow>

            <FieldLabel topMargin>Sub-team</FieldLabel>
            {forceSubTeamId ? (
              <View style={{
                ...INPUT_BASE, height: 48,
                borderColor: cv('var(--border)', BORDER) as any,
                justifyContent: 'center',
              }}>
                <Text style={{ fontFamily: SANS, fontSize: 15, color: cv('var(--muted)', MUTED) as any }} numberOfLines={1}>
                  {subTeams.find(s => s.id === forceSubTeamId)?.name ?? 'Sub-team'}
                </Text>
              </View>
            ) : (
              <ChipRow>
                {subTeams.map(st => (
                  <SelectChip
                    key={st.id}
                    label={st.name.toUpperCase()}
                    active={subTeamId === st.id}
                    onPress={() => setSubTeamId(st.id)}
                  />
                ))}
              </ChipRow>
            )}

            {/* Start and End side by side; stacked below ~420px, where two date
                fields cannot both fit (live feedback 2026-11-10). */}
            <View style={{ flexDirection: narrowDates ? 'column' : 'row', gap: narrowDates ? 0 : 12 }}>
              <View style={{ flex: narrowDates ? undefined : 1, minWidth: 0 }}>
                <FieldLabel topMargin>Start</FieldLabel>
                <DateField value={startDate} onChange={setStartDate} />
              </View>
              <View style={{ flex: narrowDates ? undefined : 1, minWidth: 0 }}>
                <FieldLabel topMargin>End</FieldLabel>
                <DateField value={endDate} onChange={setEndDate} min={startDate || undefined} />
              </View>
            </View>
            {!!startDate && !!endDate && endDate < startDate && (
              <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--danger)', theme.colors.danger) as any, marginTop: 8 }}>
                End date must be after start date
              </Text>
            )}

            {!!error && (
              <ModalError>{error}</ModalError>
            )}


            {/* Edit mode only — a project being created has nothing to
                delete yet. Separated from Cancel/Save by a small gap rather
                than sharing their row, so it doesn't read as a third
                equally-weighted option next to Cancel/Save. */}
            {isEdit && !!onDelete && (
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', marginTop: 12 }}>
                <DeleteChip onPress={onDelete} />
              </View>
            )}
          </View>
</ModalSheet>
  )
}

// ── New Sub-Team modal ────────────────────────────────────────────────────────
// Color is written here now (migration 081's sub_teams.color, previously always
// left null). Null is a real, selectable value — "no color" — not an absence.
function NewSubTeamModal({ teamNumber, onClose, onCreated }: {
  teamNumber: number
  onClose: () => void
  onCreated: () => void
}) {
  const [name, setName] = useState('')
  const [color, setColor] = useState<string | null>(null)
  const [focused, setFocused] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const trimmed = name.trim()
  const canCreate = trimmed.length > 0 && !saving

  async function handleCreate() {
    if (!canCreate) return
    if (!(await guardContent(trimmed))) return
    setSaving(true)
    setError('')

    const { data: { user } } = await supabase.auth.getUser()

    invalidateSubTeamColors(teamNumber)
    const { error: insErr } = await supabase.from('sub_teams').insert({
      team_number: teamNumber,
      name: trimmed,
      color,
      created_by: user?.id ?? null,
    })

    if (insErr) {
      setSaving(false)
      // 23505 = unique_violation on (team_number, name) — migration 081.
      setError(
        insErr.code === '23505'
          ? 'A sub-team with that name already exists.'
          : guardContentError(insErr) ? '' : insErr.message,
      )
      return
    }

    setSaving(false)
    onCreated()
    onClose()
  }

  return (
    <ModalSheet visible={true} onClose={onClose}
      footer={<><ModalBtn label="CANCEL" variant="secondary" onPress={onClose} />
            <ModalBtn label="CREATE" onPress={handleCreate} disabled={!canCreate} loading={saving} /></>}
      title="New Sub-Team"
    >

          <TextInput
            style={[
              {
                backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
                borderWidth: 1,
                borderColor: (focused ? cv('var(--fg)', FG) : cv('var(--border-str)', theme.colors.borderHighlight)) as any,
                borderRadius: theme.radius.control,
                height: 48,
                paddingHorizontal: 12,
                fontSize: 16,
                color: cv('var(--fg)', theme.colors.textHi) as any,
                fontFamily: SANS,
              },
              IS_WEB && ({ outline: 'none' } as any),
            ]}
            value={name}
            onChangeText={setName}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            placeholder="Sub-team name"
            placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
            autoFocus
            maxLength={60}
            returnKeyType="done"
            onSubmitEditing={handleCreate}
          />

          <FieldLabel topMargin>Color</FieldLabel>
          <ColorSwatchRow value={color} onChange={setColor} />

          {!!error && (
            <ModalError>{error}</ModalError>
          )}

</ModalSheet>
  )
}

// ── Edit Sub-Team modal ───────────────────────────────────────────────────────
// Was rename-only; it now also edits color, so the title and the ⋯ menu entry
// both say "Edit". The export name is unchanged because sub-team/[id].tsx
// imports it too and a rename there would be churn, not a fix.
export function RenameSubTeamModal({ subTeam, onClose, onSaved }: {
  subTeam: SubTeam
  onClose: () => void
  onSaved: () => void
}) {
  const [name, setName] = useState(subTeam.name)
  const [color, setColor] = useState<string | null>(subTeam.color)
  const [focused, setFocused] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const trimmed = name.trim()
  // Dirty on EITHER field — changing only the color must still be saveable.
  const dirty = trimmed !== subTeam.name || color !== subTeam.color
  const canSave = trimmed.length > 0 && dirty && !saving

  async function handleSave() {
    if (!canSave) return
    if (!(await guardContent(trimmed))) return
    setSaving(true)
    setError('')

    const { error: updErr } = await supabase
      .from('sub_teams')
      .update({ name: trimmed, color })
      .eq('id', subTeam.id)
    invalidateSubTeamColors(subTeam.team_number)

    if (updErr) {
      setSaving(false)
      setError(
        updErr.code === '23505'
          ? 'A sub-team with that name already exists.'
          : guardContentError(updErr) ? '' : updErr.message,
      )
      return
    }

    setSaving(false)
    onSaved()
    onClose()
  }

  return (
    <ModalSheet visible={true} onClose={onClose}
      footer={<><ModalBtn label="CANCEL" variant="secondary" onPress={onClose} />
            <ModalBtn label="SAVE" onPress={handleSave} disabled={!canSave} loading={saving} /></>}
      title="Edit Sub-Team"
    >

          <TextInput
            style={[
              {
                backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
                borderWidth: 1,
                borderColor: (focused ? cv('var(--fg)', FG) : cv('var(--border-str)', theme.colors.borderHighlight)) as any,
                borderRadius: theme.radius.control,
                height: 48,
                paddingHorizontal: 12,
                fontSize: 16,
                color: cv('var(--fg)', theme.colors.textHi) as any,
                fontFamily: SANS,
              },
              IS_WEB && ({ outline: 'none' } as any),
            ]}
            value={name}
            onChangeText={setName}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            placeholder="Sub-team name"
            placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
            autoFocus
            maxLength={60}
            returnKeyType="done"
            onSubmitEditing={handleSave}
          />

          <FieldLabel topMargin>Color</FieldLabel>
          <ColorSwatchRow value={color} onChange={setColor} />

          {!!error && (
            <ModalError>{error}</ModalError>
          )}

</ModalSheet>
  )
}

// ── Delete Sub-Team confirm ───────────────────────────────────────────────────
/**
 * Removes the team_files belonging to a deleted project or sub-team.
 *
 * NOT a client-side `.delete()` on team_files. That table has exactly one RLS
 * policy — `team_files_select` (FOR SELECT) from migration 025, whose header
 * states plainly that only service_role may write. RLS is default-deny, so a
 * client delete matches zero rows and reports success: it would look like it
 * worked and silently do nothing. The sanctioned path is the delete-file Edge
 * Function, which runs as service_role.
 *
 * Going through it is also the better outcome: it removes the storage OBJECT
 * before the metadata row, so the bytes actually leave the bucket rather than
 * lingering unreachable and still counting against the team's quota.
 *
 * One file per call — the function's contract is a single file_id — and it
 * authorizes as uploader OR mentor_admin. A lead deleting a project containing
 * a file someone else uploaded will therefore get 403 on that file. That is a
 * partial failure worth reporting, never worth unwinding the project delete
 * over, so this returns a message instead of throwing.
 *
 * Takes the context rather than assuming 'projects' because sub-team deletion
 * has to clear two different sets: its projects' files, then its own. `subject`
 * only names the thing in the warning text.
 *
 * Returns null on full success, or a human-readable warning.
 */
async function deleteContextFiles(
  context: string,
  contextIds: string[],
  subject: string,
): Promise<string | null> {
  if (contextIds.length === 0) return null

  const { data: rows, error: listErr } = await supabase
    .from('team_files')
    .select('id')
    .eq('context', context)
    .in('context_id', contextIds)

  if (listErr) return `Files could not be listed for cleanup: ${listErr.message}`
  const ids = (rows ?? []).map(r => r.id as string)
  if (ids.length === 0) return null

  const results = await Promise.all(ids.map(async file_id => {
    const { data, error } = await supabase.functions.invoke('delete-file', { body: { file_id } })
    return !error && (data as { deleted?: boolean } | null)?.deleted === true
  }))

  const failed = results.filter(ok => !ok).length
  if (failed === 0) return null
  return `${subject} deleted, but ${failed} of ${ids.length} file${ids.length === 1 ? '' : 's'} could not be removed — you may not have permission to delete files uploaded by someone else. Ask a mentor to clear them.`
}

export function DeleteSubTeamModal({ subTeam, onClose, onDeleted }: {
  subTeam: SubTeam
  onClose: () => void
  onDeleted: () => void
}) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  // HARD DELETE, in FK-safe order. sub_teams is only referenced by
  // projects.sub_team_id ON DELETE SET NULL, so deleting the sub-team alone
  // would orphan its projects rather than remove them — which is what this
  // screen used to do, and why the old copy said "Members will be unassigned."
  //
  // project_tasks and project_links CASCADE from projects, so they need no
  // statement of their own. part_requests.project_id is SET NULL (083) and
  // build_log_entries.project_ids has that same id replaced with null by a
  // trigger on projects itself (migration 122 — an array element can't carry
  // a real FK) — both deliberately survive, the build log because CLAUDE.md
  // requires it ("Public Build Log posts always persist"). Deleting a
  // sub-team must not be a wider destruction than deleting each of its
  // projects individually.
  async function handleDelete() {
    setSaving(true)
    setError('')

    const { data: owned, error: listErr } = await supabase
      .from('projects').select('id').eq('sub_team_id', subTeam.id)
    if (listErr) { setSaving(false); setError(listErr.message); return }
    const projectIds = (owned ?? []).map(r => r.id as string)

    if (projectIds.length > 0) {
      // Explicit, though project_tasks CASCADEs from projects — the request
      // asked for it stated rather than relied upon.
      const { error: tErr } = await supabase
        .from('project_tasks').delete().in('project_id', projectIds)
      if (tErr) { setSaving(false); setError(tErr.message); return }

      const { error: pErr } = await supabase
        .from('projects').delete().in('id', projectIds)
      if (pErr) { setSaving(false); setError(pErr.message); return }

      // After the project rows are gone, so a failure here cannot leave files
      // deleted for projects that still exist. team_files.context_id is a plain
      // uuid with no FK (025:97, deliberately polymorphic), so nothing cascades
      // and the rows would otherwise sit orphaned, matching no /files section.
      const fileWarn = await deleteContextFiles('projects', projectIds, 'Projects')
      if (fileWarn) { setSaving(false); setError(fileWarn); onDeleted(); return }
    }

    const { error: mErr } = await supabase
      .from('sub_team_members').delete().eq('sub_team_id', subTeam.id)
    if (mErr) { setSaving(false); setError(mErr.message); return }

    // .select('id') rather than a count — the client returns count:null when it
    // cannot parse Content-Range, which reads as a failed delete (CLAUDE.md).
    const { data, error: delErr } = await supabase
      .from('sub_teams')
      .delete()
      .eq('id', subTeam.id)
      .select('id')
    invalidateSubTeamColors(subTeam.team_number)

    if (delErr || !data || data.length === 0) {
      setSaving(false)
      setError(delErr?.message ?? 'Delete failed.')
      return
    }

    // The sub-team's OWN files, written by sub-team/[id].tsx with
    // context='sub_team'. Separate from the projects' files cleared above —
    // context_id has no FK (025:97), so neither set cascades. Runs after the
    // sub_teams row is confirmed gone, matching the project pattern: a file
    // that cannot be removed is a leftover to report, not a reason to fail a
    // delete that already succeeded.
    const ownFileWarn = await deleteContextFiles('sub_team', [subTeam.id], 'Sub-team')
    if (ownFileWarn) { setSaving(false); setError(ownFileWarn); onDeleted(); return }

    setSaving(false)
    onDeleted()
    onClose()
  }

  return (
    <ModalSheet visible={true} onClose={onClose}
      footer={<><ModalBtn label="CANCEL" variant="secondary" onPress={onClose} />
            <ModalBtn label="DELETE" variant="destructive" onPress={handleDelete} loading={saving} /></>}
      title={`Delete ${subTeam.name}?`}
    >
          <ModalBody>All projects, tasks, members and files in this sub-team will be permanently deleted. Part requests and build log posts are kept.</ModalBody>

          {!!error && (
            <ModalError>{error}</ModalError>
          )}

</ModalSheet>
  )
}

// ── Sub-team ⋯ options ────────────────────────────────────────────────────────
// Centered Modal, not an anchored popover. This deliberately follows the Ideas
// To-Do list's TodoDotsButton precedent (CLAUDE.md's 3-dot-menu rule) — same
// Rename/Delete action set, same centered treatment — rather than the anchored
// measureInWindow pattern used by Scouting Data / chat / announcements.
export function SubTeamMenuModal({ subTeam, onClose, onRename, onDelete }: {
  subTeam: SubTeam
  onClose: () => void
  onRename: () => void
  onDelete: () => void
}) {
  const [deleteHovered, setDeleteHovered] = useState(false)
  return (
    <ModalSheet visible={true} onClose={onClose} sheetStyle={{ padding: 0, width: 260 }}>
          <Pressable
            style={{
              paddingVertical: 14, paddingHorizontal: 20,
              borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
            }}
            onPress={() => { onClose(); onRename() }}
          >
            <Text style={{ fontFamily: SANS, fontSize: 15, color: cv('var(--fg)', FG) as any }}>
              Edit
            </Text>
          </Pressable>
          <Pressable
            style={{ paddingVertical: 14, paddingHorizontal: 20 }}
            onPress={() => { onClose(); onDelete() }}
            onHoverIn={() => setDeleteHovered(true)}
            onHoverOut={() => setDeleteHovered(false)}
          >
            <Text style={{
              fontFamily: SANS, fontSize: 15,
              color: (deleteHovered ? DANGER : cv('var(--fg)', FG)) as any,
            }}>
              Delete
            </Text>
          </Pressable>
</ModalSheet>
  )
}

// Fixed rough-height-of-one-card floor (item 8, site walkthrough) — applied
// as minHeight on every column's item stack within a swimlane, so an empty
// or one-card column doesn't read as visually shorter than its full
// neighbour. Not derived from measured content (RN has no cheap way to
// measure a sibling's height before layout); a fixed value close to one
// BoardCard's typical height is the simpler, sanctioned fallback the item
// itself offered.
const BOARD_COLUMN_MIN_H = 96

// Thin dashed placeholder for an empty board column — replaces the old
// full Panel+EmptyRow block, which read as much taller than a column with
// one or two cards in it.
function BoardColumnEmpty() {
  return (
    <View style={{
      height: 36, borderWidth: 1, borderStyle: 'dashed', borderRadius: theme.radius.control,
      borderColor: 'rgba(255,255,255,0.15)',
      alignItems: 'center', justifyContent: 'center',
    }}>
      <Text style={{ textTransform: 'uppercase' as const,
        fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5,
        color: cv('var(--muted)', MUTED) as any,
      }}>
        Empty
      </Text>
    </View>
  )
}

// ── Team-wide board ───────────────────────────────────────────────────────────
// Read-only by design: this is a "where is everything" view, so a card taps
// through to its project rather than editing status in place. Status is changed
// where the task lives.
function BoardCard({ task }: { task: BoardTask }) {
  const [hovered, setHovered] = useState(false)
  const due = task.due_date ? dueDateLabel(task.due_date, task.status === 'complete') : null
  return (
    <Pressable
      onPress={() => router.push(`/(app)/project/${task.project_id}` as any)}
      style={({ pressed }) => ({
        paddingVertical: 10, paddingHorizontal: 12, gap: 7,
        borderWidth: 1, borderRadius: theme.radius.control,
        borderColor: (hovered ? cv('var(--border-str)', BORDER_STR) : cv('var(--border)', BORDER)) as any,
        backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
      })}
      {...(IS_WEB ? { onMouseEnter: () => setHovered(true), onMouseLeave: () => setHovered(false) } : null)}
    >
      <Text style={{
        fontFamily: SANS, fontSize: 13, fontWeight: '500',
        color: cv('var(--fg)', FG) as any,
      }} numberOfLines={2}>
        {task.title}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <ColorDot color={task.project_color} size={7} />
        <Text style={{
          fontFamily: SANS_MED, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
          color: cv('var(--muted)', MUTED) as any, flex: 1, minWidth: 0,
        }} numberOfLines={1}>
          {task.project_title}
        </Text>
      </View>
      {!!due && (
        // Item 10, site walkthrough: was --muted-50 (below the --muted
        // contrast floor for metadata) — a due date is metadata, not a
        // de-emphasized aside. Color now follows dueDateLabel's
        // overdue/due-soon/normal tiers instead of always --muted.
        <Text style={{
          fontFamily: SANS_MED, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
          color: cv(due.varName, due.hex) as any,
        }}>
          {due.text}
        </Text>
      )}
    </Pressable>
  )
}

// ── Board focus filter (item 2, Phase 4) ──────────────────────────────────────
// Ghost button role (lib/buttonStyles.ts) instead of the standard bordered
// Dropdown trigger every other picker in this file uses — this is a filter
// chip, not a form field. Same inline-expanding-list mechanics as Dropdown
// (deliberately not a nested Modal — see that component's own note), just a
// different trigger visual and a color dot for the active lane.
function BoardFocusFilter({ value, lanes, onSelect }: {
  value: string | null
  lanes: { key: string; label: string; color: string | null }[]
  onSelect: (id: string | null) => void
}) {
  const [open, setOpen] = useState(false)
  const active = lanes.find(l => l.key === value)
  return (
    <View style={{ position: 'relative', alignSelf: 'flex-start', zIndex: 20 }}>
      {/* GREY_ACTION_ROLE, not buttonStyles.ghost — that shared role is also
          ModalBtn's Cancel fill app-wide (files.tsx, inventory.tsx,
          schedule.tsx); this pass is scoped to the Projects tab only, so it
          gets its own local subtle-fill role instead of changing the shared
          one. */}
      <Pressable
        onPress={() => setOpen(o => !o)}
        style={{
          ...GREY_ACTION_ROLE.container,
          flexDirection: 'row', alignItems: 'center', gap: 8,
        }}
      >
        {!!active && <ColorDot color={active.color} size={8} />}
        <Text style={GREY_ACTION_ROLE.text as any} numberOfLines={1}>
          {active ? active.label.toUpperCase() : 'ALL SUB-TEAMS'}
        </Text>
        <SwapIn k={open ? 'open' : 'closed'}>
          <Text style={{ ...GREY_ACTION_ROLE.text, fontSize: 10 } as any}>{open ? '˅' : '›'}</Text>
        </SwapIn>
      </Pressable>

      {open && (
        <View {...({ dataSet: { reveal: '1' } } as object)} style={{
          marginTop: 4, borderWidth: 1,
          borderColor: cv('var(--border)', BORDER) as any,
          borderRadius: theme.radius.panel, overflow: 'hidden',
          backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
        }}>
          {[{ id: null as string | null, label: 'All Sub-teams', color: null as string | null }, ...lanes.map(l => ({ id: l.key, label: l.label, color: l.color }))].map((o, i, arr) => (
            <Pressable
              key={o.id ?? '__all__'}
              onPress={() => { onSelect(o.id); setOpen(false) }}
              style={({ pressed }) => ({
                flexDirection: 'row', alignItems: 'center', gap: 8,
                paddingVertical: 12, paddingHorizontal: 12,
                borderBottomWidth: i === arr.length - 1 ? 0 : 1,
                borderBottomColor: cv('var(--border)', BORDER) as any,
                backgroundColor: pressed ? cv('var(--panel)', PANEL) as any : 'transparent',
              })}
            >
              {o.id !== null && <ColorDot color={o.color} size={8} />}
              <Text style={{
                fontFamily: SANS, fontSize: 15,
                color: (o.id === value ? cv('var(--fg)', FG) : cv('var(--muted)', MUTED)) as any,
              }} numberOfLines={1}>
                {o.label}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  )
}

// ── Feature button (Mentor Tools) ─────────────────────────────────────────────
// A local copy of competition.tsx's `FeatureCard`, not an import: that one is
// module-local to a screen and not exported, and reaching across two screens to
// share a presentational card would couple them for no gain. Same visual
// contract — `.panel` + `.feat-card` on web (which is where the border, radius,
// elevation and hover treatment actually live, in app/+html.tsx), `nativePanel`
// equivalent on native — so the two grids stay identical by construction.
const FEATURE_ROW_GAP = 12
const COMPACT_BP = 480

// Collections (owner, 2026-11-12): a CardGrid from 768px, the old column or row below.
function Gridded({ on, rowStyle, children }: { on: boolean; rowStyle?: any; children: React.ReactNode }) {
  return on ? <CardGrid>{children}</CardGrid> : <View style={rowStyle ?? { gap: 12 }}>{children}</View>
}

function FeatureButton({ label, sublabel, onPress, compact, basis }: {
  label: string; sublabel: string; onPress: () => void; compact: boolean; basis: string
}) {
  const pad = compact ? 12 : 16
  const labelSize = compact ? 13.5 : 15
  // C4 (owner, 2026-11-10): the description is a sentence, in the body font.
  const subSize = compact ? 12 : 13
  const minH = compact ? 64 : 80

  if (IS_WEB) {
    return React.createElement('div', {
      className: 'panel feat-card',
      style: { ...(basis === 'grid' ? null : { flexBasis: basis, flexGrow: 1 }), minHeight: minH, cursor: 'pointer' },
      onClick: onPress,
    },
      React.createElement('div', { style: { padding: pad } },
        React.createElement('span', {
          style: { display: 'block', fontFamily: SANS, fontSize: ts(labelSize), fontWeight: '600', color: cv('var(--fg)', theme.colors.textHi) as any },
        }, label),
        React.createElement('span', {
          style: {
            display: 'block', fontFamily: SANS, fontSize: ts(subSize), lineHeight: ts(subSize + 5), fontWeight: '400',
            color: cv('var(--muted)', theme.colors.textMid) as any, marginTop: 4,
          },
        }, sublabel),
      ),
    )
  }
  // `basis` is a CSS value (calc(...)), which is meaningless to the native
  // layout engine — competition.tsx has the same split. Native gets a plain
  // percentage derived from whether the caller asked for a full-width card.
  const nativeWidth: `${number}%` = basis === '100%' ? '100%' : '47.5%'
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => ({
        width: nativeWidth, flexGrow: 1, minHeight: minH,
        backgroundColor: cv('var(--panel)', theme.colors.surface) as any, borderWidth: 1, borderColor: cv('var(--border)', theme.colors.border) as any, borderRadius: theme.radius.panel,
        overflow: 'hidden' as const, opacity: pressed ? 0.72 : 1,
      })}
    >
      <View style={{ padding: pad }}>
        <Text style={{ fontFamily: SANS, fontSize: labelSize, fontWeight: '600', color: cv('var(--fg)', theme.colors.textHi) as any }}>{label}</Text>
        <Text style={{
          fontFamily: SANS, fontSize: subSize, lineHeight: subSize + 5, fontWeight: '400',
          color: cv('var(--muted)', theme.colors.textMid) as any, marginTop: 4,
        }}>
          {sublabel}
        </Text>
      </View>
    </Pressable>
  )
}

// ── Compact project row (inside a sub-team card) ──────────────────────────────
// Deliberately lighter than the old full ProjectCard: title, status, a thin
// progress bar and an assignee count. The card it sits in already carries the
// sub-team's color, so the row does not repeat it.
function CompactProjectRow({ project, taskDone, taskTotal, duePreview, last, canWrite, onOpenMenu }: {
  project: Project
  taskDone: number
  taskTotal: number
  /** 3 soonest-due, incomplete tasks (site walkthrough item 4). Empty when
   *  none of this project's tasks have a due date set. */
  duePreview: { id: string; title: string; due_date: string }[]
  last: boolean
  canWrite: boolean
  onOpenMenu: () => void
}) {
  const [hovered, setHovered] = useState(false)
  // Targeted rebuild, item 4b — plain text instead of a progress bar + %.
  // No longer carries a due date (Projects nav styling pass, item 4) — the
  // project's own due date moved inline next to the status chip below, so
  // this line no longer needs the soonest-task date to avoid showing two
  // different "due" signals on the same row.
  const taskInfo = taskTotal === 0 ? null : `${taskDone}/${taskTotal} tasks`
  // Overdue/due-soon coloring (dueDateLabel) — the project's own end_date,
  // not a task's (Projects nav styling pass, item 4).
  const dueInfo = project.end_date ? dueDateLabel(project.end_date, project.status === 'complete') : null

  return (
    <Pressable
      onPress={() => router.push(`/(app)/project/${project.id}` as any)}
      style={({ pressed }) => ({
        paddingHorizontal: 16, paddingVertical: 11,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: cv('var(--border)', BORDER) as any,
        // A translucent overlay, not --panel-raised: this row sits inside
        // SubTeamCard's <Panel raised>, whose own background IS
        // --panel-raised — using that same token for hover made the row
        // hover invisible (identical color to its own ambient background),
        // not "no hover effect" as it first looked. An overlay always
        // lightens whatever's underneath, raised card or not.
        backgroundColor: (hovered || pressed
          ? 'rgba(255,255,255,0.06)'
          : 'transparent') as any,
      })}
      {...(IS_WEB ? { onMouseEnter: () => setHovered(true), onMouseLeave: () => setHovered(false) } : null)}
    >
      {/* Title wraps to two lines, then "…"; the date, status and ⋯ keep a
          fixed place on the right that the title never enters. */}
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
        <Text
          style={{
            // Weight 400, not 500: inside a sub-team card the card's own header
            // is the 16/600 anchor, and a medium-weight project title competed
            // with it. Regular reads as a list item under that header.
            fontFamily: SANS, fontSize: 14, fontWeight: '400',
            // Grey, not white — the sub-team header above (fg, 16/600) is
            // the card's one white anchor; project titles underneath read
            // as a list, not a second heading (swap-hover session).
            color: cv('var(--muted)', MUTED) as any, flex: 1, minWidth: 0,
          }}
          numberOfLines={2}
        >
          {project.title}
        </Text>
        {/* Grey secondary label — "Overdue by N days" / "Due in N days" /
            formatted date / "Undated" (overdue date display pass). Sits left
            of the status chip so due-ness and status read as two related,
            not competing, signals on the same row. The label, the chip and
            the ⋯ share one row centred on the chip (owner, 2026-12-15: the
            label sat high next to the taller chip). */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0 }}>
        <Text style={{
          fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5,
          color: (dueInfo ? cv(dueInfo.varName, dueInfo.hex) : cv('var(--muted)', MUTED)) as any, flexShrink: 0,
        }}>
          {dueInfo ? dueInfo.text : 'Undated'}
        </Text>
        <StatusChip status={project.status} />
        {/* Nested Pressable: stopPropagation, or opening the menu would also
            navigate into the project on react-native-web. Delete moved off
            this row entirely (item 6, site walkthrough) — it used to be an
            inline ✕ right next to the status chip, one misclick away from it.
            Edit/Delete both now live behind this ⋯, reusing the
            already-built ProjectMenuModal/DeleteProjectModal flow. */}
        {canWrite && (
          <Pressable
            onPress={(e) => { e.stopPropagation(); onOpenMenu() }}
            hitSlop={8}
            style={({ pressed }) => ({
              width: 24, height: 24, alignItems: 'center', justifyContent: 'center',
              borderRadius: theme.radius.tag, flexShrink: 0,
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 15, color: cv('var(--muted)', MUTED) as any }}>⋯</Text>
          </Pressable>
        )}
        </View>
      </View>

      {!!taskInfo && (
        <Text style={{
          fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5,
          color: cv('var(--muted)', MUTED) as any, marginTop: 7,
        }}>
          {taskInfo}
        </Text>
      )}

      {/* Site walkthrough item 4: the 3 soonest-due, incomplete tasks. Absent
          entirely when no task on this project has a due date — the line
          above (% · assigned) is the fallback in that case, not a duplicate
          "task count" line, since it already reads as one. */}
      {duePreview.length > 0 && (
        <View style={{ marginTop: 6, gap: 3 }}>
          {duePreview.map(t => (
            <Text
              key={t.id}
              style={{
                fontFamily: SANS_MED, fontSize: 11, fontWeight: '500',
                color: cv('var(--muted)', MUTED) as any,
              }}
              numberOfLines={1}
            >
              {`· ${t.title}`}
            </Text>
          ))}
        </View>
      )}
    </Pressable>
  )
}

// ── Sub-team card ─────────────────────────────────────────────────────────────
// Replaces the old one-line SubTeamRow. Always expanded — its projects are the
// point of the card, so there is no collapsed state to get stuck in.
const CARD_PROJECT_CAP = 5

function SubTeamCard({
  subTeam, subTeamIndex = 0, projects, taskCounts, taskPreviews, canWrite, canManageSubTeam, onOpenMenu, onAddProject,
  onOpenProjectMenu,
}: {
  /** null = the "Unassigned" bucket, which has no record, no color and no menu. */
  subTeam: SubTeam | null
  /** This sub-team's position in the caller's sorted subTeams array — the
   *  stable key getSubTeamColor's ramp fallback keys off (GanttChart fix
   *  session, item 6). Ignored when subTeam is null. */
  subTeamIndex?: number
  projects: Project[]
  taskCounts: Record<string, { done: number; total: number }>
  taskPreviews: Record<string, { id: string; title: string; due_date: string }[]>
  /** Projects and tasks (manage_projects_scouting). */
  canWrite: boolean
  /** The sub-team's own Edit/Delete menu (manage_roster). */
  canManageSubTeam: boolean
  onOpenMenu?: () => void
  onAddProject?: () => void
  /** Opens the project's own ⋯ menu (Edit/Delete) — item 6, site walkthrough. */
  onOpenProjectMenu: (p: Project) => void
}) {
  const isUnassigned = subTeam === null
  const shownProjects = isUnassigned ? projects : projects.slice(0, CARD_PROJECT_CAP)
  const moreProjects = projects.length > shownProjects.length
  // Item 8, site walkthrough: the whole header (bar the ⋯) is now the tap
  // target for opening the hub, with a trailing chevron as the visual
  // "this is clickable" cue. No hover fill here (swap-hover session) — the
  // project rows below are the ones that hover-lighten now; the sub-team
  // header only gives a press flash, matching the tap-target-not-hover-
  // target treatment "Unassigned" already had.
  // Navigability pass — the header count used to show only the top-level
  // project count, which understated how much work actually lives under a
  // sub-team (its projects' tasks were invisible without opening the hub).
  // Sums taskCounts (already fetched for the progress bars) across this
  // sub-team's own projects only — still excludes sub-project tasks, same
  // "top-level only" scope the project count itself already has.
  const taskTotal = projects.reduce((n, p) => n + (taskCounts[p.id]?.total ?? 0), 0)
  const countLabel = `${projects.length} project${projects.length === 1 ? '' : 's'}`
    + (taskTotal > 0 ? ` · ${taskTotal} task${taskTotal === 1 ? '' : 's'}` : '')
  return (
    <Panel raised noPadBody>
      <View style={{ flexDirection: 'row' }}>
        {/* Unassigned deliberately gets NO rail — its absence is the signal
            that these projects have no sub-team, rather than a neutral rail
            that would read as "a sub-team whose color is unset". */}
        {/* No colour rail (owner, 2026-11-10 and 2026-11-12): the dot in the
            header names the sub-team's colour. */}
        <View style={{ flex: 1, minWidth: 0 }}>
          {/* Header. Unassigned has no record to open (it's the no-sub-team
              bucket, not a real sub_teams row), so it keeps the old static,
              non-interactive treatment — no Pressable, no chevron, no hover. */}
          {isUnassigned ? (
            <View style={{
              flexDirection: 'row', alignItems: 'center', gap: 8,
              // paddingVertical 14 -> 16 (site walkthrough item 2c) — the
              // member/project count lines below read as squished at 14.
              paddingHorizontal: 16, paddingVertical: 16,
              borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
              // Darker than the card's own panel-raised surface (--panel,
              // one step down) — sets the header apart from the project
              // rows beneath it.
              backgroundColor: cv('var(--panel)', PANEL) as any,
            }}>
              <Text
                style={{
                  fontFamily: SANS, fontSize: 16, fontWeight: '600',
                  color: cv('var(--fg)', FG) as any, flex: 1, minWidth: 0,
                }}
                numberOfLines={1}
              >
                Unassigned
              </Text>
              {/* Members row dropped entirely — redundant with the hub's own
                  Members tab, which is where membership is actually managed. */}
              <Text style={{
                fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, textTransform: 'uppercase',
                color: cv('var(--muted)', MUTED) as any, flexShrink: 0,
              }}>
                {countLabel}
              </Text>
            </View>
          ) : (
            <Pressable
              onPress={() => router.push(`/sub-team/${subTeam.id}` as any)}
              style={({ pressed }) => ({
                flexDirection: 'row', alignItems: 'center', gap: 8,
                paddingHorizontal: 16, paddingVertical: 16,
                borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
                // Darker than the card's own panel-raised surface (--panel,
                // one step down) at rest — sets the header apart from the
                // project rows beneath it; press still lightens to
                // panel-raised as before.
                backgroundColor: (pressed ? cv('var(--panel-raised)', SURFACE_ALT) : cv('var(--panel)', PANEL)) as any,
              })}
            >
              <ColorDot color={getSubTeamColor(subTeam, subTeamIndex)} />
              {/* Name over its counts, so a card-width header never cuts the
                  name short (collections rule, 2026-11-12). */}
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text
                  style={{
                    fontFamily: SANS, fontSize: 16, fontWeight: '600',
                    color: cv('var(--fg)', FG) as any,
                  }}
                  numberOfLines={1}
                >
                  {subTeam.name}
                </Text>
                <Text style={{
                  fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, textTransform: 'uppercase',
                  color: cv('var(--muted)', MUTED) as any, marginTop: 2,
                }} numberOfLines={1}>
                  {countLabel}
                </Text>
              </View>
              {/* Chevron — the visual affordance that this row is tappable. */}
              <Text style={{
                fontFamily: MONO_LABEL, fontSize: 14,
                color: cv('var(--muted)', MUTED) as any, flexShrink: 0,
              }}>
                ›
              </Text>
              {/* Nested Pressable: stopPropagation, or opening the sub-team's
                  own ⋯ (Edit/Delete) would also navigate into the hub. Grey
                  action tier (Projects recolor plan) — border+fill, same as
                  every other standard action on this surface. Hidden for
                  General — it can't be renamed, recolored or deleted
                  (migration 103 enforces this server-side too), so there's
                  nothing this menu could offer. */}
              {canManageSubTeam && !subTeam.is_general && (
                <Pressable
                  onPress={(e) => { e.stopPropagation(); onOpenMenu?.() }}
                  hitSlop={8}
                  style={{
                    width: 32, height: 32, alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                    borderWidth: 1, borderRadius: theme.radius.control,
                    borderColor: cv('var(--border-str)', BORDER_STR) as any,
                    backgroundColor: 'rgba(255,255,255,0.05)',
                  }}
                >
                  <Text style={{ fontFamily: MONO_LABEL, fontSize: 16, color: cv('var(--muted)', MUTED) as any }}>
                    ⋯
                  </Text>
                </Pressable>
              )}
            </Pressable>
          )}

          {/* Projects: at most CARD_PROJECT_CAP per card, then "View all N", so
              cards in a row stay close in height (owner, 2026-11-12). */}
          {projects.length === 0 ? (
            <View style={{ paddingHorizontal: 16, paddingVertical: 16 }}>
              <EmptyRow text="No projects yet" />
            </View>
          ) : (
            shownProjects.map((p, i) => (
              <CompactProjectRow
                key={p.id}
                project={p}
                taskDone={taskCounts[p.id]?.done ?? 0}
                taskTotal={taskCounts[p.id]?.total ?? 0}
                duePreview={taskPreviews[p.id] ?? []}
                last={i === shownProjects.length - 1 && !(canWrite && !isUnassigned) && !moreProjects}
                canWrite={canWrite}
                onOpenMenu={() => onOpenProjectMenu(p)}
              />
            ))
          )}
          {moreProjects && !isUnassigned && (
            <Pressable
              onPress={() => router.push(`/sub-team/${subTeam.id}` as any)}
              style={({ pressed }) => ({
                paddingHorizontal: 16, paddingVertical: 12,
                borderBottomWidth: canWrite ? 1 : 0, borderBottomColor: cv('var(--border)', BORDER) as any,
                backgroundColor: pressed ? cv('var(--panel-raised)', SURFACE_ALT) as any : 'transparent',
              })}
            >
              <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--fg)', FG) as any }}>
                VIEW ALL {projects.length} ›
              </Text>
            </Pressable>
          )}

          {/* Unassigned has no sub-team to pre-select, so it gets no add chip —
              the Overview card's + NEW PROJECT covers that case. */}
          {canWrite && !isUnassigned && (
            <View style={{
              flexDirection: 'row', alignItems: 'flex-start',
              paddingHorizontal: 16,
              // Item 7, site walkthrough: was paddingVertical: 12 (12px top
              // AND bottom) — this is the card's last element, so the
              // bottom half was dead space the accent rail hung past.
              // Tightened to 8 so the rail ends flush with the chip.
              paddingTop: 12, paddingBottom: 8,
              borderTopWidth: projects.length === 0 ? 1 : 0,
              borderTopColor: cv('var(--border)', BORDER) as any,
            }}>
              <ActionChip label="+ ADD PROJECT" onPress={onAddProject} variant="ghost" />
            </View>
          )}
        </View>
      </View>
    </Panel>
  )
}

// Project status chip lives in components/ui/StatusChip.tsx (Projects tab
// rebuild, item 5) — one component now shared by all three project surfaces
// instead of this file exporting its own for the others to import.

// Dead ProgressBar removed (Phase 1 design token pass, item 5) — it was
// defined here, never exported, never called (confirmed via grep before
// removal). Superseded by components/ui/ProjectProgressBar.tsx.

// ── Project ⋯ options / delete confirm ────────────────────────────────────────
function ProjectMenuModal({ project, onClose, onEdit, onDelete }: {
  project: Project
  onClose: () => void
  onEdit: () => void
  onDelete: () => void
}) {
  const [deleteHovered, setDeleteHovered] = useState(false)
  return (
    <ModalSheet visible={true} onClose={onClose} sheetStyle={{ padding: 0, width: 260 }}>
          <Pressable
            style={{
              paddingVertical: 14, paddingHorizontal: 20,
              borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
            }}
            onPress={() => { onClose(); onEdit() }}
          >
            <Text style={{ fontFamily: SANS, fontSize: 15, color: cv('var(--fg)', FG) as any }}>Edit</Text>
          </Pressable>
          <Pressable
            style={{ paddingVertical: 14, paddingHorizontal: 20 }}
            onPress={() => { onClose(); onDelete() }}
            onHoverIn={() => setDeleteHovered(true)}
            onHoverOut={() => setDeleteHovered(false)}
          >
            <Text style={{
              fontFamily: SANS, fontSize: 15,
              color: (deleteHovered ? DANGER : cv('var(--fg)', FG)) as any,
            }}>
              Delete
            </Text>
          </Pressable>
</ModalSheet>
  )
}

// CASCADE ANALYSIS (read from the live DB, not assumed). Every FK pointing at
// projects:
//   project_tasks.project_id      CASCADE   -> deleted automatically
//   project_links.project_id      CASCADE   -> deleted automatically
//   part_requests.project_id      SET NULL  -> SURVIVES, unlinked
//   build_log_entries.project_ids  trigger  -> SURVIVES, and MUST: CLAUDE.md,
//                                             "Public Build Log posts always
//                                             persist (team-owned, outward-facing)"
//                                             — migration 122's projects_clear_
//                                             build_log_ref trigger replaces this
//                                             one id with null in place (no real
//                                             FK possible on an array element)
//
// So the only real choice is what happens to part requests. 083 chose SET NULL
// deliberately — a purchase request outlives the project it was raised under,
// because the part may already be on order. The toggle makes that a decision
// rather than a silent default, and the copy states what actually happens
// instead of promising deletions that do not occur.
//
// There is deliberately NO "delete files" toggle. The original reason no longer
// holds — project/[id].tsx grew a Files section in 5a42ff6 and now writes
// team_files with context='projects', so such a toggle would have real rows to
// act on. The second reason still stands on its own: storage objects are not
// client-deletable (migration 025 grants only SELECT on storage.objects), so
// removal has to go through the delete-file Edge Function, one object at a
// time. Known consequence: deleting a project orphans its team_files rows,
// which then belong to no section on /files. Worth a decision, not a silent
// cascade.
function DeleteProjectModal({ project, onClose, onDeleted }: {
  project: Project
  onClose: () => void
  onDeleted: () => void
}) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [deleteParts, setDeleteParts] = useState(true)
  // Gap #3 of the conformance audit: files/links previously deleted
  // unconditionally with no toggle. project_links still CASCADEs from
  // projects regardless of this flag (it always has); this toggle gates only
  // the team_files cleanup below, which is the one part of "files and links"
  // that isn't already an automatic DB cascade.
  const [deleteFiles, setDeleteFiles] = useState(true)

  async function handleDelete() {
    setSaving(true)
    setError('')

    // Before the project delete, or the SET NULL cascade fires first and there
    // is nothing left matching this project_id.
    if (deleteParts) {
      const { error: prErr } = await supabase
        .from('part_requests').delete().eq('project_id', project.id)
      if (prErr) { setSaving(false); setError(prErr.message); return }
    }

    const { data, error: delErr } = await supabase
      .from('projects').delete().eq('id', project.id).select('id')
    if (delErr || !data || data.length === 0) {
      setSaving(false)
      setError(delErr?.message ?? 'Delete failed.')
      return
    }

    // After the project delete, not before: the project is already gone, so a
    // file that cannot be removed is a leftover to report, not a reason to fail
    // the whole operation. Skipped entirely when deleteFiles is unchecked —
    // the rows are left in place, orphaned under a project id that no longer
    // exists (same known consequence documented on deleteContextFiles above).
    if (deleteFiles) {
      const fileWarn = await deleteContextFiles('projects', [project.id], 'Project')
      if (fileWarn) { setSaving(false); setError(fileWarn); onDeleted(); return }
    }

    setSaving(false)
    onDeleted()
    onClose()
  }

  return (
    <ModalSheet visible={true} onClose={onClose}
      footer={<><ModalBtn label="CANCEL" variant="secondary" onPress={onClose} />
            <ModalBtn label="DELETE" variant="destructive" onPress={handleDelete} loading={saving} /></>}
      title={`Delete ${project.title}?`}
    >
          <ModalBody>{[
              'Its tasks, links and sub-projects will also be deleted.',
              deleteFiles
                ? 'Its files will also be deleted.'
                : 'Its files are kept, but will no longer appear on the Files screen.',
              deleteParts
                ? 'Its part requests will also be deleted.'
                : 'Part requests are kept in the team\u2019s list, no longer linked to this project.',
            ].join(' ')}</ModalBody>

          <Pressable
            onPress={() => setDeleteParts(v => !v)}
            style={({ pressed }) => ({
              flexDirection: 'row', alignItems: 'center', gap: 10,
              marginBottom: 14, opacity: pressed ? 0.7 : 1,
            })}
          >
            <View style={{
              width: 18, height: 18, borderWidth: 1, borderRadius: theme.radius.tag, flexShrink: 0,
              alignItems: 'center', justifyContent: 'center',
              borderColor: (deleteParts
                ? cv('var(--fg)', FG)
                : cv('var(--border-str)', BORDER_STR)) as any,
            }}>
              {deleteParts && (
                <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, lineHeight: 13, color: cv('var(--fg)', FG) as any }}>
                  ✓
                </Text>
              )}
            </View>
            <Text style={{ fontFamily: SANS, fontSize: 14, color: cv('var(--fg)', FG) as any }}>
              Delete part requests
            </Text>
          </Pressable>

          {/* Gap #3 of the conformance audit: second toggle, gating the
              team_files cleanup only — project_links still CASCADEs from
              projects unconditionally, as it always has (CASCADE ANALYSIS
              comment above). */}
          <Pressable
            onPress={() => setDeleteFiles(v => !v)}
            style={({ pressed }) => ({
              flexDirection: 'row', alignItems: 'center', gap: 10,
              marginBottom: 24, opacity: pressed ? 0.7 : 1,
            })}
          >
            <View style={{
              width: 18, height: 18, borderWidth: 1, borderRadius: theme.radius.tag, flexShrink: 0,
              alignItems: 'center', justifyContent: 'center',
              borderColor: (deleteFiles
                ? cv('var(--fg)', FG)
                : cv('var(--border-str)', BORDER_STR)) as any,
            }}>
              {deleteFiles && (
                <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, lineHeight: 13, color: cv('var(--fg)', FG) as any }}>
                  ✓
                </Text>
              )}
            </View>
            <Text style={{ fontFamily: SANS, fontSize: 14, color: cv('var(--fg)', FG) as any }}>
              Delete associated files and links
            </Text>
          </Pressable>
          {!!error && (
            <ModalError>{error}</ModalError>
          )}
</ModalSheet>
  )
}

// ── Budget ────────────────────────────────────────────────────────────────────
// Writes are is_team_admin OR is_team_treasurer (migration 085, widened by 097),
// and the whole section is hidden (not disabled) for everyone else.
//
// Receipts are deliberately NOT wired up. budget_funding.receipt_url and
// budget_expenses.receipt_url exist in migration 085 but are documented in
// compliance matrix row 37 as an open gap — a bare text URL that bypasses the
// team-files bucket, signed URLs and MIME/size validation. Nothing writes them
// yet, which is precisely what keeps closing that gap a schema change rather
// than a data migration. Shipping a receipt control now would lock the gap in.
export const DEFAULT_CATEGORIES = ['Team Costs', 'Build Costs', 'Competition Costs', 'Other']
// Funding sources seeded per team, like the expense defaults above (migration 140).
export const DEFAULT_FUNDING_CATEGORIES = ['Team Registration', 'Sponsorship', 'Fundraising', 'Grant', 'Donation', 'School Allocation', 'Other']

export type BudgetCategory = { id: string; name: string; position: number }
export type BudgetFunding = {
  id: string; amount: string | number; note: string | null
  created_by: string | null; created_at: string
  /** Set on funding rows from migration 140; expenses declare it as required. */
  category_id?: string | null
}
export type BudgetExpense = BudgetFunding & { category_id: string | null }

function money(n: number): string {
  return `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
function sumAmounts(rows: { amount: string | number }[]): number {
  // numeric(10,2) arrives as a string from PostgREST — Number() it per row
  // rather than trusting JS to coerce during addition.
  return rows.reduce((acc, r) => acc + (Number(r.amount) || 0), 0)
}
function fmtDay(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

// Amount input shared by both add-modals: enforces a plain decimal so the
// numeric(10,2) column never sees "$1,200" or "1.2.3".
function AmountField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [focused, setFocused] = useState(false)
  return (
    <View style={{ position: 'relative' as const }}>
      {/* Dollar prefix, same as the part-request cost field (project/[id].tsx TextField). */}
      <View pointerEvents="none" style={{ position: 'absolute' as const, left: 12, top: 0, bottom: 0, justifyContent: 'center' as const, zIndex: 1 }}>
        <Text style={{ fontFamily: SANS, fontSize: 15, color: (value.length > 0 ? cv('var(--fg)', theme.colors.textHi) : cv('var(--muted)', theme.colors.textMid)) as any }}>$</Text>
      </View>
      <TextInput
        style={[INPUT_BASE, { height: 44, paddingLeft: 24, borderColor: focused ? cv('var(--fg)', theme.colors.textHi) as any : cv('var(--border-str)', theme.colors.borderHighlight) as any }]}
        value={value}
        onChangeText={t => onChange(clampCurrencyInput(t))}
        onFocus={() => setFocused(true)}
        onBlur={() => { setFocused(false); onChange(formatCurrencyOnBlur(value)) }}
        placeholder="0.00"
        placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
        keyboardType="decimal-pad"
        autoFocus
        maxLength={12}
      />
    </View>
  )
}

// Also opens in edit mode when `existing` is set: seeded from that row, titled
// "Edit Funding", and saved as an update. RLS (migration 097) lets only admins
// and treasurers write, so an update that matches no row is reported as an error.
function AddFundingModal({ teamNumber, categories, onClose, onAdded, existing }: {
  teamNumber: number; categories: BudgetCategory[]; onClose: () => void; onAdded: () => void
  existing?: BudgetFunding
}) {
  const [amount, setAmount] = useState(existing ? Number(existing.amount).toFixed(2) : '')
  const [note, setNote] = useState(existing?.note ?? '')
  const [noteFocused, setNoteFocused] = useState(false)
  const [categoryId, setCategoryId] = useState<string | null>(existing?.category_id ?? null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const parsed = Number(amount)
  const canAdd = amount.trim() !== '' && parsed > 0 && !!categoryId && !saving

  async function handleAdd() {
    if (!canAdd) return
    if (!(await guardContent(note))) return
    setSaving(true); setError('')
    if (existing) {
      const { data: updated, error: updErr } = await supabase.from('budget_funding')
        .update({ amount: parsed.toFixed(2), note: note.trim() || null, category_id: categoryId })
        .eq('id', existing.id)
        .select('id')
      if (updErr) { setSaving(false); setError(updErr.message); return }
      if (!updated || updated.length === 0) { setSaving(false); setError('You do not have permission to change this entry.'); return }
      setSaving(false); onAdded(); onClose()
      return
    }
    const { data: { user } } = await supabase.auth.getUser()
    const { error: insErr } = await supabase.from('budget_funding').insert({
      team_number: teamNumber,
      amount: parsed.toFixed(2),
      note: note.trim() || null,
      category_id: categoryId,
      created_by: user?.id ?? null,
    })
    if (insErr) { setSaving(false); setError(insErr.message); return }
    setSaving(false); onAdded(); onClose()
  }

  return (
    <ModalSheet visible={true} onClose={onClose}
      footer={<><ModalBtn label="CANCEL" variant="secondary" onPress={onClose} />
            <ModalBtn label={existing ? 'SAVE' : 'ADD'} onPress={handleAdd} disabled={!canAdd} loading={saving} /></>}
      title={existing ? 'Edit Funding' : 'Add Funding'}
    >
          <FieldLabel topMargin>Amount</FieldLabel>
          <AmountField value={amount} onChange={setAmount} />
          <FieldLabel topMargin>Category</FieldLabel>
          <ChipRow>
            {categories.map(c => (
              <SelectChip key={c.id} label={c.name} active={categoryId === c.id} onPress={() => setCategoryId(c.id)} />
            ))}
          </ChipRow>
          <FieldLabel topMargin>Title</FieldLabel>
          <TextInput
            style={[INPUT_BASE, { height: 44, borderColor: noteFocused ? cv('var(--fg)', theme.colors.textHi) as any : cv('var(--border-str)', theme.colors.borderHighlight) as any }]}
            value={note}
            onChangeText={setNote}
            onFocus={() => setNoteFocused(true)}
            onBlur={() => setNoteFocused(false)}
            placeholder="Grant, sponsor, fundraiser…"
            placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
            maxLength={200}
          />
          {!!error && (
            <ModalError>{error}</ModalError>
          )}
</ModalSheet>
  )
}

// Opens in edit mode when `existing` is set, as AddFundingModal does.
function AddExpenseModal({ teamNumber, categories, onClose, onAdded, existing }: {
  teamNumber: number; categories: BudgetCategory[]; onClose: () => void; onAdded: () => void
  existing?: BudgetExpense
}) {
  const [amount, setAmount] = useState(existing ? Number(existing.amount).toFixed(2) : '')
  const [categoryId, setCategoryId] = useState<string | null>(existing ? existing.category_id : (categories[0]?.id ?? null))
  const [note, setNote] = useState(existing?.note ?? '')
  const [noteFocused, setNoteFocused] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const parsed = Number(amount)
  const canAdd = amount.trim() !== '' && parsed > 0 && !!categoryId && !saving

  async function handleAdd() {
    if (!canAdd) return
    if (!(await guardContent(note))) return
    setSaving(true); setError('')
    if (existing) {
      const { data: updated, error: updErr } = await supabase.from('budget_expenses')
        .update({ category_id: categoryId, amount: parsed.toFixed(2), note: note.trim() || null })
        .eq('id', existing.id)
        .select('id')
      if (updErr) { setSaving(false); setError(updErr.message); return }
      if (!updated || updated.length === 0) { setSaving(false); setError('You do not have permission to change this entry.'); return }
      setSaving(false); onAdded(); onClose()
      return
    }
    const { data: { user } } = await supabase.auth.getUser()
    const { error: insErr } = await supabase.from('budget_expenses').insert({
      team_number: teamNumber,
      category_id: categoryId,
      amount: parsed.toFixed(2),
      note: note.trim() || null,
      created_by: user?.id ?? null,
    })
    if (insErr) { setSaving(false); setError(insErr.message); return }
    setSaving(false); onAdded(); onClose()
  }

  return (
    <ModalSheet visible={true} onClose={onClose}
      footer={<><ModalBtn label="CANCEL" variant="secondary" onPress={onClose} />
              <ModalBtn label={existing ? 'SAVE' : 'ADD'} onPress={handleAdd} disabled={!canAdd} loading={saving} /></>}
    >
          <View>  {/* one scroller per dialog: the sheet body scrolls (owner, 2026-12-03) */}
            <ModalTitle>{existing ? 'Edit Expense' : 'Add Expense'}</ModalTitle>
            <FieldLabel topMargin>Amount</FieldLabel>
            <AmountField value={amount} onChange={setAmount} />
            <FieldLabel topMargin>Category</FieldLabel>
            <Dropdown
              value={categoryId}
              placeholder="Choose a category"
              options={categories.map(c => ({ id: c.id, label: c.name }))}
              onSelect={setCategoryId}
            />
            <FieldLabel topMargin>Title</FieldLabel>
            <TextInput
              style={[INPUT_BASE, { height: 44, borderColor: noteFocused ? cv('var(--fg)', theme.colors.textHi) as any : cv('var(--border-str)', theme.colors.borderHighlight) as any }]}
              value={note}
              onChangeText={setNote}
              onFocus={() => setNoteFocused(true)}
              onBlur={() => setNoteFocused(false)}
              placeholder="What was bought?"
              placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
              maxLength={200}
            />
            {!!error && (
              <ModalError>{error}</ModalError>
            )}
          </View>
</ModalSheet>
  )
}

// Generic centered confirm — funding and expense removal share it rather than
// each hand-rolling the same sheet.
function ConfirmRemoveModal({ title, body, onClose, onConfirm }: {
  title: string; body?: string; onClose: () => void; onConfirm: () => Promise<string | null>
}) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  async function go() {
    setSaving(true); setError('')
    const err = await onConfirm()
    setSaving(false)
    if (err) { setError(err); return }
    onClose()
  }
  return (
    <ModalSheet visible={true} onClose={onClose}
      footer={<><ModalBtn label="CANCEL" variant="secondary" onPress={onClose} />
            <ModalBtn label="REMOVE" variant="destructive" onPress={go} loading={saving} /></>}
      title={title}
    >
          {!!body && (
            <ModalBody>{body}</ModalBody>
          )}
          {!!error && (
            <ModalError>{error}</ModalError>
          )}
</ModalSheet>
  )
}

// One modal for both category kinds. Expense and funding categories share a
// shape and behavior; only the table and the noun used in counts differ.
function ManageCategoriesModal({ kind, teamNumber, categories, usage, onClose, onChanged }: {
  kind: 'expense' | 'funding'
  teamNumber: number
  categories: BudgetCategory[]
  /** Rows that point at a category: expenses, or funding entries. */
  usage: { category_id?: string | null }[]
  onClose: () => void
  onChanged: () => void
}) {
  const table = kind === 'expense' ? 'budget_categories' : 'budget_funding_categories'
  const nouns = kind === 'expense' ? ['expense', 'expenses'] : ['funding entry', 'funding entries']
  const countNoun = (n: number) => (n === 1 ? nouns[0] : nouns[1])
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [newName, setNewName] = useState('')
  const [newFocused, setNewFocused] = useState(false)
  const [error, setError] = useState('')
  const [confirmCat, setConfirmCat] = useState<BudgetCategory | null>(null)

  const countFor = (id: string) => usage.filter(e => e.category_id === id).length

  async function saveRename(cat: BudgetCategory) {
    const t = draft.trim()
    if (!t || t === cat.name) { setEditingId(null); return }
    if (!(await guardContent(t))) return
    const { error: e } = await supabase.from(table).update({ name: t }).eq('id', cat.id)
    if (e) { setError(e.code === '23505' ? 'A category with that name already exists.' : e.message); return }
    setEditingId(null); setError(''); onChanged()
  }

  async function removeCategory(cat: BudgetCategory): Promise<string | null> {
    const { data, error: e } = await supabase
      .from(table).delete().eq('id', cat.id).select('id')
    if (e) return e.message
    if (!data || data.length === 0) return 'Delete failed.'
    onChanged()
    return null
  }

  async function addCategory() {
    const t = newName.trim()
    if (!t) return
    if (!(await guardContent(t))) return
    const { data: { user } } = await supabase.auth.getUser()
    const { error: e } = await supabase.from(table).insert({
      team_number: teamNumber, name: t, position: categories.length, created_by: user?.id ?? null,
    })
    if (e) { setError(e.code === '23505' ? 'A category with that name already exists.' : e.message); return }
    setNewName(''); setError(''); onChanged()
  }

  return (
    <>
      <ModalSheet visible={true} onClose={onClose}
        footer={<><ModalBtn label="DONE" variant="secondary" onPress={onClose} /></>}
      >
            <View>  {/* one scroller per dialog: the sheet body scrolls (owner, 2026-12-03) */}
              <ModalTitle>{kind === 'expense' ? 'Manage Categories' : 'Manage Funding Categories'}</ModalTitle>

              {categories.map(c => {
                const n = countFor(c.id)
                return (
                  <View
                    key={c.id}
                    style={{
                      flexDirection: 'row', alignItems: 'center', gap: 8,
                      paddingVertical: 10,
                      borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
                    }}
                  >
                    {editingId === c.id ? (
                      <TextInput
                        style={[INPUT_BASE, { height: 44, flex: 1, borderColor: cv('var(--fg)', theme.colors.textHi) as any }]}
                        value={draft}
                        onChangeText={setDraft}
                        onBlur={() => saveRename(c)}
                        onSubmitEditing={() => saveRename(c)}
                        autoFocus
                        maxLength={60}
                        returnKeyType="done"
                      />
                    ) : (
                      <Pressable
                        style={{ flex: 1, minWidth: 0 }}
                        onPress={() => { setEditingId(c.id); setDraft(c.name); setError('') }}
                      >
                        <Text style={{ fontFamily: SANS, fontSize: 15, color: cv('var(--fg)', FG) as any }} numberOfLines={1}>
                          {c.name}
                        </Text>
                        <Text style={{
                          fontFamily: SANS_MED, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
                          color: cv('var(--muted)', MUTED) as any, marginTop: 2,
                        }}>
                          {`${n} ${countNoun(n)}`}
                        </Text>
                      </Pressable>
                    )}
                    <Pressable
                      onPress={() => {
                        // An empty category is removed outright; one with
                        // expenses under it warns first, since deleting it
                        // nulls their category_id (085's ON DELETE SET NULL)
                        // and they land in Uncategorized rather than vanishing.
                        if (n === 0) { removeCategory(c) } else { setConfirmCat(c) }
                      }}
                      hitSlop={8}
                      style={({ pressed }) => ({
                        width: 28, height: 28, alignItems: 'center', justifyContent: 'center',
                        borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.tag, flexShrink: 0,
                        borderColor: BUTTON_EDGE,
                        opacity: pressed ? 0.7 : 1,
                      })}
                    >
                      <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any }}>✕</Text>
                    </Pressable>
                  </View>
                )
              })}

              <FieldLabel topMargin>Add category</FieldLabel>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TextInput
                  style={[INPUT_BASE, { height: 44, flex: 1, borderColor: newFocused ? cv('var(--fg)', theme.colors.textHi) as any : cv('var(--border-str)', theme.colors.borderHighlight) as any }]}
                  value={newName}
                  onChangeText={setNewName}
                  onFocus={() => setNewFocused(true)}
                  onBlur={() => setNewFocused(false)}
                  placeholder="Category name"
                  placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
                  maxLength={60}
                  returnKeyType="done"
                  onSubmitEditing={addCategory}
                />
                <ActionChip label="+ ADD" onPress={addCategory} variant="ghost" />
              </View>

              {!!error && (
                <ModalError>{error}</ModalError>
              )}

            </View>
</ModalSheet>

      {!!confirmCat && (
        <ConfirmRemoveModal
          title={`Delete ${confirmCat.name}?`}
          body={`${countFor(confirmCat.id)} ${countNoun(countFor(confirmCat.id))} will move to Uncategorized. The ${kind === 'expense' ? 'expenses' : 'funding entries'} themselves are not deleted.`}
          onClose={() => setConfirmCat(null)}
          onConfirm={() => removeCategory(confirmCat)}
        />
      )}
    </>
  )
}


// Exported so app/(app)/budget.tsx can render it — it moved off this page but
// the section itself is unchanged working code, so it is re-homed, not rebuilt.
export function BudgetSection({ teamNumber, userId }: { teamNumber: number; userId: string | null }) {
  const [tab, setTab] = usePageState<'funding' | 'expenses'>('budget:tab', 'funding', { persist: true })
  // Owner, 2026-11-12: by date (one list, category as a tag) or by category
  // (grouped sections with subtotals).
  const [budgetSort, setBudgetSort] = usePageState<'date' | 'category'>('budget:sort', 'date', { persist: true })
  // Remembered in memory per user and team (lib/pageState.ts).
  const [categories, setCategories] = usePageState<BudgetCategory[]>('budget:categories', [])
  const [fundingCategories, setFundingCategories] = usePageState<BudgetCategory[]>('budget:fundingCategories', [])
  const [funding, setFunding] = usePageState<BudgetFunding[]>('budget:funding', [])
  const [expenses, setExpenses] = usePageState<BudgetExpense[]>('budget:expenses', [])
  const [names, setNames] = usePageState<Record<string, string>>('budget:names', {})
  const [loading, setLoading] = usePageLoading('budget')
  const [error, setError] = useState('')
  const [showAddFunding, setShowAddFunding] = useState(false)
  const [editFunding, setEditFunding] = useState<BudgetFunding | null>(null)
  const [editExpense, setEditExpense] = useState<BudgetExpense | null>(null)
  const [showAddExpense, setShowAddExpense] = useState(false)
  const [showCategories, setShowCategories] = useState(false)
  const [showFundingCategories, setShowFundingCategories] = useState(false)
  const [removeFunding, setRemoveFunding] = useState<BudgetFunding | null>(null)
  const [removeExpense, setRemoveExpense] = useState<BudgetExpense | null>(null)

  const load = useCallback(async () => {
    setLoading(true); setError('')

    const [catRes, fundRes, expRes, memberRes, fundCatRes] = await Promise.all([
      supabase.from('budget_categories').select('id, name, position')
        .eq('team_number', teamNumber).order('position').order('name'),
      supabase.from('budget_funding').select('id, amount, note, created_by, created_at, category_id')
        .eq('team_number', teamNumber).order('created_at', { ascending: false }),
      supabase.from('budget_expenses').select('id, category_id, amount, note, created_by, created_at')
        .eq('team_number', teamNumber).order('created_at', { ascending: false }),
      supabase.from('team_members').select('user_id, profiles!user_id(display_name)')
        .eq('team_number', teamNumber),
      supabase.from('budget_funding_categories').select('id, name, position')
        .eq('team_number', teamNumber).order('position').order('name'),
    ])

    const firstErr = catRes.error || fundRes.error || expRes.error || memberRes.error || fundCatRes.error
    if (firstErr) { setError(firstErr.message); setLoading(false); return }

    let cats = (catRes.data ?? []) as BudgetCategory[]
    let fundCats = (fundCatRes.data ?? []) as BudgetCategory[]

    // Same first-visit seeding as the expense defaults above. Writes are
    // is_team_admin or is_team_treasurer (migration 140), which this section's
    // viewers have.
    if (fundCats.length === 0) {
      const { error: fundSeedErr } = await supabase.from('budget_funding_categories').insert(
        DEFAULT_FUNDING_CATEGORIES.map((name, i) => ({
          team_number: teamNumber, name, position: i, created_by: userId,
        })),
      )
      if (fundSeedErr && fundSeedErr.code !== '23505') setError(fundSeedErr.message)
      const { data: reFundCats } = await supabase
        .from('budget_funding_categories').select('id, name, position')
        .eq('team_number', teamNumber).order('position').order('name')
      fundCats = (reFundCats ?? []) as BudgetCategory[]
    }

    // Seed the three defaults on a team's first visit. Writes are is_team_admin
    // (085), and this whole section is mentor-only, so the caller is always
    // permitted. A concurrent first load by another mentor loses the race with
    // 23505 on unique(team_number, name) — that is not a failure, so it is
    // swallowed and the list refetched either way.
    if (cats.length === 0) {
      const { error: seedErr } = await supabase.from('budget_categories').insert(
        DEFAULT_CATEGORIES.map((name, i) => ({
          team_number: teamNumber, name, position: i, created_by: userId,
        })),
      )
      if (seedErr && seedErr.code !== '23505') setError(seedErr.message)
      const { data: reCats } = await supabase
        .from('budget_categories').select('id, name, position')
        .eq('team_number', teamNumber).order('position').order('name')
      cats = (reCats ?? []) as BudgetCategory[]
    }

    const nameMap: Record<string, string> = {}
    for (const r of (memberRes.data ?? []) as any[]) {
      nameMap[r.user_id] = (r.profiles as unknown as { display_name: string } | null)?.display_name ?? FORMER_MEMBER
    }
    // Entries by someone who has left keep their name (member_display_names,
    // migration 159: display name only). A deleted account has no id.
    const missing = [...new Set([...(fundRes.data ?? []), ...(expRes.data ?? [])]
      .map((r: { created_by?: string | null }) => r.created_by)
      .filter((id): id is string => !!id && !(id in nameMap)))]
    if (missing.length) {
      const former = await fetchMemberNames(missing)
      for (const [pid, n] of Object.entries(former)) nameMap[pid] = n.display_name ?? FORMER_MEMBER
    }

    setCategories(cats)
    setFundingCategories(fundCats)
    setFunding((fundRes.data ?? []) as BudgetFunding[])
    setExpenses((expRes.data ?? []) as BudgetExpense[])
    setNames(nameMap)
    setLoading(false)
  }, [teamNumber, userId])

  useFocusEffect(useCallback(() => { load() }, [load]))

  const totalFunding = sumAmounts(funding)
  const totalExpenses = sumAmounts(expenses)
  const remaining = totalFunding - totalExpenses
  const shownTotal = tab === 'funding' ? totalFunding : totalExpenses

  function exportCsv() {
    // Whole sheet regardless of the visible tab — two labelled sections in one
    // file, matching hours.tsx / scouting-data.tsx's Blob + object-URL pattern.
    const esc = (s: string) => csvCell(s)
    const catName = (id: string | null) =>
      id ? (categories.find(c => c.id === id)?.name ?? 'Uncategorized') : 'Uncategorized'
    const rows: string[] = []
    rows.push('Funding')
    rows.push('Amount,Note,Date,Added By')
    for (const f of funding) {
      rows.push([
        Number(f.amount).toFixed(2),
        esc(f.note ?? ''),
        new Date(f.created_at).toISOString().slice(0, 10),
        esc(f.created_by ? names[f.created_by] ?? FORMER_MEMBER : FORMER_MEMBER),
      ].join(','))
    }
    rows.push('')
    rows.push('Expenses')
    rows.push('Amount,Category,Note,Date,Added By')
    for (const e of expenses) {
      rows.push([
        Number(e.amount).toFixed(2),
        esc(catName(e.category_id)),
        esc(e.note ?? ''),
        new Date(e.created_at).toISOString().slice(0, 10),
        esc(e.created_by ? names[e.created_by] ?? FORMER_MEMBER : FORMER_MEMBER),
      ].join(','))
    }
    rows.push('')
    rows.push(`Total Funding,${totalFunding.toFixed(2)}`)
    rows.push(`Total Expenses,${totalExpenses.toFixed(2)}`)
    rows.push(`Remaining,${remaining.toFixed(2)}`)

    saveTextFile(`budget_${teamNumber}_${new Date().getFullYear()}.csv`, rows.join('\n') + '\n')
  }

  // Uncategorized is a real bucket, not a fallback: 085's category_id is
  // ON DELETE SET NULL, so deleting a category strands its expenses here
  // rather than deleting them.
  const grouped: { cat: BudgetCategory | null; rows: BudgetExpense[] }[] = [
    ...categories.map(c => ({ cat: c, rows: expenses.filter(e => e.category_id === c.id) })),
    { cat: null, rows: expenses.filter(e => !e.category_id || !categories.some(c => c.id === e.category_id)) },
  ].filter(g => g.rows.length > 0)

  // Funding breaks down by category the same way expenses do, with one
  // difference: a category that has no funding attributed to it is left out
  // entirely rather than shown as an empty placeholder.
  const fundingGrouped: { cat: BudgetCategory | null; rows: BudgetFunding[] }[] = [
    ...fundingCategories.map(c => ({ cat: c, rows: funding.filter(f => f.category_id === c.id) })),
    { cat: null, rows: funding.filter(f => !f.category_id || !fundingCategories.some(c => c.id === f.category_id)) },
  ].filter(g => g.rows.length > 0)

  return (
    <View>
      {/* No SectionLabel here (item 5, site walkthrough) — its only consumer,
          budget.tsx, already titles its page header "Budget", so a second
          "Budget" label directly above these numbers was redundant, and
          SectionLabel's own marginTop/marginBottom was the extra spacing
          sitting above the totals box. */}
      <Panel>
        <View style={{ alignItems: 'center', paddingVertical: 4 }}>
          <Text style={{
            fontFamily: MONO_DATA, fontSize: 38, fontWeight: '700', letterSpacing: -1,
            color: (loading ? cv('var(--text-low)', TEXT_LOW) : cv('var(--fg)', FG)) as any,
          }}>
            {loading ? '—' : money(shownTotal)}
          </Text>
          <Text style={{
            fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, textTransform: 'uppercase',
            color: (remaining < 0 ? cv('var(--danger)', DANGER) : cv('var(--muted)', MUTED)) as any,
            marginTop: 4,
          }}>
            {loading ? '' : `Remaining: ${money(remaining)}`}
          </Text>
        </View>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 6, marginTop: 14 }}>
          <SelectChip label="FUNDING"  active={tab === 'funding'}  onPress={() => setTab('funding')} />
          <SelectChip label="EXPENSES" active={tab === 'expenses'} onPress={() => setTab('expenses')} />
          <View style={{ flex: 1 }} />
          {/* Grey, not blue — blue is reserved for links only (recolor
              plan); EXPORT CSV isn't a link, so it doesn't get an exception. */}
          <ActionChip label="EXPORT CSV" onPress={exportCsv} variant="ghost" />
        </View>
      </Panel>

      {!!error && (
        <Panel>
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any }}>{error}</Text>
        </Panel>
      )}

      <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginTop: 8, marginBottom: 8 }}>
        <ActionChip
          label={tab === 'funding' ? '+ ADD FUNDING' : '+ ADD EXPENSE'}
          onPress={() => (tab === 'funding' ? setShowAddFunding(true) : setShowAddExpense(true))}
          variant="primary"
        />
        <View style={{ flex: 1 }} />
        <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>SORT:</Text>
        <SegmentedTrack
          size="sm"
          accessibilityLabel="Sort"
          segments={[{ key: 'date', label: 'DATE' }, { key: 'category', label: 'CATEGORY' }]}
          active={budgetSort}
          onChange={(k) => setBudgetSort(k as 'date' | 'category')}
        />
      </View>

      {/* Tables rule (owner, 2026-11-12): amount, source, date, by, EDIT and ✕.
          By date: one list, the category as a tag beside the source. By
          category: grouped sections with their subtotals. */}
      {(() => {
        const isFunding = tab === 'funding'
        const groups = isFunding ? fundingGrouped : grouped
        const byCategory = budgetSort === 'category'
        const lines: BudgetLine[] = groups.flatMap(g => (g.rows as (BudgetFunding | BudgetExpense)[]).map(r => ({
          id: r.id, amount: Number(r.amount), note: r.note,
          category: g.cat?.name ?? 'Uncategorized', groupKey: g.cat?.id ?? '__uncat__',
          subtotal: sumAmounts(g.rows),
          who: r.created_by ? names[r.created_by] ?? FORMER_MEMBER : FORMER_MEMBER, when: r.created_at, raw: r,
        })))
        const rows = byCategory ? lines : [...lines].sort((x, y) => y.when.localeCompare(x.when))
        const edit = (r: BudgetLine) => (isFunding ? setEditFunding(r.raw as BudgetFunding) : setEditExpense(r.raw as BudgetExpense))
        return (
          <DataTable
            columns={budgetColumns(isFunding ? 'funding' : 'expense', !byCategory)}
            rows={rows}
            rowKey={(r) => r.id}
            loading={loading}
            skeletonRows={3}
            onRowPress={edit}
            rowIsButton={false}
            groupOf={byCategory ? (r) => ({
              key: r.groupKey,
              label: (
                <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any, ...TABLE_NUM }}>
                  {`${r.category.toUpperCase()} · ${money(r.subtotal)}`}
                </Text>
              ),
            }) : undefined}
            actionsWidth={130}
            actions={(r) => (
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Pressable
                  onPress={() => edit(r)}
                  hitSlop={6}
                  style={({ pressed }) => ({
                    height: 28, paddingHorizontal: 9, alignItems: 'center', justifyContent: 'center',
                    borderWidth: 1, borderRadius: theme.radius.tag, borderColor: cv('var(--border-str)', BORDER_STR) as any,
                    backgroundColor: pressed ? cv('var(--panel-raised)', SURFACE_ALT) as any : BUTTON_FILL,
                  })}
                >
                  <Text style={{ ...BUTTON_TEXT, color: cv('var(--muted)', MUTED) as any }}>EDIT</Text>
                </Pressable>
                <Pressable
                  onPress={() => (isFunding ? setRemoveFunding(r.raw as BudgetFunding) : setRemoveExpense(r.raw as BudgetExpense))}
                  accessibilityLabel="Remove"
                  hitSlop={8}
                  style={({ pressed }) => ({
                    width: 28, height: 28, alignItems: 'center', justifyContent: 'center',
                    borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.tag, borderColor: BUTTON_EDGE,
                    opacity: pressed ? 0.7 : 1,
                  })}
                >
                  <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any }}>✕</Text>
                </Pressable>
              </View>
            )}
            empty={
              <View style={{ padding: 20 }}>
                {isFunding
                  ? <EmptyNote label="NO FUNDING YET" text="Record grants, sponsors and fundraising with + ADD FUNDING." />
                  : <EmptyNote label="NO EXPENSES YET" text="Record purchases with + ADD EXPENSE." />}
              </View>
            }
          />
        )
      })()}

      {tab === 'funding' && (
        <Pressable
          onPress={() => setShowFundingCategories(true)}
          style={({ pressed }) => ({
            marginTop: 8, minHeight: 44, alignSelf: 'flex-start',
            justifyContent: 'center', paddingVertical: 8, paddingHorizontal: 14,
            borderWidth: 1, borderRadius: theme.radius.control, borderColor: cv('var(--border-str)', BORDER_STR) as any,
            backgroundColor: pressed ? cv('var(--panel-raised)', SURFACE_ALT) as any : BUTTON_FILL,
          })}
        >
          <Text style={{
            fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
            color: cv('var(--fg)', FG) as any,
          }}>
            MANAGE FUNDING CATEGORIES
          </Text>
        </Pressable>
      )}

      {tab === 'expenses' && (
        <Pressable
          onPress={() => setShowCategories(true)}
          style={({ pressed }) => ({
            marginTop: 8, minHeight: 44, alignSelf: 'flex-start',
            justifyContent: 'center', paddingVertical: 8, paddingHorizontal: 14,
            borderWidth: 1, borderRadius: theme.radius.control, borderColor: cv('var(--border-str)', BORDER_STR) as any,
            backgroundColor: pressed ? cv('var(--panel-raised)', SURFACE_ALT) as any : BUTTON_FILL,
          })}
        >
          <Text style={{
            fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
            color: cv('var(--fg)', FG) as any,
          }}>
            MANAGE CATEGORIES
          </Text>
        </Pressable>
      )}

      {showFundingCategories && (
        <ManageCategoriesModal
          kind="funding"
          teamNumber={teamNumber}
          categories={fundingCategories}
          usage={funding}
          onClose={() => setShowFundingCategories(false)}
          onChanged={load}
        />
      )}
      {showAddFunding && (
        <AddFundingModal teamNumber={teamNumber} categories={fundingCategories} onClose={() => setShowAddFunding(false)} onAdded={load} />
      )}
      {!!editFunding && (
        <AddFundingModal teamNumber={teamNumber} categories={fundingCategories} existing={editFunding} onClose={() => setEditFunding(null)} onAdded={load} />
      )}
      {showAddExpense && (
        <AddExpenseModal teamNumber={teamNumber} categories={categories} onClose={() => setShowAddExpense(false)} onAdded={load} />
      )}
      {!!editExpense && (
        <AddExpenseModal teamNumber={teamNumber} categories={categories} existing={editExpense} onClose={() => setEditExpense(null)} onAdded={load} />
      )}
      {showCategories && (
        <ManageCategoriesModal
          kind="expense"
          teamNumber={teamNumber}
          categories={categories}
          usage={expenses}
          onClose={() => setShowCategories(false)}
          onChanged={load}
        />
      )}
      {!!removeFunding && (
        <ConfirmRemoveModal
          title="Remove this funding entry?"
          onClose={() => setRemoveFunding(null)}
          onConfirm={async () => {
            const { data, error: e } = await supabase
              .from('budget_funding').delete().eq('id', removeFunding.id).select('id')
            if (e) return e.message
            if (!data || data.length === 0) return 'Remove failed.'
            load()
            return null
          }}
        />
      )}
      {!!removeExpense && (
        <ConfirmRemoveModal
          title="Remove this expense?"
          onClose={() => setRemoveExpense(null)}
          onConfirm={async () => {
            const { data, error: e } = await supabase
              .from('budget_expenses').delete().eq('id', removeExpense.id).select('id')
            if (e) return e.message
            if (!data || data.length === 0) return 'Remove failed.'
            load()
            return null
          }}
        />
      )}
    </View>
  )
}

// One row component serves both views, so the amount color is driven by a
// variant rather than duplicating the component: funding is money in (--ok),
// an expense is money out (--danger). These are semantic value colors on a
// data readout, not decorative accents.
type BudgetLine = {
  id: string; amount: number; note: string | null; category: string; groupKey: string; subtotal: number
  who: string; when: string
  raw: BudgetFunding | BudgetExpense
}

const BUDGET_MONO = { fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }

function BudgetCategoryTag({ name }: { name: string }) {
  return (
    // No line clamp on the label: with numberOfLines the tag was still cut to
    // "UNCATEGORI…" on 999999 (owner's shots, 2026-11-14). It keeps its full
    // width on one line; only a very long custom name is clipped at 220px.
    <View style={{ borderWidth: 1, borderRadius: theme.radius.tag, borderColor: cv('var(--border)', BORDER) as any, paddingHorizontal: 6, paddingVertical: 1, flexShrink: 0, maxWidth: 220, overflow: 'hidden', alignSelf: 'flex-start' }}>
      <Text style={[{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any, flexShrink: 0 }, IS_WEB && ({ whiteSpace: 'nowrap' } as any)]}>{name.toUpperCase()}</Text>
    </View>
  )
}

// Desktop: the source with its category tag beside it. Phone: the source only
// (two lines, then "…"); the tag gets its own line.
function BudgetNoteCell({ line, categoryTag }: { line: BudgetLine; categoryTag: boolean }) {
  const phone = useTableMode() === 'phone'
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 0, flexShrink: 1 }}>
      <Text numberOfLines={2} style={{ fontFamily: SANS, fontSize: 15, color: cv('var(--fg)', FG) as any, flexShrink: 1, minWidth: 0 }}>{line.note || '—'}</Text>
      {categoryTag && !phone && <BudgetCategoryTag name={line.category} />}
    </View>
  )
}

function budgetColumns(variant: 'funding' | 'expense', categoryTag: boolean): DataColumn<BudgetLine>[] {
  return [
    { key: 'amount', label: 'AMOUNT', track: '150px', numeric: true, phone: 'badge',
      render: (r) => <Text style={{ fontFamily: MONO_DATA, fontSize: 16, fontWeight: '600', ...TABLE_NUM, color: (variant === 'funding' ? cv('var(--ok)', OK) : cv('var(--danger)', DANGER)) as any }}>{money(r.amount)}</Text> },
    { key: 'note', label: variant === 'funding' ? 'SOURCE / NOTE' : 'NOTE', track: 'minmax(220px, 1fr)', phone: 'title',
      render: (r) => <BudgetNoteCell line={r} categoryTag={categoryTag} /> },
    // On a phone the category tag sits on its own line under the source.
    ...(categoryTag ? [{ key: 'cat', label: 'CATEGORY', track: '0px', phone: 'badge' as const, desktopHidden: true,
      render: (r: BudgetLine) => <BudgetCategoryTag name={r.category} /> }] : []),
    { key: 'date', label: 'DATE', track: '120px',
      render: (r) => <Text style={{ ...BUDGET_MONO, ...TABLE_NUM }}>{fmtDay(r.when).toUpperCase()}</Text> },
    { key: 'who', label: 'BY', track: '220px',
      render: (r) => <Text numberOfLines={1} style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any }}>{r.who}</Text> },
  ]
}

export default function ProjectsTab() {
  const { width } = useSsrSafeWindowDimensions()
  const { currentTeamNumber, currentMembership, loading: teamLoading } = useTeam()

  // Mirrors the RLS of migration 148: projects and tasks need manage_projects_scouting,
  // sub-teams need manage_roster. The server is the real gate; this only keeps
  // a member from being offered an action that would be rejected.
  const access = accessOf(currentMembership)
  const canWrite = access.manageProjectsScouting
  const canManageSubTeams = access.manageRoster
  // Budget needs the budget permission. The /budget screen enforces the same
  // rule itself; this only avoids offering a button that would redirect.
  const canSeeBudget = access.budget
  // Team Tools follow the collections rule (owner, 2026-11-12): a card grid
  // from 768px; one per row on a phone.
  const basis = width >= 768 ? 'grid' : '100%'

  // Remembered per user and team (lib/pageState.ts): a revisit paints the
  // last load at once and refreshes it in the background.
  const [subTeams, setSubTeams] = usePageState<SubTeam[]>('projects:subTeams', [], { persist: true })
  const [projects, setProjects] = usePageState<Project[]>('projects:projects', [], { persist: true })
  const [loading, setLoading] = usePageLoading('projects', { persist: true })
  const [error, setError] = useState('')
  const [showNewSubTeam, setShowNewSubTeam] = useState(false)
  const [showNewProject, setShowNewProject] = useState(false)
  const [taskCounts, setTaskCounts] = usePageState<Record<string, { done: number; total: number }>>('projects:taskCounts', {}, { persist: true })
  // 3 soonest-due, incomplete tasks per project — site walkthrough item 4.
  const [taskPreviews, setTaskPreviews] = usePageState<Record<string, { id: string; title: string; due_date: string }[]>>('projects:taskPreviews', {}, { persist: true })
  // Team-wide tasks due on a given day (bare YYYY-MM-DD key), regardless of
  // project/sub-team — feeds the TIMELINE view's pinned TASKS row.
  const [tasksByDate, setTasksByDate] = usePageState<Record<string, GanttDayTask[]>>('projects:tasksByDate', {}, { persist: true })
  // Pre-selects the sub-team when the new-project modal is opened from a
  // sub-team card's + ADD PROJECT, rather than from the Overview card.
  const [newProjectSubTeam, setNewProjectSubTeam] = useState<string | null>(null)

  // Lazy initializer so the module-scope value is read once on mount rather
  // than being overwritten by the default on every remount.
  const [storedView, setView] = usePageState<ProjectsView>('projects:view', 'subteams', { persist: true })
  // Per-team modules (migration 194): with Projects off only Sub-teams and the
  // Team Tools remain (the database hides the projects themselves).
  const modules = useTeamModules()
  const projectsOn = modules.isOn('projects')
  const view: ProjectsView = projectsOn ? storedView : 'subteams'

  // The board is fetched on the first switch to BOARD in each visit; a
  // remembered board shows meanwhile.
  const [boardTasks, setBoardTasks, boardRestored] = usePageState<BoardTask[]>('projects:board', [])
  const [boardFetched, setBoardFetched] = useState(false)
  // Site walkthrough item 6 — swimlane focus filter ('all' default, a
  // sub_team_id, or the '__unassigned__' sentinel).
  const [boardFocus, setBoardFocus] = usePageState<string | null>('projects:boardFocus', null, { persist: true })
  const [menuProject, setMenuProject] = useState<Project | null>(null)
  const [editProject, setEditProject] = useState<Project | null>(null)
  const [deleteProject, setDeleteProject] = useState<Project | null>(null)
  const [menuSubTeam, setMenuSubTeam] = useState<SubTeam | null>(null)
  const [renameSubTeam, setRenameSubTeam] = useState<SubTeam | null>(null)
  const [deleteSubTeam, setDeleteSubTeam] = useState<SubTeam | null>(null)

  const load = useCallback(async () => {
    if (!currentTeamNumber) return
    setLoading(true)
    setError('')

    // project_tasks used to be fetched AFTER this batch resolved, keyed off
    // the project ids it returned — a genuine sequential round-trip on every
    // load, doubling this screen's latency versus a single-batch page like
    // roster.tsx. It's filtered here through a join on projects.team_number
    // (projects!inner) instead, matching the BOARD view's lazy-fetch pattern
    // below, so all three queries run in the same Promise.all.
    const [subRes, projRes, taskRes] = await Promise.all([
      supabase
        .from('sub_teams')
        .select('id, team_number, name, color, created_at, is_general')
        .eq('team_number', currentTeamNumber)
        // General always first (is_general desc puts true before false),
        // everything else alphabetical.
        .order('is_general', { ascending: false })
        .order('name', { ascending: true }),
      supabase
        .from('projects')
        .select('id, team_number, title, description, status, sub_team_id, start_date, end_date, position, created_at')
        .eq('team_number', currentTeamNumber)
        .order('position', { ascending: true })
        .order('created_at', { ascending: false }),
      supabase
        .from('project_tasks')
        .select('id, project_id, title, due_date, status, assignee_id, projects!inner(team_number)')
        .eq('projects.team_number', currentTeamNumber),
    ])

    if (subRes.error || projRes.error || taskRes.error) {
      setError(
        subRes.error?.message ?? projRes.error?.message ?? taskRes.error?.message ?? 'Failed to load.',
      )
      setLoading(false)
      return
    }

    const allProjects = (projRes.data ?? []) as Project[]
    setSubTeams((subRes.data ?? []) as SubTeam[])
    setProjects(allProjects)

    // Task counts drive each card's progress bar. Also feeds the 3-soonest-
    // due preview list (site walkthrough item 4) and TIMELINE's TASKS row —
    // PostgREST has no GROUP BY / "top N per group," so all of this is
    // tallied/sorted/sliced client-side after the single fetch above.
    const taskRows = (taskRes.data ?? []) as { id: string; project_id: string; title: string; due_date: string | null; status: 'not_started' | 'in_progress' | 'complete'; assignee_id: string | null }[]

    const tallies: Record<string, { done: number; total: number }> = {}
    // "N assigned" counts DISTINCT people, not tasks — one person holding
    // four tasks on a project is one assignee. Tracked as a Set per project
    // and collapsed to a count once the pass is done.
    const previews: Record<string, { id: string; title: string; due_date: string }[]> = {}
    for (const t of taskRows) {
      const bucket = tallies[t.project_id] ?? { done: 0, total: 0 }
      bucket.total += 1
      if (t.status === 'complete') bucket.done += 1
      tallies[t.project_id] = bucket
      // WHERE due_date IS NOT NULL AND status != 'complete'
      if (t.due_date && t.status !== 'complete') {
        (previews[t.project_id] ??= []).push({ id: t.id, title: t.title, due_date: t.due_date })
      }
    }
    // ORDER BY due_date ASC LIMIT 3, per project.
    for (const list of Object.values(previews)) {
      list.sort((a, b) => a.due_date.localeCompare(b.due_date))
      list.length = Math.min(list.length, 3)
    }
    setTaskCounts(tallies)
    setTaskPreviews(previews)

    const titleById: Record<string, string> = {}
    for (const p of allProjects) titleById[p.id] = p.title

    // TIMELINE's TASKS row — every non-complete, due-dated task, grouped
    // by its bare due_date string.
    const byDate: Record<string, GanttDayTask[]> = {}
    for (const t of taskRows) {
      if (t.status === 'complete' || !t.due_date) continue
      ;(byDate[t.due_date] ??= []).push({
        id: t.id, title: t.title, project_id: t.project_id,
        project_title: titleById[t.project_id] ?? 'Unknown project', status: t.status,
      })
    }
    setTasksByDate(byDate)

    setLoading(false)
  }, [currentTeamNumber])

  useFocusEffect(useCallback(() => { load() }, [load]))

  const busy = loading || teamLoading

  // Every task on the team, reached through its project — project_tasks has no
  // team_number of its own, so the !inner join on projects IS the team filter.
  // Fetched lazily on the first switch to BOARD so the default view costs
  // nothing extra.
  useEffect(() => {
    if (view !== 'board' || boardFetched || !currentTeamNumber) return
    let cancelled = false
    ;(async () => {
      const { data } = await supabase
        .from('project_tasks')
        .select('id, title, status, due_date, project_id, projects!inner(id, title, team_number, sub_team_id)')
        .eq('projects.team_number', currentTeamNumber)
        .order('position', { ascending: true })
      if (cancelled) return
      // Built here rather than held in state: the board is the only consumer,
      // and subTeams is already loaded by the time this effect can run.
      const colorOf: Record<string, string | null> = {}
      for (const st of subTeams) colorOf[st.id] = st.color
      setBoardTasks(((data ?? []) as any[]).map(r => {
        // Supabase types a join relation as an array even for a single row —
        // cast at the call site rather than reshaping the query (CLAUDE.md).
        const proj = r.projects as unknown as { title: string; sub_team_id: string | null } | null
        return {
          id: r.id,
          title: r.title,
          status: r.status,
          due_date: r.due_date,
          project_id: r.project_id,
          project_title: proj?.title ?? 'Unknown project',
          project_color: proj?.sub_team_id ? (colorOf[proj.sub_team_id] ?? null) : null,
          sub_team_id: proj?.sub_team_id ?? null,
        }
      }))
      setBoardFetched(true)
    })()
    return () => { cancelled = true }
  }, [view, boardFetched, currentTeamNumber, subTeams])

  // Projects grouped under the sub-team they belong to. Ordering follows the
  // query (position, then created_at).
  const projectsBySubTeam: Record<string, Project[]> = {}
  // Projects with no sub-team are simply not shown on this tab (site
  // walkthrough decision) — they only become visible once assigned. The
  // grouping loop below therefore drops anything with a null sub_team_id.
  for (const p of projects) {
    if (p.sub_team_id) (projectsBySubTeam[p.sub_team_id] ??= []).push(p)
  }
  // Sort within each sub-team by due date ascending, soonest first —
  // undated projects sort to the bottom, ties (including both undated)
  // broken by title (Projects nav styling pass, item 4).
  for (const list of Object.values(projectsBySubTeam)) {
    list.sort((a, b) => {
      if (a.end_date && b.end_date) {
        return a.end_date === b.end_date ? a.title.localeCompare(b.title) : (a.end_date < b.end_date ? -1 : 1)
      }
      if (a.end_date && !b.end_date) return -1
      if (!a.end_date && b.end_date) return 1
      return a.title.localeCompare(b.title)
    })
  }

  // Item 11, site walkthrough: truly a brand-new team, not just a sub-team
  // that happens to be empty right now — both counts span every project
  // (assigned or not).
  const isFirstRun = !busy && subTeams.length === 0 && projects.length === 0

  // ── GANTT (item 4, Phase 2) ────────────────────────────────────────────────
  // No new query — start_date/end_date/status (projects) and color/name
  // (sub_teams) are already fetched by load() above; taskCounts is already
  // tallied. Top-level only, matching schedule.tsx's own GANTT and the rest
  // of this screen's "sub-projects are reached through their parent" rule.
  // Stable ramp index — subTeams is already queried ordered by name (load()
  // above), so this index is the same on every render regardless of which
  // other sub-teams exist, matching getSubTeamColor's own contract.
  const subTeamIndexById: Record<string, number> = {}
  subTeams.forEach((st, i) => { subTeamIndexById[st.id] = i })
  // Collected, not just counted, so the TIMELINE view can list them below
  // the chart instead of only noting a count.
  const ganttUndated: Project[] = []
  const ganttRows: GanttRow[] = []
  function pushGanttRow(p: Project, st: SubTeam | undefined) {
    if (!p.start_date || !p.end_date) { ganttUndated.push(p); return }
    const s = parseDateOnly(p.start_date)
    const e = parseDateOnly(p.end_date)
    if (!s || !e) { ganttUndated.push(p); return }
    const tally = taskCounts[p.id] ?? { done: 0, total: 0 }
    ganttRows.push({
      id: p.id,
      title: p.title,
      // Ramp-resolved (GanttChart fix session, item 5) — null only when the
      // project has no sub-team at all; a sub-team with no color set gets
      // a stable ramp color instead of the uniform --steel fallback.
      color: st ? getSubTeamColor(st, subTeamIndexById[st.id]) : null,
      start: s,
      end: e,
      rangeLabel: `${fmtGanttDate(s)} – ${fmtGanttDate(e)}`,
      status: p.status,
      subTeamName: st?.name ?? null,
      taskDone: tally.done,
      taskTotal: tally.total,
    })
  }
  // Row order now matches the PROJECTS view's own order exactly (explicit
  // request), instead of sorting by raw sub_team_id string then title —
  // iterate subTeams (already name-sorted, same order SubTeamCard renders
  // them in) and, within each, projectsBySubTeam[st.id] (already in
  // position/created_at order, the same array SubTeamCard lists). Projects
  // with no sub-team don't appear in that view at all, but still chart here
  // (existing behavior) — appended last, in projects' own order.
  for (const st of subTeams) {
    for (const p of projectsBySubTeam[st.id] ?? []) pushGanttRow(p, st)
  }
  for (const p of projects) {
    if (!p.sub_team_id) pushGanttRow(p, undefined)
  }

  // ── Board swimlanes (site walkthrough item 6) ─────────────────────────────
  // One lane per sub-team, each only rendered when it actually has at least
  // one task — an empty lane per sub-team with none would just be clutter
  // on a team with many sub-teams and few active ones.
  // No Unassigned lane (removed — every project now lands on a real
  // sub-team, General included, per the NO SUB-TEAM removal; a task whose
  // project somehow still has no sub-team is simply not shown on the board
  // rather than reviving a lane for a state new projects can't reach).
  const boardLanes: { key: string; label: string; color: string | null; tasks: BoardTask[] }[] = []
  {
    const byLane: Record<string, BoardTask[]> = {}
    for (const t of boardTasks) {
      if (!t.sub_team_id) continue
      ;(byLane[t.sub_team_id] ??= []).push(t)
    }
    for (const st of subTeams) {
      // Ramp-resolved (GanttChart fix session, item 6) — reuses the same
      // subTeamIndexById map the GANTT section above already built, so a
      // sub-team's board-lane dot and its GANTT-row color always agree.
      if (byLane[st.id]?.length) boardLanes.push({ key: st.id, label: st.name, color: getSubTeamColor(st, subTeamIndexById[st.id]), tasks: byLane[st.id] })
    }
  }
  // Focus mode: a specific lane selected collapses (hides) every other lane,
  // rather than dimming them — the simplest reading of "focus."
  const visibleLanes = boardFocus === null ? boardLanes : boardLanes.filter(l => l.key === boardFocus)

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
      {/* Header — no paddingHorizontal on the View itself (see CLAUDE.md); the
          title carries the <768px hamburger clearance, the chip pads itself. */}
      <View style={{
        minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10, flexShrink: 0,
        flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
        borderBottomWidth: 1,
        borderBottomColor: cv('var(--border)', BORDER) as any,
      }}>
        <Text {...H1} style={{
          ...PAGE_TITLE,
          paddingLeft: titleInset(width),
        }}>
          Projects
        </Text>
        {/* B5 (2026-11-03): the page's create action lives in the header, in
            the same bordered caps style as Schedule's + NEW MEETING. Budget
            and Inventory stay in Team Tools at the foot of the page. */}
        {canManageSubTeams && !isFirstRun && view === 'subteams' && (
          <Pressable
            testID="projects-new-sub-team"
            onPress={() => setShowNewSubTeam(true)}
            style={({ pressed }) => ({
              minHeight: theme.layout.buttonHeight, justifyContent: 'center',
              paddingVertical: 4, paddingHorizontal: 12,
              borderWidth: 1, borderRadius: theme.radius.control,
              // C10: the page's primary action (strong border, faint fill, --fg).
              borderColor: cv('var(--border-str)', BORDER_STR) as any,
              backgroundColor: 'rgba(255,255,255,0.05)',
              opacity: pressed ? 0.75 : 1,
            })}
          >
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--fg)', FG) as any }}>
              + NEW SUB-TEAM
            </Text>
          </Pressable>
        )}
      </View>

      {/* Upper nav — mirrors TeamTabNav's exact chip style/spacing (bordered
          mono chips, SUBNAV_SPACING, 8 gap), mounted the same way: a
          sibling between the header and PageContainer, not scrolled content
          inside it. Page top reads header -> upper nav -> view content. */}
      <SegmentedControl>
        <SegmentChip label="SUB-TEAMS" active={view === 'subteams'} onPress={() => setView('subteams')} />
        {projectsOn && <SegmentChip label="TASK BOARD" active={view === 'board'}    onPress={() => setView('board')} />}
        {projectsOn && <SegmentChip label="TIMELINE"  active={view === 'timeline'} onPress={() => setView('timeline')} />}
      </SegmentedControl>

      <PageContainer>
        {!!error && (
          <Panel raised>
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', '#CC3333') as any }}>{error}</Text>
          </Panel>
        )}

        {/* ── Timeline — the Gantt chart, demoted from the unconditional page
            top (targeted rebuild, item 2b) to its own view. Own monthOffset
            state (GanttChart's own useState) — this mount is independent of
            schedule.tsx's GanttChart mount, since React state lives per
            component instance, not shared globally. Bars link to
            /project/[id]?from=projects (the `from` prop), so the back
            button there returns here. ── */}
        {view === 'timeline' && (
          busy ? (
            <Panel noPadBody><SkeletonRows count={4} meta={false} /></Panel>
          ) : (
            <>
              <GanttChart
                rows={ganttRows}
                skippedNoDates={ganttUndated.length}
                chartWidth={Math.max(280, width - (width >= 768 ? 260 : 40))}
                from="projects"
                tasksByDate={tasksByDate}
              />
              {/* Undated — projects the chart itself can't place (missing
                  a start or end date), listed below it instead of only
                  being noted as a count. */}
              {ganttUndated.length > 0 && (
                <View style={{ marginTop: 16 }}>
                  <ProjectsSectionLabel>Undated</ProjectsSectionLabel>
                  <Panel raised noPadBody>
                    {[...ganttUndated].sort((a, b) => a.title.localeCompare(b.title)).map((p, i, arr) => (
                      <CompactProjectRow
                        key={p.id}
                        project={p}
                        taskDone={taskCounts[p.id]?.done ?? 0}
                        taskTotal={taskCounts[p.id]?.total ?? 0}
                        duePreview={taskPreviews[p.id] ?? []}
                        last={i === arr.length - 1}
                        canWrite={canWrite}
                        onOpenMenu={() => setMenuProject(p)}
                      />
                    ))}
                  </Panel>
                </View>
              )}
            </>
          )
        )}

        {/* ── Board — swimlanes by sub-team (site walkthrough item 6) ── */}
        {view === 'board' && (
          <View style={{ gap: 20 }}>
            {!boardFetched && !boardRestored ? (
              <Panel raised noPadBody><SkeletonRows count={4} right /></Panel>
            ) : boardLanes.length === 0 ? (
              <Panel raised><EmptyNote label="NO TASKS YET" text="Tasks added inside a project show up here, by sub-team." /></Panel>
            ) : (
              <>
                {/* Focus filter — "All Sub-teams" default, or one lane. Polish
                    v2: filters sit at the right end of the header of the list
                    they filter (the view tabs above are navigation). Up to three
                    sub-teams it is the compact segmented track; past that the
                    names no longer fit one row, so it stays a dropdown. */}
                <ProjectsSectionLabel
                  style={{ marginBottom: -12 }}
                  right={boardLanes.length <= 3 ? (
                    <SegmentedTrack
                      size="sm"
                      accessibilityLabel="Sub-team"
                      segments={[{ key: '__all__', label: 'ALL' }, ...boardLanes.map(l => ({ key: l.key, label: l.label.toUpperCase() }))]}
                      active={boardFocus ?? '__all__'}
                      onChange={(k) => setBoardFocus(k === '__all__' ? null : k)}
                    />
                  ) : (
                    <BoardFocusFilter value={boardFocus} lanes={boardLanes} onSelect={setBoardFocus} />
                  )}
                >
                  Tasks by Sub-team
                </ProjectsSectionLabel>

                {visibleLanes.map(lane => {
                  return (
                    <View key={lane.key}>
                      <View style={{
                        flexDirection: 'row', alignItems: 'center', gap: 8,
                        paddingBottom: 10, marginBottom: 10,
                        borderBottomWidth: 1, borderBottomColor: cv('var(--border-str)', BORDER_STR) as any,
                      }}>
                        <ColorDot color={lane.color} />
                        <Text style={{
                          fontFamily: SANS, fontSize: 14, fontWeight: '600',
                          color: cv('var(--fg)', FG) as any,
                        }}>
                          {lane.label}
                        </Text>
                        <Text style={{
                          fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5,
                          color: cv('var(--muted)', MUTED) as any,
                        }}>
                          {String(lane.tasks.length)}
                        </Text>
                      </View>

                      {/* Three equal-width columns (flex:1 each) — NOT
                          STARTED · IN PROGRESS · COMPLETE. Complete tasks
                          render here directly now; there is no collapse. */}
                      <View style={{ flexDirection: width >= 860 ? 'row' : 'column', gap: 12 }}>
                        {BOARD_COLUMNS.map(col => {
                          // Sorted by due date ascending, soonest first —
                          // undated tasks sort to the bottom, ties broken
                          // by title (matches the sub-team project sort).
                          const items = lane.tasks
                            .filter(t => t.status === col.status)
                            .sort((a, b) => {
                              if (a.due_date && b.due_date) {
                                return a.due_date === b.due_date ? a.title.localeCompare(b.title) : (a.due_date < b.due_date ? -1 : 1)
                              }
                              if (a.due_date && !b.due_date) return -1
                              if (!a.due_date && b.due_date) return 1
                              return a.title.localeCompare(b.title)
                            })
                          return (
                            // flex:1 only when the columns sit side by side. Stacked
                            // (below 860), flex:1 gave each column a zero basis in a
                            // column flexbox with no set height, so its cards drew
                            // over the column below (owner, 2026-11-17).
                            <View key={col.status} style={width >= 860 ? { flex: 1, minWidth: 0 } : { minWidth: 0 }}>
                              {/* Neutral grey on all three columns (GanttChart
                                  fix session, item 3) — no per-status color.
                                  --panel, same darker shade as the sub-team
                                  card headers. */}
                              <View style={{
                                backgroundColor: cv('var(--panel)', PANEL) as any,
                                paddingVertical: 8, paddingHorizontal: 12,
                                borderTopLeftRadius: theme.radius.control, borderTopRightRadius: theme.radius.control,
                              }}>
                                <Text style={{
                                  fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5,
                                  color: cv('var(--muted)', MUTED) as any,
                                }}>
                                  {`${col.label} · ${items.length}`}
                                </Text>
                              </View>
                              <View style={{ gap: 8, minHeight: width >= 860 ? BOARD_COLUMN_MIN_H : undefined, marginTop: 8 }}>
                                {items.length === 0
                                  ? <BoardColumnEmpty />
                                  : items.map(t => <BoardCard key={t.id} task={t} />)}
                              </View>
                            </View>
                          )
                        })}
                      </View>
                    </View>
                  )
                })}
              </>
            )}
          </View>
        )}

        {/* ── Sub-teams ── */}
        {view === 'subteams' && (
        <View style={{ gap: 12 }}>
          {/* No "Sub-teams" section label here — the segmented control above
              already reads SUB-TEAMS for this view; a second label would be
              redundant (item 6a). */}

          {busy ? (
            <Panel raised noPadBody><SkeletonRows count={3} right /></Panel>
          ) : (
            <>
              <Gridded on={width >= 768}>
              {subTeams.map((st, i) => (
                <SubTeamCard
                  key={st.id}
                  subTeam={st}
                  subTeamIndex={i}
                  projects={projectsBySubTeam[st.id] ?? []}
                  taskCounts={taskCounts}
                  taskPreviews={taskPreviews}
                  canWrite={canWrite && projectsOn}
                  canManageSubTeam={canManageSubTeams}
                  onOpenMenu={() => setMenuSubTeam(st)}
                  onAddProject={() => { setNewProjectSubTeam(st.id); setShowNewProject(true) }}
                  onOpenProjectMenu={setMenuProject}
                />
              ))}
              </Gridded>

              {subTeams.length === 0 && (
                isFirstRun && canManageSubTeams
                  ? <FirstRunPanel onCreate={() => setShowNewSubTeam(true)} />
                  : <Panel raised><EmptyNote label="NO SUB-TEAMS YET" text="Sub-teams hold projects and members. Make the first with + NEW SUB-TEAM." /></Panel>
              )}

              {/* + NEW SUB-TEAM lives in the page header (B5); first run has its own CTA. */}
            </>
          )}
        </View>
        )}

        {/* ── Team Tools ── */}
        {/* Visible to EVERY team member: Inventory, Files & Links, and Build
            Logs are all team-wide reads (RLS reads are is_team_member — build
            log write is lead/mentor-only, gated inside that screen itself,
            same as Inventory's write gate is), and this block is their only
            entry point in the app. Only the Budget button carries a gate
            (mentor_admin or a designated treasurer, migration 096), below.
            SUB-TEAMS view only — it has no business showing up under TASK
            BOARD or TIMELINE. */}
        {view === 'subteams' && ((canSeeBudget && modules.isOn('budget')) || modules.anyOn(['inventory', 'files', 'build_log'])) && (
          <View>
            <ProjectsSectionLabel>Team Tools</ProjectsSectionLabel>
            <Gridded on={width >= 768} rowStyle={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16, marginBottom: FEATURE_ROW_GAP }}>
              {canSeeBudget && modules.isOn('budget') && (
                <FeatureButton
                  compact={width < COMPACT_BP}
                  basis={basis}
                  label="Budget"
                  sublabel="Funding, expenses and categories"
                  onPress={() => router.push('/(app)/budget' as any)}
                />
              )}
              {modules.isOn('inventory') && (
                <FeatureButton
                  compact={width < COMPACT_BP}
                  basis={basis}
                  label="Inventory"
                  sublabel="Parts and stock on hand"
                  onPress={() => router.push('/(app)/inventory' as any)}
                />
              )}
              {modules.isOn('files') && (
                <FeatureButton
                  compact={width < COMPACT_BP}
                  basis={basis}
                  label="Files & Links"
                  sublabel="Team files and links"
                  onPress={() => router.push('/(app)/files' as any)}
                />
              )}
              {modules.isOn('build_log') && (
                <FeatureButton
                  compact={width < COMPACT_BP}
                  basis={basis}
                  label="Build Logs"
                  sublabel="What the team's been working on"
                  onPress={() => router.push('/build-log' as any)}
                />
              )}
            </Gridded>
          </View>
        )}
      </PageContainer>

      {showNewProject && !!currentTeamNumber && (
        <ProjectModal
          teamNumber={currentTeamNumber}
          subTeams={subTeams}
          defaultSubTeamId={newProjectSubTeam}
          onClose={() => { setShowNewProject(false); setNewProjectSubTeam(null) }}
          onSaved={load}
        />
      )}

      {!!editProject && !!currentTeamNumber && (
        <ProjectModal
          teamNumber={currentTeamNumber}
          subTeams={subTeams}
          project={editProject}
          onClose={() => setEditProject(null)}
          onSaved={load}
          // Closes the edit modal and hands off to the existing delete-confirm
          // modal below (the same one the project's own ⋯ menu opens) rather
          // than a second, duplicate confirmation flow.
          onDelete={() => { const target = editProject; setEditProject(null); setDeleteProject(target) }}
        />
      )}

      {!!menuProject && (
        <ProjectMenuModal
          project={menuProject}
          onClose={() => setMenuProject(null)}
          onEdit={() => setEditProject(menuProject)}
          onDelete={() => setDeleteProject(menuProject)}
        />
      )}

      {!!deleteProject && (
        <DeleteProjectModal
          project={deleteProject}
          onClose={() => setDeleteProject(null)}
          onDeleted={load}
        />
      )}

      {showNewSubTeam && !!currentTeamNumber && (
        <NewSubTeamModal
          teamNumber={currentTeamNumber}
          onClose={() => setShowNewSubTeam(false)}
          onCreated={load}
        />
      )}

      {!!menuSubTeam && (
        <SubTeamMenuModal
          subTeam={menuSubTeam}
          onClose={() => setMenuSubTeam(null)}
          onRename={() => setRenameSubTeam(menuSubTeam)}
          onDelete={() => setDeleteSubTeam(menuSubTeam)}
        />
      )}

      {!!renameSubTeam && (
        <RenameSubTeamModal
          subTeam={renameSubTeam}
          onClose={() => setRenameSubTeam(null)}
          onSaved={load}
        />
      )}

      {!!deleteSubTeam && (
        <DeleteSubTeamModal
          subTeam={deleteSubTeam}
          onClose={() => setDeleteSubTeam(null)}
          onDeleted={load}
        />
      )}
    </View>
  )
}
