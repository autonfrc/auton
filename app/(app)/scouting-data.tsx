import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { fetchEventMatches } from '../../lib/eventReplay'
import { ModalSheet, ModalTitle, ModalBody, ModalFooter, ModalError } from '../../components/ui/ModalSheet'
import { AiNotesNotice } from '../../components/ui/AiNotesNotice'
import { PageTitle } from '../../components/ui/PageTitle'
import { DeleteConfirmModal } from '../../components/ui/DeleteConfirmModal'
import { BarePanel as Panel } from '../../components/ui/Panel'
import { MONO_DATA, MONO_LABEL, SANS, BUTTON_TEXT } from '../../lib/fonts'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { usePageState } from '../../lib/pageState'
import {
  Dimensions,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleProp,
  Text,
  TextInput,
  View,
  ViewStyle,
} from 'react-native'
import { useSsrSafeWindowDimensions } from '../../lib/useHydrated'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { FORMER_MEMBER } from '../../lib/formerMember'
import { PAGE_TITLE, titleInset } from '../../lib/pageHeader'

// Scout-filter value for entries whose scout deleted their account
// (scout_id is NULL since migration 143); they group under "Former member".
const FORMER_SCOUT_KEY = 'former'
import { useTeam } from '../../lib/useTeam'
import { accessOf } from '../../lib/access'
import { csvCell } from '../../lib/csv'
import { saveTextFile } from '../../lib/saveTextFile'
import { guardContent, collectStrings } from '../../lib/contentGuard'
import { useEventNames } from '../../lib/useEventNames'
import { useScoutingEntries, PRESEASON_KEY } from '../../lib/useScoutingData'
import type { ScoutingEntry, ScoutMode } from '../../lib/useScoutingData'
import { useSeasonConfig } from '../../lib/useSeasonConfig'
import { useTeamFormVersions } from '../../lib/useTeamFormVersions'
import { csvColumns, csvValue, viewOfEntry, type EntryView } from '../../lib/formEntry'
import { FieldInput, PathThumb, type FieldValue } from '../../components/matchform/FieldInput'
import type { SeasonConfigSections } from '../../lib/useSeasonConfig'
import {
  buildFieldMap, fieldLabelFor, formatFieldValue, computeSectionScore, summarize,
  type Summary,
} from '../../lib/scoutingScoring'
import { theme } from '../../lib/theme'
import { matchLabel } from '../../lib/matchLabel'
import { EMPTY_LABEL, EMPTY_TEXT, ScoutingField, SectionLabel, SkeletonBar, Spinner } from '../../components/ui'
import { cv } from '../../lib/cv'
type ViewRef_View = React.ComponentRef<typeof View>

const IS_WEB = Platform.OS === 'web'
const BG          = '#1A1D23'
const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const MUTED_50    = MUTED + '80'
const BORDER      = '#2C3540'
const BORDER_STR  = '#3B4652'
const LIVE        = '#58A6FF'
const PANEL_INSET = '#161A20'
const SURFACE_ALT = '#262E37'
const TEXT_LOW    = '#636C78'



type TBAMatch = {
  key: string
  comp_level: string
  match_number: number
  alliances: {
    red: { score: number; team_keys: string[] }
    blue: { score: number; team_keys: string[] }
  } | null
}

// ── Sort ──────────────────────────────────────────────────────────────────

type SortKey = 'match' | 'recent' | 'auto' | 'teleop' | 'total' | 'avgTotal'

const SORT_OPTIONS: Array<{ key: SortKey; label: string }> = [
  { key: 'match',    label: 'MATCH #' },
  { key: 'recent',   label: 'RECENT' },
  { key: 'auto',     label: 'BEST AUTO' },
  { key: 'teleop',   label: 'BEST TELEOP' },
  { key: 'total',    label: 'BEST TOTAL' },
  { key: 'avgTotal', label: 'AVG TOTAL' },
]

function sortEntries<T extends { match_key: string; target_team: number; created_at: string; data: Record<string, unknown> }>(
  entries: T[], sortBy: SortKey, viewOf: (e: T) => EntryView | null,
): T[] {
  // Each entry is scored with the form it was saved with (lib/formEntry.ts).
  const score = (e: T, sec: 'auto' | 'teleop' | 'endgame') => {
    const v = viewOf(e)
    return v ? computeSectionScore(v.sections[sec], v.data, v.scoring) : 0
  }
  const scored = entries.map((e) => ({
    entry: e,
    autoScore: score(e, 'auto'),
    teleopScore: score(e, 'teleop'),
    endgameScore: score(e, 'endgame'),
  }))
  const totalOf = (s: typeof scored[number]) => s.autoScore + s.teleopScore + s.endgameScore

  if (sortBy === 'avgTotal') {
    // Groups by team: every entry for a team sorts by that team's AVERAGE
    // total across all its entries, not each entry's own single-match
    // score — surfaces the best-performing teams first, entries and all.
    const totalsByTeam = new Map<number, number[]>()
    for (const s of scored) {
      const arr = totalsByTeam.get(s.entry.target_team) ?? []
      arr.push(totalOf(s))
      totalsByTeam.set(s.entry.target_team, arr)
    }
    const avgFor = (team: number) => {
      const arr = totalsByTeam.get(team) ?? []
      return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0
    }
    scored.sort((a, b) =>
      avgFor(b.entry.target_team) - avgFor(a.entry.target_team)
      || a.entry.target_team - b.entry.target_team,
    )
    return scored.map((s) => s.entry)
  }

  switch (sortBy) {
    case 'recent':
      scored.sort((a, b) => new Date(b.entry.created_at).getTime() - new Date(a.entry.created_at).getTime())
      break
    case 'auto':
      scored.sort((a, b) => b.autoScore - a.autoScore)
      break
    case 'teleop':
      scored.sort((a, b) => b.teleopScore - a.teleopScore)
      break
    case 'total':
      scored.sort((a, b) => totalOf(b) - totalOf(a))
      break
    case 'match':
    default:
      scored.sort((a, b) => Number(matchLabel(a.entry.match_key)) - Number(matchLabel(b.entry.match_key)))
      break
  }
  return scored.map((s) => s.entry)
}

