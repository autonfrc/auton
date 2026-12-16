import { BUTTON_EDGE, BUTTON_FILL, BUTTON_FILL_ACTIVE } from '../../../lib/buttonStyles'
import { ModalSheet, ModalTitle, ModalBody, ModalFooter, ModalError } from '../../../components/ui/ModalSheet'
import { RoleBadge } from '../../../components/ui/RoleBadge'
import { MONO_LABEL, SANS, SANS_MED, BUTTON_TEXT } from '../../../lib/fonts'
import { EmptyRow } from '../../../components/ui/EmptyState'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { usePageLoading, usePageState } from '../../../lib/pageState'
import { Linking, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import { useSsrSafeWindowDimensions } from '../../../lib/useHydrated'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { supabase } from '../../../lib/supabase'
import { useTeam } from '../../../lib/useTeam'
import { useSubTeamColors } from '../../../lib/subTeamColors'
import { accessOf, roleLabel } from '../../../lib/access'
import { MemberPickerModal } from '../../../components/ui/MemberPicker'
import { guardContent } from '../../../lib/contentGuard'
import { theme } from '../../../lib/theme'
import { Avatar, CardGrid, FileRow, FileUpload, PageContainer, Panel, ProjectProgressBar, StatusChip, SectionLabel } from '../../../components/ui'
import { EmptyNote, SkeletonRows } from '../../../components/ui'
import { fetchContextFiles, type TeamFile } from '../../../lib/teamFiles'
import { dueDateLabel } from '../../../lib/dueDateLabel'
import {
  ActionChip, ColorDot, DeleteSubTeamModal, Dropdown, FieldLabel, INPUT_BASE, ModalBtn,
  ProjectModal,
  RenameSubTeamModal, SubTeamMenuModal,
  type Project, type SubTeam,
} from '../projects'
// Types only — project/[id].tsx's own components (TaskStatusChip, etc.) are
// local to that file, per this app's "duplicate small presentational bits,
// share only the type/data shape" convention (see CLAUDE.md's 3-dot-menu
// rule for the same principle applied elsewhere).
// A type-only import pulls in no runtime code from that screen.
import type { ProjectTask, TaskStatus } from '../project/[id]'
import { PAGE_TITLE, titleInset } from '../../../lib/pageHeader'
import { PageTitle } from '../../../components/ui/PageTitle'
import { SegmentedControl } from '../../../components/ui/SegmentedControl'
import { FadeScrollRow, PageTabChip, SUBNAV_SPACING } from '../../../components/ui/TeamTabNav'
import { cv } from '../../../lib/cv'

const IS_WEB = Platform.OS === 'web'

const BG          = '#1A1D23'
const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const MUTED_50    = MUTED + '80'
const BORDER      = '#2C3540'
const BORDER_STR  = '#3B4652'
const LIVE        = '#58A6FF'
const OK          = '#3DBE85'
const SURFACE_ALT = '#262E37'
const TEXT_LOW    = '#636C78'

type TeamRole = 'team_admin' | 'mentor' | 'student' | 'pending_mentor'
type Member = { user_id: string; display_name: string; role: TeamRole }

type HubTab = 'projects' | 'tasks' | 'members' | 'files'
const HUB_TABS: { key: HubTab; label: string }[] = [
  { key: 'projects', label: 'PROJECTS' },
  { key: 'tasks',    label: 'TASKS' },
  { key: 'files',    label: 'FILES & LINKS' },
  { key: 'members',  label: 'MEMBERS' },
]

// Explicit destination, never router.back() — section navigation must always
// resolve somewhere, including on a hard refresh with no history stack. The
// `as any` is only because .expo/types/router.d.ts is stale (generated
// 2026-08-15, before /projects existed), not because the path is wrong.
// Grey action tier (Projects recolor plan) — border-str border + subtle
// fill at rest, matching projects.tsx's GREY_ACTION_ROLE, instead of a
// border-only chip that only strengthened on hover.

// Matches roster.tsx's local RoleBadge exactly (same border, size and labels)
// so the two screens agree; roster's is not exported, and the 3-dot-menu rule's
// "per-surface, share only the visual style" principle applies here too.


// ── Sub-team links (Phase 3, item 5 — migration 100) ──────────────────────────
type SubTeamLink = { id: string; sub_team_id: string; url: string; label: string | null; created_at: string }

function domainOf(url: string): string {
  try {
    return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

function openUrl(url: string) {
  Linking.openURL(/^https?:\/\//i.test(url) ? url : `https://${url}`)
}

// Same visual language as files.tsx's own LinkRow (icon, label/domain,
// domain + date, ✕ delete) — duplicated locally per this app's
// per-surface-duplication convention rather than shared, since that
// component is scoped to files.tsx's own Section type.
function SubTeamLinkRow({ link, canWrite, last, onRemove }: {
  link: SubTeamLink
  canWrite: boolean
  last: boolean
  onRemove: () => void
}) {
  const [hovered, setHovered] = useState(false)
  return (
    <Pressable
      onPress={() => openUrl(link.url)}
      style={({ pressed }) => ({
        flexDirection: 'row', alignItems: 'center', gap: 10,
        paddingHorizontal: 16, paddingVertical: 12,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: cv('var(--border)', BORDER) as any,
        backgroundColor: (hovered || pressed ? cv('var(--panel-raised)', SURFACE_ALT) : 'transparent') as any,
      })}
      {...(IS_WEB ? { onMouseEnter: () => setHovered(true), onMouseLeave: () => setHovered(false) } : null)}
    >
      <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, width: 34, color: cv('var(--muted)', MUTED) as any }}>LINK</Text>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ fontFamily: SANS, fontSize: 14, fontWeight: '500', color: cv('var(--fg)', FG) as any }} numberOfLines={1}>
          {link.label || domainOf(link.url)}
        </Text>
        <Text style={{
          fontFamily: SANS_MED, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
          color: cv('var(--muted)', MUTED) as any, marginTop: 2,
        }} numberOfLines={1}>
          {`${domainOf(link.url)} · ${new Date(link.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`}
        </Text>
      </View>
      {canWrite && (
        <Pressable
          // No confirmation: a link is two fields to re-add, unlike a file,
          // whose bytes are gone for good — matches files.tsx's own rule.
          onPress={(e) => { e.stopPropagation(); onRemove() }}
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
      )}
    </Pressable>
  )
}

