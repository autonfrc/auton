import { BUTTON_EDGE, BUTTON_FILL } from '../../../lib/buttonStyles'
import { ModalSheet, ModalTitle, ModalBody, ModalFooter, ModalError } from '../../../components/ui/ModalSheet'
import { PageTitle } from '../../../components/ui/PageTitle'
import { DeleteConfirmModal } from '../../../components/ui/DeleteConfirmModal'
import { BarePanel as Panel } from '../../../components/ui/Panel'
import { MONO_LABEL, SANS, BUTTON_TEXT } from '../../../lib/fonts'
import React, { useCallback, useEffect, useState } from 'react'
import { usePageState } from '../../../lib/pageState'
import { Modal, Platform, Pressable, StyleProp, Text, View, ViewStyle } from 'react-native'
import { useSsrSafeWindowDimensions } from '../../../lib/useHydrated'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { supabase } from '../../../lib/supabase'
import { useTeam } from '../../../lib/useTeam'
import { accessOf } from '../../../lib/access'
import { useEventNames } from '../../../lib/useEventNames'
import { useAllTeamAssignments, type Assignment, PRESEASON_KEY } from '../../../lib/useScoutingData'
import { theme } from '../../../lib/theme'
import { matchLabel, matchTitle } from '../../../lib/matchLabel'
import { DataTable, EMPTY_LABEL, EMPTY_TEXT, PageContainer, useTableMode } from '../../../components/ui'
import { FORMER_MEMBER } from '../../../lib/formerMember'
import { PAGE_TITLE, titleInset } from '../../../lib/pageHeader'
import { cv } from '../../../lib/cv'

const IS_WEB = Platform.OS === 'web'
const BG      = '#1A1D23'
const FG      = '#E7ECF2'
const MUTED   = '#8A9099'
const BORDER  = '#2C3540'
const PANEL   = '#21282F'
const BORDER_STR = '#3B4652'
const DANGER  = '#CC3333'
const DANGER_10 = DANGER + '18'
const DANGER_40 = DANGER + '66'



// ── Event dropdown — real <select> on web, Modal option list on native.
// Populated from distinct event_keys already present in this team's
// scouting_assignments, plus "All Events" as the default. Replaces the old
// behavior of filtering by the Competition hub's single globally-selected
// event — this page now controls its own scope. ──────────────────────────
function EventDropdown({ value, options, onChange }: {
  value: string
  options: Array<{ value: string; label: string }>
  onChange: (v: string) => void
}) {
  const [nativeOpen, setNativeOpen] = useState(false)
  const current = options.find((o) => o.value === value) ?? options[0]
  if (IS_WEB) {
    return React.createElement('select', {
      value,
      onChange: (e: any) => onChange(e.target.value),
      style: {
        fontFamily: SANS, fontSize: 13, fontWeight: 600,
        color: cv('var(--fg)', FG), backgroundColor: cv('var(--panel-raised)', '#262E37'),
        border: `1px solid ${cv('var(--border)', BORDER)}`, borderRadius: theme.radius.control,
        padding: '8px 10px', minHeight: 36, minWidth: 160,
      },
    }, options.map((o) => React.createElement('option', { key: o.value, value: o.value }, o.label)))
  }
  return (
    <>
      <Pressable
        onPress={() => setNativeOpen(true)}
        style={{
          flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
          minHeight: 36, paddingHorizontal: 10, borderWidth: 1, borderRadius: theme.radius.control,
          borderColor: cv('var(--border)', BORDER) as any,
          backgroundColor: cv('var(--panel-raised)', '#262E37') as any,
        }}
      >
        <Text style={{ fontFamily: SANS, fontSize: 13, fontWeight: '600', color: cv('var(--fg)', FG) as any }} numberOfLines={1}>
          {current?.label}
        </Text>
      </Pressable>
      <ModalSheet visible={nativeOpen} onClose={() => setNativeOpen(false)}>
            <Panel>
              {options.map((o, i) => (
                <Pressable
                  key={o.value}
                  onPress={() => { onChange(o.value); setNativeOpen(false) }}
                  style={{
                    paddingVertical: 12, paddingHorizontal: 14,
                    borderBottomWidth: i === options.length - 1 ? 0 : 1,
                    borderBottomColor: cv('var(--border)', BORDER) as any,
                  }}
                >
                  <Text style={{ fontFamily: SANS, fontSize: 14, color: (o.value === value ? cv('var(--fg)', FG) : cv('var(--muted)', MUTED)) as any }}>
                    {o.label}
                  </Text>
                </Pressable>
              ))}
            </Panel>
</ModalSheet>
    </>
  )
}

