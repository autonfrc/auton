import { PANEL_TITLE } from '../../../components/ui/Panel'
import { ModalSheet } from '../../../components/ui/ModalSheet'
import { useCloseOnRouteChange } from '../../../lib/routeChange'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  Dimensions,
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
import { router, useLocalSearchParams, useFocusEffect } from 'expo-router'
import { supabase } from '../../../lib/supabase'
import { useTeam } from '../../../lib/useTeam'
import { accessOf } from '../../../lib/access'
import { guardContent, guardContentError } from '../../../lib/contentGuard'
import { fetchCardFiles } from '../../../lib/teamFiles'
import type { TeamFile } from '../../../lib/teamFiles'
import { theme } from '../../../lib/theme'
import { BUTTON_EDGE, BUTTON_FILL, BUTTON_FILL_ACTIVE } from '../../../lib/buttonStyles'
import { FileRow, FileUpload, NoteInput, Panel } from '../../../components/ui'
import { PAGE_TITLE, titleInset } from '../../../lib/pageHeader'
import { CutTitleLine } from '../../../components/ui/CutTitleLine'
import { PageTitle } from '../../../components/ui/PageTitle'
import { MotionModal, useGhostExitRef } from '../../../components/ui/MotionModal'
import { SHEET_SCROLL_WEB } from '../../../components/ui/Modal'
import { cv } from '../../../lib/cv'
import { usePageLoading, usePageState } from '../../../lib/pageState'
type ViewRef_View = React.ComponentRef<typeof View>

const PAGE_HEADER_HEIGHT = theme.layout.pageHeaderHeight  // 72 — shared with sidebar divider
const IS_WEB = Platform.OS === 'web'
const MONO      = theme.fonts.mono
const MONO_BOLD = theme.fonts.monoBold
const SANS      = theme.fonts.sans


// Anchored ⋯ popover portal — same mechanism as chat's MessageMenu.
const ReactDOM = IS_WEB ? require('react-dom') : null

const BG          = '#1A1D23'
const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const BORDER      = '#2C3540'
const BORDER_STR  = '#3B4652'
const LIVE        = '#58A6FF'
const PANEL       = '#21282F'
const PANEL_INSET = '#161A20'
const DANGER      = '#CC3333'

const MUTED_60 = MUTED + '99'
const MUTED_40 = MUTED + '66'
const TEXT_LOW = '#636C78'
const LIVE_40  = LIVE  + '66'
const BG_40    = 'rgba(26,29,35,0.4)'

// Drafting-paper background — same URI as ideas/index.tsx
const GRID_BG_URI =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24'%3E" +
  "%3Cpath d='M 24 0 L 0 0 0 24' fill='none' stroke='%231D2024' stroke-width='0.5' stroke-opacity='0.65'/%3E%3C/svg%3E"

const nativePanelStyle = {
  backgroundColor: PANEL,
  borderWidth: 1 as const,
  borderColor: BORDER,
  borderRadius: theme.radius.panel,
  overflow: 'hidden' as const,
  shadowColor: '#000',
  shadowOffset: { width: 0, height: 4 },
  shadowOpacity: 0.4,
  shadowRadius: 10,
  elevation: 4,
}

// ── Local section panel ───────────────────────────────────────────────────────

function SectionPanel({
  label, right, children, noPad = false, style, fill = false,
}: {
  label: string
  right?: React.ReactNode
  children: React.ReactNode
  noPad?: boolean
  style?: object
  // Web-only: makes the panel a flex column that fills its grid cell's full
  // (viewport-bound) height instead of its own content's natural height —
  // used by the two-column ideas-grid layout (Notes, Comments) so their
  // content can grow via flex:1 instead of pushing the page taller.
  fill?: boolean
}) {
  const labelRow = (
    <View style={{
      flexDirection: 'row', alignItems: 'center',
      paddingHorizontal: 20, paddingVertical: 12,
      borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
      backgroundColor: cv('var(--bg-40)', BG_40) as any,
      ...(fill ? { flexShrink: 0 } : null),
    }}>
      <Text style={{ ...PANEL_TITLE, flex: 1 }}>
        {label}
      </Text>
      {right}
    </View>
  )
  const body = noPad
    ? children
    : <View style={fill ? { paddingTop: 20, paddingHorizontal: 12, flex: 1, minHeight: 0 } as any : { paddingTop: 20, paddingHorizontal: 12 }}>{children}</View>

  if (IS_WEB) {
    return React.createElement('div', {
      className: 'panel',
      style: {
        marginBottom: 16,
        ...(fill ? { display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, minWidth: 0 } : null),
        ...(style as React.CSSProperties),
      },
    }, labelRow, body)
  }
  return (
    <View style={[nativePanelStyle, { marginBottom: 16 }, style as any]}>
      {labelRow}
      {body}
    </View>
  )
}

// ── To-Do row ── local to this screen, replaces the old comments UI.
// Status chip cycles Not Started -> In Progress -> Completed on tap
// (editors only). Draggable via the same bare HTML5 DnD pattern restored on
// Pick Board (card itself is the drag source, no drag handle/indicator).
const STATUS_LABEL: Record<TodoStatus, string> = {
  not_started: 'NOT STARTED', in_progress: 'IN PROGRESS', completed: 'COMPLETED',
}

function TodoStatusChip({ status, onPress, disabled }: { status: TodoStatus; onPress: () => void; disabled: boolean }) {
  const isDone = status === 'completed'
  const isActive = status === 'in_progress'
  const content = (
    <View style={{
      paddingVertical: 8, paddingHorizontal: 10, borderRadius: theme.radius.control, borderWidth: 1,
      borderColor: (isActive ? cv('var(--live)', LIVE) : cv('var(--border)', BORDER)) as any,
    }}>
      <Text style={{
        fontFamily: MONO, fontSize: 10, fontWeight: '600', letterSpacing: 0.5,
        color: (isDone ? cv('var(--fg)', FG) : isActive ? cv('var(--live)', LIVE) : cv('var(--muted)', MUTED)) as any,
        textDecorationLine: isDone ? 'line-through' : 'none',
        ...(isDone ? { textDecorationColor: cv('var(--fg)', FG) as any } : null),
      }}>
        {STATUS_LABEL[status]}
      </Text>
    </View>
  )
  if (disabled) return content
  return <Pressable onPress={(e: any) => { e.stopPropagation?.(); onPress() }}>{content}</Pressable>
}

// Move up/down — plain bordered icon chips, muted, disabled (not hidden) at
// the ends of the list so the row count doesn't shift as items move.
function TodoMoveBtn({ dir, onPress, disabled }: { dir: 'up' | 'down'; onPress: () => void; disabled: boolean }) {
  return (
    <Pressable
      onPress={(e: any) => { e.stopPropagation?.(); onPress() }}
      disabled={disabled}
      style={({ pressed }) => ({
        width: 26, paddingVertical: 8, alignItems: 'center', justifyContent: 'center',
        borderRadius: theme.radius.control, borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any,
        opacity: disabled ? 0.3 : pressed ? 0.7 : 1,
      })}
    >
      <Text style={{ fontFamily: MONO_BOLD, fontSize: 11, color: cv('var(--muted)', MUTED) as any }}>
        {dir === 'up' ? '▲' : '▼'}
      </Text>
    </Pressable>
  )
}

function TodoDotsButton({ onOpenMenu }: { onOpenMenu: (anchor: { top: number; right: number }) => void }) {
  const btnRef = useRef<ViewRef_View>(null)
  function handlePress(e: any) {
    e.stopPropagation?.()
    btnRef.current?.measureInWindow((x: number, y: number, width: number, height: number) => {
      onOpenMenu({ top: y + height + 4, right: Dimensions.get('window').width - (x + width) })
    })
  }
  return (
    <View ref={btnRef} style={{ width: 26, height: 26 }}>
      <Pressable
        onPress={handlePress}
        style={{ position: 'absolute', top: -9, left: -9, right: -9, bottom: -9, alignItems: 'center', justifyContent: 'center' }}
      >
        <View
          pointerEvents="none"
          style={{
            width: 26, height: 26, alignItems: 'center', justifyContent: 'center',
            borderRadius: theme.radius.tag, borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any,
          }}
        >
          <Text style={{ fontFamily: MONO, fontSize: 11, color: cv('var(--muted)', MUTED) as any, letterSpacing: 0.5, lineHeight: 14 }}>
            ⋯
          </Text>
        </View>
      </Pressable>
    </View>
  )
}