// ── Capability heuristics — season-agnostic (never hardcode a game/field id;
// per CLAUDE.md non-negotiable #7). Scans the config's own field labels/values
// instead of literal field ids, so a future season's config just needs to
// keep calling things "defense" / using "climb" in an endgame option label —
// no code change needed here when the season rolls over. ──────────────────
function hasClimb(sections: SeasonConfigSections | null, data: Record<string, unknown>): boolean {
  if (!sections) return false
  return sections.endgame.some((f) => {
    if (f.type !== 'enum') return false
    const val = data[f.id]
    return typeof val === 'string' && val.toLowerCase().includes('climb')
  })
}
function playedDefense(sections: SeasonConfigSections | null, data: Record<string, unknown>): boolean {
  if (!sections) return false
  const allFields = [...sections.auto, ...sections.teleop, ...sections.endgame, ...sections.meta]
  return allFields.some((f) => {
    if (!f.label.toLowerCase().includes('defense')) return false
    const val = data[f.id]
    if (f.type === 'boolean') return val === true
    if (typeof val === 'string') return val.trim() !== '' && val.toLowerCase() !== 'none'
    return false
  })
}

type CapabilityKey = 'hasAuto' | 'hasClimb' | 'defense'
const CAPABILITY_OPTIONS: Array<{ key: CapabilityKey; label: string }> = [
  { key: 'hasAuto',  label: 'HAS AUTO' },
  { key: 'hasClimb', label: 'HAS CLIMB' },
  { key: 'defense',  label: 'DEFENSE PLAYED' },
]

const MODE_CHIP_LABEL: Record<ScoutMode, string> = { assigned: 'ASSIGNED', structured: 'STRUCTURED', free: 'FREE' }

// ── Filter dropdown: an AUTON chip that opens a short option list (owner,
// 2026-11-19: no plain browser <select>), the same on web and native. ──
function FilterDropdown({ label, value, options, onChange }: {
  label: string
  value: string
  options: Array<{ value: string; label: string }>
  onChange: (v: string) => void
}) {
  const [nativeOpen, setNativeOpen] = useState(false)
  const current = options.find((o) => o.value === value) ?? options[0]
  return (
    <View style={{ gap: 4 }}>
      {!!label && (
        <Text style={{
          fontFamily: MONO_LABEL, fontSize: 10, fontWeight: '600', letterSpacing: 0.5,
          color: cv('var(--muted)', MUTED) as any, textTransform: 'uppercase',
        }}>
          {label}
        </Text>
      )}
      {(
        <>
          <Pressable
            onPress={() => setNativeOpen(true)}
            accessibilityRole="button"
            style={{
              flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8,
              minHeight: 36, minWidth: 150, paddingHorizontal: 10, borderWidth: 1, borderRadius: theme.radius.control,
              borderColor: BUTTON_EDGE, backgroundColor: BUTTON_FILL,
            }}
          >
            <Text style={{ ...BUTTON_TEXT, color: cv('var(--fg)', FG) as any }} numberOfLines={1}>
              {(current?.label ?? '').toUpperCase()}
            </Text>
            <Text style={{ ...BUTTON_TEXT, color: cv('var(--muted)', MUTED) as any }}>▾</Text>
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
      )}
    </View>
  )
}

function SortChip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={{
        minHeight: 44, justifyContent: 'center',
        paddingVertical: 6, paddingHorizontal: 10, borderRadius: theme.radius.control, borderWidth: 1,
        borderColor: active ? cv('var(--live-40)', LIVE + '66') as any : BUTTON_EDGE,
        backgroundColor: BUTTON_FILL,
      }}
    >
      <Text style={{
        fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5,
        color: active ? cv('var(--fg)', FG) as any : cv('var(--muted)', MUTED) as any,
      }}>
        {label}
      </Text>
    </Pressable>
  )
}

// ── Compact field readout — expanded-card grid cell ─────────────────────────

// Flat charcoal inset — colors.surfaceAlt (--panel-raised) only, never
// PANEL_INSET here: that token leans measurably bluer than the rest of the
// on-token neutrals (confirmed by RGB ratio), which read as a blue-grey haze
// against this page's otherwise monochrome cells.
function FieldReadout({ label, value }: { label: string; value: string }) {
  return (
    <View style={{
      flexBasis: '48%', flexGrow: 1, minWidth: 120,
      padding: 10, borderRadius: theme.radius.control, borderWidth: 1,
      backgroundColor: cv('var(--panel-raised)', theme.colors.surfaceAlt) as any,
      borderColor: cv('var(--border)', BORDER) as any,
    }}>
      <Text style={{
        fontFamily: MONO_LABEL, fontSize: 10, fontWeight: '600', letterSpacing: 0.5,
        color: cv('var(--muted)', MUTED) as any, textTransform: 'uppercase', marginBottom: 4,
      }}>
        {label}
      </Text>
      <Text style={{ fontFamily: MONO_DATA, fontSize: 15, fontWeight: '700', color: cv('var(--fg)', FG) as any }} numberOfLines={2}>
        {value}
      </Text>
    </View>
  )
}

function SummaryCell({ label, value }: { label: string; value: string }) {
  // At least 120px each: four across on a wide card, two per row on a phone,
  // so values and labels are never cut to a few letters (owner, 2026-11-12).
  return (
    <View style={{
      flexGrow: 1, flexShrink: 1, flexBasis: 120, minWidth: 0, padding: 10, borderRadius: theme.radius.control, borderWidth: 1,
      backgroundColor: cv('var(--panel-raised)', theme.colors.surfaceAlt) as any,
      borderColor: cv('var(--border)', BORDER) as any,
    }}>
      <Text style={{
        fontFamily: MONO_LABEL, fontSize: 10, fontWeight: '600', letterSpacing: 0.5,
        color: cv('var(--muted)', MUTED) as any, textTransform: 'uppercase', marginBottom: 4,
      }} numberOfLines={1}>
        {label}
      </Text>
      <Text style={{
        fontFamily: MONO_DATA, fontSize: 16, fontWeight: '700',
        color: cv('var(--fg)', FG) as any,
      }} numberOfLines={2}>
        {value}
      </Text>
    </View>
  )
}