// "20" under the MATCH column on desktop; "Match 20" as a phone card's title.
function MatchCell({ matchKey, style }: { matchKey: string; style: any }) {
  const mode = useTableMode()
  return <Text style={style}>{mode === 'phone' ? matchTitle(matchKey) : matchLabel(matchKey)}</Text>
}

export default function Assignments() {
  const { width: winWidth } = useSsrSafeWindowDimensions()
  // rawEventKey still seeds New/Bulk Assign's target event (a separate
  // concern from which existing assignments this page displays) — kept for
  // those two buttons only, per the note above EventDropdown.
  const { eventKey: rawEventKey } = useLocalSearchParams<{ eventKey: string }>()
  const { currentTeamNumber, currentMembership, loading: teamLoading } = useTeam()
  const [deleteTarget, setDeleteTarget] = useState<Assignment | null>(null)
  const [eventFilter, setEventFilter] = usePageState<string>('assignments:event', 'all', { persist: true })
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [bulkDeleteConfirm, setBulkDeleteConfirm] = useState(false)
  const [bulkDeleting, setBulkDeleting] = useState(false)

  const { assignments: allAssignments, loading, error, reload } = useAllTeamAssignments(currentTeamNumber)

  const distinctEvents = Array.from(new Set(allAssignments.map((a) => a.event_key))).sort()

  const eventNames = useEventNames(currentTeamNumber, distinctEvents)

  const eventOptions = [
    { value: 'all', label: 'All Events' },
    ...distinctEvents
      .map((ek) => ({ value: ek, label: ek === PRESEASON_KEY ? 'Pre-Season' : (eventNames[ek] || ek) }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  ]
  const assignments = eventFilter === 'all'
    ? allAssignments
    : allAssignments.filter((a) => a.event_key === eventFilter)

  useFocusEffect(useCallback(() => { reload() }, [reload]))

  const isAdminOrLead =
    accessOf(currentMembership).manageProjectsScouting
  const isMentor = accessOf(currentMembership).manageProjectsScouting  // scouting assignments: manage_projects_scouting

  const styles = makeStyles()

  if (!teamLoading && !isAdminOrLead) {
    return (
      <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
        <View style={styles.centered}>
          <Text style={styles.body}>Only mentors, and student leads with the projects and scouting permission, can view scouting assignments.</Text>
          <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace('/(app)/competition'))} style={styles.goBackBtn}>
            <Text style={styles.goBackLabel}>Go Back</Text>
          </Pressable>
        </View>
      </View>
    )
  }

  async function deleteAssignment(id: string) {
    await supabase.from('scouting_assignments').delete().eq('id', id)
    reload()
  }

  async function confirmDelete() {
    if (!deleteTarget) return
    const id = deleteTarget.id
    setDeleteTarget(null)
    await deleteAssignment(id)
  }

  function toggleSelected(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function exitSelectMode() {
    setSelectMode(false)
    setSelectedIds(new Set())
  }

  async function confirmBulkDelete() {
    setBulkDeleting(true)
    await supabase.from('scouting_assignments').delete().in('id', Array.from(selectedIds))
    setBulkDeleting(false)
    setBulkDeleteConfirm(false)
    exitSelectMode()
    reload()
  }

  const phone = winWidth > 0 && winWidth < 768
  const actionButtons = (
            <View style={[styles.headerActions, phone && { marginTop: theme.space.s8 }]}>
              <Pressable
                onPress={() => router.push({ pathname: '/(app)/assignments/bulk', params: { eventKey: rawEventKey ?? '' } } as any)}
                style={styles.bulkBtn}
              >
                <Text style={styles.bulkBtnLabel}>BULK ASSIGN</Text>
              </Pressable>
              <Pressable
                onPress={() => router.push({ pathname: '/(app)/assignments/new', params: { eventKey: rawEventKey ?? '' } } as any)}
                style={styles.addBtn}
              >
                <Text style={styles.addBtnLabel}>+ NEW</Text>
              </Pressable>
            </View>
  )

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
      <View style={styles.container}>
        <View style={styles.header}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: winWidth < 768 ? 6 : theme.space.s12, flex: 1, minWidth: 0, paddingLeft: titleInset(winWidth) }}>
            <View style={[styles.headerText, { paddingLeft: 0 }]}>
              <PageTitle title="Assignments" crumbs={[{ label: 'COMPETITION', onPress: () => router.push('/(app)/competition' as any) }]} />
            </View>
          </View>
          {/* On a phone the buttons sit under the event filter, so the title isn't cut. */}
          {isMentor && !phone && actionButtons}
        </View>

        <View style={styles.filterRow}>
          <Text style={styles.filterLabel}>EVENT</Text>
          <EventDropdown value={eventFilter} options={eventOptions} onChange={setEventFilter} />
          {isMentor && assignments.length > 0 && (
            <View style={styles.selectRow}>
              {selectMode && selectedIds.size > 0 && (
                <Pressable onPress={() => setBulkDeleteConfirm(true)} style={styles.selectChip}>
                  <Text style={styles.selectChipLabel}>DELETE SELECTED</Text>
                </Pressable>
              )}
              <Pressable
                onPress={() => (selectMode ? exitSelectMode() : setSelectMode(true))}
                style={styles.selectChip}
              >
                <Text style={styles.selectChipLabel}>{selectMode ? 'CANCEL' : 'SELECT'}</Text>
              </Pressable>
            </View>
          )}
        </View>
        {isMentor && phone && <View style={{ flexDirection: 'row' }}>{actionButtons}</View>}

        {/* Lists rule (owner, 2026-11-12): match, team, scout, event, status. */}
        <PageContainer>
          {!!error && !loading && (
            <View style={styles.centered}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          )}
          <DataTable
            columns={[
              { key: 'match', label: 'MATCH', track: '160px', phone: 'title',
                render: (a) => <MatchCell matchKey={a.match_key} style={styles.matchKey} /> },
              { key: 'team', label: 'TEAM', track: '130px', phone: 'badge',
                render: (a) => <Text style={styles.targetTeam}>{`Team ${a.target_team}`}</Text> },
              { key: 'scout', label: 'SCOUT', track: 'minmax(160px, 1fr)',
                render: (a) => <Text numberOfLines={1} style={styles.scoutName}>{a.profiles?.display_name ?? FORMER_MEMBER}</Text> },
              { key: 'event', label: 'EVENT', track: '280px',
                render: (a) => <Text numberOfLines={1} style={styles.targetTeam}>{a.event_key === PRESEASON_KEY ? 'Pre-Season' : (eventNames[a.event_key] || a.event_key)}</Text> },
              { key: 'status', label: 'STATUS', track: '140px',
                render: (a) => a.status === 'dismissed'
                  ? <View style={styles.dismissedChip}><Text style={styles.dismissedChipLabel}>DISMISSED</Text></View>
                  : <Text style={styles.targetTeam}>Active</Text> },
            ]}
            rows={error ? [] : assignments}
            rowKey={(a) => a.id}
            loading={loading || teamLoading}
            skeletonRows={3}
            actionsWidth={64}
            actions={isMentor ? (a) => (
              <AssignmentAction
                selectMode={selectMode}
                selected={selectedIds.has(a.id)}
                onToggleSelect={() => toggleSelected(a.id)}
                onDelete={() => setDeleteTarget(a)}
              />
            ) : undefined}
            empty={error ? undefined : (
              <View style={{ padding: 20 }}>
                <Text style={[styles.emptyText, { marginBottom: 6 }]}>NO ASSIGNMENTS YET</Text>
                <Text style={styles.emptyHint}>
                  {!isMentor
                    ? 'Your scouting assignments will appear here once a mentor sets them up.'
                    : eventFilter === PRESEASON_KEY
                      ? 'Pre-assign scouts to matches now — enter match keys by hand from a practice schedule or a draft event schedule. These carry over once a real event is selected.'
                      : eventFilter !== 'all'
                        ? 'No assignments for this event yet — try "All Events" or pick a different one above.'
                        : 'Tap "+ New" for a single assignment, or "Bulk Assign" to distribute a whole event at once.'}
                </Text>
              </View>
            )}
          />
        </PageContainer>

        <DeleteConfirmModal
          visible={!!deleteTarget}
          title="Delete this assignment?"
          body={deleteTarget
            ? `${matchLabel(deleteTarget.match_key)} · Team ${deleteTarget.target_team} — ${deleteTarget.profiles?.display_name ?? '(unknown)'}. This cannot be undone.`
            : undefined}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={confirmDelete}
        />

        <DeleteConfirmModal
          visible={bulkDeleteConfirm}
          title={`Delete ${selectedIds.size} ${selectedIds.size === 1 ? 'assignment' : 'assignments'}?`}
          busy={bulkDeleting}
          onCancel={() => setBulkDeleteConfirm(false)}
          onConfirm={confirmBulkDelete}
        />
      </View>
    </View>
  )
}