type TodoRowProps = {
  todo: IdeaTodo
  isLast: boolean
  canEdit: boolean
  isFirst: boolean
  isDragging: boolean
  isDragOver: boolean
  onCycleStatus: () => void
  onMoveUp: () => void
  onMoveDown: () => void
  onOpenMenu: (anchor: { top: number; right: number }) => void
  onDragStart: (e: any) => void
  onDragEnd: () => void
  onDragOverRow: (e: any) => void
  onDragLeaveRow: (e: any) => void
  onDropRow: (e: any) => void
}

function TodoRow({
  todo: t, isLast, canEdit, isFirst, isDragging, isDragOver,
  onCycleStatus, onMoveUp, onMoveDown, onOpenMenu,
  onDragStart, onDragEnd, onDragOverRow, onDragLeaveRow, onDropRow,
}: TodoRowProps) {
  const rowStyle = {
    flexDirection: 'row' as const, alignItems: 'center' as const, gap: 10,
    paddingVertical: 16, paddingLeft: 8, paddingRight: 16,
    borderRadius: theme.radius.control, minHeight: 52,
    marginTop: isFirst ? 8 : 0,
    marginBottom: isLast ? 0 : 8,
    opacity: isDragging ? 0.5 : 1,
    // CSS outline instead of borderWidth/borderColor — outline renders
    // outside the box (never clipped by a parent's overflow) and this one
    // property covers both the at-rest card border and the white
    // (colors.textHi, not blue — blue is reserved for live/status signals)
    // drag-target highlight, same dragOverRing color choice as Pick Board.
    ...(IS_WEB && { outline: isDragOver ? '1px solid var(--fg)' : '1px solid var(--border-str)', borderRadius: theme.radius.panel } as any),
  }
  const inner = (
    <>
      <TodoStatusChip status={t.status} onPress={onCycleStatus} disabled={!canEdit} />
      <Text
        numberOfLines={2}
        style={{
          fontFamily: SANS, fontSize: 14, lineHeight: 19, flex: 1,
          color: cv('var(--fg)', FG) as any,
        }}
      >
        {t.title}
      </Text>
      {canEdit && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          <TodoMoveBtn dir="up" onPress={onMoveUp} disabled={isFirst} />
          <TodoMoveBtn dir="down" onPress={onMoveDown} disabled={isLast} />
          <TodoDotsButton onOpenMenu={onOpenMenu} />
        </View>
      )}
    </>
  )
  // Web + editor: the whole row is the HTML5 drag source, same bare pattern
  // as Pick Board's CardHeader — no drag handle icon, no visual indicator.
  if (IS_WEB && canEdit) {
    return React.createElement('div', {
      draggable: true,
      onDragStart, onDragEnd,
      onDragOver: onDragOverRow, onDragLeave: onDragLeaveRow, onDrop: onDropRow,
      style: { ...rowStyle, display: 'flex', cursor: isDragging ? 'grabbing' : 'grab' },
    }, inner)
  }
  return <View style={rowStyle}>{inner}</View>
}

// Option row for the To-Do ⋯ anchored popover — same color scheme as the
// meetings 3-dot modal's option rows (schedule.tsx): paddingVertical 14,
// paddingHorizontal 20, SANS 15px, no hover background. Destructive still
// reddens on hover/press only, never resting (meeting's own Rename/Delete
// rows don't do this — added here per explicit spec).
function TodoOptionRow({ label, onPress, last, destructive }: { label: string; onPress: () => void; last?: boolean; destructive?: boolean }) {
  const [hovered, setHovered] = useState(false)
  const color = destructive && hovered ? DANGER : cv('var(--fg)', FG)
  return (
    <Pressable
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={{
        paddingVertical: 14, paddingHorizontal: 20,
        borderBottomWidth: last ? 0 : 1, borderBottomColor: cv('var(--border)', BORDER) as any,
      }}
    >
      <Text style={{ fontFamily: SANS, fontSize: 15, color: color as any }}>{label}</Text>
    </Pressable>
  )
}

// To-Do ⋯ menu — small anchored panel, same surface/border/shadow treatment
// (and portal/outside-click mechanism) as chat's MessageMenu in
// channel/[channelId].tsx. Options inside use TodoOptionRow above.
function TodoMenu({ anchor, onRename, onDelete, onClose }: {
  anchor: { top: number; right: number } | null
  onRename: () => void
  onDelete: () => void
  onClose: () => void
}) {
  useCloseOnRouteChange(true, onClose)
  const panelRef = useRef<ViewRef_View>(null)
  const layerRef = useGhostExitRef()
  useEffect(() => {
    if (!IS_WEB) return
    function handleOutside(e: MouseEvent) {
      const node = panelRef.current as unknown as HTMLElement | null
      if (node && e.target instanceof Node && !node.contains(e.target)) onClose()
    }
    document.addEventListener('mousedown', handleOutside, true)
    return () => document.removeEventListener('mousedown', handleOutside, true)
  }, [onClose])

  if (!anchor) return null

  const panel = (
    <View ref={panelRef} {...({ dataSet: { pop: '1' } } as object)} style={{ position: 'absolute', top: anchor.top, right: anchor.right, minWidth: 150, transformOrigin: 'top right' }}>
      <Panel noPadBody>
        <TodoOptionRow label="Rename" onPress={onRename} />
        <TodoOptionRow label="Delete" onPress={onDelete} last destructive />
      </Panel>
    </View>
  )

  if (IS_WEB && ReactDOM) {
    return ReactDOM.createPortal(
      React.createElement(
        'div',
        { ref: layerRef, 'data-layer': 'pop', 'data-state': 'in', style: { position: 'fixed', inset: 0, pointerEvents: 'none', zIndex: 1000 } },
        React.createElement('div', { style: { pointerEvents: 'auto' } }, panel),
      ),
      document.body,
    )
  }

  return (
    <Modal transparent visible animationType="none" onRequestClose={onClose}>
      {panel}
    </Modal>
  )
}

// Delete confirm button — bordered ghost chip identical to CANCEL at rest;
// only the label turns danger-red on hover/press, never resting. Shared by
// the Delete To-Do and Delete Link confirms (name kept from its original
// To-Do caller).
function TodoDeleteButton({ onPress, disabled, label }: { onPress: () => void; disabled: boolean; label: string }) {
  const [hovered, setHovered] = useState(false)
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={[MODAL_BTN_GHOST, disabled && { opacity: 0.6 }]}
    >
      {({ pressed }: { pressed: boolean }) => (
        <Text style={[MODAL_BTN_GHOST_LABEL, (hovered || pressed) && { color: DANGER }]}>{label}</Text>
      )}
    </Pressable>
  )
}

// ── Quiet destructive controls ────────────────────────────────────────────────
// Muted at rest; danger color on hover (web) or press (native).

// Deletion here always goes through a confirm modal ("Remove link?") — the
// trigger stays neutral at rest and on hover, matching the Delete Card
// icon button (ICON_BTN); the modal is what signals the destructive intent.
function QuietDelBtn({ onPress }: { onPress: () => void }) {
  const [hov, setHov] = useState(false)
  return (
    <Pressable
      style={({ pressed }) => ({
        width: 26, height: 26, borderRadius: theme.radius.tag, borderWidth: 1, backgroundColor: ((hov || pressed) ? BUTTON_FILL_ACTIVE : BUTTON_FILL) as any,
        borderColor: (hov || pressed ? cv('var(--border-str)', BORDER_STR) : BUTTON_EDGE) as any,
        alignItems: 'center' as const, justifyContent: 'center' as const,
        opacity: pressed ? 0.7 : 1,
      })}
      onPress={onPress}
      onHoverIn={() => setHov(true)}
      onHoverOut={() => setHov(false)}
    >
      <Text style={{ fontFamily: MONO_BOLD, fontSize: 10, color: cv('var(--muted)', MUTED) as any }}>✕</Text>
    </Pressable>
  )
}

// ── Link icon ─────────────────────────────────────────────────────────────────

