import { CAPS_LABEL } from '../../../lib/fonts'
import { BUTTON_FILL, BUTTON_EDGE } from '../../../lib/buttonStyles'
import { ModalSheet, ModalTitle, ModalBody, ModalFooter, ModalError } from '../../../components/ui/ModalSheet'
import { SwapIn } from '../../../components/ui/SwapIn'
import { DeleteConfirmModal } from '../../../components/ui/DeleteConfirmModal'
import { MONO_DATA, MONO_LABEL, SANS } from '../../../lib/fonts'
import { DateField } from '../../../components/ui/DateField'
import { PageTitle } from '../../../components/ui/PageTitle'
import { EmptyNote, EmptyRow } from '../../../components/ui/EmptyState'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { usePageLoading, usePageState } from '../../../lib/pageState'
import { Linking, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import { useSsrSafeWindowDimensions } from '../../../lib/useHydrated'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { supabase } from '../../../lib/supabase'
import { useTeam } from '../../../lib/useTeam'
import { useTeamModules } from '../../../lib/teamModules'
import { useSubTeamColors } from '../../../lib/subTeamColors'
import { SubTeamDot } from '../../../components/ui/SubTeamDot'
import { accessOf } from '../../../lib/access'
import { guardContent, guardContentError } from '../../../lib/contentGuard'
import { theme } from '../../../lib/theme'
import { clampCurrencyInput, formatCurrencyOnBlur } from '../../../lib/currency'
import { FileRow, FileUpload, PageContainer, Panel, ProjectProgressBar, StatusChip, SectionLabel, Spinner } from '../../../components/ui'
import { SkeletonBar, SkeletonRows } from '../../../components/ui'
import { fetchContextFiles, type TeamFile } from '../../../lib/teamFiles'
import { dueDateLabel } from '../../../lib/dueDateLabel'
import {
  ActionChip, ChipRow, FieldLabel, INPUT_BASE, ModalBtn,
  ProjectModal, SANS_MED, SelectChip,
  type Project, type SubTeam,
} from '../projects'
import { PAGE_TITLE, titleInset } from '../../../lib/pageHeader'
import { cv } from '../../../lib/cv'

const IS_WEB = Platform.OS === 'web'

const BG          = '#1A1D23'
const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const MUTED_50    = MUTED + '80'
const BORDER      = '#2C3540'
const BORDER_STR  = '#3B4652'
const SURFACE_ALT = '#262E37'
const LIVE        = '#58A6FF'
const WARN        = '#CC8012'
const OK          = '#3DBE85'
const DANGER      = '#CC3333'

// ── Types (mirror migrations 082 / 083 / 087) ─────────────────────────────────
export type TaskStatus = 'not_started' | 'in_progress' | 'complete'

export type ProjectTask = {
  id: string
  project_id: string
  title: string
  description: string | null
  assignee_id: string | null
  due_date: string | null
  status: TaskStatus
  position: number
  created_at: string
}

export type PartRequest = {
  id: string
  team_number: number
  project_id: string | null
  /** Migration 121. The project's name at the time it was tagged, kept in
   *  sync while project_id is set and frozen once project_id goes null (the
   *  project was deleted) — the only way to still show a name for that row. */
  project_name_snapshot: string | null
  title: string
  item_name: string | null
  quantity: string | null
  estimated_cost: string | null
  reason: string | null
  link: string | null
  note: string | null
  /** The mentor's resolution note, distinct from the requester's own `note`. */
  resolved_note: string | null
  status: 'pending' | 'ordered' | 'not_needed'
  created_by: string | null
  created_at: string
}

export type ProjectLink = {
  id: string
  project_id: string
  url: string
  label: string | null
  created_at: string
}


type BuildLogLite = { id: string; title: string; created_at: string }

// ── Small shared bits ─────────────────────────────────────────────────────────
// Section header: the shared SectionLabel (owner, 2026-11-10: tick + Krypton
// caps + rule on every page). The project's sub-team colour stays in the page
// header; `accent` and `emphasized` are kept so call sites read the same.
function AccentedSection({ label, right }: {
  label: string
  accent?: string
  right?: React.ReactNode
  emphasized?: boolean
}) {
  return <SectionLabel right={right} style={{ marginTop: 12, marginBottom: 12 }}>{label}</SectionLabel>
}

// Centred, larger — an empty section is a state worth reading, not a muted
// aside. docs/design.md's 12px mono floor keeps the caption in Krypton at 14.
// No placeholder glyph/emoji — text only (site walkthrough item 4).
// ── Inline description editing (item 4b, Phase 4) ─────────────────────────────
// Replaces the old "description is only editable via the header's EDIT modal"
// behavior. Lead/mentor only — a member sees the same Text but the Pressable
// is disabled, so tapping does nothing. Empty + no write access renders
// nothing at all (matches the prior "absent if empty" spec for read-only
// viewers); empty + write access shows a tappable muted placeholder, since a
// writer needs some way to discover they can add one.
function InlineDescription({ projectId, description, canWrite, onSaved }: {
  projectId: string
  description: string | null
  canWrite: boolean
  onSaved: (next: string | null) => void
}) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(description ?? '')
  const [focused, setFocused] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [hovered, setHovered] = useState(false)

  function startEdit() {
    if (!canWrite) return
    setValue(description ?? '')
    setError('')
    setEditing(true)
  }

  function cancel() {
    setValue(description ?? '')
    setError('')
    setEditing(false)
  }

  async function save() {
    if (saving) return
    if (!(await guardContent(value))) return
    setSaving(true)
    setError('')
    const trimmed = value.trim()
    const { error: updErr } = await supabase
      .from('projects').update({ description: trimmed || null }).eq('id', projectId)
    setSaving(false)
    // Left open on failure — the user's edit isn't discarded by a save error.
    if (updErr) { setError(guardContentError(updErr) ? '' : updErr.message); return }
    onSaved(trimmed || null)
    setEditing(false)
  }

  if (editing) {
    return (
      <Panel raised>
        <TextInput
          style={[
            INPUT_BASE,
            {
              minHeight: 76, paddingTop: 12, paddingBottom: 12,
              textAlignVertical: 'top' as const,
              borderColor: focused ? cv('var(--fg)', theme.colors.textHi) as any : cv('var(--border-str)', theme.colors.borderHighlight) as any,
            },
            IS_WEB && ({ resize: 'vertical' } as any),
          ]}
          value={value}
          onChangeText={setValue}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder="What is this project about?"
          placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
          multiline
          autoFocus
          maxLength={2000}
        />
        {!!error && (
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', '#CC3333') as any, marginTop: 10 }}>
            {error}
          </Text>
        )}
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
          <SelectChip label="CANCEL" active={false} onPress={cancel} />
          <ActionChip label="SAVE" onPress={save} disabled={saving} variant="ghost" />
        </View>
      </Panel>
    )
  }

  if (!description && !canWrite) return null

  return (
    <Pressable
      onPress={startEdit}
      disabled={!canWrite}
      style={{ opacity: hovered && canWrite ? 0.8 : 1, ...(IS_WEB && canWrite ? { cursor: 'text' } as any : null) }}
      {...(IS_WEB && canWrite
        ? { onMouseEnter: () => setHovered(true), onMouseLeave: () => setHovered(false) }
        : null)}
    >
      <Panel raised>
        <Text style={{
          fontFamily: SANS, fontSize: 15, lineHeight: 22,
          // Matches an actual input's own value/placeholder convention
          // (INPUT_BASE: color FG for typed content, text-low for the
          // placeholder) instead of the old italic-muted "prose" treatment,
          // which read as static text rather than a field — same fix
          // pattern as edit-team.tsx's bio field and the shared NoteInput
          // component, both of which always render editable text this way.
          color: (description ? cv('var(--fg)', FG) : cv('var(--muted)', theme.colors.textMid)) as any,
        }}>
          {description || 'Add a description…'}
        </Text>
      </Panel>
    </Pressable>
  )
}

