import React, { useEffect, useMemo, useState } from 'react'
import { Platform, Pressable, Text, View } from 'react-native'
import { supabase } from '../../lib/supabase'
import { theme } from '../../lib/theme'
import { SANS, BUTTON_TEXT, TAG_TEXT, MONO_DATA } from '../../lib/fonts'
import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { useSubTeamColors } from '../../lib/subTeamColors'
import { groupPeople, toggleGroup, groupAllSelected, NO_SUB_TEAM, type PickPerson, type SubTeamLite } from '../../lib/memberGroups'
import { TextInput } from './TextInput'
import { SubTeamDot } from './SubTeamDot'
import { ModalSheet } from './ModalSheet'
import { ModalBtn } from './ModalBtn'
import { Spinner } from './Spinner'
import { cv } from '../../lib/cv'

// The one way to add people (owner, 2026-11-20): search, a checkbox per person,
// "Select all" per sub-team, a selected count and one ADD (N) button. People
// already added show as ADDED and can't be picked. Used by sub-teams (dialog),
// channels (members panel) and Day Plan blocks (block editor).
//
// Sub-teams and their members are read with the caller's session, so RLS
// decides what is visible; the picker only groups what the screen already shows.

const IS_WEB = Platform.OS === 'web'
const FG = cv('var(--fg)', theme.colors.textHi) as any
const MUTED = cv('var(--muted)', theme.colors.textMid) as any
const BORDER = cv('var(--border)', theme.colors.border) as any
const RAISED = cv('var(--panel-raised)', theme.colors.surfaceAlt) as any
const INSET = cv('var(--panel-inset)', '#08090B') as any

export type { PickPerson }

type Groups = { subTeams: SubTeamLite[]; memberships: { sub_team_id: string; user_id: string }[] }
const cache = new Map<number, Groups>()

function useSubTeamGroups(teamNumber: number | null | undefined): { data: Groups; loading: boolean } {
  const [data, setData] = useState<Groups>(() => (teamNumber ? cache.get(teamNumber) : undefined) ?? { subTeams: [], memberships: [] })
  const [loading, setLoading] = useState(!(teamNumber && cache.has(teamNumber)))
  useEffect(() => {
    if (!teamNumber) { setLoading(false); return }
    let live = true
    Promise.all([
      supabase.from('sub_teams').select('id, name, is_general').eq('team_number', teamNumber),
      supabase.from('sub_team_members').select('sub_team_id, user_id').eq('team_number', teamNumber),
    ]).then(([st, sm]) => {
      if (!live) return
      // A failed read just means no grouping: everyone is listed once.
      const next = { subTeams: (st.data ?? []) as SubTeamLite[], memberships: (sm.data ?? []) as Groups['memberships'] }
      cache.set(teamNumber, next); setData(next); setLoading(false)
    })
    return () => { live = false }
  }, [teamNumber])
  return { data, loading }
}

function Check({ on, added }: { on: boolean; added: boolean }) {
  const filled = on || added
  return (
    <View style={{
      width: 18, height: 18, borderRadius: theme.radius.tag, borderWidth: 1, alignItems: 'center', justifyContent: 'center',
      borderColor: added ? BORDER : filled ? FG : cv('var(--border-str)', theme.colors.borderHighlight) as any,
      backgroundColor: added ? RAISED : filled ? FG : 'transparent',
    }}>
      {filled && <Text style={{ fontSize: 12, lineHeight: 14, fontWeight: '700', color: added ? MUTED : cv('var(--bg)', theme.colors.bg) as any }}>✓</Text>}
    </View>
  )
}

function SmallChip({ label, onPress, testID }: { label: string; onPress: () => void; testID?: string }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" testID={testID}
      style={({ hovered }: any) => ({ height: 26, justifyContent: 'center', paddingHorizontal: 8, borderWidth: 1, borderColor: BUTTON_EDGE, borderRadius: theme.radius.control, backgroundColor: BUTTON_FILL, opacity: hovered ? 0.9 : 1 })}>
      <Text style={{ ...BUTTON_TEXT, fontSize: 10, color: FG }}>{label}</Text>
    </Pressable>
  )
}

/** Selection state, kept by the caller so a dialog can put ADD (N) in its footer. */
export function useMemberSelection() {
  const [selected, setSelected] = useState<string[]>([])
  return { selected, setSelected, clear: () => setSelected([]) }
}