function LinkSvgIcon({ color, size }: { color: string; size: number }) {
  if (!IS_WEB) return <Text style={{ fontFamily: MONO_BOLD, fontSize: 10, color }}>↗</Text>
  return React.createElement('svg', {
    width: size, height: size, viewBox: '0 0 12 12', fill: 'none',
    xmlns: 'http://www.w3.org/2000/svg',
  } as any,
    React.createElement('path', {
      d: 'M5 7.5L7 4.5M4.5 3H3C1.9 3 1 3.9 1 5C1 6.1 1.9 7 3 7H4.5M7.5 3H9C10.1 3 11 3.9 11 5C11 6.1 10.1 7 9 7H7.5',
      stroke: color, strokeWidth: '0.875', strokeLinecap: 'round',
    } as any)
  )
}

// ── Types ─────────────────────────────────────────────────────────────────────

type IdeaCard = {
  id: string
  team_number: number
  name: string
  notes: string | null
  is_general: boolean
  link_count: number
  comment_count: number
}

type IdeaLink = {
  id: string
  card_id: string
  label: string
  url: string
  added_by: string | null
}

type TodoStatus = 'not_started' | 'in_progress' | 'completed'

type IdeaTodo = {
  id: string
  idea_id: string
  team_number: number
  title: string
  status: TodoStatus
  position: number
  created_by: string | null
  created_at: string
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function linkIcon(url: string): string | null {
  if (url.includes('drive.google') || url.includes('docs.google')) return 'DOC'
  if (url.includes('github'))                                        return 'GIT'
  if (url.includes('onshape') || url.includes('grabcad') || url.includes('autodesk')) return 'CAD'
  return null
}

// ── Main screen ───────────────────────────────────────────────────────────────

export default function CardDetail() {
  const { width: screenWidth, height: screenHeight } = useSsrSafeWindowDimensions()
  // This route is statically prerendered (app.json web.output:"static") —
  // useSsrSafeWindowDimensions() has no real viewport to read from during that
  // prerender and returns an SSR default that doesn't match the real
  // client width. isTwoCol/compactBack don't just change
  // styling, they change DOM STRUCTURE (grid div vs fragment, ScrollView
  // vs plain View, row order) — a structural mismatch between the
  // prerendered HTML and the client's first render is exactly what throws
  // React error #418. Gate all three on `mounted` so the very first client
  // render matches the prerendered markup (single-column, no compact back),
  // then switch to the real width-dependent values only after hydration
  // completes — a brief layout settle, never a hydration error.
  const [mounted, setMounted] = useState(false)
  useEffect(() => { setMounted(true) }, [])
  const compactBack = mounted && screenWidth <= 390
  // Matches the .ideas-grid CSS breakpoint — controls the grid's column
  // COUNT only (a cosmetic choice). Whether the PAGE can skip scrolling
  // (fixed height, comments/to-do column scrolls internally instead) is a
  // separate decision — see isRealDesktop below.
  const isTwoCol = mounted && IS_WEB && screenWidth > 860
  // Width alone can't tell a real desktop window apart from a wide-but-
  // short landscape tablet — confirmed on a 1180x820 iPad (11th gen/A16)
  // landscape, which cleared the 860 threshold above and got the fixed,
  // no-page-scroll desktop treatment despite being nowhere near desktop-
  // tall. >=1280 always counts as desktop regardless of height (virtually
  // no real laptop is narrower than that); the 1024-1280 band additionally
  // requires height>=900 — narrowed to just that band because a height-
  // only gate can't work here (a real 1366x768 laptop is shorter than this
  // iPad's 820px, so any height cutoff that excludes the iPad would
  // wrongly exclude that laptop too; 1366 already clears 1280).
  const isRealDesktop = mounted && (screenWidth >= 1280 || (screenWidth >= 1024 && screenHeight >= 900))
  // BottomNav.tsx's root content wrapper now adds paddingHorizontal:16 at
  // every width (sidebar-less branch <768px, sidebar branch >=768px) — this
  // canvas's own unconditional 24px was stacking on top of that everywhere.
  // Always 0 now; BottomNav is the sole source of this inset.
  const canvasPadH = 0
  const { cardId } = useLocalSearchParams<{ cardId: string }>()
  const { currentTeamNumber, currentMembership } = useTeam()

  const [userId, setUserId]     = useState<string | null>(null)
  // Remembered in memory per user and team (lib/pageState.ts): a return visit
  // paints at once and the load below refreshes it (owner, 2026-11-27).
  const [card, setCard]         = usePageState<IdeaCard | null>(`idea:${cardId}:card`, null)
  const [links, setLinks]       = usePageState<IdeaLink[]>(`idea:${cardId}:links`, [])
  const [files, setFiles]       = usePageState<TeamFile[]>(`idea:${cardId}:files`, [])
  // Measured from the first rendered row so the "show 3, scroll for the
  // rest" cap tracks each row's real height instead of a guessed constant.
  const [linkRowHeight, setLinkRowHeight] = useState(52)
  const [fileRowHeight, setFileRowHeight] = useState(60)
  const MAX_FILES = 10
  const [todos, setTodos] = usePageState<IdeaTodo[]>(`idea:${cardId}:todos`, [])
  const [loading, setLoading]   = usePageLoading(`idea:${cardId}`)
  const [error, setError]       = useState<string | null>(null)
  const [isEditor, setIsEditor] = useState(false)

  // Notes — explicit save via NoteInput (see notesSection below)
  const [notes, setNotes] = useState('')
  // Never remembered: the editor waits for this visit's load, or it could open
  // empty and overwrite the saved notes.
  const [notesFor, setNotesFor] = useState<string | null>(null)

  // Rename modal
  const [renameModal, setRenameModal] = useState(false)
  const [newName, setNewName]         = useState('')
  const [renaming, setRenaming]       = useState(false)
  const [renameError, setRenameError] = useState<string | null>(null)

  // Delete card
  const [deleteCardModal, setDeleteCardModal] = useState(false)
  const [deletingCard, setDeletingCard]       = useState(false)
  const [deleteCardError, setDeleteCardError] = useState<string | null>(null)

  // Add link modal
  const [addLinkModal, setAddLinkModal] = useState(false)
  const [linkLabel, setLinkLabel]       = useState('')
  const [linkUrl, setLinkUrl]           = useState('')
  const [addingLink, setAddingLink]     = useState(false)
  const [linkError, setLinkError]       = useState<string | null>(null)

  // Delete link
  const [confirmLinkId, setConfirmLinkId] = useState<string | null>(null)
  const [deletingLink, setDeletingLink]   = useState(false)

  // To-Do — add
  const [addingTodo, setAddingTodo]     = useState(false)
  const [newTodoTitle, setNewTodoTitle] = useState('')
  const [newTodoFocused, setNewTodoFocused] = useState(false)
  const [savingNewTodo, setSavingNewTodo] = useState(false)
  const [newTodoError, setNewTodoError]   = useState<string | null>(null)
  // Shown above the list when a reorder / move / position shift fails.
  const [todoError, setTodoError]         = useState<string | null>(null)

  // To-Do — drag to reorder (same bare HTML5 DnD pattern as Pick Board)
  const [draggingTodoId, setDraggingTodoId] = useState<string | null>(null)
  const [dragOverTodoId, setDragOverTodoId] = useState<string | null>(null)

  // To-Do — ⋯ anchored popover (Rename / Delete) + its two follow-up modals
  const [todoMenuTarget, setTodoMenuTarget] = useState<IdeaTodo | null>(null)
  const [todoMenuAnchor, setTodoMenuAnchor] = useState<{ top: number; right: number } | null>(null)
  const [renameTodoTarget, setRenameTodoTarget] = useState<IdeaTodo | null>(null)
  const [renameTodoTitle, setRenameTodoTitle]   = useState('')
  const [renameTodoFocused, setRenameTodoFocused] = useState(false)
  const [renamingTodo, setRenamingTodo]         = useState(false)
  const [renameTodoError, setRenameTodoError]   = useState<string | null>(null)
  const [deleteTodoTarget, setDeleteTodoTarget] = useState<IdeaTodo | null>(null)
  const [deletingTodo, setDeletingTodo]         = useState(false)

  // Files
  const [filesError, setFilesError] = useState<string | null>(null)

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setUserId(data.user?.id ?? null))
  }, [])

  useEffect(() => {
    const role = currentMembership?.role
    // Implicit editors: adults and holders of manage_projects_scouting (is_idea_editor()).
    const ideasAccess = accessOf(currentMembership)
    if (ideasAccess.isAdult || ideasAccess.manageProjectsScouting) { setIsEditor(true); return }
    if (!userId || !currentTeamNumber) return
    supabase
      .from('idea_members')
      .select('user_id')
      .eq('team_number', currentTeamNumber)
      .eq('user_id', userId)
      .maybeSingle()
      .then(({ data }) => setIsEditor(!!data))
  }, [currentMembership?.role, userId, currentTeamNumber])

  const load = useCallback(async () => {
    if (!cardId || !currentTeamNumber) return
    setLoading(true)
    setError(null)
    const [cardRes, linksRes, todosRes, filesResult] = await Promise.all([
      supabase.from('idea_cards').select('*').eq('id', cardId).single(),
      supabase.from('idea_links').select('*').eq('card_id', cardId).order('added_at', { ascending: true }),
      supabase
        .from('idea_todos')
        .select('id, idea_id, team_number, title, status, position, created_by, created_at')
        .eq('idea_id', cardId)
        .order('position', { ascending: true }),
      fetchCardFiles(cardId, currentTeamNumber)
        .then((data) => ({ data, error: null }))
        .catch((e) => ({ data: null, error: e.message as string })),
    ])
    setLoading(false)
    if (cardRes.error) { setError(cardRes.error.message); return }
    const c = cardRes.data as IdeaCard
    setCard(c)
    setNotes(c.notes ?? '')
    setNotesFor(cardId)
    setLinks((linksRes.data ?? []) as IdeaLink[])
    setTodos((todosRes.data ?? []) as unknown as IdeaTodo[])
    if (filesResult.error) setFilesError(filesResult.error)
    else setFiles(filesResult.data ?? [])
  }, [cardId, currentTeamNumber])

  useFocusEffect(useCallback(() => { load() }, [load]))

  // ── Notes ─────────────────────────────────────────────────────────────────

  async function saveNotes(text: string) {
    if (!cardId) return
    // Throws (after the notice) so NoteInput shows RETRY and keeps the draft
    // rather than reporting SAVED for text that was never stored.
    if (!(await guardContent(text))) throw new Error('Content not allowed')
    const { error: err } = await supabase.from('idea_cards').update({ notes: text || null }).eq('id', cardId)
    if (err) { guardContentError(err); throw err }
    setNotes(text)
  }

  // ── Rename ────────────────────────────────────────────────────────────────

  async function handleRename() {
    const name = newName.trim()
    if (!name || !cardId) return
    if (!(await guardContent(name))) return
    setRenaming(true)
    setRenameError(null)
    const { error: err } = await supabase.from('idea_cards').update({ name }).eq('id', cardId)
    setRenaming(false)
    if (err) { setRenameError(guardContentError(err) ? null : err.message); return }
    setCard((prev) => prev ? { ...prev, name } : prev)
    setRenameModal(false)
  }

  // ── Delete card ───────────────────────────────────────────────────────────

  async function handleDeleteCard() {
    if (!cardId || !card) return
    if (card.is_general) { setDeleteCardError('The General card cannot be deleted.'); return }
    setDeletingCard(true)
    setDeleteCardError(null)
    const { error: err } = await supabase.from('idea_cards').delete().eq('id', cardId)
    setDeletingCard(false)
    if (err) { setDeleteCardError(err.message); return }
    // The card is gone, so there is nothing to go back to on a hard refresh.
    if (router.canGoBack()) router.back()
    else router.replace('/(app)/ideas' as any)
  }

  // ── Links ─────────────────────────────────────────────────────────────────

  async function handleAddLink() {
    const label = linkLabel.trim()
    const url   = linkUrl.trim()
    if (!label || !url || !cardId || !userId) return
    if (!(await guardContent(label))) return
    setAddingLink(true)
    setLinkError(null)
    const { data, error: err } = await supabase
      .from('idea_links')
      .insert({ card_id: cardId, label, url, added_by: userId })
      .select()
      .single()
    setAddingLink(false)
    if (err) { setLinkError(err.message); return }
    setLinks((prev) => [...prev, data as IdeaLink])
    setAddLinkModal(false)
    setLinkLabel('')
    setLinkUrl('')
  }

  async function handleDeleteLink() {
    if (!confirmLinkId) return
    setDeletingLink(true)
    const { error: err } = await supabase.from('idea_links').delete().eq('id', confirmLinkId)
    setDeletingLink(false)
    if (err) return
    setLinks((prev) => prev.filter((l) => l.id !== confirmLinkId))
    setConfirmLinkId(null)
  }

  function openLink(url: string) {
    const full = url.startsWith('http') ? url : `https://${url}`
    Linking.canOpenURL(full).then((ok) => { if (ok) Linking.openURL(full) })
  }

  // ── To-Do ─────────────────────────────────────────────────────────────────

  const STATUS_CYCLE: TodoStatus[] = ['not_started', 'in_progress', 'completed']

  async function addTodo() {
    const title = newTodoTitle.trim()
    if (!title || !cardId || !userId || !currentTeamNumber) return
    if (!(await guardContent(title))) return
    setSavingNewTodo(true)
    setNewTodoError(null)
    // New item lands at position 0; every existing item shifts down by 1.
    const shifted = todos.map((t) => ({ ...t, position: t.position + 1 }))
    // Results are inspected (supabase-js resolves to { error }, it does not reject).
    // Fail BEFORE the insert: inserting at position 0 after a failed shift would
    // leave the new item colliding with an item that never moved.
    const shiftResults = await Promise.all(shifted.map((t) => supabase.from('idea_todos').update({ position: t.position }).eq('id', t.id)))
    const shiftFailed = shiftResults.find((r) => r.error)
    if (shiftFailed?.error) {
      setSavingNewTodo(false)
      setNewTodoError(`Could not make room for the new item: ${shiftFailed.error.message}`)
      await load()
      return
    }
    const { data, error: err } = await supabase
      .from('idea_todos')
      .insert({ idea_id: cardId, team_number: currentTeamNumber, title, position: 0, created_by: userId })
      .select('id, idea_id, team_number, title, status, position, created_by, created_at')
      .single()
    setSavingNewTodo(false)
    if (err) { setNewTodoError(err.message); return }
    setTodos([data as unknown as IdeaTodo, ...shifted])
    setNewTodoTitle('')
    setAddingTodo(false)
  }

  async function cycleTodoStatus(t: IdeaTodo) {
    const next = STATUS_CYCLE[(STATUS_CYCLE.indexOf(t.status) + 1) % STATUS_CYCLE.length]
    const { error: err } = await supabase.from('idea_todos').update({ status: next }).eq('id', t.id)
    if (!err) setTodos((prev) => prev.map((x) => x.id === t.id ? { ...x, status: next } : x))
  }

  async function moveTodo(id: string, direction: 'up' | 'down') {
    const idx = todos.findIndex((t) => t.id === id)
    const otherIdx = direction === 'up' ? idx - 1 : idx + 1
    if (idx === -1 || otherIdx < 0 || otherIdx >= todos.length) return
    const a = todos[idx]
    const b = todos[otherIdx]
    setTodoError(null)
    const moveResults = await Promise.all([
      supabase.from('idea_todos').update({ position: b.position }).eq('id', a.id),
      supabase.from('idea_todos').update({ position: a.position }).eq('id', b.id),
    ])
    const moveFailed = moveResults.find((r) => r.error)
    if (moveFailed?.error) {
      // One of the two swaps may have landed, so re-sync rather than guess.
      await load()
      setTodoError(`Could not move that item: ${moveFailed.error.message}`)
      return
    }
    const updated = [...todos]
    updated[idx] = { ...a, position: b.position }
    updated[otherIdx] = { ...b, position: a.position }
    updated.sort((x, y) => x.position - y.position)
    setTodos(updated)
  }

  // Drag-to-reorder — bare HTML5 DnD, same pattern restored on Pick Board,
  // no visual drag indicator.
  async function reorderTodo(draggedId: string, toIndex: number) {
    const fromIndex = todos.findIndex((t) => t.id === draggedId)
    if (fromIndex === -1 || fromIndex === toIndex) return
    const reordered = [...todos]
    const [moved] = reordered.splice(fromIndex, 1)
    reordered.splice(toIndex, 0, moved)
    const withPositions = reordered.map((t, i) => ({ ...t, position: i }))
    setTodos(withPositions)
    setTodoError(null)
    const results = await Promise.all(withPositions.map((t) => supabase.from('idea_todos').update({ position: t.position }).eq('id', t.id)))
    const failed = results.find((r) => r.error)
    if (failed?.error) {
      // The list was reordered optimistically above; re-sync so it shows what the
      // server actually has, then say so.
      await load()
      setTodoError(`Could not save the new order: ${failed.error.message}`)
    }
  }

  function handleTodoDragStart(e: any, id: string) {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', id)
    setDraggingTodoId(id)
  }
  function handleTodoDragEnd() { setDraggingTodoId(null); setDragOverTodoId(null) }
  function handleTodoDragOver(e: any, id: string) {
    e.preventDefault()
    if (id !== draggingTodoId) setDragOverTodoId(id)
  }
  // dragleave bubbles up from whichever child element the pointer is
  // currently over (status chip, title text, move/dots buttons), not just
  // from the row's own edge — without the relatedTarget-containment check,
  // moving across those children inside the row repeatedly clears the ring
  // a frame after it's set, so it never appears to render.
  function handleTodoDragLeave(e: any, id: string) {
    if (e?.currentTarget && e?.relatedTarget && e.currentTarget.contains(e.relatedTarget)) return
    setDragOverTodoId((prev) => (prev === id ? null : prev))
  }
  function handleTodoDrop(e: any, targetId: string) {
    e.preventDefault()
    const draggedId = e.dataTransfer.getData('text/plain')
    setDraggingTodoId(null)
    setDragOverTodoId(null)
    if (!draggedId || draggedId === targetId) return
    const toIndex = todos.findIndex((t) => t.id === targetId)
    if (toIndex === -1) return
    reorderTodo(draggedId, toIndex)
  }

  function openRenameTodo(t: IdeaTodo) {
    setTodoMenuTarget(null)
    setTodoMenuAnchor(null)
    setRenameTodoTarget(t)
    setRenameTodoTitle(t.title)
    setRenameTodoError(null)
  }

  function openDeleteTodo(t: IdeaTodo) {
    setTodoMenuTarget(null)
    setTodoMenuAnchor(null)
    setDeleteTodoTarget(t)
  }

  async function saveRenameTodo() {
    const title = renameTodoTitle.trim()
    if (!title || !renameTodoTarget) return
    if (!(await guardContent(title))) return
    setRenamingTodo(true)
    setRenameTodoError(null)
    const { error: err } = await supabase.from('idea_todos').update({ title }).eq('id', renameTodoTarget.id)
    setRenamingTodo(false)
    if (err) { setRenameTodoError(err.message); return }
    setTodos((prev) => prev.map((t) => t.id === renameTodoTarget.id ? { ...t, title } : t))
    setRenameTodoTarget(null)
  }

  async function confirmDeleteTodo() {
    if (!deleteTodoTarget) return
    setDeletingTodo(true)
    const { error: err } = await supabase.from('idea_todos').delete().eq('id', deleteTodoTarget.id)
    setDeletingTodo(false)
    if (err) return
    setTodos((prev) => prev.filter((t) => t.id !== deleteTodoTarget.id))
    setDeleteTodoTarget(null)
  }

  // ── Error / not-found guard ───────────────────────────────────────────────

  if (!loading && (error || !card)) {
    return (
      <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
        <View style={{
          height: PAGE_HEADER_HEIGHT, flexShrink: 0,
          flexDirection: 'row', alignItems: 'center',
          backgroundColor: cv('var(--bg)', BG) as any,
          borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
        }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: screenWidth < 768 ? 6 : theme.space.s12, flex: 1, minWidth: 0, paddingLeft: titleInset(screenWidth) }}>
            <PageTitle title="Idea" crumbs={[{ label: 'IDEAS', onPress: () => router.canGoBack() ? router.back() : router.replace('/(app)/ideas' as any) }]} />
          </View>
        </View>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ fontFamily: SANS, fontSize: 14, color: DANGER }}>{error ?? 'Card not found.'}</Text>
        </View>
      </View>
    )
  }

  // ── Section buttons ───────────────────────────────────────────────────────

  const addLinkBtn = isEditor ? (
    // Item 13: identical treatment to FileUpload's chipVariant ("+ Upload
    // File") — same 32px visible chip, colors.border, Krypton mono, fg text.
    // Outer Pressable stays a real 44px touch target (hitSlop doesn't expand
    // the clickable box on web); only the visible chip is 32px.
    <Pressable
      style={({ pressed }) => ({ minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'flex-start', opacity: pressed ? 0.7 : 1 })}
      onPress={() => { setAddLinkModal(true); setLinkLabel(''); setLinkUrl(''); setLinkError(null) }}
    >
      <View style={{ height: 32, justifyContent: 'center', paddingHorizontal: 10, borderWidth: 1, borderRadius: theme.radius.control, borderColor: BUTTON_EDGE, backgroundColor: BUTTON_FILL }}>
        <Text style={[CHIP_LABEL, { color: cv('var(--fg)', FG) as any }]}>+ LINK</Text>
      </View>
    </Pressable>
  ) : undefined

  const uploadBtn = (isEditor && card && currentTeamNumber) ? (
    files.length >= MAX_FILES ? (
      <Text style={{ fontFamily: MONO, fontSize: 10, fontWeight: '600', letterSpacing: 0.5, color: MUTED_60 }}>
        File limit reached ({MAX_FILES}/{MAX_FILES})
      </Text>
    ) : (
      <FileUpload
        teamNumber={currentTeamNumber}
        context="ideas"
        contextId={card.id}
        onUploaded={(file) => setFiles((prev) => [file, ...prev])}
        onError={(msg) => setFilesError(msg)}
        chipVariant
      />
    )
  ) : undefined

  // ── Sections ──────────────────────────────────────────────────────────────

  const notesSection = (
    <SectionPanel key="notes" label="Notes" fill={isRealDesktop}>
      {!card || notesFor !== cardId ? (
        <View style={{ gap: 10 }}>
          <View style={{ height: 14, width: '88%', backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag }} />
          <View style={{ height: 14, width: '65%', backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag }} />
        </View>
      ) : isEditor ? (
        <NoteInput value={notes} onSave={saveNotes} placeholder="Add notes…" minHeight={300} autoExpand={!isRealDesktop} fill={isRealDesktop} alwaysShowChip />
      ) : (
        notes
          ? <Text style={{ fontFamily: SANS, fontSize: 14, color: cv('var(--fg)', FG) as any, lineHeight: 22 }}>{notes}</Text>
          : <Text style={{ fontFamily: SANS, fontSize: 13, color: MUTED_60 }}>No notes yet.</Text>
      )}
    </SectionPanel>
  )

  const linksSection = (
    <SectionPanel key="links" label="Links" right={addLinkBtn} noPad>
      {!card ? (
        <View style={{ paddingHorizontal: 16, paddingVertical: 14 }}>
          <View style={{ height: 40, backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.control }} />
        </View>
      ) : links.length === 0 ? (
        <View style={{ padding: 12 }}>
          <View style={{
            paddingHorizontal: 16, paddingVertical: 14,
            backgroundColor: cv('var(--panel-inset)', PANEL_INSET) as any,
            borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any,
            borderRadius: theme.radius.control,
          }}>
            <Text style={{ fontFamily: SANS, fontSize: 13, color: MUTED_60 }}>No links yet.</Text>
          </View>
        </View>
      ) : (
        <ScrollView style={{ maxHeight: linkRowHeight * 3 }} nestedScrollEnabled showsVerticalScrollIndicator={false}>
          {links.map((link, i) => {
          const icon = linkIcon(link.url)
          return (
            <Pressable
              key={link.id}
              onLayout={i === 0 ? (e) => setLinkRowHeight(e.nativeEvent.layout.height) : undefined}
              style={({ pressed }) => ({
                flexDirection: 'row', alignItems: 'center', gap: 12,
                paddingVertical: 11, paddingHorizontal: 16,
                borderBottomWidth: i < links.length - 1 ? 1 : 0,
                borderBottomColor: cv('var(--border)', BORDER) as any,
                backgroundColor: pressed ? cv('var(--bg)', BG) as any : cv('var(--panel-inset)', PANEL_INSET) as any,
              })}
              onPress={() => openLink(link.url)}
            >
              {/* Icon chip */}
              <View style={{
                width: 26, height: 26, borderRadius: theme.radius.tag, borderWidth: 1,
                borderColor: cv('var(--border)', BORDER) as any,
                backgroundColor: cv('var(--panel)', PANEL) as any,
                alignItems: 'center', justifyContent: 'center', flexShrink: 0,
              }}>
                {icon
                  ? <Text style={{ fontFamily: MONO, fontSize: 10, fontWeight: '600', color: MUTED }}>{icon}</Text>
                  : <LinkSvgIcon color={MUTED} size={12} />
                }
              </View>
              {/* Info */}
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text
                  style={{ fontFamily: SANS, fontSize: 14, fontWeight: '500', color: cv('var(--fg)', FG) as any, marginBottom: 2 }}
                  numberOfLines={1}
                >
                  {link.label}
                </Text>
                <Text
                  style={{ fontFamily: MONO, fontSize: 11, color: MUTED_60, letterSpacing: 0.3 }}
                  numberOfLines={1}
                >
                  {link.url}
                </Text>
              </View>
              {/* Quiet delete */}
              {(isEditor || link.added_by === userId) && (
                <QuietDelBtn onPress={() => setConfirmLinkId(link.id)} />
              )}
            </Pressable>
          )
          })}
        </ScrollView>
      )}
    </SectionPanel>
  )

  const filesSection = (
    <SectionPanel key="files" label="Files" right={uploadBtn} noPad>
      {!!filesError && (
        <View style={{ paddingHorizontal: 16, paddingTop: 12 }}>
          <Text style={{ fontFamily: SANS, fontSize: 12, color: DANGER }}>{filesError}</Text>
        </View>
      )}
      {!card ? (
        <View style={{ paddingHorizontal: 16, paddingVertical: 14 }}>
          <View style={{ height: 40, backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.control }} />
        </View>
      ) : files.length === 0 ? (
        <View style={{ padding: 12 }}>
          <View style={{
            paddingHorizontal: 16, paddingVertical: 14,
            backgroundColor: cv('var(--panel-inset)', PANEL_INSET) as any,
            borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any,
            borderRadius: theme.radius.control,
          }}>
            <Text style={{ fontFamily: SANS, fontSize: 13, color: MUTED_60 }}>No files yet.</Text>
          </View>
        </View>
      ) : (
        <ScrollView style={{ maxHeight: fileRowHeight * 3 + theme.space.s12 * 2 + theme.space.s8 * 2 }} nestedScrollEnabled showsVerticalScrollIndicator={false}>
          <View style={{ padding: 12, gap: 8 }}>
            {files.map((file, i) => (
              <View key={file.id} onLayout={i === 0 ? (e) => setFileRowHeight(e.nativeEvent.layout.height) : undefined}>
                <FileRow
                  file={file}
                  onDeleted={(id) => setFiles((prev) => prev.filter((f) => f.id !== id))}
                />
              </View>
            ))}
          </View>
        </ScrollView>
      )}
    </SectionPanel>
  )

  const addTodoBtn = isEditor ? (
    <Pressable
      style={({ pressed }) => ({ minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'flex-start', opacity: pressed ? 0.7 : 1 })}
      onPress={() => { setAddingTodo(true); setNewTodoTitle(''); setNewTodoError(null) }}
    >
      <View style={{ height: 32, justifyContent: 'center', paddingHorizontal: 10, borderWidth: 1, borderRadius: theme.radius.control, borderColor: BUTTON_EDGE, backgroundColor: BUTTON_FILL }}>
        <Text style={[CHIP_LABEL, { color: cv('var(--fg)', FG) as any }]}>+ NEW ITEM</Text>
      </View>
    </Pressable>
  ) : undefined

  const todosSection = (
    <SectionPanel
      key="todos"
      label="TO-DO"
      right={addTodoBtn}
      noPad
      fill={isRealDesktop}
      style={IS_WEB ? { marginBottom: 0 } as any : undefined}
    >
      {!card ? (
        <View style={{ padding: 20, gap: 10 }}>
          <View style={{ height: 14, width: '55%', backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag }} />
          <View style={{ height: 14, width: '78%', backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag }} />
          <View style={{ height: 14, width: '70%', backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag }} />
        </View>
      ) : (
        <View style={isRealDesktop ? { flex: 1, minHeight: 0 } as any : undefined}>
          {!!todoError && (
            <Text style={{ fontFamily: SANS, fontSize: 12, color: DANGER, paddingHorizontal: 20, paddingTop: 12 }}>
              {todoError}
            </Text>
          )}
          {(() => {
            const list = todos.length === 0 ? (
              <View style={{ padding: 24, alignItems: 'center' }}>
                <Text style={{ fontFamily: SANS, fontSize: 13, color: MUTED_60, textAlign: 'center' }}>
                  No to-do items yet
                </Text>
              </View>
            ) : (
              todos.map((t, i) => (
                <TodoRow
                  key={t.id}
                  todo={t}
                  isLast={i === todos.length - 1}
                  isFirst={i === 0}
                  canEdit={isEditor}
                  isDragging={draggingTodoId === t.id}
                  isDragOver={dragOverTodoId === t.id}
                  onCycleStatus={() => cycleTodoStatus(t)}
                  onMoveUp={() => moveTodo(t.id, 'up')}
                  onMoveDown={() => moveTodo(t.id, 'down')}
                  onOpenMenu={(anchor) => { setTodoMenuTarget(t); setTodoMenuAnchor(anchor) }}
                  onDragStart={(e) => handleTodoDragStart(e, t.id)}
                  onDragEnd={handleTodoDragEnd}
                  onDragOverRow={(e) => handleTodoDragOver(e, t.id)}
                  onDragLeaveRow={(e) => handleTodoDragLeave(e, t.id)}
                  onDropRow={(e) => handleTodoDrop(e, t.id)}
                />
              ))
            )
            return isRealDesktop ? (
              <ScrollView style={{ flex: 1, minHeight: 0 } as any} showsVerticalScrollIndicator={false}>
                {list}
              </ScrollView>
            ) : (
              <View>{list}</View>
            )
          })()}
        </View>
      )}
    </SectionPanel>
  )

  // ── Two-column layout (web) / single column (native) ─────────────────────

  // The .ideas-grid CSS (align-items:stretch, both columns to the row's
  // height) only produces equal-height columns with a working internal
  // scroll on To-Do when the grid itself has a definite height to stretch
  // against — true only in the isRealDesktop, page-doesn't-scroll branch
  // below. isTwoCol alone (page-scroll branch, e.g. landscape iPad) gives
  // the grid an auto/indefinite height, so flex:1 has nothing to resolve
  // against: the columns just take their own natural content height, and
  // To-Do (often the tallest, with many rows) visibly overflows past the
  // Notes/Links/Files column instead of matching it. Falling back to the
  // same single-column stack native uses sidesteps the mismatch entirely.
  const gridContent = IS_WEB && isRealDesktop
    ? React.createElement('div', { className: 'ideas-grid' },
        React.createElement('div', { className: 'ideas-left' },
          notesSection,
          linksSection,
          filesSection,
        ),
        todosSection,
      )
    : <>{notesSection}{linksSection}{filesSection}{todosSection}</>

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
      {/* ── Page header ── */}
      <View style={{
        height: PAGE_HEADER_HEIGHT,
        flexShrink: 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        backgroundColor: cv('var(--bg)', BG) as any,
        borderBottomWidth: 1,
        borderBottomColor: cv('var(--border)', BORDER) as any,
      }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: screenWidth < 768 ? 6 : theme.space.s12, flex: 1, minWidth: 0, paddingLeft: titleInset(screenWidth) }}>
          {/* Back (polish v2): breadcrumb "IDEAS / <card>", phone ‹ chevron;
              same target as the old chip (history back, else Ideas). */}
          <PageTitle
            title={card?.name ?? ''}
            crumbs={[{ label: 'IDEAS', onPress: () => router.canGoBack() ? router.back() : router.replace('/(app)/ideas' as any) }]}
            titleLeft={!card ? <View style={{ height: 18, width: '45%', backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag }} /> : null}
          />
        </View>
        {card && isEditor && (
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Pressable
              style={({ pressed }) => [ICON_BTN, { opacity: pressed ? 0.7 : 1 }]}
              onPress={() => { setNewName(card.name); setRenameError(null); setRenameModal(true) }}
            >
              <RenameIcon color={MUTED} size={15} />
            </Pressable>
            {/* The General card can never be deleted (RLS: idea_cards_delete
                requires NOT is_general) — don't offer a delete flow that
                can only ever fail. */}
            {!card.is_general && (
              <Pressable
                style={({ pressed }) => [ICON_BTN, { opacity: pressed ? 0.7 : 1 }]}
                onPress={() => { setDeleteCardError(null); setDeleteCardModal(true) }}
              >
                <TrashIcon color={MUTED} size={15} />
              </Pressable>
            )}
          </View>
        )}
      </View>

      {/* ── Drafting-paper canvas ── */}
      <View style={[
        { flex: 1, backgroundColor: cv('var(--bg)', BG) as any },
        IS_WEB && ({
          backgroundImage: [
            'linear-gradient(to right, var(--bg) 0, transparent 48px, transparent calc(100% - 48px), var(--bg) 100%)',
            'linear-gradient(to bottom, var(--bg) 0, transparent 48px, transparent calc(100% - 48px), var(--bg) 100%)',
            `url("${GRID_BG_URI}")`,
          ].join(', '),
        } as any),
      ]}>

        {isTwoCol && isRealDesktop ? (
          // Real two-column desktop layout only: the page itself must not
          // scroll — .ideas-grid is viewport-bound height, and the Comments
          // column scrolls internally instead (see SectionPanel's fill
          // prop). isTwoCol alone isn't enough — a wide-but-short landscape
          // tablet (isTwoCol true, isRealDesktop false) still renders this
          // same 2-column grid markup but needs the page to scroll too —
          // see the ScrollView branch below.
          <View style={{ flex: 1, paddingHorizontal: canvasPadH, paddingTop: 20, paddingBottom: 20, width: '100%' }}>
            {gridContent}
          </View>
        ) : (
          <ScrollView
            {...({ dataSet: { wsPage: '1' } } as object)}
            style={{ flex: 1 }}
            contentContainerStyle={{ paddingHorizontal: canvasPadH, paddingTop: 20, paddingBottom: 48, width: '100%' }}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            {/* A card title the header cut with "…", shown whole (owner, 2026-11-15). */}
            <CutTitleLine style={{ marginBottom: 16 }} />
            {gridContent}
          </ScrollView>
        )}
      </View>

      {/* ── Rename modal ── */}
      <ModalSheet visible={renameModal} onClose={() => setRenameModal(false)} title="Rename Card" footer={<>
            <Pressable style={MODAL_BTN_GHOST} onPress={() => setRenameModal(false)}>
              <Text style={MODAL_BTN_GHOST_LABEL}>CANCEL</Text>
            </Pressable>
            <Pressable style={[MODAL_BTN_PRIMARY, renaming && { opacity: 0.6 }]} onPress={handleRename} disabled={renaming}>
              <Text style={MODAL_BTN_PRIMARY_LABEL}>{renaming ? 'SAVING…' : 'SAVE'}</Text>
            </Pressable>
      </>}>
            <TextInput
              style={[MODAL_INPUT, IS_WEB && ({ outline: 'none' } as any)]}
              value={newName}
              onChangeText={setNewName}
              placeholder="Card name"
              placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
              maxLength={100}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={handleRename}
            />
            {!!renameError && <Text style={{ fontFamily: SANS, fontSize: 12, color: DANGER, marginTop: 6 }}>{renameError}</Text>}
      </ModalSheet>

      {/* ── Add link modal ── */}
      <ModalSheet visible={addLinkModal} onClose={() => setAddLinkModal(false)} title="Add Link" footer={<>
            <Pressable style={MODAL_BTN_GHOST} onPress={() => setAddLinkModal(false)}>
              <Text style={MODAL_BTN_GHOST_LABEL}>CANCEL</Text>
            </Pressable>
            <Pressable style={[MODAL_BTN_PRIMARY, addingLink && { opacity: 0.6 }]} onPress={handleAddLink} disabled={addingLink}>
              <Text style={MODAL_BTN_PRIMARY_LABEL}>{addingLink ? 'ADDING…' : 'ADD'}</Text>
            </Pressable>
      </>}>
            <TextInput
              style={[MODAL_INPUT, { marginBottom: 10 }, IS_WEB && ({ outline: 'none' } as any)]}
              value={linkLabel}
              onChangeText={setLinkLabel}
              placeholder="Label (e.g. CAD Model)"
              placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
              maxLength={200}
            />
            <TextInput
              style={[MODAL_INPUT, IS_WEB && ({ outline: 'none' } as any)]}
              value={linkUrl}
              onChangeText={setLinkUrl}
              placeholder="URL"
              placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              maxLength={2000}
            />
            {!!linkError && <Text style={{ fontFamily: SANS, fontSize: 12, color: DANGER, marginTop: 6 }}>{linkError}</Text>}
      </ModalSheet>

      {/* ── New To-Do Item modal — matches Add Link's style exactly (same
          DIALOG surface/border, same MODAL_INPUT + white focus ring +
          outline:none, same ADD/CANCEL chips). ── */}
      <ModalSheet visible={addingTodo} onClose={() => setAddingTodo(false)} title="New To-Do Item" footer={<>
            <Pressable style={MODAL_BTN_GHOST} onPress={() => { setAddingTodo(false); setNewTodoTitle(''); setNewTodoError(null) }}>
              <Text style={MODAL_BTN_GHOST_LABEL}>CANCEL</Text>
            </Pressable>
            <Pressable style={[MODAL_BTN_PRIMARY, savingNewTodo && { opacity: 0.6 }]} onPress={addTodo} disabled={savingNewTodo}>
              <Text style={MODAL_BTN_PRIMARY_LABEL}>{savingNewTodo ? 'ADDING…' : 'ADD'}</Text>
            </Pressable>
      </>}>
            <TextInput
              style={[
                MODAL_INPUT,
                { borderColor: newTodoFocused ? cv('var(--fg)', FG) as any : cv('var(--border)', BORDER) as any },
                IS_WEB && ({ outline: 'none' } as any),
              ]}
              value={newTodoTitle}
              onChangeText={setNewTodoTitle}
              onFocus={() => setNewTodoFocused(true)}
              onBlur={() => setNewTodoFocused(false)}
              placeholder="Item title"
              placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
              maxLength={200}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={addTodo}
            />
            {!!newTodoError && <Text style={{ fontFamily: SANS, fontSize: 12, color: DANGER, marginTop: 6 }}>{newTodoError}</Text>}
      </ModalSheet>

      {/* ── Delete link confirm ── */}
      <ModalSheet visible={!!confirmLinkId} onClose={() => setConfirmLinkId(null)} title="Remove link?" footer={<>
            <Pressable style={MODAL_BTN_GHOST} onPress={() => setConfirmLinkId(null)}>
              <Text style={MODAL_BTN_GHOST_LABEL}>CANCEL</Text>
            </Pressable>
            <TodoDeleteButton onPress={handleDeleteLink} disabled={deletingLink} label={deletingLink ? 'REMOVING…' : 'REMOVE'} />
      </>}>
            <Text style={{ fontFamily: SANS, fontSize: 14, color: cv('var(--muted)', MUTED) as any, lineHeight: 20, marginBottom: 18 }}>
              {confirmLinkId ? `"${links.find((l) => l.id === confirmLinkId)?.label ?? ''}" will be removed.` : ''}
            </Text>
      </ModalSheet>

      {/* ── Delete card confirm ── */}
      <ModalSheet visible={deleteCardModal} onClose={() => setDeleteCardModal(false)} title="Delete card?" footer={<>
            <Pressable style={MODAL_BTN_GHOST} onPress={() => setDeleteCardModal(false)}>
              <Text style={MODAL_BTN_GHOST_LABEL}>CANCEL</Text>
            </Pressable>
            <Pressable style={[MODAL_BTN_DESTRUCTIVE, deletingCard && { opacity: 0.6 }]} onPress={handleDeleteCard} disabled={deletingCard}>
              <Text style={MODAL_BTN_DESTRUCTIVE_LABEL}>{deletingCard ? 'DELETING…' : 'DELETE'}</Text>
            </Pressable>
      </>}>
            <Text style={{ fontFamily: SANS, fontSize: 14, color: cv('var(--muted)', MUTED) as any, lineHeight: 20, marginBottom: 6 }}>
              {`"${card?.name ?? ''}" and all its notes, links, files, and to-do items will be permanently deleted.`}
            </Text>
            {!!deleteCardError && <Text style={{ fontFamily: SANS, fontSize: 12, color: DANGER, marginBottom: 8 }}>{deleteCardError}</Text>}
      </ModalSheet>

      {/* ── To-Do ⋯ menu — anchored popover, same mechanism as chat's
          MessageMenu (portal, measureInWindow, outside-click dismiss). ── */}
      <TodoMenu
        anchor={todoMenuAnchor}
        onRename={() => todoMenuTarget && openRenameTodo(todoMenuTarget)}
        onDelete={() => todoMenuTarget && openDeleteTodo(todoMenuTarget)}
        onClose={() => { setTodoMenuTarget(null); setTodoMenuAnchor(null) }}
      />

      {/* ── Rename To-Do modal ── */}
      <ModalSheet visible={!!renameTodoTarget} onClose={() => setRenameTodoTarget(null)} title="Rename Item" footer={<>
            <Pressable style={MODAL_BTN_GHOST} onPress={() => setRenameTodoTarget(null)}>
              <Text style={MODAL_BTN_GHOST_LABEL}>CANCEL</Text>
            </Pressable>
            <Pressable style={[MODAL_BTN_PRIMARY, renamingTodo && { opacity: 0.6 }]} onPress={saveRenameTodo} disabled={renamingTodo}>
              <Text style={MODAL_BTN_PRIMARY_LABEL}>{renamingTodo ? 'SAVING…' : 'SAVE'}</Text>
            </Pressable>
      </>}>
            <TextInput
              style={[
                MODAL_INPUT,
                { borderColor: renameTodoFocused ? cv('var(--fg)', FG) as any : cv('var(--border)', BORDER) as any },
                IS_WEB && ({ outline: 'none' } as any),
              ]}
              value={renameTodoTitle}
              onChangeText={setRenameTodoTitle}
              onFocus={() => setRenameTodoFocused(true)}
              onBlur={() => setRenameTodoFocused(false)}
              placeholder="Item title"
              placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
              maxLength={200}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={saveRenameTodo}
            />
            {!!renameTodoError && <Text style={{ fontFamily: SANS, fontSize: 12, color: DANGER, marginTop: 6 }}>{renameTodoError}</Text>}
      </ModalSheet>

      {/* ── Delete To-Do confirm — DELETE reddens on press only, never resting. ── */}
      <ModalSheet visible={!!deleteTodoTarget} onClose={() => setDeleteTodoTarget(null)} title="Delete this item?" footer={<>
            <Pressable style={MODAL_BTN_GHOST} onPress={() => setDeleteTodoTarget(null)}>
              <Text style={MODAL_BTN_GHOST_LABEL}>CANCEL</Text>
            </Pressable>
            <TodoDeleteButton onPress={confirmDeleteTodo} disabled={deletingTodo} label={deletingTodo ? 'DELETING…' : 'DELETE'} />
      </>}>

      </ModalSheet>
    </View>
  )
}

