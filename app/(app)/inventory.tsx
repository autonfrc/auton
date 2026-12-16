import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { ModalSheet, ModalTitle, ModalBody, ModalFooter, ModalError } from '../../components/ui/ModalSheet'
import { PageTitle } from '../../components/ui/PageTitle'
import { fillFormerAuthors } from '../../lib/memberNames'
import { FORMER_MEMBER } from '../../lib/formerMember'
import { DeleteConfirmModal } from '../../components/ui/DeleteConfirmModal'
import { MONO_DATA, MONO_LABEL, SANS } from '../../lib/fonts'
import { EmptyNote, EmptyRow } from '../../components/ui/EmptyState'
// Team inventory — parts and stock on hand, spreadsheet-style.
//
// Reached from the INVENTORY feature button in the Projects tab's Mentor Tools
// section. Unlike /budget, this screen is NOT role-gated AT ALL. Migration 092
// widened inventory_write from is_team_lead to is_team_member, so every team
// member may add, adjust, edit and delete items — counting parts is exactly the
// work plain members do. Reads were already is_team_member.
//
// There is therefore no `canWrite` here and there should not be one: a gate
// that is always true is dead weight that invites someone to "restore" it.
// `pending_mentor` is still excluded, but by RLS rather than by this file —
// is_team_member is role in ('member','lead','mentor_admin') (001:305), and an
// unapproved mentor never reaches this screen's data in the first place.
//
// Search and sort are BOTH client-side over the full team list, deliberately.
// An inventory is tens-to-hundreds of rows, one query fetches it, and filtering
// in memory means typing never round-trips.
import React, { useCallback, useEffect, useRef, useState } from 'react'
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
import { useSsrSafeWindowDimensions } from '../../lib/useHydrated'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { useTeam } from '../../lib/useTeam'
import { accessOf } from '../../lib/access'
import { guardContent, guardContentError } from '../../lib/contentGuard'
import { theme } from '../../lib/theme'
import { clampCurrencyInput, formatCurrencyOnBlur } from '../../lib/currency'
import { DataTable, PageContainer, Panel, Spinner, TABLE_NUM } from '../../components/ui'
import type { DataColumn } from '../../components/ui'
import { SkeletonRows } from '../../components/ui/SkeletonRows'
import {
  ActionChip, ChipRow, ColorDot, FieldLabel, INPUT_BASE, ModalBtn, SelectChip,
  SANS_MED,
} from './projects'
import { NewPartRequestModal, PART_CYCLE, PART_STATUS_META, type PartRequest } from './project/[id]'
import { Avatar } from '../../components/ui'
import { PAGE_TITLE, titleInset } from '../../lib/pageHeader'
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
const DANGER      = '#CC3333'

type InventoryItem = {
  id: string
  name: string
  quantity: number
  // numeric(10,2) arrives from PostgREST as a STRING, never a number — the
  // same trap budget's sumAmounts() documents. Typed honestly and coerced at
  // the point of use rather than being trusted as a number.
  cost: string | number | null
  link: string | null
  notes: string | null
}

type SortMode = 'name' | 'qty'

// INVENTORY | PART REQUESTS, remembered per user and team (lib/pageState.ts).
type InvView = 'inventory' | 'requests'

/** A part request plus the display fields this screen joins in.
 *  project_name_snapshot lives on PartRequest itself (migration 121). */
type RequestRow = PartRequest & {
  creator_name: string | null
}

const SELECT_COLS = 'id, name, quantity, cost, link, notes'

/** Same normalisation SocialLinksRow.tsx uses — a stored "mcmaster.com" with
 *  no scheme must still open rather than resolving as a relative path. */