function AssignmentAction({ selectMode, selected, onToggleSelect, onDelete }: {
  selectMode: boolean; selected: boolean; onToggleSelect: () => void
  onDelete: () => void
}) {
  const styles = makeStyles()
  const [hovered, setHovered] = useState(false)
  return selectMode ? (
    <Pressable
      onPress={onToggleSelect}
      accessibilityLabel={selected ? 'Deselect' : 'Select'}
      style={[styles.selectToggle, selected && styles.selectToggleActive]}
    >
      {selected && <Text style={styles.selectToggleMark}>✓</Text>}
    </Pressable>
  ) : (
    <Pressable
      onPress={onDelete}
      accessibilityLabel="Delete assignment"
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={[styles.deleteBtn, hovered && styles.deleteBtnHovered]}
    >
      <Text style={styles.deleteBtnLabel}>✕</Text>
    </Pressable>
  )
}

// Bordered ghost chip identical to Cancel at rest — only the label text turns
// danger-red on hover/press, never resting, per the app's danger-accent rule.

function makeStyles() {
  return {
    container: { flex: 1 },
    header: {
      minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10,
      flexDirection: 'row' as const,
      alignItems: 'center' as const,
      justifyContent: 'space-between' as const,
      gap: theme.space.s16,
      borderBottomWidth: 1,
      borderBottomColor: cv('var(--border)', BORDER) as any,
    },
    headerText: { flex: 1, minWidth: 0 },
    title: { ...PAGE_TITLE },
    headerActions: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.space.s8, flexShrink: 0 },
    addBtn: {
      minHeight: 44, justifyContent: 'center' as const,
      paddingVertical: 8, paddingHorizontal: 12, borderWidth: 1, borderRadius: theme.radius.control,
      borderColor: cv('var(--border-str)', BORDER_STR) as any,
      backgroundColor: BUTTON_FILL,
    },
    addBtnLabel: { fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, letterSpacing: 0.5, color: cv('var(--fg)', FG) as any },
    bulkBtn: {
      minHeight: 44, justifyContent: 'center' as const,
      paddingVertical: 8, paddingHorizontal: 12, borderWidth: 1, borderRadius: theme.radius.control,
      borderColor: BUTTON_EDGE,
      backgroundColor: BUTTON_FILL,
    },
    bulkBtnLabel: { fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, letterSpacing: 0.5, color: cv('var(--fg)', FG) as any },
    filterRow: {
      flexDirection: 'row' as const, alignItems: 'center' as const, flexWrap: 'wrap' as const,
      gap: theme.space.s12, rowGap: theme.space.s8,
      paddingVertical: theme.space.s12,
      borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
    },
    filterLabel: { fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600' as const, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any },
    selectRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.space.s8, marginLeft: 'auto' as const },
    selectChip: {
      minHeight: 32, justifyContent: 'center' as const,
      paddingVertical: 6, paddingHorizontal: 12, borderWidth: 1, borderRadius: theme.radius.control,
      borderColor: cv('var(--border)', BORDER) as any,
    },
    selectChipLabel: { fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600' as const, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any },
    centered: { flex: 1, justifyContent: 'center' as const, alignItems: 'center' as const, padding: theme.space.s24 },
    // Page edge alignment (A1): the nav wrapper already pads the page.
    listContent: { paddingTop: 20, paddingBottom: theme.space.s48 },
    body: { fontFamily: SANS, fontSize: 15, color: cv('var(--muted)', MUTED) as any, textAlign: 'center' as const },
    goBackBtn: { marginTop: theme.space.s16, paddingVertical: 8, paddingHorizontal: 14, borderWidth: 1, borderRadius: theme.radius.control, borderColor: BUTTON_EDGE, backgroundColor: BUTTON_FILL },
    goBackLabel: { ...BUTTON_TEXT, textTransform: 'uppercase' as const, color: cv('var(--muted)', MUTED) as any },
    errorText: { fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any, marginTop: theme.space.s8 },
    emptyCard: { marginBottom: theme.space.s16 },
    emptyText: { ...EMPTY_LABEL, marginBottom: 6 },
    emptyHint: { ...EMPTY_TEXT },
    assignmentRow: {
      flexDirection: 'row' as const,
      alignItems: 'center' as const,
      paddingVertical: theme.space.s12,
      borderBottomWidth: 1,
      borderColor: cv('var(--border)', BORDER) as any,
      gap: theme.space.s12,
    },
    assignmentLeft: { flex: 1 },
    matchKey: { fontFamily: SANS, fontSize: 15, fontWeight: '600' as const, color: cv('var(--fg)', FG) as any },
    targetTeam: { textTransform: 'uppercase' as const, fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any, marginTop: 2 },
    scoutName: { fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any, flexShrink: 1 },
    dismissedChip: {
      paddingVertical: 3, paddingHorizontal: 8, borderRadius: theme.radius.tag, borderWidth: 1,
      borderColor: cv('var(--border)', BORDER) as any, flexShrink: 0,
    },
    dismissedChipLabel: { fontFamily: MONO_LABEL, fontSize: 10, fontWeight: '600' as const, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any },
    deleteBtn: {
      width: 28, height: 28, alignItems: 'center', justifyContent: 'center',
      borderWidth: 1, backgroundColor: BUTTON_FILL,
      borderColor: BUTTON_EDGE,
      borderRadius: theme.radius.tag,
    },
    deleteBtnHovered: { borderColor: cv('var(--danger)', theme.colors.danger) as any },
    deleteBtnLabel: { color: cv('var(--muted)', theme.colors.textMid) as any, fontSize: 16 },
    selectToggle: {
      width: 28, height: 28, borderRadius: theme.radius.full, borderWidth: 1, backgroundColor: BUTTON_FILL,
      borderColor: BUTTON_EDGE,
      alignItems: 'center' as const, justifyContent: 'center' as const,
    },
    selectToggleActive: {
      borderColor: cv('var(--border-str)', BORDER_STR) as any,
      backgroundColor: cv('var(--panel-raised)', '#262E37') as any,
    },
    selectToggleMark: { fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, color: cv('var(--fg)', FG) as any },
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
      width: 380,
      maxWidth: '100%' as any,
    },
    modalTitle: { fontFamily: SANS, fontSize: 18, fontWeight: '600' as const, color: cv('var(--fg)', FG) as any, marginBottom: theme.space.s16 },
    deleteConfirmBody: { fontFamily: SANS, fontSize: 14, color: cv('var(--muted)', MUTED) as any, marginBottom: theme.space.s8 },
    modalActions: { flexDirection: 'row' as const, gap: theme.space.s12, marginTop: theme.space.s8 },
    modalBtn: { flex: 1, alignItems: 'center' as const, paddingVertical: 12 },
    modalBtnGhost: { borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any },
    modalBtnGhostLabel: { fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, color: cv('var(--muted)', MUTED) as any },
    // A dialog's final destructive confirm: red outline and text at rest, never filled (polish v2).
    modalBtnDanger: { borderWidth: 1, borderColor: cv('var(--danger)', DANGER) as any, backgroundColor: 'transparent' },
    modalBtnDangerLabel: { fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, color: cv('var(--danger)', DANGER) as any },
  }
}