export function MemberPickerList({ teamNumber, people, addedIds, selected, setSelected, testID }: {
  teamNumber: number | null | undefined
  people: PickPerson[]
  addedIds: string[]
  selected: string[]
  setSelected: (ids: string[]) => void
  testID?: string
}) {
  const [search, setSearch] = useState('')
  const { data, loading } = useSubTeamGroups(teamNumber)
  const colors = useSubTeamColors(teamNumber)
  const added = useMemo(() => new Set(addedIds), [addedIds])
  const groups = useMemo(() => groupPeople(people, data.subTeams, data.memberships, search), [people, data, search])
  const open = people.filter((p) => !added.has(p.id)).length
  const toggle = (id: string) => setSelected(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id])

  return (
    <View style={{ gap: 10 }} testID={testID ?? 'member-picker'}>
      <TextInput value={search} onChangeText={setSearch} placeholder="Search the team" testID="member-picker-search" />
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <Text style={{ fontFamily: SANS, fontSize: 13, color: MUTED }} testID="member-picker-count">
          {selected.length ? `${selected.length} selected` : open ? 'Nobody selected' : 'Everyone is already added'}
        </Text>
        {selected.length > 0 && <SmallChip label="CLEAR" onPress={() => setSelected([])} />}
      </View>
      {loading && !groups.length ? <Spinner style={{ marginVertical: 12 }} /> : groups.length === 0 ? (
        <Text style={{ fontFamily: SANS, fontSize: 13, color: MUTED }}>{search.trim() ? 'No one matches.' : 'No one to add.'}</Text>
      ) : groups.map((g) => {
        const openInGroup = g.people.some((p) => !added.has(p.id))
        const all = groupAllSelected(selected, g, added)
        return (
          <View key={g.id} style={{ borderWidth: 1, borderColor: BORDER, borderRadius: theme.radius.control, overflow: 'hidden', backgroundColor: INSET }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 40, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: BORDER, backgroundColor: RAISED }}>
              {g.id !== NO_SUB_TEAM && <SubTeamDot color={colors[g.id]} />}
              <Text style={{ fontFamily: SANS, fontSize: 13, fontWeight: '600', color: FG, flex: 1, minWidth: 0 }} numberOfLines={1}>{g.name}</Text>
              <Text style={{ fontFamily: MONO_DATA, fontSize: 12, color: MUTED }}>{g.people.length}</Text>
              {openInGroup && <SmallChip label={all ? 'CLEAR' : 'SELECT ALL'} onPress={() => setSelected(toggleGroup(selected, g, added))} testID={`member-picker-all-${g.id}`} />}
            </View>
            {g.people.map((p, i) => {
              const isAdded = added.has(p.id)
              const on = selected.includes(p.id)
              return (
                <Pressable key={p.id} disabled={isAdded} onPress={() => toggle(p.id)}
                  accessibilityRole="checkbox" accessibilityState={{ checked: on || isAdded, disabled: isAdded }}
                  accessibilityLabel={isAdded ? `${p.name}, already added` : p.name}
                  testID={`member-picker-row-${p.id}`}
                  style={({ hovered }: any) => ({
                    flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, paddingHorizontal: 12,
                    borderTopWidth: i === 0 ? 0 : 1, borderTopColor: BORDER,
                    backgroundColor: hovered && !isAdded ? RAISED : 'transparent',
                  })}>
                  <Check on={on} added={isAdded} />
                  <Text style={{ fontFamily: SANS, fontSize: 14, color: isAdded ? MUTED : FG, flex: 1, minWidth: 0 }} numberOfLines={1}>{p.name}</Text>
                  {isAdded
                    ? <Text style={{ ...TAG_TEXT, color: MUTED }}>ADDED</Text>
                    : !!p.tag && <Text style={{ ...TAG_TEXT, color: MUTED }} numberOfLines={1}>{p.tag}</Text>}
                </Pressable>
              )
            })}
          </View>
        )
      })}
    </View>
  )
}

/** Inline: the list with its own CANCEL / ADD (N) row (channels, Day Plan). */
export function MemberPicker({ teamNumber, people, addedIds, onAdd, onCancel, testID }: {
  teamNumber: number | null | undefined
  people: PickPerson[]
  addedIds: string[]
  onAdd: (ids: string[]) => Promise<string | void> | string | void
  onCancel?: () => void
  testID?: string
}) {
  const { selected, setSelected } = useMemberSelection()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  async function add() {
    if (!selected.length) return
    setBusy(true); setErr('')
    const r = await onAdd(selected)
    setBusy(false)
    if (typeof r === 'string' && r) { setErr(r); return }
    setSelected([])
  }
  return (
    <View style={{ gap: 12 }}>
      <MemberPickerList teamNumber={teamNumber} people={people} addedIds={addedIds} selected={selected} setSelected={setSelected} testID={testID} />
      {!!err && <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--danger)', '#E53935') as any }}>{err}</Text>}
      <View style={{ flexDirection: 'row', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
        {!!onCancel && <ModalBtn label="CANCEL" variant="secondary" onPress={onCancel} disabled={busy} />}
        <ModalBtn label={`ADD (${selected.length})`} onPress={add} disabled={!selected.length} loading={busy} />
      </View>
    </View>
  )
}

/** A dialog: the list in the body, CANCEL and ADD (N) in the footer (sub-teams). */
export function MemberPickerModal({ visible, title, teamNumber, people, addedIds, onAdd, onClose }: {
  visible: boolean
  title: string
  teamNumber: number | null | undefined
  people: PickPerson[]
  addedIds: string[]
  /** Returns an error message to show, or nothing when every person was added. */
  onAdd: (ids: string[]) => Promise<string | void>
  onClose: () => void
}) {
  const { selected, setSelected } = useMemberSelection()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  useEffect(() => { if (!visible) { setSelected([]); setErr('') } }, [visible])
  async function add() {
    if (!selected.length) return
    setBusy(true); setErr('')
    const r = await onAdd(selected)
    setBusy(false)
    if (r) { setErr(r); return }
    onClose()
  }
  return (
    <ModalSheet visible={visible} onClose={onClose} title={title} error={err || undefined} busy={busy}
      footer={<><ModalBtn label="CANCEL" variant="secondary" onPress={onClose} disabled={busy} />
              <ModalBtn label={`ADD (${selected.length})`} onPress={add} disabled={!selected.length} loading={busy} /></>}>
      <MemberPickerList teamNumber={teamNumber} people={people} addedIds={addedIds} selected={selected} setSelected={setSelected} />
    </ModalSheet>
  )
}