function AddSubTeamLinkModal({ onClose, onSave }: {
  onClose: () => void
  onSave: (url: string, label: string) => Promise<string | null>
}) {
  const [url, setUrl] = useState('')
  const [label, setLabel] = useState('')
  const [focused, setFocused] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const trimmed = url.trim()

  async function go() {
    if (!trimmed) return
    setSaving(true)
    const err = await onSave(trimmed, label.trim())
    setSaving(false)
    if (err) { setError(err); return }
    onClose()
  }

  return (
    <ModalSheet visible={true} onClose={onClose}
      footer={<><ModalBtn label="CANCEL" variant="secondary" onPress={onClose} />
            <ModalBtn label="ADD" onPress={go} disabled={!trimmed || saving} loading={saving} /></>}
      title="Add Link"
    >
          <FieldLabel>URL</FieldLabel>
          <TextInput
            style={[INPUT_BASE, { height: 44, borderColor: focused === 'u' ? cv('var(--fg)', theme.colors.textHi) as any : cv('var(--border-str)', theme.colors.borderHighlight) as any }]}
            value={url}
            onChangeText={t => { setUrl(t); setError('') }}
            onFocus={() => setFocused('u')}
            onBlur={() => setFocused(null)}
            placeholder="drive.google.com/…"
            placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            autoFocus
          />
          <FieldLabel>Label (optional)</FieldLabel>
          <TextInput
            style={[INPUT_BASE, { height: 44, borderColor: focused === 'l' ? cv('var(--fg)', theme.colors.textHi) as any : cv('var(--border-str)', theme.colors.borderHighlight) as any }]}
            value={label}
            onChangeText={setLabel}
            onFocus={() => setFocused('l')}
            onBlur={() => setFocused(null)}
            placeholder="Team Drive, CAD…"
            placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
            maxLength={60}
            returnKeyType="done"
            onSubmitEditing={go}
          />
          {!!error && (
            <ModalError>{error}</ModalError>
          )}
</ModalSheet>
  )
}

// ── Tab row ────────────────────────────────────────────────────────────────────
// Mirrors components/ui/TeamTabNav.tsx's Chip exactly (Projects nav
// styling pass) — active = --border-str border + --fg text on a
// TRANSPARENT background, never a fill; inactive = --border border +
// --muted text, hovering brightens to --fg text + --panel-raised fill.
// Supersedes the recolor-plan session's white-filled active state.
function HubTabs({ tab, onChange }: { tab: HubTab; onChange: (t: HubTab) => void }) {
  const chips = HUB_TABS.map(t => (
    <PageTabChip key={t.key} label={t.label} shortLabel={t.key === 'files' ? 'FILES' : undefined} active={t.key === tab} onPress={() => onChange(t.key)} />
  ))
  // Page tabs: one row that scrolls sideways with an edge fade on a phone,
  // like the Team tabs (polish v2), instead of wrapping onto a second line.
  if (IS_WEB) return <FadeScrollRow>{chips}</FadeScrollRow>
  return (
    <View style={{
      flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 6,
      ...SUBNAV_SPACING,
    }}>
      {chips}
    </View>
  )
}


// ── PROJECTS tab ──────────────────────────────────────────────────────────────

function HubProjectRow({ project, taskDone, taskTotal, last }: {
  project: Project; taskDone: number; taskTotal: number; last: boolean
}) {
  const [hovered, setHovered] = useState(false)
  const due = project.end_date ? dueDateLabel(project.end_date, project.status === 'complete') : null
  // Local ProjectProgressBar(done, total) removed (Phase 1 design token
  // pass, item 5) — replaced by the shared components/ui component, which
  // takes percent + variant directly rather than done/total.
  const pct = taskTotal === 0 ? 0 : Math.round((taskDone / taskTotal) * 100)
  return (
    <Pressable
      onPress={() => router.push(`/(app)/project/${project.id}?from=sub-team` as any)}
      style={({ pressed }) => ({
        paddingHorizontal: 16, paddingVertical: 12,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: cv('var(--border)', BORDER) as any,
        backgroundColor: (hovered || pressed
          ? cv('var(--panel-raised)', SURFACE_ALT)
          : 'transparent') as any,
      })}
      {...(IS_WEB ? { onMouseEnter: () => setHovered(true), onMouseLeave: () => setHovered(false) } : null)}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text
          style={{ fontFamily: SANS, fontSize: 15, fontWeight: '600', color: cv('var(--fg)', FG) as any, flex: 1, minWidth: 0 }}
          numberOfLines={1}
        >
          {project.title}
        </Text>
        {/* Grey secondary label — "Overdue by N days" / "Due in N days" /
            formatted date / "Undated" (overdue date display pass). Replaces
            the separate "Due …" line this row used to render below the
            progress bar — same due date, shown once, not twice. */}
        <Text style={{
          fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5,
          color: (due ? cv(due.varName, due.hex) : cv('var(--muted)', MUTED)) as any, flexShrink: 0,
        }}>
          {due ? due.text : 'Undated'}
        </Text>
        <StatusChip status={project.status} />
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 7 }}>
        <View style={{ flex: 1 }}>
          <ProjectProgressBar percent={pct} variant="project" status={project.status} />
        </View>
        <Text style={{
          fontFamily: SANS_MED, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
          color: cv('var(--muted)', MUTED) as any, flexShrink: 0,
        }}>
          {taskTotal === 0 ? 'No tasks' : `${pct}%`}
        </Text>
      </View>
    </Pressable>
  )
}