function openUrl(url: string) {
  Linking.openURL(/^https?:\/\//i.test(url) ? url : `https://${url}`)
}

function money(n: number): string {
  return `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

// Explicit destination, never router.back() — section navigation must resolve
// even on a hard refresh with no history stack. The cast is the stale
// .expo/types/router.d.ts (generated 2026-08-15, before /projects existed),
// not a bad path. Same chip as budget.tsx / sub-team/[id].tsx.


// ── External-link glyph ───────────────────────────────────────────────────────
// Hand-rolled per platform, following the file-local icon convention in
// channel/[channelId].tsx rather than adding an emoji: an emoji renders in the
// system color and cannot be muted to a token.
function LinkGlyph({ color }: { color: string }) {
  if (IS_WEB) {
    return React.createElement('svg', {
      width: 13, height: 13, viewBox: '0 0 24 24', fill: 'none',
      stroke: color, strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round',
    },
      React.createElement('path', { key: 'a', d: 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6' }),
      React.createElement('polyline', { key: 'b', points: '15 3 21 3 21 9' }),
      React.createElement('line', { key: 'c', x1: 10, y1: 14, x2: 21, y2: 3 }),
    )
  }
  // Native has no inline SVG here; a bordered corner-arrow box reads the same
  // at this size without pulling react-native-svg into the screen.
  return (
    <View style={{
      width: 13, height: 13, borderWidth: 1.5, borderColor: color, borderRadius: theme.radius.tag,
      alignItems: 'center', justifyContent: 'center',
    }}>
      <Text style={{ fontFamily: MONO_LABEL, fontSize: 9, color, lineHeight: 10 }}>↗</Text>
    </View>
  )
}

// ── Quantity stepper ──────────────────────────────────────────────────────────
function QtyChip({ label, onPress, disabled }: {
  label: string; onPress: () => void; disabled?: boolean
}) {
  return (
    <Pressable
      onPress={disabled ? undefined : onPress}
      disabled={disabled}
      hitSlop={6}
      style={({ pressed }) => ({
        width: 26, height: 26, alignItems: 'center', justifyContent: 'center',
        borderWidth: 1, borderRadius: theme.radius.tag, flexShrink: 0,
        borderColor: BUTTON_EDGE,
        backgroundColor: (pressed ? cv('var(--panel-raised)', SURFACE_ALT) : BUTTON_FILL) as any,
        opacity: disabled ? 0.35 : 1,
      })}
    >
      <Text style={{
        fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500',
        color: cv('var(--fg)', FG) as any, lineHeight: 15,
      }}>
        {label}
      </Text>
    </Pressable>
  )
}

function ItemRow({ item, last, onPress, onOpenMenu, onStep }: {
  item: InventoryItem
  last: boolean
  onPress: () => void
  onOpenMenu: () => void
  onStep: (delta: number) => void
}) {
  const [hovered, setHovered] = useState(false)
  const costNum = item.cost === null ? null : Number(item.cost)

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row', alignItems: 'center', gap: 10,
        paddingHorizontal: 16, paddingVertical: 12,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: cv('var(--border)', BORDER) as any,
        backgroundColor: (hovered || pressed
          ? cv('var(--panel-raised)', SURFACE_ALT)
          : 'transparent') as any,
      })}
      {...(IS_WEB ? { onMouseEnter: () => setHovered(true), onMouseLeave: () => setHovered(false) } : null)}
    >
      <View style={{ flex: 1, minWidth: 0 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text
            style={{
              fontFamily: SANS, fontSize: 14, fontWeight: '500',
              color: cv('var(--fg)', FG) as any, flexShrink: 1, minWidth: 0,
            }}
            numberOfLines={1}
          >
            {item.name}
          </Text>
          {!!item.link && (
            <Pressable
              onPress={() => openUrl(item.link!)}
              hitSlop={8}
              style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1, flexShrink: 0 })}
            >
              <LinkGlyph color={cv('var(--muted)', MUTED)} />
            </Pressable>
          )}
        </View>
        {costNum !== null && (
          <Text style={{
            fontFamily: SANS_MED, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
            color: cv('var(--muted)', MUTED) as any, marginTop: 2,
          }}>
            {`~${money(costNum)} each`}
          </Text>
        )}
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 0 }}>
        <QtyChip label="−" onPress={() => onStep(-1)} disabled={item.quantity <= 0} />
        <QtyChip label="+" onPress={() => onStep(1)} />
      </View>

      <Text style={{
        fontFamily: MONO_DATA, fontSize: 16, fontWeight: '700',
        color: cv('var(--fg)', FG) as any,
        minWidth: 40, textAlign: 'right', flexShrink: 0,
      }}>
        {item.quantity}
      </Text>

      <Pressable
        onPress={onOpenMenu}
        hitSlop={8}
        style={{ width: 30, height: 30, alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
      >
        <Text style={{ fontFamily: MONO_LABEL, fontSize: 16, color: cv('var(--muted)', MUTED) as any }}>
          ⋯
        </Text>
      </Pressable>
    </Pressable>
  )
}

// ── Part request row ──────────────────────────────────────────────────────────
// Collapsed: title, status, project tag, submitter, date — all display only.
// Expanded (tap the footer, or arrive with ?req=<id> from project/[id].tsx's
// row): every field inline, editable in place for whoever canEdit (lead/
// mentor, or the member who filed it — migration 120), with one SAVE that
// stays disabled until something actually changed. Replaces the old
// tap-badge-to-cycle / tap-note-to-edit pattern entirely — the expanded form
// is now the only place any field changes.
function RequestRowView({ req, canEdit, canDelete, expanded, last, onToggleExpand, onDelete, onSave }: {
  req: RequestRow
  canEdit: boolean
  /** Lead/mentor only: part_requests_delete is still is_team_lead. */
  canDelete: boolean
  expanded: boolean
  last: boolean
  onToggleExpand: () => void
  onDelete: () => void
  onSave: (patch: {
    status: PartRequest['status']
    item_name: string | null
    quantity: string | null
    estimated_cost: string | null
    reason: string | null
    link: string | null
    note: string | null
  }) => Promise<boolean>
}) {
  const meta = PART_STATUS_META[req.status]
  const color = cv(meta.varName, meta.hex)

  const [status, setStatus] = useState<PartRequest['status']>(req.status)
  const [itemName, setItemName] = useState(req.item_name ?? '')
  const [quantity, setQuantity] = useState(req.quantity ?? '')
  const [cost, setCost] = useState(req.estimated_cost ?? '')
  const [reason, setReason] = useState(req.reason ?? '')
  const [link, setLink] = useState(req.link ?? '')
  const [note, setNote] = useState(req.note ?? '')
  const [saving, setSaving] = useState(false)

  const dirty = status !== req.status
    || itemName.trim() !== (req.item_name ?? '')
    || quantity.trim() !== (req.quantity ?? '')
    || cost.trim() !== (req.estimated_cost ?? '')
    || reason.trim() !== (req.reason ?? '')
    || link.trim() !== (req.link ?? '')
    || note.trim() !== (req.note ?? '')
  const canSave = canEdit && dirty && !saving

  async function handleSave() {
    if (!canSave) return
    setSaving(true)
    const ok = await onSave({
      status,
      item_name: itemName.trim() || null,
      quantity: quantity.trim() || null,
      estimated_cost: cost.trim() || null,
      reason: reason.trim() || null,
      link: link.trim() || null,
      note: note.trim() || null,
    })
    setSaving(false)
    // Collapse only on a real save — a blocked/failed one leaves the row
    // open with the draft intact so the user can see and fix it.
    if (ok) onToggleExpand()
  }

  // project_id goes SET NULL when its project is deleted (083); the snapshot
  // (121) is all that's left to show at that point, with "(deleted)" appended
  // and no navigation — req.project_id is what actually gates the link below.
  const deleted = !req.project_id && !!req.project_name_snapshot
  const projectLabel = req.project_name_snapshot
    ? (deleted ? `${req.project_name_snapshot} (deleted)` : req.project_name_snapshot)
    : null
  const dateLabel = new Date(req.created_at)
    .toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

  return (
    <View style={{
      borderBottomWidth: last ? 0 : 1,
      borderBottomColor: cv('var(--border)', BORDER) as any,
    }}>
      <View style={{ paddingHorizontal: 16, paddingVertical: 12, gap: 6 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          {/* Title navigates to the tagged project — mirrors project/[id].tsx's
              row, whose title tap comes back here the other way. No project,
              no navigation: just a plain label. */}
          <Pressable
            onPress={req.project_id
              ? () => router.push(`/(app)/project/${req.project_id}` as any)
              : undefined}
            style={({ pressed }) => ({ flex: 1, minWidth: 0, opacity: req.project_id && pressed ? 0.7 : 1 })}
          >
            <Text style={{
              fontFamily: SANS, fontSize: 14, fontWeight: '500',
              color: cv('var(--fg)', FG) as any,
            }} numberOfLines={1}>
              {req.title}
            </Text>
          </Pressable>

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

          {canDelete && (
            <Pressable
              onPress={onDelete}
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
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {!!projectLabel && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <ColorDot color={null} size={7} />
              <Text style={{
                fontFamily: SANS_MED, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
                color: cv('var(--muted)', MUTED) as any,
              }} numberOfLines={1}>
                {projectLabel}
              </Text>
            </View>
          )}
          {(
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              {!!req.created_by && <Avatar userId={req.created_by} displayName={req.creator_name ?? '?'} size={16} />}
              <Text style={{
                fontFamily: SANS_MED, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
                color: cv('var(--muted)', MUTED) as any,
              }} numberOfLines={1}>
                {req.created_by ? (req.creator_name ?? FORMER_MEMBER) : FORMER_MEMBER}
              </Text>
            </View>
          )}
          <Text style={{
            fontFamily: SANS_MED, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
            color: cv('var(--muted)', MUTED) as any,
          }}>
            {dateLabel}
          </Text>
        </View>

        <Pressable onPress={onToggleExpand} hitSlop={4}>
          <Text style={{
            fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5,
            color: cv('var(--muted-50)', MUTED_50) as any,
          }}>
            {expanded ? 'TAP TO COLLAPSE' : 'TAP TO EXPAND'}
          </Text>
        </Pressable>
      </View>

      {expanded && (
        <View style={{ paddingHorizontal: 16, paddingBottom: 16, gap: 10 }}>
          <View>
            <FieldLabel>Status</FieldLabel>
            {canEdit ? (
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
            ) : (
              <Text style={{ fontFamily: SANS, fontSize: 14, color: cv('var(--fg)', FG) as any }}>{meta.label}</Text>
            )}
          </View>

          {/* Item name + quantity share a row — both are short values, and
              this is half of what made the expanded section too tall. */}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 2 }}>
              <FieldLabel>Item name</FieldLabel>
              {canEdit ? (
                <TextInput
                  style={[INPUT_BASE, { height: 36, fontSize: 14 }, IS_WEB && ({ outline: 'none' } as any)]}
                  value={itemName}
                  onChangeText={setItemName}
                  maxLength={200}
                  placeholder="Optional"
                  placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
                />
              ) : (
                <Text style={{ fontFamily: SANS, fontSize: 14, color: cv('var(--fg)', FG) as any }} numberOfLines={1}>
                  {req.item_name || '—'}
                </Text>
              )}
            </View>
            <View style={{ flex: 1 }}>
              <FieldLabel>Quantity</FieldLabel>
              {canEdit ? (
                <TextInput
                  style={[INPUT_BASE, { height: 36, fontSize: 14 }, IS_WEB && ({ outline: 'none' } as any)]}
                  value={quantity}
                  onChangeText={setQuantity}
                  maxLength={40}
                  placeholder="Optional"
                  placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
                />
              ) : (
                <Text style={{ fontFamily: SANS, fontSize: 14, color: cv('var(--fg)', FG) as any }} numberOfLines={1}>
                  {req.quantity || '—'}
                </Text>
              )}
            </View>
          </View>

          <View>
            <FieldLabel>Estimated cost</FieldLabel>
            {canEdit ? (
              <View style={{ position: 'relative' as const }}>
                <View pointerEvents="none" style={{
                  position: 'absolute' as const, left: 12, top: 0, bottom: 0, justifyContent: 'center' as const, zIndex: 1,
                }}>
                  <Text style={{
                    fontFamily: SANS, fontSize: 14,
                    color: (cost.length > 0 ? cv('var(--fg)', FG) : cv('var(--muted)', MUTED)) as any,
                  }}>
                    $
                  </Text>
                </View>
                <TextInput
                  style={[INPUT_BASE, { height: 36, fontSize: 14, paddingLeft: 22 }, IS_WEB && ({ outline: 'none' } as any)]}
                  value={cost}
                  onChangeText={t => setCost(clampCurrencyInput(t))}
                  onBlur={() => setCost(formatCurrencyOnBlur(cost))}
                  keyboardType="decimal-pad"
                  maxLength={40}
                  placeholder="Optional"
                  placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
                />
              </View>
            ) : (
              <Text style={{ fontFamily: SANS, fontSize: 14, color: cv('var(--fg)', FG) as any }}>
                {req.estimated_cost ? `$${req.estimated_cost}` : '—'}
              </Text>
            )}
          </View>

          <View>
            <FieldLabel>Reason</FieldLabel>
            {canEdit ? (
              <TextInput
                style={[
                  INPUT_BASE,
                  { minHeight: 44, paddingTop: 8, paddingBottom: 8, textAlignVertical: 'top' as const, fontSize: 14 },
                  IS_WEB && ({ outline: 'none', resize: 'vertical' } as any),
                ]}
                value={reason}
                onChangeText={setReason}
                multiline
                maxLength={1000}
                placeholder="Optional"
                placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
              />
            ) : (
              <Text style={{ fontFamily: SANS, fontSize: 14, color: cv('var(--fg)', FG) as any }}>{req.reason || '—'}</Text>
            )}
          </View>

          <View>
            <FieldLabel>Link</FieldLabel>
            {canEdit ? (
              <TextInput
                style={[INPUT_BASE, { height: 36, fontSize: 14 }, IS_WEB && ({ outline: 'none' } as any)]}
                value={link}
                onChangeText={setLink}
                maxLength={500}
                placeholder="https://"
                placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
                autoCapitalize="none"
                autoCorrect={false}
              />
            ) : req.link ? (
              // Muted text, not blue — --live is reserved for status signals,
              // not decorative links (CLAUDE.md).
              <Pressable onPress={() => openUrl(req.link!)}>
                <Text style={{ fontFamily: SANS, fontSize: 14, color: cv('var(--fg)', FG) as any, textDecorationLine: 'underline' }} numberOfLines={1}>
                  {req.link}
                </Text>
              </Pressable>
            ) : (
              <Text style={{ fontFamily: SANS, fontSize: 14, color: cv('var(--fg)', FG) as any }}>—</Text>
            )}
          </View>

          <View>
            <FieldLabel>Note</FieldLabel>
            {canEdit ? (
              <TextInput
                style={[
                  INPUT_BASE,
                  { minHeight: 44, paddingTop: 8, paddingBottom: 8, textAlignVertical: 'top' as const, fontSize: 14 },
                  IS_WEB && ({ outline: 'none', resize: 'vertical' } as any),
                ]}
                value={note}
                onChangeText={setNote}
                multiline
                maxLength={500}
                placeholder="Optional"
                placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
              />
            ) : (
              <Text style={{ fontFamily: SANS, fontSize: 14, color: cv('var(--fg)', FG) as any }}>{req.note || '—'}</Text>
            )}
          </View>

          {canEdit && (
            <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
              <Pressable
                onPress={handleSave}
                disabled={!canSave}
                style={{
                  paddingVertical: 8, paddingHorizontal: 16,
                  borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control,
                  borderColor: cv('var(--border-str)', BORDER_STR) as any,
                  opacity: dirty ? 1 : 0.4,
                }}
              >
                <Text style={{
                  fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500',
                  letterSpacing: 0.5, color: cv('var(--fg)', FG) as any,
                }}>
                  {saving ? 'SAVING…' : 'SAVE'}
                </Text>
              </Pressable>
            </View>
          )}
        </View>
      )}
    </View>
  )
}

// ── ⋯ menu ────────────────────────────────────────────────────────────────────
// Centered Modal, following the Ideas To-Do / sub-team precedent rather than
// the anchored measureInWindow popover — same Edit/Delete action set.
function ItemMenuModal({ item, onClose, onEdit, onDelete }: {
  item: InventoryItem; onClose: () => void; onEdit: () => void; onDelete: () => void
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

// ── Add / Edit modal ──────────────────────────────────────────────────────────
// One component for both, so the two forms cannot drift apart.
function ItemModal({ teamNumber, item, onClose, onSaved }: {
  teamNumber: number
  /** Present = edit; absent = add. */
  item?: InventoryItem | null
  onClose: () => void
  onSaved: () => void
}) {
  const isEdit = !!item
  const [name, setName] = useState(item?.name ?? '')
  const [quantity, setQuantity] = useState(item ? String(item.quantity) : '0')
  const [cost, setCost] = useState(item?.cost != null ? String(Number(item.cost)) : '')
  const [link, setLink] = useState(item?.link ?? '')
  const [notes, setNotes] = useState(item?.notes ?? '')
  const [focused, setFocused] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const trimmedName = name.trim()
  const qtyNum = Number(quantity)
  const qtyValid = quantity.trim() !== '' && Number.isFinite(qtyNum) && qtyNum >= 0
  const canSave = trimmedName.length > 0 && qtyValid && !saving

  const border = (key: string) => (focused === key ? FG : BORDER)

  async function handleSave() {
    if (!canSave) return
    if (!(await guardContent(trimmedName, notes))) return
    setSaving(true)
    setError('')

    const { data: { user } } = await supabase.auth.getUser()
    // Empty strings become NULL — migration 091 rejects a blank link outright,
    // and a blank cost means "unknown", which is not the same as zero.
    const payload = {
      name: trimmedName,
      quantity: Math.floor(qtyNum),
      cost: cost.trim() === '' ? null : Number(cost).toFixed(2),
      link: link.trim() || null,
      notes: notes.trim() || null,
      updated_by: user?.id ?? null,
    }

    if (isEdit) {
      const { error: e } = await supabase
        .from('inventory_items').update(payload).eq('id', item!.id)
      if (e) { setSaving(false); setError(e.message); return }
    } else {
      const { error: e } = await supabase.from('inventory_items').insert({
        ...payload, team_number: teamNumber, created_by: user?.id ?? null,
      })
      if (e) { setSaving(false); setError(e.message); return }
    }

    setSaving(false)
    onSaved()
    onClose()
  }

  return (
    <ModalSheet visible={true} onClose={onClose}
      footer={<><ModalBtn label="CANCEL" variant="secondary" onPress={onClose} />
              <ModalBtn
                label={isEdit ? 'SAVE' : 'ADD'}
                onPress={handleSave}
                disabled={!canSave}
                loading={saving}
              /></>}
    >
          <View>  {/* one scroller per dialog: the sheet body scrolls (owner, 2026-12-03) */}
            <ModalTitle>{isEdit ? 'Edit Item' : 'Add Item'}</ModalTitle>

            <FieldLabel>Name</FieldLabel>
            <TextInput
              style={[INPUT_BASE, { height: 44, borderColor: border('name') }]}
              value={name}
              onChangeText={t => { setName(t); setError('') }}
              onFocus={() => setFocused('name')}
              onBlur={() => setFocused(null)}
              placeholder="1/2in hex shaft"
              placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
              autoFocus
              maxLength={120}
            />

            <FieldLabel topMargin>Quantity</FieldLabel>
            <TextInput
              style={[INPUT_BASE, { height: 44, borderColor: border('qty') }]}
              value={quantity}
              onChangeText={t => setQuantity(t.replace(/[^0-9]/g, ''))}
              onFocus={() => setFocused('qty')}
              onBlur={() => setFocused(null)}
              placeholder="0"
              placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
              keyboardType="number-pad"
              maxLength={7}
            />

            <FieldLabel topMargin>Cost per unit (optional)</FieldLabel>
            <View style={{ position: 'relative' as const }}>
              {/* Dollar prefix, same as the part-request cost field (project/[id].tsx TextField). */}
              <View pointerEvents="none" style={{ position: 'absolute' as const, left: 12, top: 0, bottom: 0, justifyContent: 'center' as const, zIndex: 1 }}>
                <Text style={{ fontFamily: SANS, fontSize: 15, color: (cost.length > 0 ? cv('var(--fg)', theme.colors.textHi) : cv('var(--muted)', theme.colors.textMid)) as any }}>$</Text>
              </View>
              <TextInput
                style={[INPUT_BASE, { height: 44, paddingLeft: 24, borderColor: border('cost') }]}
                value={cost}
                onChangeText={t => setCost(clampCurrencyInput(t))}
                onFocus={() => setFocused('cost')}
                onBlur={() => { setFocused(null); setCost(formatCurrencyOnBlur(cost)) }}
                placeholder="0.00"
                placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
                keyboardType="decimal-pad"
                maxLength={12}
              />
            </View>

            <FieldLabel topMargin>Link (optional)</FieldLabel>
            <TextInput
              style={[INPUT_BASE, { height: 44, borderColor: border('link') }]}
              value={link}
              onChangeText={setLink}
              onFocus={() => setFocused('link')}
              onBlur={() => setFocused(null)}
              placeholder="mcmaster.com/…"
              placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
            />

            <FieldLabel topMargin>Notes (optional)</FieldLabel>
            <TextInput
              style={[
                INPUT_BASE,
                {
                  minHeight: 76, paddingTop: 12, paddingBottom: 12,
                  textAlignVertical: 'top' as const,
                  borderColor: border('notes'),
                },
                IS_WEB && ({ resize: 'vertical' } as any),
              ]}
              value={notes}
              onChangeText={setNotes}
              onFocus={() => setFocused('notes')}
              onBlur={() => setFocused(null)}
              placeholder="Where it lives, what it's for…"
              placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
              multiline
              numberOfLines={3}
              maxLength={2000}
            />

            {!!error && (
              <ModalError>{error}</ModalError>
            )}

          </View>
</ModalSheet>
  )
}

// ── Delete confirm ────────────────────────────────────────────────────────────
function DeleteItemModal({ item, onClose, onDeleted }: {
  item: InventoryItem; onClose: () => void; onDeleted: () => void
}) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function handleDelete() {
    setSaving(true); setError('')
    // .select('id') rather than a count — the client returns count:null when it
    // cannot parse Content-Range, which reads as a failed delete (CLAUDE.md).
    const { data, error: e } = await supabase
      .from('inventory_items').delete().eq('id', item.id).select('id')
    if (e || !data || data.length === 0) {
      setSaving(false)
      setError(e?.message ?? 'Delete failed.')
      return
    }
    setSaving(false)
    onDeleted()
    onClose()
  }

  return (
    <DeleteConfirmModal
      visible
      title={`Delete ${item.name} from inventory?`}
      busy={saving}
      error={error || null}
      onCancel={onClose}
      onConfirm={handleDelete}
    />
  )
}

// ── Screen ────────────────────────────────────────────────────────────────────
const INV_MONO = { fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }

// Stops a click inside a table row (the stepper, the link) from also opening the row.
function NoRowClick({ children }: { children: React.ReactNode }) {
  if (!IS_WEB) return <>{children}</>
  return React.createElement('div', { onClick: (e: { stopPropagation: () => void }) => e.stopPropagation() }, children)
}

export default function InventoryScreen() {
  const { width } = useSsrSafeWindowDimensions()
  // Arriving from project/[id].tsx's part-request row: ?view=requests&req=<id>
  // switches to the PART REQUESTS view and expands that one row. Read once —
  // useLocalSearchParams resolves a render or two after mount on web, so this
  // reacts to the prop in an effect below rather than a lazy initial state
  // (same pattern as the announcements ?highlight= param).
  const { view: viewParam, req: reqParam } = useLocalSearchParams<{ view?: string; req?: string }>()
  const { currentTeamNumber, currentMembership, loading: teamLoading } = useTeam()
  // Inventory itself is open to every member (migration 092). PART REQUESTS: any
  // member may raise one (insert is is_team_member, hence + ADD REQUEST is
  // ungated above); a lead/mentor may update or delete any; a member may update
  // (not delete) the one they filed (part_requests_update, migration 120).
  const canManageRequests =
    accessOf(currentMembership).manageProjectsScouting
  const myUserId = currentMembership?.user_id ?? null

  // Remembered per user and team (lib/pageState.ts).
  const [items, setItems] = usePageState<InventoryItem[]>('inventory:items', [], { persist: true })
  const [loading, setLoading] = usePageLoading('inventory', { persist: true })
  const [error, setError] = useState('')
  const [query, setQuery] = usePageState('inventory:query', '')
  const [searchFocused, setSearchFocused] = useState(false)
  const [sort, setSort] = usePageState<SortMode>('inventory:sort', 'name', { persist: true })

  const [showAdd, setShowAdd] = useState(false)
  const [menuItem, setMenuItem] = useState<InventoryItem | null>(null)
  const [editItem, setEditItem] = useState<InventoryItem | null>(null)
  const [deleteItem, setDeleteItem] = useState<InventoryItem | null>(null)

  const [view, setView] = usePageState<InvView>('inventory:view', 'inventory', { persist: true })
  // Requests are fetched on the first switch to REQUESTS in each visit; the
  // remembered list shows meanwhile.
  const [requests, setRequests, reqRestored] = usePageState<RequestRow[]>('inventory:requests', [])
  const [reqFetched, setReqFetched] = useState(false)
  const [showAddReq, setShowAddReq] = useState(false)
  const [deleteReq, setDeleteReq] = useState<RequestRow | null>(null)
  const [expandedReqId, setExpandedReqId] = usePageState<string | null>('inventory:expandedReq', null)

  const appliedReqParam = useRef(false)
  useEffect(() => {
    if (appliedReqParam.current || !reqParam) return
    appliedReqParam.current = true
    if (viewParam === 'requests') setView('requests')
    setExpandedReqId(reqParam)
  }, [viewParam, reqParam])

  const load = useCallback(async () => {
    if (!currentTeamNumber) return
    setLoading(true)
    setError('')
    const { data, error: e } = await supabase
      .from('inventory_items')
      .select(SELECT_COLS)
      .eq('team_number', currentTeamNumber)
      .order('name', { ascending: true })
    if (e) { setError(e.message); setLoading(false); return }
    setItems((data ?? []) as InventoryItem[])
    setLoading(false)
  }, [currentTeamNumber])

  useFocusEffect(useCallback(() => { load() }, [load]))

  useEffect(() => {
    if (!teamLoading && !currentTeamNumber) setLoading(false)
  }, [teamLoading, currentTeamNumber])

  // Optimistic: the row moves the moment it is tapped, and only reverts if the
  // write actually fails. Clamped at 0 client-side too, matching 091's
  // `check (quantity >= 0)` — the chip is disabled at 0, this is the guard for
  // a stale render racing a concurrent edit.
  async function step(item: InventoryItem, delta: number) {
    const next = Math.max(0, item.quantity + delta)
    if (next === item.quantity) return
    setItems(prev => prev.map(i => (i.id === item.id ? { ...i, quantity: next } : i)))
    const { data: { user } } = await supabase.auth.getUser()
    const { error: e } = await supabase
      .from('inventory_items')
      .update({ quantity: next, updated_by: user?.id ?? null })
      .eq('id', item.id)
    if (e) {
      setError(e.message)
      setItems(prev => prev.map(i => (i.id === item.id ? { ...i, quantity: item.quantity } : i)))
    }
  }

  const q = query.trim().toLowerCase()
  const visible = items
    // Notes are searched too — "where does the hex shaft live" is a real
    // lookup, and the note is where that answer is written.
    .filter(i =>
      q === '' ||
      i.name.toLowerCase().includes(q) ||
      (i.notes ?? '').toLowerCase().includes(q))
    .sort((a, b) =>
      sort === 'name'
        ? a.name.localeCompare(b.name)
        // Ties inside a quantity sort fall back to name, so the list has a
        // stable order instead of shuffling between renders.
        : b.quantity - a.quantity || a.name.localeCompare(b.name))

  const itemColumns: DataColumn<InventoryItem>[] = [
    { key: 'name', label: 'ITEM', track: 'minmax(200px, 1fr)', phone: 'title',
      render: (it) => (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0 }}>
          <Text numberOfLines={2} style={{ fontFamily: SANS, fontSize: 15, fontWeight: '600', color: cv('var(--fg)', FG) as any, flexShrink: 1, minWidth: 0 }}>{it.name}</Text>
          {!!it.link && (
            <NoRowClick>
              <Pressable onPress={() => openUrl(it.link!)} hitSlop={8} accessibilityLabel="Open link" style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}>
                <LinkGlyph color={cv('var(--muted)', MUTED)} />
              </Pressable>
            </NoRowClick>
          )}
        </View>
      ) },
    { key: 'cost', label: 'UNIT COST', track: '120px', numeric: true,
      render: (it) => <Text style={{ ...INV_MONO, ...TABLE_NUM }}>{it.cost === null ? '—' : money(Number(it.cost))}</Text> },
    { key: 'notes', label: 'NOTES', track: '320px',
      render: (it) => <Text numberOfLines={1} style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any }}>{it.notes || '—'}</Text> },
    { key: 'qty', label: 'QTY', track: '170px', numeric: true, phone: 'badge',
      render: (it) => (
        <NoRowClick>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <QtyChip label="−" onPress={() => step(it, -1)} disabled={it.quantity <= 0} />
            <Text style={{ fontFamily: MONO_DATA, fontSize: 16, fontWeight: '700', color: cv('var(--fg)', FG) as any, minWidth: 32, textAlign: 'right', ...TABLE_NUM }}>{it.quantity}</Text>
            <QtyChip label="+" onPress={() => step(it, 1)} />
          </View>
        </NoRowClick>
      ) },
    { key: 'value', label: 'VALUE', track: '120px', numeric: true,
      render: (it) => <Text style={{ ...INV_MONO, ...TABLE_NUM }}>{it.cost === null ? '—' : money(Number(it.cost) * it.quantity)}</Text> },
  ]

  // ── Part requests ──────────────────────────────────────────────────────────
  // One query: part_requests carries team_number itself (083), so no inner join
  // is needed to scope it. project_name_snapshot (121) is a plain column, not a
  // join — it's kept in sync with the live project name while project_id is
  // set, and frozen once it goes null, so it alone covers both the live and
  // deleted-project display cases without a separate `projects(title)` join.
  const loadRequests = useCallback(async () => {
    if (!currentTeamNumber || reqFetched) return
    const { data } = await supabase
      .from('part_requests')
      // resolved_note is in the PartRequest type (project/[id].tsx), so it must
      // be fetched here too — RequestRow extends that type and the `as` cast
      // below would otherwise silence a field that is undefined at runtime.
      .select('id, team_number, project_id, project_name_snapshot, title, item_name, quantity, estimated_cost, reason, link, note, resolved_note, status, created_by, created_at, profiles!created_by(display_name)')
      .eq('team_number', currentTeamNumber)
      .order('created_at', { ascending: false })
    const withNames = await fillFormerAuthors((data ?? []) as any[], 'created_by', 'profiles')
    setRequests(withNames.map(r => ({
      ...r,
      // Supabase types a join relation as an array even for a single row —
      // cast at the call site rather than reshaping the query (CLAUDE.md).
      creator_name: (r.profiles as unknown as { display_name: string } | null)?.display_name ?? null,
    })) as RequestRow[])
    setReqFetched(true)
  }, [currentTeamNumber, reqFetched])

  useEffect(() => { if (view === 'requests') loadRequests() }, [view, loadRequests])

  // Single save from the expanded row's form — replaces the old separate
  // cycle-status / edit-note paths now that every field lives in one place.
  // Returns whether the save actually succeeded, so the row can auto-collapse
  // only then — a failed/blocked save leaves the row open with its draft
  // intact, per the SAVE-button pattern elsewhere in the app.
  async function saveRequestFields(r: RequestRow, patch: {
    status: PartRequest['status']
    item_name: string | null
    quantity: string | null
    estimated_cost: string | null
    reason: string | null
    link: string | null
    note: string | null
  }): Promise<boolean> {
    if (!(await guardContent(patch.item_name ?? '', patch.quantity ?? '', patch.estimated_cost ?? '', patch.reason ?? '', patch.note ?? ''))) return false
    const prev = r
    setRequests(list => list.map(x => (x.id === r.id ? { ...x, ...patch } : x)))
    const { data, error: e } = await supabase
      .from('part_requests').update(patch).eq('id', r.id).select('id')
    if (e || !data || data.length === 0) {
      setError(guardContentError(e) ? '' : (e?.message ?? 'You do not have permission to edit this request.'))
      setRequests(list => list.map(x => (x.id === r.id ? prev : x)))
      return false
    }
    return true
  }

  async function confirmDeleteRequest() {
    if (!deleteReq) return
    const { data, error: e } = await supabase
      .from('part_requests').delete().eq('id', deleteReq.id).select('id')
    if (e || !data || data.length === 0) { setError(e?.message ?? 'Delete failed.'); return }
    setRequests(list => list.filter(x => x.id !== deleteReq.id))
    setDeleteReq(null)
  }

  const busy = loading || teamLoading

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
      {/* Header — no paddingHorizontal on the View itself (CLAUDE.md). */}
      <View style={{
        minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10, flexShrink: 0,
        flexDirection: 'row', alignItems: 'center',
        borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
      }}>
        <View style={{
          flexDirection: 'row', alignItems: 'center', flex: 1, minWidth: 0,
          gap: width < 768 ? 6 : theme.space.s12,
          paddingLeft: titleInset(width),
        }}>
          <PageTitle title="Inventory" crumbs={[{ label: 'PROJECTS', onPress: () => router.push('/(app)/projects' as any) }]} />
        </View>
        {view === 'inventory'
          ? <ActionChip label="+ ADD ITEM" onPress={() => setShowAdd(true)} variant="primary" />
          // Any member may raise a request — 083's insert policy is
          // is_team_member, unlike its update/delete which are is_team_lead.
          : <ActionChip label="+ ADD REQUEST" onPress={() => setShowAddReq(true)} />}
      </View>

      <PageContainer>
        {!!error && (
          <Panel>
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any }}>{error}</Text>
          </Panel>
        )}

        {/* View toggle — INVENTORY | PART REQUESTS */}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 6 }}>
          <SelectChip label="INVENTORY"     active={view === 'inventory'} onPress={() => setView('inventory')} />
          <SelectChip label="PART REQUESTS" active={view === 'requests'}  onPress={() => setView('requests')} />
        </View>

        {view === 'requests' ? (
          <Panel noPadBody>
            {!reqFetched && !reqRestored ? (
              <SkeletonRows count={3} right />
            ) : requests.length === 0 ? (
              <View style={{ padding: 20 }}><EmptyNote label="NO PART REQUESTS" text="Part requests from every project show up here." /></View>
            ) : (
              requests.map((r, i) => (
                <RequestRowView
                  key={r.id}
                  req={r}
                  canEdit={canManageRequests || (!!myUserId && r.created_by === myUserId)}
                  canDelete={canManageRequests}
                  expanded={expandedReqId === r.id}
                  last={i === requests.length - 1}
                  onToggleExpand={() => setExpandedReqId(id => (id === r.id ? null : r.id))}
                  onDelete={() => setDeleteReq(r)}
                  onSave={patch => saveRequestFields(r, patch)}
                />
              ))
            )}
          </Panel>
        ) : (
        <>
        {/* Search */}
        <TextInput
          style={[
            INPUT_BASE,
            { height: 48, borderColor: searchFocused ? cv('var(--fg)', theme.colors.textHi) as any : cv('var(--border-str)', theme.colors.borderHighlight) as any },
          ]}
          value={query}
          onChangeText={setQuery}
          onFocus={() => setSearchFocused(true)}
          onBlur={() => setSearchFocused(false)}
          placeholder="Search items..."
          placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
          autoCapitalize="none"
          autoCorrect={false}
        />

        {/* Sort — plain View + flexWrap, never a horizontal ScrollView
            (CLAUDE.md's chip-row rule). */}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 6 }}>
          <SelectChip label="NAME" active={sort === 'name'} onPress={() => setSort('name')} />
          <SelectChip label="QTY"  active={sort === 'qty'}  onPress={() => setSort('qty')} />
        </View>

        {/* Lists rule (owner, 2026-11-12): item, unit cost, notes, quantity
            stepper, value and ⋯; a row opens the edit form. */}
        <DataTable
          columns={itemColumns}
          rows={visible}
          rowKey={(it) => it.id}
          loading={busy}
          skeletonRows={4}
          onRowPress={(it) => setEditItem(it)}
          rowIsButton={false}
          actionsWidth={56}
          actions={(it) => (
            <Pressable
              onPress={() => setMenuItem(it)}
              accessibilityLabel={`Actions for ${it.name}`}
              hitSlop={8}
              style={{ width: 30, height: 30, alignItems: 'center', justifyContent: 'center' }}
            >
              <Text style={{ fontFamily: MONO_LABEL, fontSize: 16, color: cv('var(--muted)', MUTED) as any }}>⋯</Text>
            </Pressable>
          )}
          empty={
            <View style={{ padding: 20 }}>
              {items.length === 0
                ? <EmptyNote label="NO ITEMS YET" text="Track parts and stock on hand with + ADD ITEM." />
                : <EmptyNote label="NO MATCHES" text="No item matches that search." />}
            </View>
          }
        />
        </>
        )}
      </PageContainer>

      {showAdd && !!currentTeamNumber && (
        <ItemModal
          teamNumber={currentTeamNumber}
          onClose={() => setShowAdd(false)}
          onSaved={load}
        />
      )}

      {!!editItem && !!currentTeamNumber && (
        <ItemModal
          teamNumber={currentTeamNumber}
          item={editItem}
          onClose={() => setEditItem(null)}
          onSaved={load}
        />
      )}

      {!!menuItem && (
        <ItemMenuModal
          item={menuItem}
          onClose={() => setMenuItem(null)}
          onEdit={() => setEditItem(menuItem)}
          onDelete={() => setDeleteItem(menuItem)}
        />
      )}

      {showAddReq && !!currentTeamNumber && (
        <NewPartRequestModal
          teamNumber={currentTeamNumber}
          // No project when raised from Inventory — 083's project_id is
          // nullable and the modal renders "No project" for it.
          project={null}
          onClose={() => setShowAddReq(false)}
          onCreated={() => { setReqFetched(false); setShowAddReq(false) }}
        />
      )}

      <DeleteConfirmModal
        visible={!!deleteReq}
        title="Delete this part request?"
        body={deleteReq ? `"${deleteReq.title}". This cannot be undone.` : undefined}
        onCancel={() => setDeleteReq(null)}
        onConfirm={confirmDeleteRequest}
      />

      {!!deleteItem && (
        <DeleteItemModal
          item={deleteItem}
          onClose={() => setDeleteItem(null)}
          onDeleted={load}
        />
      )}
    </View>
  )
}
