import { BUTTON_EDGE, BUTTON_FILL, BUTTON_FILL_ACTIVE } from '../../lib/buttonStyles'
import { MONO_DATA, MONO_LABEL, SANS, VALUE_TEXT, BUTTON_TEXT } from '../../lib/fonts'
import { PageTitle } from '../../components/ui/PageTitle'
import React, { useCallback, useMemo, useState } from 'react'
import { usePageState } from '../../lib/pageState'
import { Platform, Pressable, Text, View } from 'react-native'
import { useSsrSafeWindowDimensions } from '../../lib/useHydrated'
import { router, useFocusEffect } from 'expo-router'
import { useTeam } from '../../lib/useTeam'
import { useTeamModules } from '../../lib/teamModules'
import { accessOf } from '../../lib/access'
import { useEventNames } from '../../lib/useEventNames'
import { supabase } from '../../lib/supabase'
import { theme } from '../../lib/theme'
import { FORMER_MEMBER } from '../../lib/formerMember'
import { buildLeaderboard, PRESEASON, type LbAssignment, type LbEntry, type LbItem, type LbMember, type LbPit, type LbRow } from '../../lib/scoutLeaderboard'
import { DashCell, DashGrid, DataTable, PageContainer, Panel, SectionLabel, TABLE_NUM } from '../../components/ui'
import type { DataColumn } from '../../components/ui/DataTable'
import { titleInset } from '../../lib/pageHeader'
import { cv } from '../../lib/cv'

// Scouting Leaderboard (owner, 2026-11-19): a sortable table of every scout,
// with what they were assigned and what they missed, so the page doubles as
// the accountability view. Any number of scouts open at once (Expand all /
// Collapse all in the table header); an open scout lists each scouted match,
// which opens that entry in Scouting Data, and each assignment not scouted.
// Event and season are filter chips; a summary panel sits beside the table.

const IS_WEB = Platform.OS === 'web'
const FG = theme.colors.textHi
const MUTED = theme.colors.textMid
const MUTED_50 = MUTED + '80'
const WARN = theme.colors.warn
const PANEL_INSET = theme.colors.inputBg
type SortKey = 'matches' | 'pit' | 'assigned' | 'missed' | 'last' | 'name'

function useLeaderboardData(team: number | null) {
  const [data, setData] = usePageState<{ members: LbMember[]; entries: (LbEntry & { season: number | null })[]; assignments: LbAssignment[]; pits: LbPit[] } | null>('scoutlb:data', null)
  const [loading, setLoading] = useState(false)
  const load = useCallback(async () => {
    if (!team) return
    setLoading(true)
    const [m, e, a, p] = await Promise.all([
      supabase.from('team_members').select('user_id, profiles!user_id(display_name)').eq('team_number', team).in('role', ['team_admin', 'mentor', 'student']),
      supabase.from('scouting_entries').select('id, scout_id, event_key, match_key, target_team, created_at, season').eq('team_number', team),
      supabase.from('scouting_assignments').select('scout_id, event_key, match_key, target_team').eq('team_number', team),
      supabase.from('pit_scouting').select('created_by, event_key, target_team_number, created_at').eq('team_number', team),
    ])
    setData({
      members: ((m.data ?? []) as unknown as { user_id: string; profiles: { display_name: string } | null }[])
        .map((r) => ({ user_id: r.user_id, display_name: r.profiles?.display_name ?? FORMER_MEMBER })),
      entries: (e.data ?? []) as (LbEntry & { season: number | null })[],
      assignments: (a.data ?? []) as LbAssignment[],
      pits: (p.data ?? []) as LbPit[],
    })
    setLoading(false)
  }, [team])
  return { data, loading: loading && !data, reload: load }
}

/** The season an event key belongs to ("2025mdpas" -> 2025; preseason -> the given current one). */
function seasonOf(eventKey: string | null, current: number): number {
  const y = Number((eventKey ?? '').slice(0, 4))
  return Number.isFinite(y) && y > 2000 ? y : current
}