// True collapsible section (item 2, site walkthrough — supersedes the prior
// CollapsedSectionRow, which could expand once but never back: there was no
// control in the expanded state to re-collapse it). One header row, always
// rendered, with a chevron on the left (▸ collapsed / ▾ expanded — a plain
// icon swap, matching this file's Dropdown-chevron precedent; nothing here
// uses Animated, so that's the "whichever is already used" option). Tapping
// the chevron/rail/label area toggles; `children` (the section's real panel)
// only renders while expanded.
//
// `action` sits as a SIBLING of the toggle Pressable, not nested inside it.
// Three of the four callers pass a plain ActionChip, which could take a
// stopPropagation-wrapped onPress — but Files & Links passes the shared
// FileUpload component, which owns its own internal Pressable/file-picker
// trigger that can't safely be given stopPropagation without editing
// components/ui/FileUpload.tsx (shared across several other screens, out of
// this session's scope). A sibling layout gets identical behavior — tap the
// label to toggle, tap the action to act, neither can fire the other — for
// every action type uniformly, without touching that shared component.
//
// Default expand state is read ONCE, the first time the section's real
// (post-load) count is known — `ready` gates that read so it can't fire
// while count is still 0 only because data hasn't arrived yet. After that
// single read, only the user's own taps move `expanded`; a later count
// change (an item added or removed) never overrides a manual toggle.
function CollapsibleSection({ label, count, ready, accent, action, emphasized, children }: {
  label: string
  count: number
  ready: boolean
  accent: string
  action?: React.ReactNode
  emphasized?: boolean
  children: React.ReactNode
}) {
  const [expanded, setExpanded] = useState(false)
  const initialized = useRef(false)
  useEffect(() => {
    if (initialized.current || !ready) return
    initialized.current = true
    setExpanded(count > 0)
  }, [ready, count])

  return (
    <View>
      {/* The shared section label (one style everywhere); the chevron, tick
          and label toggle the section, the action sits at the rule's end. */}
      <SectionLabel
        onPress={() => setExpanded(e => !e)}
        expanded={expanded}
        style={{ marginTop: 12, marginBottom: expanded ? 12 : 4 }}
        left={
          <SwapIn k={expanded ? 'open' : 'closed'}>
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any, width: 10 }}>{expanded ? '▾' : '▸'}</Text>
          </SwapIn>
        }
        right={action}
      >
        {`${label} (${count})`}
      </SectionLabel>
      {expanded && <View {...({ dataSet: { reveal: '1' } } as object)}>{children}</View>}
    </View>
  )
}

// ── Project links (Phase 3, item 6) ───────────────────────────────────────────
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

// Same visual language as files.tsx's / sub-team/[id].tsx's own link row
// (icon, label/domain, domain + date, ✕ delete) — duplicated locally per
// this app's per-surface-duplication convention.
function ProjectLinkRow({ link, canWrite, last, onRemove }: {
  link: ProjectLink
  canWrite: boolean
  last: boolean
  onRemove: () => void
}) {
  const [hovered, setHovered] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  return (<>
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
        <Text style={{ fontFamily: SANS, fontSize: 15, color: cv('var(--fg)', FG) as any }} numberOfLines={1}>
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
          onPress={(e) => { e.stopPropagation(); setConfirmOpen(true) }}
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
    <DeleteConfirmModal
      visible={confirmOpen}
      title="Delete link?"
      onCancel={() => setConfirmOpen(false)}
      onConfirm={() => { setConfirmOpen(false); onRemove() }}
    />
  </>)
}

function AddProjectLinkModal({ onClose, onSave }: {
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
          <FieldLabel topMargin>URL</FieldLabel>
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
          <FieldLabel topMargin>Label (optional)</FieldLabel>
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

// ── Task status chip ──────────────────────────────────────────────────────────
// muted → --live → --fg. Strikethrough on completion no longer lives here
// (item 4, site walkthrough moved it to the task title in TaskRow) — this
// diverges from ideas/[cardId].tsx's TodoStatusChip, which still strikes
// through its own chip text; not synced here per that item's explicit scope.
const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  not_started: 'NOT STARTED', in_progress: 'IN PROGRESS', complete: 'COMPLETE',
}
const TASK_CYCLE: TaskStatus[] = ['not_started', 'in_progress', 'complete']

function TaskStatusChip({ status, onPress, disabled }: {
  status: TaskStatus; onPress: () => void; disabled: boolean
}) {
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
        // No strikethrough here (item 4, site walkthrough) — it moved to the
        // task's own title text in TaskRow. The white text + COMPLETE label
        // already say "done"; the chip text itself stays clean.
      }}>
        {TASK_STATUS_LABEL[status]}
      </Text>
    </View>
  )
  if (disabled) return content
  return <Pressable onPress={(e: any) => { e.stopPropagation?.(); onPress() }}>{content}</Pressable>
}

// ── Task row (HTML5 drag source on web, no drag indicator) ────────────────────
// Same bare-DnD pattern as Pick Board and the Ideas To-Do list: the row itself
// is draggable, there is no handle and no drop-target ring.
// Status colors shared by the task row's left rail AND the status chip
// (item 7 — was --steel on the rail vs --live on the chip for in_progress,
// a drift; both now read from this one table so they cannot diverge again).
const TASK_RAIL: Record<TaskStatus, { varName: string; hex: string }> = {
  not_started: { varName: 'var(--muted-50)',   hex: MUTED_50 },
  in_progress: { varName: 'var(--live)',       hex: LIVE },
  complete:    { varName: 'var(--ok)',         hex: OK },
}

function TaskRow({ task, canCycle, canManage, last, onCycle, onOpenMenu, dragProps, highlighted }: {
  task: ProjectTask
  canCycle: boolean
  canManage: boolean
  last: boolean
  onCycle: () => void
  onOpenMenu: () => void
  dragProps?: Record<string, unknown>
  /** Arrived via ?highlightTask= from the TIMELINE's TASKS-row popover —
   *  flashes a neutral spotlight tint and, on web, scrolls the row into
   *  view once. Not a color-token signal (never blue/live) — this is
   *  "look here," not a status. */
  highlighted?: boolean
}) {
  const [hovered, setHovered] = useState(false)
  const due = task.due_date ? dueDateLabel(task.due_date, task.status === 'complete') : null
  // Web only: react-native-web View/div refs are real DOM nodes, so
  // scrollIntoView is available directly; on native the ref callback still
  // fires but the node has no such method, so the optional call is a no-op.
  const rowRef = useRef<any>(null)
  useEffect(() => {
    if (highlighted) rowRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' })
  }, [highlighted])

  const rail = TASK_RAIL[task.status]
  const inner = (
    <View
      ref={rowRef}
      style={{
      flexDirection: 'row', alignItems: 'center', gap: 12,
      // 13 + the 3px rail keeps the text on the same 16px inset every other
      // row in this panel uses.
      paddingLeft: 13, paddingRight: 16, paddingVertical: 12,
      borderLeftWidth: 3,
      borderLeftColor: cv(rail.varName, rail.hex) as any,
      borderBottomWidth: last ? 0 : 1,
      borderBottomColor: cv('var(--border)', BORDER) as any,
      backgroundColor: (highlighted
        ? 'rgba(255,255,255,0.10)'
        : hovered ? cv('var(--panel-raised)', SURFACE_ALT) : 'transparent') as any,
    }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          style={{
            fontFamily: SANS, fontSize: 14, fontWeight: '500', color: cv('var(--fg)', FG) as any,
            // Strikethrough lives on the title now, not the status chip
            // (item 4, site walkthrough) — the title is what reads as "done".
            textDecorationLine: task.status === 'complete' ? 'line-through' : 'none',
          }}
          numberOfLines={1}
        >
          {task.title}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 }}>
          {/* Assignee removed from the UI: tasks are not assigned to people.
              assignee_id stays in the schema (migration 082) and is still what
              tasks_write_assignee keys on, so existing rows keep working — but
              nothing writes or shows it any more. */}
          {!!due && (
            <Text style={{
              fontFamily: SANS_MED, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
              // Overdue/due-soon/normal coloring now comes from dueDateLabel
              // (shared with projects.tsx and sub-team/[id].tsx) rather than
              // this row's own binary overdue check.
              color: cv(due.varName, due.hex) as any,
            }}>
              {due.text}
            </Text>
          )}
        </View>
      </View>

      <TaskStatusChip status={task.status} onPress={onCycle} disabled={!canCycle} />
      {canManage && (
        <Pressable
          onPress={onOpenMenu}
          hitSlop={8}
          style={({ pressed }) => ({
            width: 28, height: 28, alignItems: 'center', justifyContent: 'center',
            flexShrink: 0, opacity: pressed ? 0.6 : 1,
          })}
        >
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 15, color: cv('var(--muted)', MUTED) as any }}>⋯</Text>
        </Pressable>
      )}
    </View>
  )

  if (IS_WEB) {
    return React.createElement(
      'div',
      {
        ...(dragProps ?? {}),
        onMouseEnter: () => setHovered(true),
        onMouseLeave: () => setHovered(false),
        style: { cursor: dragProps ? 'grab' : 'default', ...((dragProps?.style as object) ?? {}) },
      },
      inner,
    )
  }
  return inner
}