// ── TASKS tab ─────────────────────────────────────────────────────────────────
// Local status chip — not imported from project/[id].tsx (those aren't
// exported; see the type-only import note above). Same visual treatment:
// status muted -> --live -> --fg+strikethrough (matches project/[id].tsx's
// TaskStatusChip and ideas/[cardId].tsx's TodoStatusChip).
const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  not_started: 'NOT STARTED', in_progress: 'IN PROGRESS', complete: 'COMPLETE',
}
const TASK_CYCLE: TaskStatus[] = ['not_started', 'in_progress', 'complete']
function HubTaskStatusChip({ status, onPress, disabled }: {
  status: TaskStatus; onPress: () => void; disabled: boolean
}) {
  const isDone = status === 'complete'
  // Same TASK_RAIL table the row's left rail uses (item 7) — border and
  // text both carry the status color now, so the chip cannot drift from
  // the rail again.
  const color = TASK_RAIL[status]
  const content = (
    <View style={{
      paddingVertical: 6, paddingHorizontal: 8, borderRadius: theme.radius.control, borderWidth: 1, flexShrink: 0,
      borderColor: cv(color.varName, color.hex) as any,
    }}>
      <Text style={{
        fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
        color: cv(color.varName, color.hex) as any,
        textDecorationLine: isDone ? 'line-through' : 'none',
        ...(isDone ? { textDecorationColor: cv(color.varName, color.hex) as any } : null),
      }}>
        {TASK_STATUS_LABEL[status]}
      </Text>
    </View>
  )
  if (disabled) return content
  return <Pressable onPress={(e: any) => { e.stopPropagation?.(); onPress() }}>{content}</Pressable>
}

// Status colors shared by the task row's left rail AND HubTaskStatusChip
// (item 7 — was --steel on the rail vs --live on the chip for in_progress, a
// drift; both now read from this one table so they cannot diverge again).
// Pulled out here rather than imported since project/[id].tsx's TASK_RAIL
// isn't exported, per this app's per-surface-duplication convention.
const TASK_RAIL: Record<TaskStatus, { varName: string; hex: string }> = {
  not_started: { varName: 'var(--muted-50)',   hex: MUTED_50 },
  in_progress: { varName: 'var(--live)',       hex: LIVE },
  complete:    { varName: 'var(--ok)',         hex: OK },
}

function HubTaskRow({ task, canCycle, onCycle, onPress, last }: {
  task: ProjectTask; canCycle: boolean; onCycle: () => void
  /** Navigates to the task's parent project — item 6, site walkthrough. */
  onPress: () => void
  last: boolean
}) {
  const [hovered, setHovered] = useState(false)
  const due = task.due_date ? dueDateLabel(task.due_date, task.status === 'complete') : null
  const rail = TASK_RAIL[task.status]
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row', alignItems: 'center', gap: 10,
        // 13 + the 3px rail keeps the text on the same 16px inset every
        // other row in this panel uses — matches project/[id].tsx's TaskRow.
        paddingLeft: 13, paddingRight: 16, paddingVertical: 12,
        borderLeftWidth: 3,
        borderLeftColor: cv(rail.varName, rail.hex) as any,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: cv('var(--border)', BORDER) as any,
        backgroundColor: ((hovered || pressed) ? cv('var(--panel-raised)', SURFACE_ALT) : 'transparent') as any,
      })}
      {...(IS_WEB ? { onMouseEnter: () => setHovered(true), onMouseLeave: () => setHovered(false) } : null)}
    >
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          style={{
            fontFamily: SANS, fontSize: 14, fontWeight: '500', color: cv('var(--fg)', FG) as any,
            textDecorationLine: task.status === 'complete' ? 'line-through' : 'none',
          }}
          numberOfLines={1}
        >
          {task.title}
        </Text>
        {!!due && (
          <Text style={{
            fontFamily: SANS_MED, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
            color: cv(due.varName, due.hex) as any, marginTop: 4,
          }}>
            {due.text}
          </Text>
        )}
      </View>
      <HubTaskStatusChip status={task.status} onPress={onCycle} disabled={!canCycle} />
    </Pressable>
  )
}

type TaskFilter = 'all' | TaskStatus
const TASK_FILTERS: { key: TaskFilter; label: string }[] = [
  { key: 'all',          label: 'ALL' },
  { key: 'not_started',  label: 'NOT STARTED' },
  { key: 'in_progress',  label: 'IN PROGRESS' },
  { key: 'complete',     label: 'COMPLETE' },
]

// White = selection only (Projects recolor plan) — same treatment as
// HubTabs/SegmentChip: active filter is a solid white fill with dark text,
// inactive filters are the grey action tier.
// Mirrors schedule.tsx's FilterChip exactly (Projects nav styling pass) —
// active = --border-str border + --fg text; inactive = --border border +
// --muted text; background always transparent, no hover state (matches
// FilterChip, which has none). Supersedes the recolor-plan session's
// white-filled active state. The row this renders in is now wrapped in
// the same panel FilterChip's own ALL/MEETINGS/EVENTS row uses.
function TaskFilterChip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center',
        paddingVertical: 4, paddingHorizontal: 10,
        borderWidth: 1, borderRadius: theme.radius.control,
        borderColor: (active ? cv('var(--border-str)', BORDER_STR) : BUTTON_EDGE) as any,
        backgroundColor: ((active) ? BUTTON_FILL_ACTIVE : BUTTON_FILL) as any,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Text style={{
        ...BUTTON_TEXT,
        color: (active ? cv('var(--fg)', FG) : cv('var(--muted)', MUTED)) as any,
      }}>
        {label}
      </Text>
    </Pressable>
  )
}