export default function ScoutingLeaderboard() {
  const { width } = useSsrSafeWindowDimensions()
  const phone = width < 768
  const wide = width >= 1280
  const { currentTeamNumber, currentMembership, loading: teamLoading } = useTeam()
  const isMentor = accessOf(currentMembership).manageProjectsScouting
  const { data, loading, reload } = useLeaderboardData(currentTeamNumber)
  useFocusEffect(useCallback(() => { reload() }, [reload]))

  const currentSeason = new Date().getFullYear()
  const seasons = useMemo(() => {
    const s = new Set<number>()
    for (const e of data?.entries ?? []) s.add(e.season ?? seasonOf(e.event_key, currentSeason))
    for (const a of data?.assignments ?? []) s.add(seasonOf(a.event_key, currentSeason))
    if (!s.size) s.add(currentSeason)
    return [...s].sort((a, b) => b - a)
  }, [data, currentSeason])
  const [seasonPick, setSeason] = usePageState<number | null>('scoutlb:season', null)
  const season = seasonPick && seasons.includes(seasonPick) ? seasonPick : seasons[0]
  const [eventPick, setEvent] = usePageState<string>('scoutlb:event', 'all')

  const inSeason = useMemo(() => {
    const d = data
    if (!d) return null
    const keep = (k: string | null, s?: number | null) => (s ?? seasonOf(k, currentSeason)) === season
    return {
      members: d.members,
      entries: d.entries.filter((e) => keep(e.event_key, e.season)),
      assignments: d.assignments.filter((a) => keep(a.event_key)),
      pits: d.pits.filter((p) => keep(p.event_key)),
    }
  }, [data, season, currentSeason])
  const eventKeys = useMemo(() => {
    const s = new Set<string>()
    for (const e of inSeason?.entries ?? []) s.add(e.event_key)
    for (const a of inSeason?.assignments ?? []) s.add(a.event_key)
    return [...s].sort()
  }, [inSeason])
  const event = eventPick !== 'all' && eventKeys.includes(eventPick) ? eventPick : 'all'
  const eventNames = useEventNames(currentTeamNumber, eventKeys)
  // "... presented by ..." sponsors are dropped, as on the Competition hub.
  const nameOf = useCallback((k: string) => (k === PRESEASON ? 'Preseason' : (eventNames[k] || k).split(/ presented by /i)[0].trim()), [eventNames])

  const built = useMemo(() => (inSeason ? buildLeaderboard(inSeason.members, inSeason.entries, inSeason.assignments, inSeason.pits, event, nameOf) : null), [inSeason, event, nameOf])
  const [sort, setSort] = usePageState<{ key: SortKey; dir: 1 | -1 }>('scoutlb:sort', { key: 'matches', dir: -1 })
  const rows = useMemo(() => {
    const r = [...(built?.rows ?? [])]
    const v = (x: LbRow): number | string => sort.key === 'name' ? x.name.toLowerCase() : sort.key === 'last' ? (x.lastScouted ?? '') : x[sort.key]
    r.sort((a, b) => { const A = v(a), B = v(b); return (A < B ? -1 : A > B ? 1 : 0) * sort.dir || a.rank - b.rank })
    return r
  }, [built, sort])
  const [open, setOpen] = usePageState<string[]>('scoutlb:open', [])
  const openSet = useMemo(() => new Set(open), [open])
  const toggle = (uid: string) => setOpen(openSet.has(uid) ? open.filter((x) => x !== uid) : [...open, uid])

  if (!teamLoading && !isMentor) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: cv('var(--bg)', theme.colors.bg) as any }}>
        <Text style={{ fontFamily: SANS, fontSize: 15, color: cv('var(--muted)', MUTED) as any, textAlign: 'center' }}>Only mentors, and student leads with the projects and scouting permission, can view the scouting leaderboard.</Text>
      </View>
    )
  }

  const sortBy = (key: SortKey) => setSort(sort.key === key ? { key, dir: (sort.dir * -1) as 1 | -1 } : { key, dir: key === 'name' ? 1 : -1 })
  const head = (label: string, key: SortKey) => `${label}${sort.key === key ? (sort.dir === -1 ? ' ↓' : ' ↑') : ''}`
  const cellNum = { ...VALUE_TEXT, ...TABLE_NUM, fontSize: 15, color: cv('var(--fg)', FG) as any }
  const columns: DataColumn<LbRow>[] = [
    { key: 'rank', label: '#', track: '44px', phone: 'hidden', render: (r) => <Text style={{ ...cellNum, color: r.rank <= 3 ? cv('var(--fg)', FG) as any : cv('var(--muted)', MUTED) as any }}>{r.rank}</Text> },
    { key: 'name', label: head('SCOUT', 'name'), track: 'minmax(140px, 1fr)', phone: 'title',
      render: (r) => <Text numberOfLines={1} style={{ fontFamily: SANS, fontSize: 14, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>{phone ? `${r.rank}. ` : ''}{r.name}</Text> },
    { key: 'matches', label: head('MATCHES', 'matches'), title: 'Matches this scout scouted', track: '108px', numeric: true, phoneLabel: 'MATCHES', render: (r) => <Text style={cellNum}>{r.matches}</Text> },
    { key: 'pit', label: head('PIT', 'pit'), title: 'Robots this scout pit-scouted', track: '72px', numeric: true, phoneLabel: 'PIT', render: (r) => <Text style={cellNum}>{r.pit}</Text> },
    { key: 'assigned', label: head('ASSIGNED', 'assigned'), title: 'Matches assigned to this scout', track: '112px', numeric: true, phoneLabel: 'ASSIGNED', render: (r) => <Text style={cellNum}>{r.assigned}</Text> },
    { key: 'missed', label: head('MISSED', 'missed'), title: 'Assigned matches this scout has not scouted', track: '96px', numeric: true, phoneLabel: 'MISSED',
      render: (r) => <Text style={{ ...cellNum, color: r.missed > 0 ? cv('var(--warn)', WARN) as any : cv('var(--muted)', MUTED) as any }}>{r.missed}</Text> },
    { key: 'last', label: head('LAST SCOUTED', 'last'), track: '136px', numeric: true, phoneLabel: 'LAST',
      render: (r) => <Text style={{ ...cellNum, fontSize: 13 }}>{r.lastScouted ? new Date(r.lastScouted).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }).toUpperCase() : '—'}</Text> },
  ]

  const s = built?.summary
  const summary = (
    <Panel style={{ flex: 1 }}>
      <View style={{ gap: 16 }}>
        <Stat label="MATCHES SCOUTED" value={s ? String(s.matches) : '—'} sub={s && s.expected ? `of ${s.expected} assigned` : 'no assignments'} />
        <Stat label="ASSIGNMENTS DONE" value={s?.completion == null ? '—' : `${s.completion}%`} sub={s && s.expected ? `${s.expected - Math.round(((s.completion ?? 0) / 100) * s.expected)} missed` : 'nothing assigned yet'} warn={!!s && s.completion != null && s.completion < 100} />
        <Stat label="PIT COVERAGE" value={s ? String(s.pitTeams) : '—'} sub={s ? `robots pit-scouted · ${s.teamsSeen} seen in matches` : ''} />
        <View>
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>MOST ACTIVE{event === 'all' ? '' : ' THIS EVENT'}</Text>
          {(s?.topScouts ?? []).length === 0
            ? <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any, marginTop: 6 }}>No matches scouted yet.</Text>
            : s!.topScouts.map((t, i) => (
              <View key={t.name} style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 }}>
                <Text numberOfLines={1} style={{ fontFamily: SANS, fontSize: 14, color: cv('var(--fg)', FG) as any, flex: 1 }}>{i + 1}. {t.name}</Text>
                <Text style={{ ...VALUE_TEXT, ...TABLE_NUM, fontSize: 14, color: cv('var(--fg)', FG) as any }}>{t.matches}</Text>
              </View>
            ))}
        </View>
      </View>
    </Panel>
  )

  const table = (
    <DataTable
      columns={columns}
      rows={rows}
      rowKey={(r) => r.user_id}
      loading={loading}
      skeletonRows={6}
      onRowPress={(r) => toggle(r.user_id)}
      isExpanded={(r) => openSet.has(r.user_id)}
      rowStyle={(r) => (openSet.has(r.user_id) ? { background: 'var(--live-10)' } : undefined)}
      actionsWidth={48}
      toolbar={
        <>
          <Chip label="EXPAND ALL" onPress={() => setOpen(rows.map((r) => r.user_id))} />
          <Chip label="COLLAPSE ALL" onPress={() => setOpen([])} />
        </>
      }
      actions={(r) => (
        <Text style={{ fontFamily: MONO_LABEL, fontSize: 14, color: openSet.has(r.user_id) ? cv('var(--fg)', FG) as any : cv('var(--muted-50)', MUTED_50) as any }}>
          {openSet.has(r.user_id) ? '˅' : '›'}
        </Text>
      )}
      renderExpanded={(r) => <ScoutDetail items={r.items} />}
      empty={<View style={{ padding: 16 }}><Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any }}>No team members yet.</Text></View>}
    />
  )

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', theme.colors.bg) as any }}>
      <View style={{ minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 12, borderBottomWidth: 1, borderBottomColor: cv('var(--border)', theme.colors.border) as any }}>
        <View style={{ flex: 1, minWidth: 0, paddingLeft: titleInset(width) }}>
          <PageTitle title="Scouting Leaderboard" crumbs={[{ label: 'COMPETITION', onPress: () => router.push('/(app)/competition' as any) }]} />
        </View>
      </View>
      <PageContainer>
        {/* Filters: season, then event (all events, or one). */}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
          {seasons.map((y) => <Chip key={y} label={String(y)} active={y === season} onPress={() => { setSeason(y); setEvent('all') }} />)}
          <View style={{ width: 1, height: 20, marginHorizontal: 6, backgroundColor: cv('var(--border)', theme.colors.border) as any }} />
          <Chip label="ALL EVENTS" active={event === 'all'} onPress={() => setEvent('all')} />
          {eventKeys.map((k) => <Chip key={k} label={nameOf(k).toUpperCase()} active={event === k} onPress={() => setEvent(k)} />)}
        </View>
        {wide ? (
          // The table takes the width; the summary is a fixed column beside it.
          <View style={{ flexDirection: 'row', gap: 16, alignItems: 'flex-start' }}>
            <View style={{ flex: 1, minWidth: 0 }}><SectionLabel>Scouts</SectionLabel>{table}</View>
            <View style={{ width: 300, flexShrink: 0 }}><SectionLabel>Summary</SectionLabel>{summary}</View>
          </View>
        ) : (
          // Narrower: the scouts first, the summary after them.
          <>
            <View><SectionLabel>Scouts</SectionLabel>{table}</View>
            <View><SectionLabel>Summary</SectionLabel>{summary}</View>
          </>
        )}
      </PageContainer>
    </View>
  )
}