// ── Icon components ───────────────────────────────────────────────────────────

function RenameIcon({ color, size }: { color: string; size: number }) {
  if (Platform.OS === 'web') {
    return (
      // @ts-ignore
      <svg width={size} height={size} viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
        {/* @ts-ignore */}
        <path d="M2 12.5H14M9.5 2.5L12.5 5.5L5.5 12.5H2.5V9.5L9.5 2.5Z" stroke={color} strokeWidth="1.17" strokeLinecap="round" strokeLinejoin="round"/>
      </svg>
    )
  }
  return <Text style={{ fontSize: size, color, lineHeight: size + 2 }}>✎</Text>
}

function TrashIcon({ color, size }: { color: string; size: number }) {
  if (Platform.OS === 'web') {
    return (
      // @ts-ignore
      <svg width={size} height={size} viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
        {/* @ts-ignore */}
        <path d="M2 4H14M6 4V2.5H10V4M5 4V13H11V4H5ZM7 6.5V10.5M9 6.5V10.5" stroke={color} strokeWidth="1.17" strokeLinecap="round" strokeLinejoin="round"/>
      </svg>
    )
  }
  return <Text style={{ fontFamily: MONO, fontSize: 10, fontWeight: '600', color }}>DEL</Text>
}

// ── Shared primitive styles ───────────────────────────────────────────────────