// ── Screen ────────────────────────────────────────────────────────────────────
function Grid({ on, children }: { on: boolean; children: React.ReactNode }) {
  return on ? <CardGrid>{children}</CardGrid> : <>{children}</>
}
// Members: one panel holding every row on a phone; a grid of one-row cards from 768px.
function MemberFrame({ on, children }: { on: boolean; children: React.ReactNode }) {
  return on ? <CardGrid>{children}</CardGrid> : <Panel noPadBody>{children}</Panel>
}
function MemberCell({ on, children }: { on: boolean; children: React.ReactNode }) {
  return on ? <Panel noPadBody>{children}</Panel> : <>{children}</>
}

export default function SubTeamDetail() {
  const { width } = useSsrSafeWindowDimensions()
  // Collections rule (owner, 2026-11-12): card grids from 768px; phone lists below.
  const gridded = IS_WEB && width >= 768
  const { id, tab: tabParam } = useLocalSearchParams<{ id: string; tab?: string }>()
  const { currentTeamNumber, currentMembership } = useTeam()
  const subTeamColors = useSubTeamColors(currentTeamNumber)
  const canWrite =
    accessOf(currentMembership).manageRoster

  // Remembered in memory per user, team and sub-team (lib/pageState.ts).
  const sk = `subteam:${id}:`
  const [subTeam, setSubTeam] = usePageState<SubTeam | null>(sk + 'subTeam', null)
  const [loading, setLoading] = usePageLoading(sk + 'load')
  const [notFound, setNotFound] = useState(false)
  const [error, setError] = useState('')
  const [showMenu, setShowMenu] = useState(false)
  const [showRename, setShowRename] = useState(false)
  const [showDelete, setShowDelete] = useState(false)

  // Tab — reads an initial value from ?tab= (item 7's member-count link) once
  // the query param resolves. useLocalSearchParams() resolves a render or two
  // after mount on web (CLAUDE.md), so this reacts via effect + a
  // once-applied guard rather than a useState lazy-initializer snapshot,
  // matching the announcement highlightId pattern.
  const [tab, setTabState] = usePageState<HubTab>(sk + 'tab', 'projects')
  const tabParamAppliedRef = useRef(false)
  useEffect(() => {
    if (tabParamAppliedRef.current) return
    if (tabParam && HUB_TABS.some(t => t.key === tabParam)) {
      setTabState(tabParam as HubTab)
      tabParamAppliedRef.current = true
    }
  }, [tabParam])

  // ── Members ──────────────────────────────────────────────────────────────
  const [members, setMembers] = usePageState<Member[]>(sk + 'members', [])
  const [allTeam, setAllTeam] = usePageState<Member[]>(sk + 'allTeam', [])
  const [showAddMember, setShowAddMember] = useState(false)

  const load = useCallback(async () => {
    if (!id || !currentTeamNumber) return
    setLoading(true)
    setError('')

    // The team_members role filter used to depend on st.is_general, forcing
    // the sub_teams lookup to resolve first before the roster queries could
    // even start — a sequential round-trip on every load. The wider role set
    // is fetched here instead and mentor_admin is filtered out client-side
    // below, so all three queries run in one Promise.all.
    const [stRes, memberRes, teamRes] = await Promise.all([
      supabase
        .from('sub_teams')
        .select('id, team_number, name, color, created_at, is_general')
        .eq('id', id)
        .eq('team_number', currentTeamNumber)
        .maybeSingle(),
      supabase.from('sub_team_members').select('user_id').eq('sub_team_id', id),
      // STUDENTS ONLY, except for General — see the client-side filter below.
      // `pending_mentor` is excluded here regardless, matching parents.tsx's
      // roster query.
      supabase.from('team_members')
        .select('user_id, role, profiles!user_id(display_name)')
        .eq('team_number', currentTeamNumber)
        .in('role', ['team_admin', 'mentor', 'student']),
    ])

    const st = stRes.data
    if (stRes.error || !st) { setNotFound(true); setLoading(false); return }
    setSubTeam(st as SubTeam)
    setNotFound(false)

    const firstErr = memberRes.error || teamRes.error
    if (firstErr) setError(firstErr.message)

    // Mentors are not assigned to regular sub-teams — they have access to
    // everything and belong to none of them — so mentor_admin rows are
    // dropped here unless this is General (migration 108): its whole point
    // is representing literally everyone, so its membership includes
    // mentor_admin too.
    // Supabase infers a join relation as an array in TS even for a single row —
    // cast at the call site rather than reshaping the query (CLAUDE.md).
    const team: Member[] = ((teamRes.data ?? []) as any[])
      .filter(r => (st as SubTeam).is_general || (r.role !== 'team_admin' && r.role !== 'mentor'))
      .map(r => ({
        user_id: r.user_id,
        role: r.role as TeamRole,
        display_name: (r.profiles as unknown as { display_name: string } | null)?.display_name ?? 'Unknown',
      }))
    const inSub = new Set(((memberRes.data ?? []) as { user_id: string }[]).map(m => m.user_id))

    // A mentor already sitting in sub_team_members from before this rule simply
    // stops being listed — the row is not deleted here. Nothing reads it, and
    // silently deleting team data on a render pass would be the wrong call.
    setAllTeam(team)
    setMembers(team.filter(t => inSub.has(t.user_id)))
    setLoading(false)
  }, [id, currentTeamNumber])

  useFocusEffect(useCallback(() => { load() }, [load]))

  const [userId, setUserId] = useState<string | null>(null)
  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setUserId(data.user?.id ?? null))
  }, [])

  // Self-only "set as primary" — profiles_self_update (001) is the only
  // UPDATE policy on profiles (id = auth.uid(), no lead/mentor exception), so
  // this can only ever act on the viewer's own row. No team-role gate: a
  // plain member setting their own default sub-team is exactly the point.
  const [myPrimarySubTeamId, setMyPrimarySubTeamId] = useState<string | null>(null)
  const [settingPrimary, setSettingPrimary] = useState(false)
  useEffect(() => {
    if (!userId) return
    let cancelled = false
    supabase.from('profiles').select('primary_sub_team_id').eq('id', userId).maybeSingle()
      .then(({ data }) => {
        if (cancelled) return
        setMyPrimarySubTeamId((data as { primary_sub_team_id: string | null } | null)?.primary_sub_team_id ?? null)
      })
    return () => { cancelled = true }
  }, [userId])

  async function setAsPrimary() {
    if (!userId || !subTeam || settingPrimary) return
    setSettingPrimary(true)
    const prev = myPrimarySubTeamId
    setMyPrimarySubTeamId(subTeam.id) // optimistic
    const { error: updErr } = await supabase
      .from('profiles')
      .update({ primary_sub_team_id: subTeam.id })
      .eq('id', userId)
    setSettingPrimary(false)
    if (updErr) { setError(updErr.message); setMyPrimarySubTeamId(prev) }
  }

  async function removeMember(userId: string) {
    if (!id) return
    // Optimistic — removal is low-stakes and reversible by re-adding, which is
    // why the spec asks for no confirmation step.
    setMembers(prev => prev.filter(m => m.user_id !== userId))
    const { error: delErr } = await supabase
      .from('sub_team_members')
      .delete()
      .eq('sub_team_id', id)
      .eq('user_id', userId)
      .select('user_id')
    if (delErr) { setError(delErr.message); load() }
  }

  // The role filter now lives in the query above, so this only has to drop
  // people already in the sub-team.
  // One insert for everyone picked; 23505 (already in it) only if the list went stale.
  async function addMembers(ids: string[]): Promise<string | void> {
    if (!subTeam) return
    const inSub = new Set(members.map(m => m.user_id))
    const rows = ids.filter(u => !inSub.has(u)).map(u => ({ sub_team_id: subTeam.id, user_id: u, team_number: subTeam.team_number }))
    if (!rows.length) return
    const { error: insErr } = await supabase.from('sub_team_members').insert(rows)
    if (insErr) { load(); return insErr.code === '23505' ? 'Someone you picked is already in this sub-team. The list has been refreshed.' : insErr.message }
    load()
  }

  // ── Projects + Tasks (shared fetch — the Tasks tab groups by the same
  // top-level projects the Projects tab lists) ───────────────────────────────
  const [projects, setProjects] = usePageState<Project[]>(sk + 'projects', [])
  const [projectsLoading, setProjectsLoading] = usePageLoading(sk + 'projects')
  const [taskCounts, setTaskCounts] = usePageState<Record<string, { done: number; total: number }>>(sk + 'taskCounts', {})
  const [tasksByProject, setTasksByProject] = usePageState<Record<string, ProjectTask[]>>(sk + 'tasks', {})
  const [showNewProject, setShowNewProject] = useState(false)
  const [taskFilter, setTaskFilter] = usePageState<TaskFilter>(sk + 'taskFilter', 'all')

  const loadProjects = useCallback(async () => {
    if (!id || !currentTeamNumber) return
    setProjectsLoading(true)

    // project_tasks used to be a second, sequential round-trip keyed off the
    // project ids the query below returned. It's filtered here through a
    // join on projects.sub_team_id (projects!inner) instead, so both queries
    // run in the same Promise.all.
    const [projRes, taskRes] = await Promise.all([
      supabase
        .from('projects')
        .select('id, team_number, title, description, status, sub_team_id, start_date, end_date, position, created_at')
        .eq('sub_team_id', id)
        .eq('team_number', currentTeamNumber)
        .order('position', { ascending: true })
        .order('created_at', { ascending: false }),
      supabase
        .from('project_tasks')
        .select('id, project_id, title, description, assignee_id, due_date, status, position, created_at, projects!inner(sub_team_id)')
        .eq('projects.sub_team_id', id)
        .order('position', { ascending: true })
        .order('created_at', { ascending: true }),
    ])

    if (projRes.error) { setError(projRes.error.message); setProjectsLoading(false); return }
    if (taskRes.error) { setError(taskRes.error.message); setProjectsLoading(false); return }

    const projs = (projRes.data ?? []) as Project[]
    // Sort by due date ascending, soonest first — undated projects sort to
    // the bottom, ties (including both undated) broken by title (Projects
    // nav styling pass, item 4). Overrides the query's own position/
    // created_at order.
    projs.sort((a, b) => {
      if (a.end_date && b.end_date) {
        return a.end_date === b.end_date ? a.title.localeCompare(b.title) : (a.end_date < b.end_date ? -1 : 1)
      }
      if (a.end_date && !b.end_date) return -1
      if (!a.end_date && b.end_date) return 1
      return a.title.localeCompare(b.title)
    })
    setProjects(projs)

    const tallies: Record<string, { done: number; total: number }> = {}
    const grouped: Record<string, ProjectTask[]> = {}
    for (const t of (taskRes.data ?? []) as ProjectTask[]) {
      const bucket = tallies[t.project_id] ?? { done: 0, total: 0 }
      bucket.total += 1
      if (t.status === 'complete') bucket.done += 1
      tallies[t.project_id] = bucket
      ;(grouped[t.project_id] ??= []).push(t)
    }
    setTaskCounts(tallies)
    setTasksByProject(grouped)
    setProjectsLoading(false)
  }, [id, currentTeamNumber])

  useFocusEffect(useCallback(() => { loadProjects() }, [loadProjects]))

  // Any member of the team may cycle any task's status (migration 120); a
  // pending_mentor is not yet a member, so it stays read-only.
  function canCycleTask(_t: ProjectTask): boolean {
    return !!currentMembership && currentMembership.role !== 'pending_mentor'
  }

  async function cycleTask(t: ProjectTask) {
    const next = TASK_CYCLE[(TASK_CYCLE.indexOf(t.status) + 1) % TASK_CYCLE.length]
    setTasksByProject(prev => {
      const list = prev[t.project_id] ?? []
      return { ...prev, [t.project_id]: list.map(x => (x.id === t.id ? { ...x, status: next } : x)) }
    })
    const { error: updErr } = await supabase
      .from('project_tasks').update({ status: next }).eq('id', t.id)
    if (updErr) { setError(updErr.message); loadProjects() }
  }

  const taskGroups = projects
    .map(p => ({
      project: p,
      tasks: (tasksByProject[p.id] ?? []).filter(t => taskFilter === 'all' || t.status === taskFilter),
    }))
    .filter(g => g.tasks.length > 0)
  const totalTaskCount = Object.values(tasksByProject).reduce((n, list) => n + list.length, 0)

  // ── Files & Links ──────────────────────────────────────────────────────────
  const [files, setFiles] = usePageState<TeamFile[]>(sk + 'files', [])
  const [filesError, setFilesError] = useState('')
  const [links, setLinks] = usePageState<SubTeamLink[]>(sk + 'links', [])
  const [showAddLink, setShowAddLink] = useState(false)

  // context='sub_team' with the sub-team's uuid.
  const loadFiles = useCallback(async () => {
    if (!id || !currentTeamNumber) return
    try {
      setFiles(await fetchContextFiles(currentTeamNumber, 'sub_team', id))
      setFilesError('')
    } catch (e: any) {
      setFilesError(e?.message ?? 'Could not load files.')
    }
  }, [id, currentTeamNumber])

  // migration 100 — sub_team_links, scoped by sub_team_id.
  const loadLinks = useCallback(async () => {
    if (!id) return
    const { data, error } = await supabase
      .from('sub_team_links')
      .select('id, sub_team_id, url, label, created_at')
      .eq('sub_team_id', id)
      .order('created_at', { ascending: false })
    if (error) { setFilesError(error.message); return }
    setLinks((data ?? []) as SubTeamLink[])
  }, [id])

  useFocusEffect(useCallback(() => { loadFiles(); loadLinks() }, [loadFiles, loadLinks]))

  async function handleAddLink(url: string, label: string): Promise<string | null> {
    if (!id) return 'No sub-team.'
    if (!(await guardContent(label))) return 'Link not saved.'
    const { data: { user } } = await supabase.auth.getUser()
    const { error } = await supabase.from('sub_team_links').insert({
      sub_team_id: id,
      url,
      label: label || null,
      created_by: user?.id ?? null,
    })
    if (error) return error.message
    loadLinks()
    return null
  }

  async function handleDeleteLink(linkId: string) {
    const prev = links
    setLinks(list => list.filter(l => l.id !== linkId))
    const { error } = await supabase.from('sub_team_links').delete().eq('id', linkId)
    if (error) { setFilesError(error.message); setLinks(prev) }
  }

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
      {/* Header — no paddingHorizontal on the View itself (CLAUDE.md). */}
      <View style={{
        minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10, flexShrink: 0,
        flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
        borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
      }}>
        <View style={{ flex: 1, minWidth: 0, paddingLeft: titleInset(width) }}>
          {/* Back (polish v2): desktop breadcrumb "PROJECTS / <sub-team>",
              phone ‹ chevron. The colour dot is the one the sub-team's card
              carries on Projects, hidden until the record resolves rather than
              flashing the neutral default. */}
          <PageTitle
            title={notFound ? 'Sub-Team' : (subTeam?.name ?? '')}
            crumbs={[{ label: 'PROJECTS', onPress: () => router.push('/(app)/projects' as any) }]}
            trail={[{ label: 'PROJECTS', onPress: () => router.push('/(app)/projects' as any) }]}
            titleLeft={subTeam ? <ColorDot color={subTeamColors[subTeam.id] ?? subTeam.color} /> : null}
          />
        </View>
        {canWrite && !!subTeam && !subTeam.is_general && (
          // Grey action tier (Projects recolor plan) — the page-level
          // overflow menu gets the same border+fill treatment as any other
          // standard action, not a bare icon with no button affordance.
          // Hidden for General — nothing this menu offers (rename, recolor,
          // delete) is available on it; migration 103 blocks all three
          // server-side regardless.
          <Pressable
            onPress={() => setShowMenu(true)}
            hitSlop={8}
            style={{
              width: 36, height: 36, alignItems: 'center', justifyContent: 'center', flexShrink: 0,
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
      </View>

      {/* Tab row — title -> hairline (the header's own bottom border) -> tabs
          -> content, matching TeamTabNav's placement convention exactly:
          no enclosing container, no left offset, no second hairline below
          the tabs (the header above already has one). HubTabs carries its
          own vertical padding now instead of relying on a wrapper for it. */}
      {!notFound && <HubTabs tab={tab} onChange={setTabState} />}

      <PageContainer>
        {!!error && (
          <Panel>
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any }}>{error}</Text>
          </Panel>
        )}

        {notFound ? (
          <Panel><EmptyRow text="Sub-team not found." /></Panel>
        ) : (
          <>
            {/* ── PROJECTS ── */}
            {tab === 'projects' && (
              <View>
                {canWrite && (
                  <View style={{ flexDirection: 'row', alignItems: 'flex-start', marginBottom: 8 }}>
                    <ActionChip label="+ ADD PROJECT" onPress={() => setShowNewProject(true)} variant="ghost" />
                  </View>
                )}
                {gridded && !projectsLoading && projects.length > 0 ? (
                  // Collections rule (owner, 2026-11-12): one card per project.
                  <CardGrid>
                    {projects.map(p => (
                      <Panel key={p.id} noPadBody>
                        <HubProjectRow project={p} taskDone={taskCounts[p.id]?.done ?? 0} taskTotal={taskCounts[p.id]?.total ?? 0} last />
                      </Panel>
                    ))}
                  </CardGrid>
                ) : (
                <Panel noPadBody>
                  {projectsLoading ? (
                    <SkeletonRows count={3} right />
                  ) : projects.length === 0 ? (
                    <View style={{ padding: 20 }}>
                      <EmptyNote label="NO PROJECTS YET" text="Projects in this sub-team show up here." />
                    </View>
                  ) : (
                    projects.map((p, i) => (
                      <HubProjectRow
                        key={p.id}
                        project={p}
                        taskDone={taskCounts[p.id]?.done ?? 0}
                        taskTotal={taskCounts[p.id]?.total ?? 0}
                        last={i === projects.length - 1}
                      />
                    ))
                  )}
                </Panel>
                )}
              </View>
            )}

            {/* ── TASKS ── */}
            {tab === 'tasks' && (
              <View>
                {/* Polish v2: tabs navigate (HubTabs above, bordered chips),
                    filters filter: the status filter is the compact segmented
                    track at the right end of the list's own header, not a
                    second row of chips under the tabs. */}
                <SectionLabel
                  right={
                    <SegmentedControl
                      size="sm"
                      accessibilityLabel="Task status"
                      segments={TASK_FILTERS}
                      active={taskFilter}
                      onChange={(k) => setTaskFilter(k as TaskFilter)}
                    />
                  }
                >
                  Tasks
                </SectionLabel>
                {projectsLoading ? (
                  <Panel noPadBody><SkeletonRows count={3} right /></Panel>
                ) : totalTaskCount === 0 ? (
                  <Panel>
                    <EmptyNote label="NO TASKS YET" text="Tasks added to this sub-team's projects show up here." />
                  </Panel>
                ) : taskGroups.length === 0 ? (
                  <Panel>
                    <EmptyRow text="No tasks match this filter" />
                  </Panel>
                ) : (
                  <Grid on={gridded}>
                  {taskGroups.map(g => (
                    <View key={g.project.id} style={{ marginBottom: gridded ? 0 : 16 }}>
                      <Pressable onPress={() => router.push(`/(app)/project/${g.project.id}?from=sub-team` as any)}>
                        <Text style={{
                          fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
                          color: cv('var(--fg)', FG) as any, marginBottom: 8,
                        }} numberOfLines={1}>
                          {g.project.title.toUpperCase()}
                        </Text>
                      </Pressable>
                      <Panel noPadBody>
                        {g.tasks.map((t, i) => (
                          <HubTaskRow
                            key={t.id}
                            task={t}
                            canCycle={canCycleTask(t)}
                            onCycle={() => cycleTask(t)}
                            onPress={() => router.push(`/(app)/project/${g.project.id}?from=sub-team` as any)}
                            last={i === g.tasks.length - 1}
                          />
                        ))}
                      </Panel>
                    </View>
                  ))}
                  </Grid>
                )}
              </View>
            )}

            {/* ── MEMBERS ── */}
            {tab === 'members' && (
              <View>
                {canWrite && !subTeam?.is_general && (
                  <View style={{ flexDirection: 'row', alignItems: 'flex-start', marginBottom: 8 }}>
                    <ActionChip label="+ ADD MEMBERS" onPress={() => setShowAddMember(true)} variant="ghost" />
                  </View>
                )}
                {/* General's membership is auto-synced to the roster
                    (migration 108) — no add/remove action exists for it. */}
                {!!subTeam?.is_general && (
                  <Text style={{
                    fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any, marginBottom: 8,
                  }}>
                    Every team member is included here automatically.
                  </Text>
                )}
                <MemberFrame on={gridded && !loading && members.length > 0}>
                  {loading ? (
                    <SkeletonRows count={3} meta={false} />
                  ) : members.length === 0 ? (
                    <View style={{ padding: 20 }}>
                      <EmptyNote label="NO MEMBERS YET" text="Members added to this sub-team show up here." />
                    </View>
                  ) : (
                    members.map((m, i) => (
                      <MemberCell on={gridded} key={m.user_id}>
                      <View
                        style={{
                          flexDirection: 'row', alignItems: 'center', gap: 12,
                          paddingHorizontal: 16, paddingVertical: 12,
                          borderBottomWidth: gridded || i === members.length - 1 ? 0 : 1,
                          borderBottomColor: cv('var(--border)', BORDER) as any,
                        }}
                      >
                        <Avatar userId={m.user_id} displayName={m.display_name} size={28} />
                        <Text
                          style={{ fontFamily: SANS, fontSize: 15, fontWeight: '500', color: cv('var(--fg)', FG) as any, flex: 1, minWidth: 0 }}
                          numberOfLines={1}
                        >
                          {m.display_name}
                        </Text>
                        {m.user_id === userId && (
                          myPrimarySubTeamId === subTeam?.id ? (
                            <View style={{
                              paddingHorizontal: 8, paddingVertical: 4, borderRadius: theme.radius.tag,
                              borderWidth: 1, borderColor: cv('var(--border-str)', BORDER_STR) as any,
                              flexShrink: 0,
                            }}>
                              <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--fg)', FG) as any }}>
                                ★ PRIMARY
                              </Text>
                            </View>
                          ) : (
                            <Pressable
                              onPress={setAsPrimary}
                              disabled={settingPrimary}
                              style={({ pressed }) => ({
                                paddingHorizontal: 8, paddingVertical: 4, borderRadius: theme.radius.tag,
                                borderWidth: 1, backgroundColor: BUTTON_FILL, borderColor: BUTTON_EDGE,
                                flexShrink: 0, opacity: pressed || settingPrimary ? 0.6 : 1,
                              })}
                            >
                              <Text style={{ ...BUTTON_TEXT, color: cv('var(--muted)', MUTED) as any }}>
                                SET AS PRIMARY
                              </Text>
                            </Pressable>
                          )
                        )}
                        <RoleBadge role={m.role} flexShrink />
                        {canWrite && !subTeam?.is_general && (
                          <Pressable
                            onPress={() => removeMember(m.user_id)}
                            hitSlop={8}
                            style={({ pressed }) => ({
                              width: 28, height: 28, alignItems: 'center', justifyContent: 'center',
                              borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.tag, flexShrink: 0,
                              borderColor: BUTTON_EDGE,
                              opacity: pressed ? 0.7 : 1,
                            })}
                          >
                            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any }}>
                              ✕
                            </Text>
                          </Pressable>
                        )}
                      </View>
                      </MemberCell>
                    ))
                  )}
                </MemberFrame>
              </View>
            )}

            {/* ── FILES & LINKS ── */}
            {/* sub_team_links (migration 100, Phase 3 item 5) closes the gap
                flagged here previously — project_links is per-project,
                teams.links is per-team, neither was per-sub-team. Links
                render first, then files, in one unified list. */}
            {tab === 'files' && (
              <View>
                {canWrite && !!currentTeamNumber && (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                    <FileUpload
                      teamNumber={currentTeamNumber}
                      context="sub_team"
                      contextId={id}
                      chipVariant
                      chipStyle="grey"
                      onUploaded={() => loadFiles()}
                      onError={m => setFilesError(m)}
                    />
                    <ActionChip label="+ ADD LINK" onPress={() => setShowAddLink(true)} />
                  </View>
                )}
                {!!filesError && (
                  <Panel>
                    <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any }}>{filesError}</Text>
                  </Panel>
                )}
                <Panel noPadBody>
                  {links.length === 0 && files.length === 0 ? (
                    <View style={{ padding: 20 }}>
                      <EmptyRow text="No files or links yet" />
                    </View>
                  ) : (
                    <>
                      {links.map((l, i) => (
                        <SubTeamLinkRow
                          key={l.id}
                          link={l}
                          canWrite={canWrite}
                          last={i === links.length - 1 && files.length === 0}
                          onRemove={() => handleDeleteLink(l.id)}
                        />
                      ))}
                      {files.map((f, i) => (
                        <FileRow
                          key={f.id}
                          file={f}
                          flat
                          last={i === files.length - 1}
                          onDeleted={fid => setFiles(list => list.filter(x => x.id !== fid))}
                        />
                      ))}
                    </>
                  )}
                </Panel>
              </View>
            )}
          </>
        )}
      </PageContainer>

      {showMenu && !!subTeam && (
        <SubTeamMenuModal
          subTeam={subTeam}
          onClose={() => setShowMenu(false)}
          onRename={() => setShowRename(true)}
          onDelete={() => setShowDelete(true)}
        />
      )}

      {showRename && !!subTeam && (
        <RenameSubTeamModal
          subTeam={subTeam}
          onClose={() => setShowRename(false)}
          onSaved={load}
        />
      )}

      {showDelete && !!subTeam && (
        <DeleteSubTeamModal
          subTeam={subTeam}
          onClose={() => setShowDelete(false)}
          // The sub-team this screen is showing no longer exists, so reloading
          // would land on "not found" — go back to the list instead.
          onDeleted={() => router.push('/(app)/projects' as any)}
        />
      )}

      {!!subTeam && (
        // Add Members (owner, 2026-11-20): pick several at once; people already
        // in the sub-team show as added (components/ui/MemberPicker.tsx).
        <MemberPickerModal
          visible={showAddMember}
          title="Add Members"
          teamNumber={subTeam.team_number}
          people={allTeam.map(t => ({ id: t.user_id, name: t.display_name, tag: roleLabel(t.role) }))}
          addedIds={members.map(m => m.user_id)}
          onAdd={addMembers}
          onClose={() => setShowAddMember(false)}
        />
      )}

      {showNewProject && !!subTeam && !!currentTeamNumber && (
        <ProjectModal
          teamNumber={currentTeamNumber}
          subTeams={[subTeam]}
          forceSubTeamId={subTeam.id}
          onClose={() => setShowNewProject(false)}
          onSaved={loadProjects}
        />
      )}

      {showAddLink && (
        <AddSubTeamLinkModal
          onClose={() => setShowAddLink(false)}
          onSave={handleAddLink}
        />
      )}
    </View>
  )
}