// ── Entry card overflow menu — local to this screen (see CLAUDE.md: no
// shared cross-surface context-menu component; each surface owns its own
// trigger mechanism, only the visual style — Panel surface, hairlines,
// hover-lighten, destructive-red-on-hover-only — is shared by convention). ──

function DotsButton({ onPress }: { onPress: () => void }) {
  // Outer Pressable is the real 44px hit target — inner View keeps the
  // visible chip at its designed 26x26 size (hitSlop doesn't expand the
  // actual clickable box on web).
  return (
    <Pressable
      onPress={(e: any) => { e.stopPropagation?.(); onPress() }}
      style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}
    >
      <View
        pointerEvents="none"
        style={{
          width: 26, height: 26, alignItems: 'center', justifyContent: 'center',
          borderRadius: theme.radius.tag, borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any,
        }}
      >
        <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any, letterSpacing: 0.5, lineHeight: 14 }}>
          ⋯
        </Text>
      </View>
    </Pressable>
  )
}

function EntryMenuItem({ label, onPress, last }: { label: string; onPress: () => void; last?: boolean }) {
  const [hovered, setHovered] = useState(false)
  const color = cv('var(--fg)', FG)
  return (
    <Pressable
      onPress={(e: any) => { e.stopPropagation?.(); onPress() }}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={{
        paddingVertical: 10, paddingHorizontal: 14,
        borderBottomWidth: last ? 0 : 1, borderBottomColor: cv('var(--border)', BORDER) as any,
        backgroundColor: hovered ? cv('var(--panel-raised)', theme.colors.surfaceAlt) as any : 'transparent',
      }}
    >
      <Text style={{ fontFamily: SANS, fontSize: 13, color: color as any }}>{label}</Text>
    </Pressable>
  )
}

// Renders through a root-level Modal rather than a plain absolutely-positioned
// View — a popover nested inside a card can end up painted under a sibling
// row (e.g. the summary readout row) depending on how the surrounding
// stacking context resolves; Modal mounts at the root so it always paints on
// top. `anchor` is measured from the ⋯ button via measureInWindow.
function EntryMenu({ anchor, canEdit, canDelete, onEdit, onDelete, onClose }: {
  anchor: { top: number; right: number } | null
  canEdit: boolean; canDelete: boolean; onEdit: () => void; onDelete: () => void; onClose: () => void
}) {
  return (
    <ModalSheet visible={true} onClose={onClose}>
            <Panel>
              {canEdit && <EntryMenuItem label="Edit" onPress={onEdit} last={!canDelete} />}
              {canDelete && <EntryMenuItem label="Delete" onPress={onDelete} last />}
            </Panel>
</ModalSheet>
  )
}

const SECTION_ORDER: Array<keyof SeasonConfigSections> = ['auto', 'teleop', 'endgame', 'meta']
const SECTION_LABELS: Record<keyof SeasonConfigSections, string> = {
  auto: 'Auto', teleop: 'Teleop', endgame: 'Endgame', meta: 'Meta',
}

type MatchResult = { alliance: 'red' | 'blue'; won: boolean; score: number } | null

type EntryCardProps = {
  item: ScoutingEntry
  result: MatchResult
  scout: string
  shortMatch: string
  expanded: boolean
  editing: boolean
  summary: Summary | null
  canEdit: boolean
  canDelete: boolean
  menuOpen: boolean
  sections: SeasonConfigSections | null
  draftData: Record<string, number | boolean | string> | null
  /** The entry read with its own form (version or season config). */
  view: EntryView | null
  editError: string | null
  savingEdit: boolean
  styles: ReturnType<typeof makeStyles>
  onToggleExpand: () => void
  onOpenMenu: () => void
  onCloseMenu: () => void
  onStartEdit: () => void
  onRequestDelete: () => void
  onCancelEdit: () => void
  onSaveEdit: () => void
  onDraftChange: (id: string, val: number | boolean | string) => void
}