function Stat({ label, value, sub, warn }: { label: string; value: string; sub: string; warn?: boolean }) {
  return (
    <View>
      <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>{label}</Text>
      <Text style={{ fontFamily: MONO_DATA, fontSize: 26, fontWeight: '700', marginTop: 4, color: warn ? cv('var(--warn)', WARN) as any : cv('var(--fg)', FG) as any }}>{value}</Text>
      {!!sub && <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any, marginTop: 2 }}>{sub}</Text>}
    </View>
  )
}

function Chip({ label, active, onPress, small }: { label: string; active?: boolean; onPress: () => void; small?: boolean }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: !!active }}
      style={{ height: small ? 26 : 30, justifyContent: 'center', paddingHorizontal: small ? 7 : 10, borderWidth: 1, borderRadius: theme.radius.control, borderColor: BUTTON_EDGE, backgroundColor: active ? BUTTON_FILL_ACTIVE : BUTTON_FILL }}>
      <Text style={{ ...BUTTON_TEXT, fontSize: small ? 10 : 11, letterSpacing: small ? 0.3 : 0.5, color: active || small ? cv('var(--fg)', FG) as any : cv('var(--muted)', MUTED) as any }}>{label}</Text>
    </Pressable>
  )
}

// The same expansion as the Hours leaderboard: an inset list under the row,
// each line with a thin accent bar, title and a meta line.
function ScoutDetail({ items }: { items: LbItem[] }) {
  const dataOn = useTeamModules().isOn('scouting.scouting_data')  // feature controls (202)
  const narrow = useSsrSafeWindowDimensions().width < 768
  const [all, setAll] = useState(false)
  const LIMIT = 8
  const shown = all ? items : items.slice(0, LIMIT)
  return (
    <View style={{ backgroundColor: cv('var(--panel-inset)', PANEL_INSET) as any }}>
      {items.length === 0 && (
        <View style={{ padding: 16 }}><Text style={{ fontFamily: SANS, fontSize: 12, color: cv('var(--muted)', MUTED) as any }}>No matches scouted or assigned yet.</Text></View>
      )}
      {shown.map((it, i) => {
        const missed = it.kind === 'missed'
        const row = (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 11, borderBottomWidth: i < shown.length - 1 || items.length > LIMIT ? 1 : 0, borderBottomColor: cv('var(--border)', theme.colors.border) as any }}>
            <View style={{ width: 2, height: 30, borderRadius: theme.radius.control, flexShrink: 0, backgroundColor: missed ? cv('var(--warn)', WARN) as any : cv('var(--muted-50)', MUTED_50) as any }} />
            <View style={{ flex: 1, minWidth: 0, flexDirection: narrow ? 'column' : 'row', alignItems: narrow ? 'flex-start' : 'center', gap: narrow ? 3 : 10 }}>
              <Text numberOfLines={narrow ? 2 : 1} style={{ flex: narrow ? undefined : 1, minWidth: 0, fontFamily: SANS, fontSize: 13, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>{it.label}</Text>
              {missed && <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--warn)', WARN) as any }}>ASSIGNED, NOT SCOUTED</Text>}
            </View>
            {!missed && dataOn && <Text style={{ fontFamily: MONO_LABEL, fontSize: 14, color: cv('var(--muted)', MUTED) as any }}>›</Text>}
          </View>
        )
        return missed ? <View key={'m' + i}>{row}</View> : (
          dataOn ? <Pressable key={(it as { id: string }).id} accessibilityRole="link" onPress={() => router.push(`/(app)/scouting-data?entry=${(it as { id: string }).id}` as any)}>{row}</Pressable> : <View key={(it as { id: string }).id}>{row}</View>
        )
      })}
      {items.length > LIMIT && (
        <Pressable onPress={() => setAll(!all)} style={{ padding: 12, alignItems: 'flex-start' }}>
          <View style={{ paddingVertical: 4, paddingHorizontal: 10, borderWidth: 1, borderRadius: theme.radius.tag, borderColor: BUTTON_EDGE, backgroundColor: BUTTON_FILL }}>
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--fg)', FG) as any }}>{all ? 'SHOW FEWER' : `SHOW ALL ${items.length}`}</Text>
          </View>
        </Pressable>
      )}
    </View>
  )
}