// BigStatusChip removed (Phase 1 design token pass, item 3) — the
// page-header status chip is now the shared StatusChip with size="lg",
// which preserves the same heavier padding this used to hand-roll.

// ── Task ⋯ menu / delete confirm ──────────────────────────────────────────────
// Centered Modal, following the Ideas To-Do and sub-team precedent rather than
// the anchored measureInWindow popover — same Edit/Delete action set.
function TaskMenuModal({ onClose, onEdit, onDelete }: {
  onClose: () => void; onEdit: () => void; onDelete: () => void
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
              color: (deleteHovered ? cv('var(--danger)', '#CC3333') : cv('var(--fg)', FG)) as any,
            }}>
              Delete
            </Text>
          </Pressable>
</ModalSheet>
  )
}

// ── Part request row ──────────────────────────────────────────────────────────
export const PART_STATUS_META: Record<PartRequest['status'], { label: string; varName: string; hex: string }> = {
  pending:    { label: 'PENDING',    varName: 'var(--warn)',   hex: WARN   },
  ordered:    { label: 'ORDERED',    varName: 'var(--ok)',     hex: OK     },
  not_needed: { label: 'NOT NEEDED', varName: 'var(--danger)', hex: DANGER },
}

export const PART_CYCLE: PartRequest['status'][] = ['pending', 'ordered', 'not_needed']