// ⋯ appears on row hover (web) / long-press (native) — not always visible.
function EntryCard({
  item, result, scout, shortMatch, expanded, editing, summary, canEdit, canDelete, menuOpen,
  sections, draftData, view, editError, savingEdit, styles,
  onToggleExpand, onOpenMenu, onCloseMenu, onStartEdit, onRequestDelete, onCancelEdit, onSaveEdit, onDraftChange,
}: EntryCardProps) {
  const [hovered, setHovered] = useState(false)
  const hoverProps = IS_WEB ? { onMouseEnter: () => setHovered(true), onMouseLeave: () => setHovered(false) } : {}
  const canOpenMenu = !editing && (canEdit || canDelete)
  const showDots = canOpenMenu && (IS_WEB ? (hovered || menuOpen) : true)

  const anchorRef = useRef<ViewRef_View>(null)
  const [menuAnchor, setMenuAnchor] = useState<{ top: number; right: number } | null>(null)

  function openMenuAt() {
    anchorRef.current?.measureInWindow((x, y, width, height) => {
      setMenuAnchor({ top: y + height + 4, right: Dimensions.get('window').width - (x + width) })
    })
    onOpenMenu()
  }

  return (
    <Pressable
      style={styles.entryCard}
      onPress={() => { if (editing) return; onToggleExpand() }}
      onLongPress={() => { if (!IS_WEB && canOpenMenu) openMenuAt() }}
      {...hoverProps}
    >
      <View style={styles.entryHeader}>
        <View style={{ flex: 1 }}>
          <Text style={styles.teamTitleBig}>Team {item.target_team}</Text>
          <Text style={styles.matchNumSmall}>Match {shortMatch}</Text>
        </View>
        <View style={styles.entryRight}>
          {result && (
            <View style={[
              styles.resultBadge,
              result.alliance === 'red' ? styles.redBadge : styles.blueBadge,
              result.won && styles.wonBadge,
            ]}>
              <Text style={styles.resultText}>
                {result.won ? 'W' : 'L'} · {result.score}
              </Text>
            </View>
          )}
          <Text style={styles.scoutName}>{scout}</Text>
          <View style={styles.modeChip}>
            <Text style={styles.modeChipLabel}>{MODE_CHIP_LABEL[item.scout_mode]}</Text>
          </View>
        </View>
        {canOpenMenu && (
          <View ref={anchorRef} style={{ width: 32, alignItems: 'flex-end', justifyContent: 'center' }}>
            {showDots && <DotsButton onPress={openMenuAt} />}
          </View>
        )}
      </View>

      {menuOpen && (
        <EntryMenu
          anchor={menuAnchor}
          canEdit={canEdit}
          canDelete={canDelete}
          // Reset `hovered` on every dismiss path (action selected or
          // click-away), not just menuOpen — a real mouseleave on the row
          // isn't guaranteed to fire while the cursor is over the popover
          // (portaled outside the row's DOM subtree), which would otherwise
          // leave `showDots` waiting on hover state that may be stale.
          onEdit={() => { onCloseMenu(); setHovered(false); onStartEdit() }}
          onDelete={() => { onCloseMenu(); setHovered(false); onRequestDelete() }}
          onClose={() => { onCloseMenu(); setHovered(false) }}
        />
      )}

      {summary && (
        <View style={styles.dataRow}>
          <SummaryCell label="Auto" value={String(summary.autoScore)} />
          <SummaryCell label="Teleop" value={String(summary.teleopScore)} />
          <SummaryCell label="Endgame" value={summary.endgameResult} />
          <SummaryCell label={summary.notableLabel} value={summary.notableValue} />
        </View>
      )}

      {expanded && sections && (
        <View style={{ marginTop: theme.space.s12, gap: theme.space.s12 }}>
          {SECTION_ORDER.map((secKey) => {
            const fields = sections[secKey]
            if (fields.length === 0) return null
            return (
              <View key={secKey}>
                <Text style={styles.expandSectionLabel}>{view?.def && secKey === 'meta' ? 'After the Match' : SECTION_LABELS[secKey]}</Text>
                {editing && draftData && view?.def ? (
                  // An entry saved with a form version is edited in that version's fields.
                  <View style={{ gap: 18 }}>
                    {(view.def.sections.find((x) => x.id === (secKey === 'meta' ? 'after' : secKey))?.fields ?? []).some((f) => f.type === 'text') && <AiNotesNotice />}
                    {(view.def.sections.find((x) => x.id === (secKey === 'meta' ? 'after' : secKey))?.fields ?? []).map((f) => (
                      <FieldInput key={f.id} field={f} value={draftData[f.id] as FieldValue}
                        onChange={(v) => onDraftChange(f.id, v as never)} />
                    ))}
                  </View>
                ) : editing && draftData ? (
                  <View>
                    {fields.some((f) => f.type === 'text') && <AiNotesNotice style={{ marginBottom: theme.space.s16 }} />}
                    {fields.map((f) => (
                      <ScoutingField
                        key={f.id}
                        field={f}
                        value={draftData[f.id] ?? (f.type === 'boolean' ? false : f.type === 'counter' || f.type === 'rating' ? 0 : '')}
                        onChange={onDraftChange}
                      />
                    ))}
                  </View>
                ) : (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.s8 }}>
                    {fields.map((f) => view?.paths[f.id]
                      ? <PathThumb key={f.id} label={f.label} value={view.paths[f.id]} />
                      : <FieldReadout key={f.id} label={f.label} value={formatFieldValue(f, (view?.data ?? item.data)[f.id])} />)}
                  </View>
                )}
              </View>
            )
          })}

          {editing && (
            <View>
              {!!editError && <Text style={styles.errorText}>{editError}</Text>}
              <View style={{ flexDirection: 'row', gap: theme.space.s8, marginTop: theme.space.s4 }}>
                <Pressable onPress={(e) => { e.stopPropagation?.(); onCancelEdit() }} style={styles.cancelBtn}>
                  <Text style={styles.cancelBtnLabel}>CANCEL</Text>
                </Pressable>
                <Pressable
                  onPress={(e) => { e.stopPropagation?.(); onSaveEdit() }}
                  disabled={savingEdit}
                  style={[styles.saveBtn, savingEdit && styles.saveBtnDisabled]}
                >
                  {savingEdit ? <Spinner size="small" /> : <Text style={styles.saveBtnLabel}>SAVE CHANGES</Text>}
                </Pressable>
              </View>
            </View>
          )}
        </View>
      )}

      {!editing && (
        <View style={{ alignItems: 'center', marginTop: theme.space.s8 }} accessibilityLabel={expanded ? 'Collapse' : 'Show every answer'}>
          <View style={{ transform: [{ rotate: expanded ? '-90deg' : '90deg' }] }}>
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 15, lineHeight: 15, color: cv('var(--muted)', MUTED) as any }}>›</Text>
          </View>
        </View>
      )}
    </Pressable>
  )
}