const CHIP_LABEL = {
  fontFamily: theme.fonts.mono,
  fontSize: 10,
  fontWeight: '600' as const,
  letterSpacing: 1.2,
  color: cv('var(--muted)', '#8A9099'),
}

// Back-to-Ideas chip specifically. Outer Pressable stays a real 44px touch
// target at every width; the inner View is the visible chip, which compacts
// at <=390px.
const BACK_CHIP_OUTER = { minHeight: 44, minWidth: 44, justifyContent: 'center' as const, alignItems: 'flex-start' as const }
const BACK_CHIP = {
  justifyContent: 'center' as const,
  paddingVertical: 5, paddingHorizontal: 10,
  borderWidth: 1, borderRadius: theme.radius.control,
  borderColor: cv('var(--border)', '#2C3540'),
}
const BACK_CHIP_COMPACT = { height: 28, paddingVertical: 0, paddingHorizontal: 8 }
const BACK_CHIP_LABEL_COMPACT = { fontSize: 11 }

const ICON_BTN = {
  width: 44,
  height: 44,
  borderRadius: theme.radius.control,
  borderWidth: 1,
  borderColor: cv('var(--border)', '#2C3540'),
  alignItems: 'center' as const,
  justifyContent: 'center' as const,
}

const OVERLAY = {
  flex: 1,
  backgroundColor: 'rgba(0,0,0,0.6)',
  justifyContent: 'center' as const,
  alignItems: 'center' as const,
}