// Deliberately minimal — title + status chip only, per the projects-detail
// view's spec. Cost, note, mentor note, submitter and date all moved to the
// full edit surface (the EDIT modal here, or Inventory's expanded row for the
// team-wide view); this page already knows which project it's on, so the
// project tag that Inventory's row carries would be redundant here.
// canEdit = a lead/mentor, or the member who filed the request (migration
// 120's part_requests_update) — gates whether the EDIT button renders at all.
function PartRequestRow({ req, last, canEdit, onEdit }: {
  req: PartRequest; last: boolean
  canEdit: boolean; onEdit: () => void
}) {
  const inventoryOn = useTeamModules().isOn('inventory')  // feature controls (202)
  const meta = PART_STATUS_META[req.status]
  const color = cv(meta.varName, meta.hex)
  return (
    <View style={{
      flexDirection: 'row', alignItems: 'center', gap: 10,
      paddingHorizontal: 16, paddingVertical: 12,
      borderBottomWidth: last ? 0 : 1,
      borderBottomColor: cv('var(--border)', BORDER) as any,
    }}>
      {/* Title is the tap target for the request's full detail — it lives on
          Inventory's PART REQUESTS view (team-wide, with all fields), not a
          second modal here. Passes the request id so that screen opens with
          this row already expanded. */}
      <Pressable
        onPress={() => router.push(`/(app)/inventory?view=requests&req=${req.id}` as any)}
        disabled={!inventoryOn}
        style={({ pressed }) => ({ flex: 1, minWidth: 0, opacity: pressed ? 0.7 : 1 })}
      >
        <Text
          style={{ fontFamily: SANS, fontSize: 15, fontWeight: '600', color: cv('var(--fg)', FG) as any }}
          numberOfLines={1}
        >
          {req.title}
        </Text>
      </Pressable>

      {/* Centered between title and status, per spec. */}
      {canEdit && (
        <Pressable
          onPress={onEdit}
          hitSlop={6}
          style={({ pressed }) => ({
            paddingVertical: 3, paddingHorizontal: 7,
            borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.tag, flexShrink: 0,
            borderColor: cv('var(--border-str)', BORDER_STR) as any,
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <Text style={{
            fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500',
            letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any,
          }}>
            EDIT
          </Text>
        </Pressable>
      )}

      {/* Display only — status now changes through the EDIT modal, not a tap
          on the badge, since the modal is the one place all fields save
          together. */}
      <View style={{
        paddingVertical: 3, paddingHorizontal: 7,
        borderWidth: 1, borderRadius: theme.radius.tag, flexShrink: 0,
        borderColor: color as any,
      }}>
        <Text style={{
          fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500',
          letterSpacing: 0.5, color: color as any,
        }}>
          {meta.label}
        </Text>
      </View>
    </View>
  )
}

// ── New Task modal ────────────────────────────────────────────────────────────
// Serves create AND edit from one component. Building the edit form
// separately would guarantee the two drift — the same reason ProjectModal in
// projects.tsx takes an optional `project`.
function NewTaskModal({ projectId, nextPosition, task, onClose, onCreated }: {
  projectId: string
  nextPosition: number
  /** Present = edit mode; absent = create. */
  task?: ProjectTask | null
  onClose: () => void
  onCreated: () => void
}) {
  const isEdit = !!task
  const [title, setTitle] = useState(task?.title ?? '')
  const [titleFocused, setTitleFocused] = useState(false)
  const [description, setDescription] = useState(task?.description ?? '')
  const [descFocused, setDescFocused] = useState(false)
  const [dueDate, setDueDate] = useState(task?.due_date ?? '')
  // Status is editable here but NOT on create — a brand-new task is always
  // not_started, and offering the field would imply otherwise.
  const [status, setStatus] = useState<TaskStatus>(task?.status ?? 'not_started')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const trimmed = title.trim()
  const canCreate = trimmed.length > 0 && !saving

  async function handleCreate() {
    if (!canCreate) return
    if (!(await guardContent(trimmed, description))) return
    setSaving(true)
    setError('')

    if (isEdit) {
      const { error: updErr } = await supabase.from('project_tasks').update({
        title: trimmed,
        description: description.trim() || null,
        due_date: dueDate || null,
        status,
      }).eq('id', task!.id)
      if (updErr) { setSaving(false); setError(guardContentError(updErr) ? '' : updErr.message); return }
    } else {
      const { data: { user } } = await supabase.auth.getUser()
      const { error: insErr } = await supabase.from('project_tasks').insert({
        project_id: projectId,
        title: trimmed,
        description: description.trim() || null,
        due_date: dueDate || null,
        position: nextPosition,
        created_by: user?.id ?? null,
      })
      if (insErr) { setSaving(false); setError(guardContentError(insErr) ? '' : insErr.message); return }
    }

    setSaving(false)
    onCreated()
    onClose()
  }

  return (
    <ModalSheet visible={true} onClose={onClose}
      footer={<><ModalBtn label="CANCEL" variant="secondary" onPress={onClose} />
              <ModalBtn
                label={isEdit ? 'SAVE' : 'CREATE'}
                onPress={handleCreate}
                disabled={!canCreate}
                loading={saving}
              /></>}
    >
          <View>  {/* one scroller per dialog: the sheet body scrolls (owner, 2026-12-03) */}
            <ModalTitle>New Task</ModalTitle>

            <FieldLabel topMargin>Title</FieldLabel>
            <TextInput
              style={[INPUT_BASE, { height: 44, borderColor: titleFocused ? cv('var(--fg)', theme.colors.textHi) as any : cv('var(--border-str)', theme.colors.borderHighlight) as any }]}
              value={title}
              onChangeText={setTitle}
              onFocus={() => setTitleFocused(true)}
              onBlur={() => setTitleFocused(false)}
              placeholder="Task title"
              placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
              autoFocus
              maxLength={160}
            />

            <FieldLabel topMargin>Description</FieldLabel>
            <TextInput
              style={[
                INPUT_BASE,
                {
                  minHeight: 56, paddingTop: 12, paddingBottom: 12,
                  textAlignVertical: 'top' as const,
                  borderColor: descFocused ? cv('var(--fg)', theme.colors.textHi) as any : cv('var(--border-str)', theme.colors.borderHighlight) as any,
                },
                IS_WEB && ({ resize: 'vertical' } as any),
              ]}
              value={description}
              onChangeText={setDescription}
              onFocus={() => setDescFocused(true)}
              onBlur={() => setDescFocused(false)}
              placeholder="Optional detail"
              placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
              multiline
              numberOfLines={2}
              maxLength={1000}
            />

            {isEdit && (
              <>
                <FieldLabel topMargin>Status</FieldLabel>
                <ChipRow>
                  {TASK_CYCLE.map(st => (
                    <SelectChip
                      key={st}
                      label={TASK_STATUS_LABEL[st]}
                      active={status === st}
                      onPress={() => setStatus(st)}
                    />
                  ))}
                </ChipRow>
              </>
            )}

            <FieldLabel topMargin>Due date</FieldLabel>
            <DateField value={dueDate} onChange={setDueDate} />

            {!!error && (
              <ModalError>{error}</ModalError>
            )}

          </View>
</ModalSheet>
  )
}

// ── New Part Request modal ────────────────────────────────────────────────────
// Each field owns its own focus state, so this wrapper exists rather than
// seven near-identical TextInput blocks. It routes through INPUT_BASE, which
// is where outline:'none' lives.
function TextField({ label, value, onChange, placeholder, multiline, maxLength, prefix, numeric }: {
  label: string
  value: string
  onChange: (v: string) => void
  placeholder: string
  multiline?: boolean
  maxLength?: number
  /** e.g. "$" for a cost field — renders inside the input's left edge. */
  prefix?: string
  /** 'integer' keeps digits only; 'decimal' keeps digits and one point. */
  numeric?: 'integer' | 'decimal'
}) {
  const [focused, setFocused] = useState(false)
  function handleChange(v: string) {
    if (numeric === 'integer') return onChange(v.replace(/\D/g, ''))
    if (numeric === 'decimal') return onChange(clampCurrencyInput(v))
    onChange(v)
  }
  return (
    <>
      <FieldLabel topMargin>{label}</FieldLabel>
      <View style={{ position: 'relative' as const }}>
        {!!prefix && (
          // Full-height flex box, not an absolutely positioned line-height
          // hack — a fixed lineHeight doesn't centre on every platform.
          <View pointerEvents="none" style={{
            position: 'absolute' as const, left: 12, top: 0, bottom: 0,
            justifyContent: 'center' as const, zIndex: 1,
          }}>
            <Text style={{
              fontFamily: SANS, fontSize: 15,
              color: (value.length > 0 ? cv('var(--fg)', FG) : cv('var(--muted)', MUTED)) as any,
            }}>
              {prefix}
            </Text>
          </View>
        )}
        <TextInput
          style={[
            INPUT_BASE,
            multiline
              ? { minHeight: 56, paddingTop: 12, paddingBottom: 12, textAlignVertical: 'top' as const }
              : { height: 48 },
            { borderColor: focused ? cv('var(--fg)', theme.colors.textHi) as any : cv('var(--border-str)', theme.colors.borderHighlight) as any },
            !!prefix && { paddingLeft: 24 },
            multiline && IS_WEB && ({ resize: 'vertical' } as any),
          ]}
          value={value}
          onChangeText={handleChange}
          onFocus={() => setFocused(true)}
          onBlur={() => { setFocused(false); if (numeric === 'decimal') onChange(formatCurrencyOnBlur(value)) }}
          placeholder={placeholder}
          placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
          multiline={multiline}
          keyboardType={numeric === 'integer' ? 'number-pad' : numeric === 'decimal' ? 'decimal-pad' : 'default'}
          maxLength={maxLength ?? 200}
        />
      </View>
    </>
  )
}

// Exported so app/(app)/inventory.tsx's PART REQUESTS view can open the same
// form rather than growing a second one. `project` is nullable there: a request
// raised from Inventory is not tied to a project, and 083's project_id is
// already nullable.
export function NewPartRequestModal({ teamNumber, project, onClose, onCreated }: {
  teamNumber: number
  project: Project | null
  onClose: () => void
  onCreated: () => void
}) {
  const [title, setTitle] = useState('')
  const [titleFocused, setTitleFocused] = useState(false)
  const [itemName, setItemName] = useState('')
  const [quantity, setQuantity] = useState('')
  const [cost, setCost] = useState('')
  const [reason, setReason] = useState('')
  const [link, setLink] = useState('')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const trimmed = title.trim()
  const canSubmit = trimmed.length > 0 && !saving

  async function handleSubmit() {
    if (!canSubmit) return
    // quantity and cost are free text here (not numeric-only), so they are checked too.
    if (!(await guardContent(trimmed, itemName, quantity, cost, reason, note))) return
    setSaving(true)
    setError('')
    const { data: { user } } = await supabase.auth.getUser()
    const { error: insErr } = await supabase.from('part_requests').insert({
      team_number: teamNumber,
      project_id: project?.id ?? null,
      title: trimmed,
      item_name: itemName.trim() || null,
      quantity: quantity.trim() || null,
      estimated_cost: cost.trim() || null,
      reason: reason.trim() || null,
      link: link.trim() || null,
      note: note.trim() || null,
      created_by: user?.id ?? null,
    })
    if (insErr) { setSaving(false); setError(guardContentError(insErr) ? '' : insErr.message); return }
    setSaving(false)
    onCreated()
    onClose()
  }

  return (
    <ModalSheet visible={true} onClose={onClose}
      footer={<><ModalBtn label="CANCEL" variant="secondary" onPress={onClose} />
              <ModalBtn label="SUBMIT" onPress={handleSubmit} disabled={!canSubmit} loading={saving} /></>}
    >
          <View>  {/* one scroller per dialog: the sheet body scrolls (owner, 2026-12-03) */}
            <ModalTitle>New Part Request</ModalTitle>

            <FieldLabel topMargin>Title</FieldLabel>
            <TextInput
              style={[INPUT_BASE, { height: 44, borderColor: titleFocused ? cv('var(--fg)', theme.colors.textHi) as any : cv('var(--border-str)', theme.colors.borderHighlight) as any }]}
              value={title}
              onChangeText={setTitle}
              onFocus={() => setTitleFocused(true)}
              onBlur={() => setTitleFocused(false)}
              placeholder="What do you need?"
              placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
              autoFocus
              maxLength={160}
            />

            <TextField label="Item name" value={itemName} onChange={setItemName} placeholder="Optional" />
            <TextField label="Quantity" value={quantity} onChange={setQuantity} placeholder="Optional" maxLength={40} numeric="integer" />
            <TextField label="Estimated cost" value={cost} onChange={setCost} placeholder="Optional" maxLength={40} prefix="$" numeric="decimal" />
            <TextField label="Reason" value={reason} onChange={setReason} placeholder="Why is this needed?" multiline maxLength={1000} />
            <TextField label="Link" value={link} onChange={setLink} placeholder="https://" maxLength={500} />
            <TextField label="Note" value={note} onChange={setNote} placeholder="Optional" maxLength={500} />

            {/* Read-only: this modal only opens from inside a project, so the
                association is already known. The standalone part-requests list
                is where this becomes a picker. */}
            <FieldLabel topMargin>Project</FieldLabel>
            <View style={{
              ...INPUT_BASE,
              height: 48,
              borderColor: cv('var(--border)', BORDER) as any,
              justifyContent: 'center',
            }}>
              <Text style={{ fontFamily: SANS, fontSize: 15, color: cv('var(--muted)', MUTED) as any }} numberOfLines={1}>
                {project?.title ?? 'No project'}
              </Text>
            </View>

            {!!error && (
              <ModalError>{error}</ModalError>
            )}

          </View>
</ModalSheet>
  )
}

// ── Edit Part Request modal (all fields) ──────────────────────────────────────
// Opened from a request's EDIT chip, which is shown only to a lead/mentor or the
// member who filed it. The database is the real gate (migration 120), so a save that
// matches zero rows is reported rather than treated as success. Carries every field
// NewPartRequestModal does, plus status (which a brand-new request never needs —
// it always starts 'pending' — but an in-review one does).
function EditPartRequestModal({ req, onClose, onSaved }: {
  req: PartRequest
  onClose: () => void
  onSaved: () => void
}) {
  const [title, setTitle] = useState(req.title)
  const [titleFocused, setTitleFocused] = useState(false)
  const [itemName, setItemName] = useState(req.item_name ?? '')
  const [quantity, setQuantity] = useState(req.quantity ?? '')
  const [cost, setCost] = useState(req.estimated_cost ?? '')
  const [reason, setReason] = useState(req.reason ?? '')
  const [link, setLink] = useState(req.link ?? '')
  const [note, setNote] = useState(req.note ?? '')
  const [status, setStatus] = useState<PartRequest['status']>(req.status)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const trimmed = title.trim()
  const dirty = trimmed !== req.title
    || itemName.trim() !== (req.item_name ?? '')
    || quantity.trim() !== (req.quantity ?? '')
    || cost.trim() !== (req.estimated_cost ?? '')
    || reason.trim() !== (req.reason ?? '')
    || link.trim() !== (req.link ?? '')
    || note.trim() !== (req.note ?? '')
    || status !== req.status
  const canSave = trimmed.length > 0 && dirty && !saving

  async function handleSave() {
    if (!canSave) return
    if (!(await guardContent(trimmed, itemName, quantity, cost, reason, note))) return
    setSaving(true)
    setError('')
    const { data, error: updErr } = await supabase
      .from('part_requests')
      .update({
        title: trimmed,
        item_name: itemName.trim() || null,
        quantity: quantity.trim() || null,
        estimated_cost: cost.trim() || null,
        reason: reason.trim() || null,
        link: link.trim() || null,
        note: note.trim() || null,
        status,
      })
      .eq('id', req.id)
      .select('id')
    setSaving(false)
    if (updErr) { setError(guardContentError(updErr) ? '' : updErr.message); return }
    if (!data || data.length === 0) { setError('You do not have permission to edit this request.'); return }
    onSaved()
    onClose()
  }

  return (
    <ModalSheet visible={true} onClose={onClose}
      footer={<><ModalBtn label="CANCEL" variant="secondary" onPress={onClose} />
              <ModalBtn label="SAVE" onPress={handleSave} disabled={!canSave} loading={saving} /></>}
    >
          <View>  {/* one scroller per dialog: the sheet body scrolls (owner, 2026-12-03) */}
            <ModalTitle>Edit Part Request</ModalTitle>

            <FieldLabel topMargin>Title</FieldLabel>
            <TextInput
              style={[INPUT_BASE, { height: 44, borderColor: titleFocused ? cv('var(--fg)', theme.colors.textHi) as any : cv('var(--border-str)', theme.colors.borderHighlight) as any }]}
              value={title}
              onChangeText={setTitle}
              onFocus={() => setTitleFocused(true)}
              onBlur={() => setTitleFocused(false)}
              placeholder="What do you need?"
              placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
              maxLength={160}
            />

            <TextField label="Item name" value={itemName} onChange={setItemName} placeholder="Optional" />
            <TextField label="Quantity" value={quantity} onChange={setQuantity} placeholder="Optional" maxLength={40} numeric="integer" />
            <TextField label="Estimated cost" value={cost} onChange={setCost} placeholder="Optional" maxLength={40} prefix="$" numeric="decimal" />
            <TextField label="Reason" value={reason} onChange={setReason} placeholder="Why is this needed?" multiline maxLength={1000} />
            <TextField label="Link" value={link} onChange={setLink} placeholder="https://" maxLength={500} />
            <TextField label="Note" value={note} onChange={setNote} placeholder="Optional" multiline maxLength={500} />

            <FieldLabel topMargin>Status</FieldLabel>
            <ChipRow>
              {PART_CYCLE.map(st => (
                <SelectChip
                  key={st}
                  label={PART_STATUS_META[st].label}
                  active={status === st}
                  onPress={() => setStatus(st)}
                />
              ))}
            </ChipRow>

            {!!error && (
              <ModalError>{error}</ModalError>
            )}

          </View>
</ModalSheet>
  )
}

// ── Screen ────────────────────────────────────────────────────────────────────
export default function ProjectDetail() {
  const { width } = useSsrSafeWindowDimensions()
  const projModules = useTeamModules()
  const narrow = width < 768
  const { id, highlightTask } = useLocalSearchParams<{ id: string; highlightTask?: string }>()
  const { currentTeamNumber, currentMembership, loading: teamLoading } = useTeam()
  const subTeamColors = useSubTeamColors(currentTeamNumber)
  const canWrite =
    accessOf(currentMembership).manageProjectsScouting

  // Remembered in memory per user, team and project (lib/pageState.ts): coming
  // back to a project paints it at once and refreshes in the background.
  const pk = `project:${id}:`
  const [project, setProject] = usePageState<Project | null>(pk + 'project', null)
  const [subTeams, setSubTeams] = usePageState<SubTeam[]>(pk + 'subTeams', [])
  const [tasks, setTasks] = usePageState<ProjectTask[]>(pk + 'tasks', [])
  // Arriving from the TIMELINE's TASKS-row popover (?highlightTask=<id>) —
  // flashes that one task's row so it's findable in a longer list, same
  // "React to the prop in a useEffect, guarded by an already-handled ref"
  // pattern channel/[channelId].tsx's announcement highlight uses, since
  // useLocalSearchParams resolves a render or two after mount on web.
  const [highlightTaskId, setHighlightTaskId] = useState<string | null>(null)
  const highlightHandled = useRef(false)
  useEffect(() => {
    if (highlightHandled.current || !highlightTask || tasks.length === 0) return
    if (!tasks.some(t => t.id === highlightTask)) return
    highlightHandled.current = true
    setHighlightTaskId(highlightTask)
    const timer = setTimeout(() => setHighlightTaskId(null), 2500)
    return () => clearTimeout(timer)
  }, [highlightTask, tasks])
  const [buildLog, setBuildLog] = usePageState<BuildLogLite[]>(pk + 'buildLog', [])
  const [partRequests, setPartRequests] = usePageState<PartRequest[]>(pk + 'parts', [])
  const [links, setLinks] = usePageState<ProjectLink[]>(pk + 'links', [])
  const [files, setFiles] = usePageState<TeamFile[]>(pk + 'files', [])
  const [loading, setLoading] = usePageLoading(pk + 'load')
  const [notFound, setNotFound] = useState(false)
  const [error, setError] = useState('')
  const [showEdit, setShowEdit] = useState(false)
  const [showNewTask, setShowNewTask] = useState(false)
  const [showAddLink, setShowAddLink] = useState(false)
  const [menuTask, setMenuTask] = useState<ProjectTask | null>(null)
  const [editTask, setEditTask] = useState<ProjectTask | null>(null)
  const [deleteTask, setDeleteTask] = useState<ProjectTask | null>(null)
  const [deletingTask, setDeletingTask] = useState(false)
  const [showNewRequest, setShowNewRequest] = useState(false)
  const [editRequest, setEditRequest] = useState<PartRequest | null>(null)
  const [userId, setUserId] = useState<string | null>(null)

  // Drag-reorder state — no drop-target ring is rendered, matching Pick Board
  // and the To-Do list; draggingId exists only so a row cannot target itself.
  const [draggingId, setDraggingId] = useState<string | null>(null)
  // Touch screens (iPad): a drag starts only after a 300 ms press that hasn't
  // moved; any movement before that is a scroll (owner, 2026-11-18). Mouse
  // dragging is unchanged (HTML5 drag and drop). Read after mount: the static
  // HTML has no window.
  const [touchDrag, setTouchDrag] = useState(false)
  useEffect(() => {
    if (IS_WEB && typeof window !== 'undefined' && window.matchMedia?.('(hover: none) and (pointer: coarse)').matches) setTouchDrag(true)
  }, [])
  const pressRef = useRef<{ id: string; x: number; y: number; timer: ReturnType<typeof setTimeout> | null; active: boolean; target: number | null; block?: (e: TouchEvent) => void } | null>(null)
  const endPress = () => {
    const p = pressRef.current
    if (!p) return
    if (p.timer) clearTimeout(p.timer)
    if (p.block) document.removeEventListener('touchmove', p.block)
    pressRef.current = null
  }
  useEffect(() => endPress, [])

  const load = useCallback(async () => {
    if (!id || !currentTeamNumber) return
    setLoading(true)
    setError('')

    const { data: { user } } = await supabase.auth.getUser()
    setUserId(user?.id ?? null)

    // Scoped by team_number as well as id: RLS already prevents cross-team
    // reads, but this makes a wrong-team id resolve as not-found rather than
    // as an empty screen.
    const { data: proj, error: projErr } = await supabase
      .from('projects')
      .select('id, team_number, title, description, status, sub_team_id, start_date, end_date, position, created_at')
      .eq('id', id)
      .eq('team_number', currentTeamNumber)
      .maybeSingle()

    if (projErr || !proj) { setNotFound(true); setLoading(false); return }
    setProject(proj as Project)
    setNotFound(false)

    const [subRes, taskRes, blRes, prRes, linkRes] = await Promise.all([
      supabase.from('sub_teams')
        .select('id, team_number, name, color, created_at')
        .eq('team_number', currentTeamNumber)
        .order('name'),
      supabase.from('project_tasks')
        .select('id, project_id, title, description, assignee_id, due_date, status, position, created_at')
        .eq('project_id', id)
        .order('position', { ascending: true })
        .order('created_at', { ascending: true }),
      // profiles!author_id pins the direct FK — build_log_entries also reaches
      // profiles through its comment/like junctions, which makes an unhinted
      // join ambiguous (CLAUDE.md).
      // project_ids is an array (migration 122, replacing the old single
      // project_id) — .contains() maps to Postgres's @> containment operator,
      // matching any entry that has this project among its (possibly several)
      // tags.
      supabase.from('build_log_entries')
        .select('id, title, created_at')
        .contains('project_ids', [id])
        .eq('mod_status', 'approved')
        .order('created_at', { ascending: false })
        .limit(5),
      supabase.from('part_requests')
        .select('id, team_number, project_id, project_name_snapshot, title, item_name, quantity, estimated_cost, reason, link, note, resolved_note, status, created_by, created_at')
        .eq('project_id', id)
        .order('created_at', { ascending: false }),
      supabase.from('project_links')
        .select('id, project_id, url, label, created_at')
        .eq('project_id', id)
        .order('created_at', { ascending: true }),
    ])

    const firstErr = subRes.error || taskRes.error || blRes.error || prRes.error || linkRes.error
    if (firstErr) setError(firstErr.message)

    setSubTeams((subRes.data ?? []) as SubTeam[])
    setTasks((taskRes.data ?? []) as ProjectTask[])
    setBuildLog((blRes.data ?? []) as BuildLogLite[])
    setPartRequests((prRes.data ?? []) as PartRequest[])
    setLinks((linkRes.data ?? []) as ProjectLink[])
    setLoading(false)
  }, [id, currentTeamNumber])

  const loadFiles = useCallback(async () => {
    if (!id || !currentTeamNumber) return
    try {
      setFiles(await fetchContextFiles(currentTeamNumber, 'projects', id))
    } catch (e: any) {
      setError(e?.message ?? 'Could not load files.')
    }
  }, [id, currentTeamNumber])

  useFocusEffect(useCallback(() => { load(); loadFiles() }, [load, loadFiles]))

  async function handleAddLink(url: string, label: string): Promise<string | null> {
    if (!project) return 'No project.'
    if (!(await guardContent(label))) return 'Link not saved.'
    const { data: { user } } = await supabase.auth.getUser()
    const { error: insErr } = await supabase.from('project_links').insert({
      project_id: project.id,
      url,
      label: label || null,
      created_by: user?.id ?? null,
    })
    if (insErr) return insErr.message
    load()
    return null
  }

  // A lead/mentor may edit any request; a member only the one they filed. The
  // server enforces the same rule (migration 120), this only avoids offering a
  // control it would reject.
  function canEditRequest(r: PartRequest): boolean {
    return canWrite || (!!userId && r.created_by === userId)
  }

  async function handleDeleteLink(linkId: string) {
    const prev = links
    setLinks(list => list.filter(l => l.id !== linkId))
    const { error: delErr } = await supabase.from('project_links').delete().eq('id', linkId)
    if (delErr) { setError(delErr.message); setLinks(prev) }
  }

  // One accent for the whole page — every section rail and the sub-team dot
  // take it, so the page reads as belonging to that sub-team.
  const subTeam = project?.sub_team_id
    ? subTeams.find(s => s.id === project.sub_team_id) ?? null
    : null
  const subTeamName = subTeam?.name ?? null
  // The sub-team dot (owner, 2026-11-10): the same colour as on Projects.
  const subTeamDot = subTeam ? (subTeamColors[subTeam.id] ?? subTeam.color ?? null) : null
  const accentColor = subTeam?.color || cv('var(--border-str)', BORDER_STR)

  // Any member of the team may cycle any task's status (migration 120's
  // tasks_update_member). A pending_mentor is not yet a member (is_team_member
  // excludes it), so it stays read-only. The server is the real gate; this only
  // avoids offering a rejected action.
  const isTeamMember = !!currentMembership && currentMembership.role !== 'pending_mentor'
  function canCycleTask(_t: ProjectTask): boolean {
    return isTeamMember
  }

  // Edit/Delete (the task's ⋯ menu): holders of the Projects permission only.
  // Everyone else may change status only; guard_task_member_update refuses any
  // other column, the task's assignee included (security audit M5, migration 165).
  function canManageTask(_t: ProjectTask): boolean {
    return canWrite
  }

  async function handleDeleteTask() {
    if (!deleteTask) return
    setDeletingTask(true)
    // .select('id') rather than a count — the client returns count:null when it
    // cannot parse Content-Range, which reads as a failed delete (CLAUDE.md).
    const { data, error: delErr } = await supabase
      .from('project_tasks').delete().eq('id', deleteTask.id).select('id')
    setDeletingTask(false)
    if (delErr || !data || data.length === 0) return
    setTasks(prev => prev.filter(x => x.id !== deleteTask.id))
    setDeleteTask(null)
  }

  async function cycleTask(t: ProjectTask) {
    const next = TASK_CYCLE[(TASK_CYCLE.indexOf(t.status) + 1) % TASK_CYCLE.length]
    setTasks(prev => prev.map(x => (x.id === t.id ? { ...x, status: next } : x)))
    const { error: updErr } = await supabase
      .from('project_tasks').update({ status: next }).eq('id', t.id)
    if (updErr) {
      // load() reverts the optimistic status, but it starts with setError(''), so
      // the message has to be set AFTER it resolves or it is wiped the instant it
      // appears (same ordering as reorderTask below). Waiting a few seconds before
      // load() instead would leave the wrong status on screen meanwhile.
      await load()
      setError(`Could not change task status: ${updErr.message}`)
    }
  }

  async function reorderTask(draggedId: string, toIndex: number) {
    const from = tasks.findIndex(t => t.id === draggedId)
    if (from === -1 || from === toIndex) return
    const next = [...tasks]
    const [moved] = next.splice(from, 1)
    next.splice(toIndex, 0, moved)
    setTasks(next)
    // Persist every row's new index — position is a plain int with no gap
    // strategy, so a partial write would leave duplicates.
    // supabase-js never rejects on a failed query: each promise RESOLVES to
    // { error }, so a .catch() would never fire. Inspect every result.
    const results = await Promise.all(next.map((t, i) =>
      supabase.from('project_tasks').update({ position: i }).eq('id', t.id),
    ))
    const failed = results.find(r => r.error)
    // Re-sync from the server either way (this also reverts the optimistic move).
    // load() starts with setError(''), so the message must be set AFTER it resolves
    // or it is cleared the instant it appears.
    await load()
    if (failed?.error) setError(`Could not reorder tasks: ${failed.error.message}`)
  }

  const LONG_PRESS_MS = 300
  const MOVE_TOLERANCE = 8
  const touchDragPropsFor = (t: ProjectTask, index: number) => ({
    'data-task-index': index,
    style: { WebkitTouchCallout: 'none', WebkitUserSelect: 'none', userSelect: 'none' },
    onTouchStart: (e: any) => {
      endPress()
      const touch = e.touches?.[0]
      if (!touch || e.touches.length > 1) return
      const press: NonNullable<typeof pressRef.current> = { id: t.id, x: touch.clientX, y: touch.clientY, timer: null, active: false, target: index }
      press.timer = setTimeout(() => {
        press.active = true
        press.timer = null
        // React's touch listeners are passive, so the page scroll is stopped with
        // a document listener that may cancel it, for this drag only.
        press.block = (ev: TouchEvent) => { if (ev.cancelable) ev.preventDefault() }
        document.addEventListener('touchmove', press.block, { passive: false })
        setDraggingId(t.id)
        ;(navigator as any).vibrate?.(10)
      }, LONG_PRESS_MS)
      pressRef.current = press
    },
    onTouchMove: (e: any) => {
      const p = pressRef.current
      const touch = e.touches?.[0]
      if (!p || !touch) return
      if (!p.active) {
        // Moved before the press finished: it's a scroll, not a drag.
        if (Math.abs(touch.clientX - p.x) > MOVE_TOLERANCE || Math.abs(touch.clientY - p.y) > MOVE_TOLERANCE) endPress()
        return
      }
      const over = (document.elementFromPoint(touch.clientX, touch.clientY) as HTMLElement | null)?.closest?.('[data-task-index]')
      if (over) p.target = Number(over.getAttribute('data-task-index'))
    },
    onTouchEnd: () => {
      const p = pressRef.current
      if (!p) return
      const { active, target, id } = p
      endPress()
      if (!active) return
      setDraggingId(null)
      if (target !== null && target !== index) reorderTask(id, target)
    },
    onTouchCancel: () => { if (pressRef.current?.active) setDraggingId(null); endPress() },
    onContextMenu: (e: any) => { if (pressRef.current) e.preventDefault() },
  })

  const dragPropsFor = (t: ProjectTask, index: number) => (IS_WEB && canWrite && touchDrag ? touchDragPropsFor(t, index) : IS_WEB && canWrite ? {
    draggable: true,
    onDragStart: (e: any) => {
      e.dataTransfer.effectAllowed = 'move'
      e.dataTransfer.setData('text/plain', t.id)
      setDraggingId(t.id)
    },
    onDragEnd: () => setDraggingId(null),
    onDragOver: (e: any) => { e.preventDefault() },
    onDrop: (e: any) => {
      e.preventDefault()
      const dragged = e.dataTransfer.getData('text/plain')
      setDraggingId(null)
      if (!dragged || dragged === t.id) return
      reorderTask(dragged, index)
    },
  } : undefined)

  const busy = loading || teamLoading
  // For the header's own progress bar (item 5, site walkthrough — "project
  // detail" is one of the two places this variant belongs, and none existed
  // here before this pass).
  const headerTasksDone = tasks.filter(t => t.status === 'complete').length
  const headerTasksTotal = tasks.length
  const headerPct = headerTasksTotal === 0 ? 0 : Math.round((headerTasksDone / headerTasksTotal) * 100)

  if (!busy && notFound) {
    return (
      <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
        <View style={{
          minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10, flexShrink: 0,
          flexDirection: 'row', alignItems: 'center', gap: 12,
          paddingLeft: titleInset(width),
          borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
        }}>
          <PageTitle
            title="Project"
            parent={{ label: 'Projects', href: '/projects' }}
          />
        </View>
        <PageContainer>
          <Panel raised><EmptyNote label="PROJECT NOT FOUND" text="It may have been deleted." /></Panel>
        </PageContainer>
      </View>
    )
  }

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
      {/* Header — no paddingHorizontal on the View itself (CLAUDE.md).
          Gap #4 of the conformance audit: the sub-team dot + name used to
          render in a content Panel below the header, sharing that Panel with
          (and gated on) the description. It now lives in the header itself,
          as its own row below the title/status row, with an explicit
          hairline closing the whole header block. */}
      <View style={{ flexShrink: 0 }}>
        <View style={{
          minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10,
          flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8,
        }}>
          <View style={{ flex: 1, minWidth: 0, paddingLeft: titleInset(width) }}>
            {/* Desktop and iPad: the breadcrumb path (owner, 2026-12-03, the one
                exception to the back button), PROJECTS acting as the smart back.
                Phone: the back button, and the name on its own line below. */}
            <PageTitle
              title={project?.title ?? ''}
              parent={{ label: 'Projects', href: '/projects' }}
              trail={[
                { label: 'PROJECTS', onPress: () => router.push('/(app)/projects' as any) },
                ...(subTeam ? [{ label: subTeam.name, dot: subTeamDot, onPress: () => router.push(`/(app)/sub-team/${subTeam.id}` as any) }] : []),
              ]}
              hideTitle={narrow}
              titleRight={project && !narrow ? <View style={{ alignSelf: 'center' }}><StatusChip status={project.status} size="lg" /></View> : null}
            />
          </View>
          {canWrite && !!project && (
            <ActionChip label="EDIT" onPress={() => setShowEdit(true)} variant="ghost" />
          )}
        </View>

        {/* Phone (owner, 2026-12-03): the name on its own line so it never
            truncates, then the status chip and the sub-team (it opens the hub). */}
        {narrow && !!project && (
          <View style={{ paddingLeft: 4, paddingBottom: 12, gap: 8 }}>
            <Text style={{ ...PAGE_TITLE, whiteSpace: 'normal', textOverflow: 'clip', overflow: 'visible' } as any}>{project.title}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <StatusChip status={project.status} size="lg" />
              {!!subTeamName && (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, minWidth: 0 }}>
                  <SubTeamDot color={subTeamDot} />
                  <Pressable onPress={() => subTeam && router.push(`/(app)/sub-team/${subTeam.id}` as any)} accessibilityRole="link" hitSlop={6}>
                    <Text style={{ ...CAPS_LABEL, textTransform: 'none', color: cv('var(--muted)', MUTED) as any }} numberOfLines={1}>
                      {subTeamName}
                    </Text>
                  </Pressable>
                </View>
              )}
            </View>
          </View>
        )}

        {/* Project-level progress bar — item 5, site walkthrough. C13 (polish
            v2): only once the project has tasks; with none it was an empty
            track that measured nothing. */}
        {!!project && headerTasksTotal > 0 && (
          <View style={{ paddingHorizontal: narrow ? 4 : titleInset(width), paddingBottom: 12 }}>
            <ProjectProgressBar percent={headerPct} variant="project" status={project.status} />
          </View>
        )}
      </View>
      <View style={{ height: 1, width: '100%', backgroundColor: cv('var(--border)', BORDER) as any }} />

      <PageContainer>
        {!!error && (
          <Panel raised>
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', '#CC3333') as any }}>{error}</Text>
          </Panel>
        )}

        {!project ? (
          <View style={{ gap: 12 }}>
            <Panel raised><SkeletonBar height={14} width="52%" /></Panel>
            <SectionLabel>Tasks</SectionLabel>
            <Panel raised noPadBody><SkeletonRows count={3} right /></Panel>
          </View>
        ) : (
          <>
            {/* Sub-team identity moved into the page header (gap #4) — this
                Panel now shows the description only, inline-editable
                (item 4b, Phase 4) rather than only through the header's EDIT
                modal. */}
            <InlineDescription
              projectId={project.id}
              description={project.description}
              canWrite={canWrite}
              onSaved={next => setProject(prev => (prev ? { ...prev, description: next } : prev))}
            />

            {/* ── Tasks (item 7, site walkthrough: the page's primary object —
                moved directly under the description/header and above
                Sub-projects, with an emphasized section label). Always full
                height, empty or not — the one exception to item 3's
                collapse-when-empty rule. ── */}
            <View>
              <AccentedSection
                label="Tasks"
                accent={accentColor}
                emphasized
                right={canWrite
                  ? <ActionChip label="+ ADD TASK" onPress={() => setShowNewTask(true)} variant="primary" />
                  : undefined}
              />
              <Panel raised noPadBody>
                {busy || tasks.length === 0 ? (
                  <View style={{ padding: 20 }}>
                    {busy ? <EmptyRow text="Loading…" /> : <EmptyNote label="NO TASKS YET" text={canWrite ? "Break the project into steps with + ADD TASK." : "Tasks for this project show up here."} />}
                  </View>
                ) : (
                  tasks.map((t, i) => (
                    <TaskRow
                      key={t.id}
                      task={t}
                      canCycle={canCycleTask(t)}
                      canManage={canManageTask(t)}
                      last={i === tasks.length - 1}
                      onCycle={() => cycleTask(t)}
                      onOpenMenu={() => setMenuTask(t)}
                      dragProps={dragPropsFor(t, i)}
                      highlighted={t.id === highlightTaskId}
                    />
                  ))
                )}
              </Panel>
            </View>

            {/* ── Build Log — read only here (item 7): entries are created
                from /build-log/new or a meeting's own "Write Build Log"
                button, tagging this project as one of possibly several. No
                entry point to post from inside a project any more. ── */}
            {projModules.isOn('build_log') && <CollapsibleSection
              label="Build Log"
              count={buildLog.length}
              ready={!busy}
              accent={accentColor}
            >
              <Panel raised noPadBody>
                {busy || buildLog.length === 0 ? (
                  <View style={{ padding: 20 }}>
                    {busy ? <EmptyRow text="Loading…" /> : <EmptyNote label="NO BUILD LOG POSTS" text="Posts tagged to this project show up here. Write one from Build Logs or a meeting." />}
                  </View>
                ) : (
                  <>
                    {buildLog.map((b, i) => (
                      <Pressable
                        key={b.id}
                        onPress={() => router.push(`/build-log/${b.id}` as any)}
                        style={({ pressed }) => ({
                          flexDirection: 'row', alignItems: 'center', gap: 12,
                          paddingHorizontal: 16, paddingVertical: 12,
                          borderBottomWidth: 1,
                          borderBottomColor: cv('var(--border)', BORDER) as any,
                          backgroundColor: (pressed ? cv('var(--panel-raised)', SURFACE_ALT) : 'transparent') as any,
                        })}
                      >
                        <Text
                          style={{ fontFamily: SANS, fontSize: 15, color: cv('var(--fg)', FG) as any, flex: 1, minWidth: 0 }}
                          numberOfLines={1}
                        >
                          {b.title}
                        </Text>
                        <Text style={{
                          fontFamily: SANS_MED, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
                          color: cv('var(--muted)', MUTED) as any,
                        }}>
                          {new Date(b.created_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                        </Text>
                      </Pressable>
                    ))}
                    <View style={{ padding: 12, alignItems: 'flex-start' }}>
                      <ActionChip
                        label="VIEW ALL"
                        // No per-project filtering on /build-log any more
                        // (item 7) — just the plain index.
                        onPress={() => router.push('/build-log' as any)}
                        variant="ghost"
                      />
                    </View>
                  </>
                )}
              </Panel>
            </CollapsibleSection>}

            {/* ── Part requests ── */}
            {/* Any team member may create a part request — part_requests_insert
                (migration 083) checks is_team_member, not is_team_lead — so
                this chip is deliberately not gated on canWrite. */}
            <CollapsibleSection
              label="Part Requests"
              count={partRequests.length}
              ready={!busy}
              accent={accentColor}
              action={<ActionChip label="+ ADD REQUEST" onPress={() => setShowNewRequest(true)} variant="ghost" />}
            >
              <Panel raised noPadBody>
                {busy || partRequests.length === 0 ? (
                  <View style={{ padding: 20 }}>
                    {busy ? <EmptyRow text="Loading…" /> : <EmptyNote label="NO PART REQUESTS" text="Ask for a part with + ADD REQUEST." />}
                  </View>
                ) : (
                  partRequests.map((r, i) => (
                    <PartRequestRow
                      key={r.id}
                      req={r}
                      last={i === partRequests.length - 1}
                      canEdit={canEditRequest(r)}
                      onEdit={() => setEditRequest(r)}
                    />
                  ))
                )}
              </Panel>
            </CollapsibleSection>

            {/* ── Files & Links ── */}
            {(() => {
              const addChip = canWrite && !!currentTeamNumber
                ? (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                    <FileUpload
                      teamNumber={currentTeamNumber}
                      // context='projects' with the project's uuid. Nothing in
                      // the app wrote this context before, which is why the
                      // /files screen had no project files to organise.
                      context="projects"
                      contextId={project.id}
                      chipVariant
                      chipStyle="grey"
                      onUploaded={() => loadFiles()}
                      onError={m => setError(m)}
                    />
                    {/* Grey to match ADD FILE beside it (explicit request,
                        supersedes the earlier "blue reserved for links"
                        recolor-plan exception). */}
                    <ActionChip label="+ ADD LINK" onPress={() => setShowAddLink(true)} variant="ghost" />
                  </View>
                )
                : undefined
              return (
                <CollapsibleSection
                  label="Files & Links"
                  // Both sources factor into the count — a project with files
                  // but no links (or vice versa) still has content.
                  count={files.length + links.length}
                  ready={!busy}
                  accent={accentColor}
                  action={addChip}
                >
                  {/* Unified list — links first, then files (Phase 3, item 6:
                      previously two separate Panels, links shown with no
                      icon/date/delete at all). */}
                  <Panel raised noPadBody>
                    {busy || (files.length === 0 && links.length === 0) ? (
                      <View style={{ padding: 20 }}>
                        {busy ? <EmptyRow text="Loading…" /> : <EmptyNote label="NO FILES OR LINKS" text="CAD, documents and links for this project live here." />}
                      </View>
                    ) : (
                      <>
                        {links.map(l => (
                          <ProjectLinkRow
                            key={l.id}
                            link={l}
                            canWrite={canWrite}
                            last={false}
                            onRemove={() => handleDeleteLink(l.id)}
                          />
                        ))}
                        {files.map(f => (
                          <FileRow
                            key={f.id}
                            file={f}
                            onDeleted={fid => setFiles(list => list.filter(x => x.id !== fid))}
                          />
                        ))}
                      </>
                    )}
                  </Panel>
                </CollapsibleSection>
              )
            })()}
          </>
        )}
      </PageContainer>

      {showNewTask && !!project && (
        <NewTaskModal
          projectId={project.id}
          nextPosition={tasks.length}
          onClose={() => setShowNewTask(false)}
          onCreated={load}
        />
      )}

      {!!editTask && !!project && (
        <NewTaskModal
          projectId={project.id}
          nextPosition={tasks.length}
          task={editTask}
          onClose={() => setEditTask(null)}
          onCreated={load}
        />
      )}

      {!!menuTask && (
        <TaskMenuModal
          onClose={() => setMenuTask(null)}
          onEdit={() => setEditTask(menuTask)}
          onDelete={() => setDeleteTask(menuTask)}
        />
      )}

      <DeleteConfirmModal
        visible={!!deleteTask}
        title="Delete this task?"
        body={deleteTask ? `"${deleteTask.title}". This cannot be undone.` : undefined}
        busy={deletingTask}
        onCancel={() => setDeleteTask(null)}
        onConfirm={handleDeleteTask}
      />

      {showNewRequest && !!project && !!currentTeamNumber && (
        <NewPartRequestModal
          teamNumber={currentTeamNumber}
          project={project}
          onClose={() => setShowNewRequest(false)}
          onCreated={load}
        />
      )}

      {!!editRequest && (
        <EditPartRequestModal
          req={editRequest}
          onClose={() => setEditRequest(null)}
          onSaved={load}
        />
      )}

      {showEdit && !!project && !!currentTeamNumber && (
        <ProjectModal
          teamNumber={currentTeamNumber}
          subTeams={subTeams}
          project={project}
          onClose={() => setShowEdit(false)}
          onSaved={load}
        />
      )}

      {showAddLink && (
        <AddProjectLinkModal
          onClose={() => setShowAddLink(false)}
          onSave={handleAddLink}
        />
      )}
    </View>
  )
}