export default function ScoutingData() {
  const { eventKey: rawEventKey, entry: entryParam } = useLocalSearchParams<{ eventKey: string; entry?: string }>()
  const { width: screenWidth } = useSsrSafeWindowDimensions()
  const compactTitle = screenWidth <= 390
  const { currentTeamNumber, currentMembership, loading: teamLoading } = useTeam()
  const [filterTeam, setFilterTeam] = useState('')
  const [filterFocused, setFilterFocused] = useState(false)
  const [matches, setMatches] = useState<TBAMatch[]>([])
  const [matchesLoading, setMatchesLoading] = useState(false)
  // Open card, sort and scout filter are remembered (lib/pageState.ts).
  const [expandedId, setExpandedId] = usePageState<string | null>('scoutdata:expanded', null)
  const [sortBy, setSortBy] = usePageState<SortKey>('scoutdata:sort', 'match', { persist: true })
  const [userId, setUserId] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draftData, setDraftData] = useState<Record<string, number | boolean | string> | null>(null)
  const [savingEdit, setSavingEdit] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<ScoutingEntry | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [cancelBtnHovered, setCancelBtnHovered] = useState(false)
  const [deleteBtnHovered, setDeleteBtnHovered] = useState(false)
  const [openMenuId, setOpenMenuId] = useState<string | null>(null)

  // Event filter defaults to whatever event this screen was opened from (if
  // any); the dropdown itself is populated from the full fetched set below,
  // independent of the Competition hub's own globally-selected event.
  const [eventFilter, setEventFilter] = useState<string>(rawEventKey || 'all')
  const [scoutFilter, setScoutFilter] = usePageState<string>('scoutdata:scout', '')
  const [capabilityFilters, setCapabilityFilters] = useState<Set<CapabilityKey>>(new Set())

  function toggleCapabilityFilter(key: CapabilityKey) {
    setCapabilityFilters((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key); else next.add(key)
      return next
    })
  }

  const isAdminOrLead = accessOf(currentMembership).manageProjectsScouting

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setUserId(data.user?.id ?? null))
  }, [])

  // Escape dismisses whichever card's ⋯ menu is open.
  useEffect(() => {
    if (!IS_WEB || !openMenuId) return
    function onKey(e: KeyboardEvent) { if (e.key === 'Escape') setOpenMenuId(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openMenuId])

  const targetTeamNum = filterTeam.trim() ? parseInt(filterTeam.trim(), 10) : NaN
  const targetTeam = isNaN(targetTeamNum) ? undefined : targetTeamNum

  // Fetches every entry for the team, no event filter — the event dropdown,
  // team search, mode filters, and capability filters are all applied
  // client-side below over this one fetched set, same as sort already was.
  const { entries, loading, error, reload } = useScoutingEntries(currentTeamNumber)

  // Deep link from the Scouting Leaderboard (owner, 2026-11-19): ?entry=<id>
  // clears the filters, opens that entry, scrolls to it and outlines it briefly.
  const [highlightId, setHighlightId] = useState<string | null>(null)
  const handledEntry = React.useRef<string | null>(null)
  useEffect(() => {
    const id = typeof entryParam === 'string' ? entryParam : null
    if (!id || handledEntry.current === id || !entries.some((e) => e.id === id)) return
    handledEntry.current = id
    setEventFilter('all'); setScoutFilter(''); setFilterTeam(''); setCapabilityFilters(new Set())
    setExpandedId(id); setHighlightId(id)
    if (IS_WEB) setTimeout(() => document.getElementById(`entry-${id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 150)
    const t = setTimeout(() => setHighlightId(null), 2400)
    return () => clearTimeout(t)
  }, [entryParam, entries])
  const { config: seasonConfig } = useSeasonConfig()
  const sections = seasonConfig?.config.sections ?? null
  const scoring = seasonConfig?.config.scoring ?? {}
  const fieldMap = sections ? buildFieldMap(sections) : {}
  // Match form versions (migration 182): every entry is read with its own form.
  const { versions: formVersions } = useTeamFormVersions(currentTeamNumber)
  const views = React.useMemo(
    () => new Map(entries.map((e) => [e.id, viewOfEntry(e, formVersions, sections, scoring)] as const)),
    [entries, formVersions, sections, scoring],
  )
  const viewOf = (e: { id: string }) => views.get(e.id) ?? null

  const distinctEvents = Array.from(new Set(entries.map((e) => e.event_key))).sort()
  const eventNames = useEventNames(currentTeamNumber, distinctEvents)
  const eventLabel = (ek: string) => ek === PRESEASON_KEY ? 'PRE-SEASON' : (eventNames[ek] || ek)
  const distinctScouts = Array.from(
    new Map(
      entries.map((e) => [e.scout_id ?? FORMER_SCOUT_KEY, (e.profiles as unknown as { display_name: string } | null)?.display_name ?? FORMER_MEMBER]),
    ).entries(),
  ).sort((a, b) => a[1].localeCompare(b[1]))

  const eventOptions = [
    { value: 'all', label: 'All Events' },
    ...distinctEvents.map((ek) => ({ value: ek, label: ek === PRESEASON_KEY ? 'Pre-Season' : (eventNames[ek] || ek) })),
  ]
  const scoutOptions = [
    { value: '', label: 'All Scouts' },
    ...distinctScouts.map(([id, name]) => ({ value: id, label: name })),
  ]

  const filteredEntries = entries.filter((e) => {
    if (eventFilter !== 'all' && e.event_key !== eventFilter) return false
    if (targetTeam !== undefined && e.target_team !== targetTeam) return false
    if (scoutFilter && (e.scout_id ?? FORMER_SCOUT_KEY) !== scoutFilter) return false
    if (capabilityFilters.size > 0) {
      const v = viewOf(e)
      if (capabilityFilters.has('hasAuto') && (!v || computeSectionScore(v.sections.auto, v.data, v.scoring) <= 0)) return false
      if (capabilityFilters.has('hasClimb') && !(v && hasClimb(v.sections, v.data))) return false
      if (capabilityFilters.has('defense') && !(v && playedDefense(v.sections, v.data))) return false
    }
    return true
  })
  const sortedEntries = sortEntries(filteredEntries, sortBy, viewOf)

  useFocusEffect(useCallback(() => { reload() }, [reload]))
  useEffect(() => { reload() }, [reload])

  useEffect(() => {
    // No real TBA event to query match results for pre-season practice entries,
    // and no single real event once "All Events" is selected.
    if (!currentTeamNumber || eventFilter === 'all' || eventFilter === PRESEASON_KEY) return
    loadMatches()
  }, [currentTeamNumber, eventFilter])

  async function loadMatches() {
    setMatchesLoading(true)
    try {
      const { data } = await fetchEventMatches(currentTeamNumber!, eventFilter)
      setMatches((data?.matches ?? []) as TBAMatch[])
    } catch { /* non-fatal */ }
    setMatchesLoading(false)
  }

  function matchResult(matchKey: string, teamNum: number) {
    const m = matches.find((mx) => mx.key === matchKey)
    if (!m?.alliances) return null
    const teamKey = `frc${teamNum}`
    if (m.alliances.red.team_keys.includes(teamKey)) {
      return { alliance: 'red' as const, won: m.alliances.red.score > m.alliances.blue.score, score: m.alliances.red.score }
    }
    if (m.alliances.blue.team_keys.includes(teamKey)) {
      return { alliance: 'blue' as const, won: m.alliances.blue.score > m.alliances.red.score, score: m.alliances.blue.score }
    }
    return null
  }

  function startEdit(item: ScoutingEntry) {
    setEditingId(item.id)
    setDraftData({ ...item.data })
    setEditError(null)
    setExpandedId(item.id) // edit always keeps the card open
  }

  function cancelEdit() {
    setEditingId(null)
    setDraftData(null)
    setEditError(null)
  }

  async function saveEdit() {
    if (!editingId || !draftData) return
    if (!(await guardContent(...collectStrings(draftData)))) return
    setSavingEdit(true)
    setEditError(null)
    const { data, error: err } = await supabase
      .from('scouting_entries')
      .update({ data: draftData })
      .eq('id', editingId)
      .select('id')
    setSavingEdit(false)
    if (err) { setEditError(err.message); return }
    if (!data || data.length === 0) { setEditError('Update did not apply — you may not have permission to edit this entry.'); return }
    setEditingId(null)
    setDraftData(null)
    reload()
  }

  async function confirmDelete() {
    if (!deleteTarget) return
    setDeleting(true)
    setDeleteError(null)
    const { data, error: err } = await supabase
      .from('scouting_entries')
      .delete()
      .eq('id', deleteTarget.id)
      .select('id')
    setDeleting(false)
    if (err) { setDeleteError(err.message); return }
    if (!data || data.length === 0) { setDeleteError('Delete did not apply — you may not have permission to delete this entry.'); return }
    setDeleteTarget(null)
    if (editingId === deleteTarget.id) { setEditingId(null); setDraftData(null) }
    if (expandedId === deleteTarget.id) setExpandedId(null)
    reload()
  }

  function exportCSV() {
    // Exports whatever the filters/sort currently show, not the full
    // unfiltered set — matches what's on screen.
    if (Platform.OS !== 'web' || sortedEntries.length === 0) return
    // One column per field id across forms; the header is the newest label
    // (lib/formEntry.ts csvColumns); choices as labels, auto paths as x,y pairs.
    const exportViews: EntryView[] = sortedEntries.map((e) => viewOf(e) ?? { sections: { auto: [], teleop: [], endgame: [], meta: [] }, scoring: {}, data: e.data, paths: {}, version: null, def: null })
    const cols = csvColumns(exportViews, (k) => fieldLabelFor(fieldMap, k))
    const header = ['event_key', 'match_key', 'target_team', 'scout', 'mode', 'submitted_at', 'form_version', ...cols.map((c) => c.header)]
    const rows = sortedEntries.map((e, i) => [
      e.event_key,
      e.match_key,
      String(e.target_team),
      (e.profiles as unknown as { display_name: string } | null)?.display_name ?? '',
      e.scout_mode,
      e.created_at,
      exportViews[i].version === null ? '' : String(exportViews[i].version),
      ...cols.map((c) => csvValue(exportViews[i], c.id)),
    ])
    const csv = [header, ...rows]
      .map((row) => row.map((cell) => csvCell(cell)).join(','))
      .join('\n')
    saveTextFile(`scouting-${eventFilter === 'all' ? 'all-events' : eventFilter}-${new Date().toISOString().slice(0, 10)}.csv`, csv)
  }

  const styles = makeStyles()

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
      <View style={styles.container}>
        {/* Header */}
        <View style={styles.header}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: screenWidth < 768 ? 6 : theme.space.s12, flex: 1, minWidth: 0, paddingLeft: titleInset(screenWidth) }}>
            <View style={[styles.headerText, { paddingLeft: 0 }]}>
              <PageTitle title="Scouting Data" crumbs={[{ label: 'COMPETITION', onPress: () => router.push('/(app)/competition' as any) }]} />
            </View>
          </View>
          {Platform.OS === 'web' && sortedEntries.length > 0 && (
            <Pressable onPress={exportCSV} style={styles.exportBtnOuter}>
              <View style={styles.exportBtn}>
                <Text style={styles.exportLabel}>{screenWidth > 0 && screenWidth < 480 ? 'CSV' : 'EXPORT CSV'}</Text>
              </View>
            </Pressable>
          )}
        </View>

        {/* One page scroll — filters/sort scroll away with the rest of the
            page (not sticky), and entries render via a plain .map() below,
            not a nested FlatList/ScrollView, so this ScrollView is the only
            scroll region on the page (see the note above the entries map
            for why a nested FlatList — even scrollEnabled={false} — traps
            touch scroll instead of just disabling itself). */}
        <ScrollView {...({ dataSet: { wsPage: '1' } } as object)} style={styles.pageScroll} contentContainerStyle={styles.listContent} showsVerticalScrollIndicator={false}>
        {/* ── Filters ── */}
        <View style={styles.filterSection}>
          <SectionLabel>Filters</SectionLabel>

          <View style={styles.filterRow}>
            <TextInput
              style={[styles.filterInput, IS_WEB && ({ outline: 'none' } as any), filterFocused && styles.filterInputFocused]}
              value={filterTeam}
              onChangeText={setFilterTeam}
              onFocus={() => setFilterFocused(true)}
              onBlur={() => setFilterFocused(false)}
              placeholder="Search for Team"
              placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
              keyboardType="numeric"
              returnKeyType="done"
            />
            {filterTeam.trim() !== '' && (
              <Pressable onPress={() => setFilterTeam('')} style={styles.clearBtn}>
                <Text style={styles.clearLabel}>Clear</Text>
              </Pressable>
            )}
          </View>

          <View style={styles.dropdownRow}>
            <FilterDropdown label="Scout" value={scoutFilter} options={scoutOptions} onChange={setScoutFilter} />
            <FilterDropdown label="Event" value={eventFilter} options={eventOptions} onChange={setEventFilter} />
          </View>

          <View style={styles.sortRow}>
            {CAPABILITY_OPTIONS.map((opt) => (
              <SortChip key={opt.key} label={opt.label} active={capabilityFilters.has(opt.key)} onPress={() => toggleCapabilityFilter(opt.key)} />
            ))}
          </View>
        </View>

        {/* ── Sort ── */}
        <View style={styles.sortSection}>
          <Text style={styles.sortSectionLabel}>Sort</Text>
          <FilterDropdown
            label=""
            value={sortBy}
            options={SORT_OPTIONS.map((o) => ({ value: o.key, label: o.label }))}
            onChange={(v) => setSortBy(v as SortKey)}
          />
        </View>

        {error && <Text style={styles.errorText}>{error}</Text>}

        {/* Plain map, not FlatList — a nested FlatList/VirtualizedList here
            (even with scrollEnabled={false}) still renders react-native-web's
            ScrollViewBase root with `touch-action: none` (see
            node_modules/react-native-web/dist/exports/ScrollView/
            ScrollViewBase.js's `scrollDisabled` style), which swallows the
            touch gesture entirely on touch devices instead of letting it
            bubble to this page ScrollView — that's what was trapping scroll
            here. No FlatList/ScrollView-family component may be nested
            inside this page's ScrollView; a plain array map has no such
            root and can't trap anything. */}
        {sortedEntries.length === 0 ? (
          (loading || matchesLoading || teamLoading) ? (
            <>
              {[0, 1, 2].map(i => (
                <View key={i} style={styles.entryCard}>
                  <View style={styles.entryHeader}>
                    <View style={{ gap: 4 }}>
                      <SkeletonBar height={12} width={48} borderRadius={theme.radius.tag} />
                      <SkeletonBar height={15} width={90} />
                    </View>
                    <View style={{ alignItems: 'flex-end', gap: 4 }}>
                      <SkeletonBar height={18} width={54} borderRadius={theme.radius.tag} />
                      <SkeletonBar height={12} width={70} borderRadius={theme.radius.tag} />
                    </View>
                  </View>
                  <View style={styles.dataRow}>
                    {[0, 1, 2].map(p => <SkeletonBar key={p} height={40} style={{ flex: 1 }} borderRadius={theme.radius.control} />)}
                  </View>
                </View>
              ))}
            </>
          ) : (
            <Panel>
              <View style={{ padding: 20, alignItems: 'center' }}>
                <Text style={[EMPTY_LABEL, { marginBottom: 6, textAlign: 'center' }]}>
                  {targetTeam
                    ? `NO DATA FOR TEAM ${targetTeam}`
                    : eventFilter === PRESEASON_KEY ? 'NO PRACTICE ENTRIES YET' : 'NO ENTRIES YET'}
                </Text>
                <Text style={[EMPTY_TEXT, { textAlign: 'center' }]}>
                  {targetTeam
                    ? `No scouting data for Team ${targetTeam} ${eventFilter === PRESEASON_KEY ? 'from practice' : 'at this event'}.`
                    : eventFilter === PRESEASON_KEY
                      ? 'Run Scout in practice mode to log off-season and pre-scrimmage reps — entries land here and export the same way once the season starts.'
                      : eventFilter === 'all'
                        ? 'Submitted scouting forms will appear here.'
                        : `Submitted scouting forms for ${eventLabel(eventFilter)} will appear here.`}
                </Text>
              </View>
            </Panel>
          )
        ) : (
          <>
            {!loading && !matchesLoading && (
              <SectionLabel>
                {`${sortedEntries.length} ${sortedEntries.length === 1 ? 'Entry' : 'Entries'}${targetTeam ? ` · Team ${targetTeam}` : ''}`}
              </SectionLabel>
            )}
            {sortedEntries.map((item) => {
              const result = matchResult(item.match_key, item.target_team)
              const scout = (item.profiles as unknown as { display_name: string } | null)?.display_name ?? FORMER_MEMBER
              const shortMatch = matchLabel(item.match_key)
              const expanded = expandedId === item.id
              const editing = editingId === item.id
              const view = viewOf(item)
              const summary = view ? summarize(view.sections, view.scoring, view.data) : null
              const canEdit = isAdminOrLead || item.scout_id === userId
              const canDelete = isAdminOrLead

              return (
                <View key={item.id} nativeID={`entry-${item.id}`} style={highlightId === item.id ? { borderRadius: theme.radius.panel, outlineWidth: 2, outlineStyle: 'solid', outlineColor: cv('var(--live)', '#58A6FF'), outlineOffset: 2 } as any : undefined}>
                <EntryCard
                  item={item}
                  result={result}
                  scout={scout}
                  shortMatch={shortMatch}
                  expanded={expanded}
                  editing={editing}
                  summary={summary}
                  canEdit={canEdit}
                  canDelete={canDelete}
                  menuOpen={openMenuId === item.id}
                  sections={view?.sections ?? sections}
                  view={view}
                  draftData={editing ? draftData : null}
                  editError={editing ? editError : null}
                  savingEdit={savingEdit}
                  styles={styles}
                  onToggleExpand={() => setExpandedId(expanded ? null : item.id)}
                  onOpenMenu={() => setOpenMenuId(item.id)}
                  onCloseMenu={() => setOpenMenuId((cur) => (cur === item.id ? null : cur))}
                  onStartEdit={() => startEdit(item)}
                  onRequestDelete={() => setDeleteTarget(item)}
                  onCancelEdit={cancelEdit}
                  onSaveEdit={saveEdit}
                  onDraftChange={(id, val) => setDraftData((prev) => prev ? { ...prev, [id]: val } : prev)}
                />
                </View>
              )
            })}
          </>
        )}
        </ScrollView>
      </View>

      <DeleteConfirmModal
        visible={!!deleteTarget}
        title="Delete this entry?"
        body={deleteTarget ? `Team ${deleteTarget.target_team} · Match ${matchLabel(deleteTarget.match_key)}. This cannot be undone.` : undefined}
        busy={deleting}
        error={deleteError}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
      />
    </View>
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
    // Matches CompBackButton's chip exactly: outer Pressable is only the real
    // 44px touch target, inner View is the visible chip sized to content.
    exportBtnOuter: { minHeight: 44, minWidth: 44, justifyContent: 'center' as const, alignItems: 'flex-end' as const, flexShrink: 0 },
    exportBtn: {
      justifyContent: 'center' as const,
      paddingVertical: 5, paddingHorizontal: 10, borderWidth: 1, borderRadius: theme.radius.control,
      borderColor: cv('var(--border)', BORDER) as any,
    },
    exportLabel: { fontFamily: MONO_LABEL, fontSize: 10, fontWeight: '600' as const, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any },

    filterSection: {
      gap: theme.space.s12, paddingVertical: theme.space.s12,
      borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
    },
    filterRow: {
      flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.space.s8,
    },
    dropdownRow: {
      flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: theme.space.s12,
    },
    sortSection: {
      flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.space.s12,
      paddingVertical: theme.space.s12,
      borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
    },
    sortSectionLabel: {
      fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, letterSpacing: 0.5, textTransform: 'uppercase' as const,
      color: cv('var(--muted)', MUTED) as any,
    },
    filterInput: {
      flex: 1, borderWidth: 1, borderColor: cv('var(--border-str)', theme.colors.borderHighlight) as any, borderRadius: theme.radius.control,
      paddingHorizontal: theme.space.s16, paddingVertical: 12,
      color: cv('var(--fg)', FG) as any, backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
      fontFamily: SANS,
    },
    filterInputFocused: { borderColor: cv('var(--fg)', FG) as any },
    clearBtn: { paddingHorizontal: theme.space.s8, paddingVertical: theme.space.s8 },
    clearLabel: { textTransform: 'uppercase' as const, fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any },

    sortRow: {
      flexDirection: 'row' as const, flexWrap: 'wrap' as const, alignItems: 'flex-start' as const,
      gap: theme.space.s8, paddingVertical: theme.space.s12,
    },

    errorText: { fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any, paddingTop: theme.space.s16 },
    centered: { justifyContent: 'center' as const, alignItems: 'center' as const, paddingVertical: theme.space.s24 },
    // Single page scroll: filters/sort/entries all scroll together, not
    // sticky. Entries render via a plain .map(), not a nested FlatList, so
    // this ScrollView is the only scroll region on the page — see the
    // comment above the entries map for why a nested FlatList (even
    // scrollEnabled={false}) traps touch scroll instead of disabling it.
    pageScroll: { flex: 1 },
    listContent: {
      paddingTop: theme.space.s16, paddingBottom: theme.space.s48,
    },

    entryCard: {
      marginBottom: theme.space.s8,
      backgroundColor: cv('var(--panel)', theme.colors.surface) as any, borderWidth: 1, borderColor: BORDER, borderRadius: theme.radius.panel,
      overflow: 'hidden' as const, padding: theme.space.s16,
    },
    entryHeader: {
      flexDirection: 'row' as const, alignItems: 'flex-start' as const,
      gap: theme.space.s8, marginBottom: theme.space.s12,
    },
    teamTitleBig: {
      fontFamily: SANS, fontSize: 22, fontWeight: '700' as const,
      letterSpacing: -0.3, color: cv('var(--fg)', FG) as any, lineHeight: 26,
    },
    matchNumSmall: {
      fontFamily: MONO_DATA, fontSize: 13, fontWeight: '600' as const,
      color: cv('var(--fg)', FG) as any, marginTop: 2,
    },
    entryRight: { alignItems: 'flex-end' as const, gap: 4 },
    resultBadge: {
      paddingVertical: 2, paddingHorizontal: theme.space.s8,
      borderRadius: theme.radius.tag, borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any,
    },
    redBadge:  { borderColor: '#FF4D4D60', backgroundColor: '#FF4D4D18' },
    blueBadge: { borderColor: '#4D8DFF60', backgroundColor: '#4D8DFF18' },
    // 'var(--x)' + an alpha suffix is not a colour on web: rgba of --fg.
    wonBadge:  { borderColor: cv('rgba(227,229,230,0.33)', theme.colors.textHi + '55') as any, backgroundColor: cv('rgba(227,229,230,0.07)', theme.colors.textHi + '12') as any },
    resultText: { fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, color: cv('var(--fg)', FG) as any },
    scoutName: { fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', theme.colors.textMid) as any },
    modeChip: {
      marginTop: 4, paddingVertical: 2, paddingHorizontal: 6, borderRadius: theme.radius.tag, borderWidth: 1,
      borderColor: cv('var(--border)', BORDER) as any,
    },
    modeChipLabel: { fontFamily: MONO_LABEL, fontSize: 9, fontWeight: '600' as const, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any },

    dataRow: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: theme.space.s8 },

    expandSectionLabel: {
      fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600' as const, letterSpacing: 0.5,
      color: cv('var(--muted)', MUTED) as any, textTransform: 'uppercase' as const, marginBottom: 6,
    },
    expandHint: {
      fontFamily: SANS, fontSize: 12,
      color: cv('var(--muted)', MUTED) as any, marginTop: theme.space.s12, textAlign: 'center' as const,
    },

    // Shared neutral hover state for the delete-confirm modal's two action
    // buttons — lightens on hover, never red (the modal itself already
    // signals the destructive intent for DELETE).
    modalBtnHovered: {
      borderColor: cv('var(--border-str)', BORDER_STR) as any,
      backgroundColor: cv('var(--panel-raised)', theme.colors.surfaceAlt) as any,
    },
    cancelBtn: {
      flex: 1, paddingVertical: 10, alignItems: 'center' as const,
      borderWidth: 1, borderRadius: theme.radius.control, borderColor: cv('var(--border)', BORDER) as any,
    },
    cancelBtnLabel: { ...BUTTON_TEXT, textTransform: 'uppercase' as const, color: cv('var(--muted)', MUTED) as any },
    saveBtn: {
      flex: 1, paddingVertical: 10, alignItems: 'center' as const,
      borderWidth: 1, borderRadius: theme.radius.control, borderColor: cv('var(--fg)', FG) as any,
      backgroundColor: cv('var(--panel-inset)', PANEL_INSET) as any,
    },
    saveBtnDisabled: { opacity: 0.6 },
    saveBtnLabel: { ...BUTTON_TEXT, textTransform: 'uppercase' as const, color: cv('var(--fg)', FG) as any },
    deleteBtn: {
      flex: 1, paddingVertical: 10, alignItems: 'center' as const,
      borderWidth: 1, borderRadius: theme.radius.control, borderColor: cv('var(--border)', BORDER) as any,
      backgroundColor: 'transparent',
    },
    deleteBtnLabel: { fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any },

    modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center' as const, alignItems: 'center' as const },
    modalSheet: {
      width: (IS_WEB ? 380 : '88%') as any, backgroundColor: cv('var(--panel)', theme.colors.surface) as any, borderWidth: 1, borderColor: BORDER,
      borderRadius: theme.radius.panel, padding: theme.space.s20,
    },
    modalTitle: { fontFamily: SANS, fontSize: 17, fontWeight: '700' as const, color: cv('var(--fg)', FG) as any, marginBottom: 8 },
    modalBody: { fontFamily: SANS, fontSize: 14, color: cv('var(--muted)', MUTED) as any, lineHeight: 20 },
  }
}