const DIALOG = {
  // Never taller than the screen; scrolls instead (live feedback 2026-11-10).
  ...SHEET_SCROLL_WEB,
  backgroundColor: cv('var(--panel)', '#21282F'),
  borderTopWidth: 1,
  borderBottomWidth: 1,
  borderLeftWidth: 1,
  borderRightWidth: 1,
  borderTopColor: cv('var(--border-str)', '#3B4652'),
  borderBottomColor: '#0F1218',
  borderLeftColor: cv('var(--border)', '#2C3540'),
  borderRightColor: cv('var(--border)', '#2C3540'),
  borderRadius: theme.radius.panel,
  padding: 24,
  width: 380,
}

const MODAL_INPUT = {
  backgroundColor: cv('var(--panel-raised)', '#262E37'),
  borderWidth: 1,
  borderColor: cv('var(--border)', '#2C3540'),
  borderRadius: theme.radius.control,
  color: cv('var(--fg)', '#E7ECF2'),
  padding: 12,
  fontFamily: theme.fonts.sans,
  fontSize: 14,
}
const MODAL_INPUT_FOCUSED = { borderColor: cv('var(--fg)', '#E7ECF2') }

// Modal action chips — bordered, sharp corners, never the old white-pill Button.
const MODAL_BTN = {
  flex: 1,
  alignItems: 'center' as const,
  paddingVertical: 12,
  borderWidth: 1,
  borderRadius: theme.radius.control,
}
const MODAL_BTN_LABEL = {
  fontFamily: theme.fonts.mono,
  fontSize: 13,
  fontWeight: '600' as const,
  letterSpacing: 1.0,
}
const MODAL_BTN_GHOST = { ...MODAL_BTN, borderColor: cv('var(--border)', '#2C3540') }
const MODAL_BTN_GHOST_LABEL = { ...MODAL_BTN_LABEL, color: cv('var(--muted)', '#8A9099') }
// Primary is not a live/status signal — neutral bordered chip, distinguished
// from ghost only by a stronger border and brighter text, never blue.
const MODAL_BTN_PRIMARY = { ...MODAL_BTN, borderColor: cv('var(--border-str)', '#3B4652'), backgroundColor: 'transparent' }
const MODAL_BTN_PRIMARY_LABEL = { ...MODAL_BTN_LABEL, color: cv('var(--fg)', '#E7ECF2') }
// A dialog's final destructive confirm: red outline and text at rest, never filled (polish v2).
const MODAL_BTN_DESTRUCTIVE = { ...MODAL_BTN, borderColor: cv('var(--danger)', '#F0524E'), backgroundColor: 'transparent' }
const MODAL_BTN_DESTRUCTIVE_LABEL = { ...MODAL_BTN_LABEL, color: cv('var(--danger)', '#F0524E') }
