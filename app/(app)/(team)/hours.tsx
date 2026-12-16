import { BUTTON_EDGE, BUTTON_FILL } from '../../../lib/buttonStyles'
import { H1 } from '../../../lib/a11y'
import { ModalSheet, ModalTitle, ModalBody, ModalFooter, ModalError } from '../../../components/ui/ModalSheet'
import { SwapIn } from '../../../components/ui/SwapIn'
import { BUTTON_TEXT, MONO_DATA, MONO_LABEL, SANS_MED, VALUE_TEXT } from '../../../lib/fonts'
import { PAGE_TITLE, titleInset } from '../../../lib/pageHeader'
﻿import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePageState } from '../../../lib/pageState'
import {
  Modal, Platform, Pressable, ScrollView,
  Text, TextInput, View,
} from 'react-native'
import { router, useFocusEffect } from 'expo-router'
import { supabase } from '../../../lib/supabase'
import { useTeam } from '../../../lib/useTeam'
import { accessOf, readCachedAccess } from '../../../lib/access'
import { csvCell } from '../../../lib/csv'
import { saveTextFile } from '../../../lib/saveTextFile'
import { guardContent } from '../../../lib/contentGuard'
import { theme } from '../../../lib/theme'
import { useSsrSafeWindowDimensions } from '../../../lib/useHydrated'
import {
  HourAdjustment, PendingSubmission, TeamSigninRow, TimelineItem,
  computeHours, computeLiveHours, fetchUserTimeline,
  formatHours, formatMinutes,
  useMySignins, usePendingSubmissions, useTeamSignins,
} from '../../../lib/useHours'
import { DashCell, DashGrid, DataTable, PageContainer, Panel, SectionLabel, TABLE_NUM, TeamTabNav } from '../../../components/ui'
import type { DataColumn } from '../../../components/ui'
import { groupByLocation, NO_LOCATION } from '../../../lib/locations'
import { OpenKioskPanel } from '../../../components/hours/OpenKioskPanel'
import { useCachedCount } from '../../../lib/skeletonCache'
import { kv } from '../../../lib/kv'
import { cv } from '../../../lib/cv'

// The breakdown row for approved hour adjustments (they have no location).
const ADJUSTMENTS_KEY = '__adjustments'
const IS_WEB = Platform.OS === 'web'
const SANS     = theme.fonts.sans


const BG          = '#1A1D23'
const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const BORDER      = '#2C3540'
const BORDER_STR  = '#3B4652'
const LIVE        = '#58A6FF'
const LIVE_10     = LIVE + '1A'
const PANEL_INSET = '#161A20'
const SURFACE_ALT = '#262E37'
const TEXT_LOW    = '#636C78'
const MUTED_50    = MUTED + '80'
const DANGER      = '#CC3333'
// Sourced from lib/theme.ts rather than hardcoded: this is the native
// fallback for --ok, and a local hex duplicate would drift from the token.
const OK          = theme.colors.ok

// ── Root screen ───────────────────────────────────────────────────────────────

export default function Hours() {
  const { width } = useSsrSafeWindowDimensions()
  const { currentTeamNumber, currentMembership, loading: teamLoading } = useTeam()
  const [userId, setUserId] = useState<string | null>(null)

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setUserId(data.user?.id ?? null))
  }, [])

  // Cache read — applied right after mount (not in the useState initializer)
  // so the first client render matches the server-rendered HTML.
  const [isMentorFast, setIsMentorFast] = useState(false)
  useEffect(() => {
    if (typeof window === 'undefined') return
    try {
      const tn = kv.get('auton:currentTeamNumber')
      if (!tn) return
      setIsMentorFast(readCachedAccess()?.isAdult === true)
    } catch { /* localStorage unavailable */ }
  }, [])
  // Adults have no personal hours; they see the team leaderboard and decide requests.
  const isMentor = accessOf(currentMembership).isAdult
  const isMentorLayout = teamLoading ? isMentorFast : isMentor

  // Submit modal (member)
  const [submitModal, setSubmitModal] = useState({
    visible: false, mins: '', reason: '', saving: false, err: '',
  })
  // Adjust modal (admin)
  const [adjustModal, setAdjustModal] = useState<{
    visible: boolean; targetUserId: string; targetName: string
    mins: string; reason: string; saving: boolean; err: string
  }>({ visible: false, targetUserId: '', targetName: '', mins: '', reason: '', saving: false, err: '' })
  // MentorView owns the leaderboard/timeline data (useTeamSignins + the
  // expanded member's fetchUserTimeline) and already has a reloadAll()
  // it uses after approve/reject — capture that here so handleAdjust (which
  // lives in this parent, alongside the modal) can trigger the same refetch
  // after a successful insert instead of leaving the UI stale until reload.
  const adjustReloadRef = useRef<(() => void) | null>(null)

  const openAdjust = (targetUserId: string, targetName: string, onSaved: () => void) => {
    adjustReloadRef.current = onSaved
    setAdjustModal({ visible: true, targetUserId, targetName, mins: '', reason: '', saving: false, err: '' })
  }

  const season = new Date().getFullYear()

  // ── Submit handler (member) ───────────────────────────────────────────────
  const handleSubmit = async () => {
    const m = parseInt(submitModal.mins, 10)
    if (!m || m <= 0) { setSubmitModal(s => ({ ...s, err: 'Enter a positive number of minutes.' })); return }
    if (!submitModal.reason.trim()) { setSubmitModal(s => ({ ...s, err: 'Reason is required.' })); return }
    if (!(await guardContent(submitModal.reason))) return
    if (!userId || !currentTeamNumber) return
    setSubmitModal(s => ({ ...s, saving: true, err: '' }))
    const { error } = await supabase.from('hour_adjustments').insert({
      team_number: currentTeamNumber,
      user_id:    userId,
      minutes:    m,
      reason:     submitModal.reason.trim(),
      kind:       'member_submission',
      status:     'pending',
      created_by: userId,
      season,
    })
    if (error) { setSubmitModal(s => ({ ...s, saving: false, err: error.message })); return }
    setSubmitModal({ visible: false, mins: '', reason: '', saving: false, err: '' })
  }

  // ── Adjust handler (admin) ────────────────────────────────────────────────
  const handleAdjust = async () => {
    const m = parseInt(adjustModal.mins, 10)
    if (isNaN(m) || m === 0) { setAdjustModal(s => ({ ...s, err: 'Enter a nonzero number of minutes (negative to subtract).' })); return }
    if (!adjustModal.reason.trim()) { setAdjustModal(s => ({ ...s, err: 'Reason is required.' })); return }
    if (!(await guardContent(adjustModal.reason))) return
    if (!userId || !currentTeamNumber) return
    setAdjustModal(s => ({ ...s, saving: true, err: '' }))
    const { error } = await supabase.from('hour_adjustments').insert({
      team_number: currentTeamNumber,
      user_id:    adjustModal.targetUserId,
      minutes:    m,
      reason:     adjustModal.reason.trim(),
      kind:       'admin_adjustment',
      status:     'approved',
      created_by: userId,
      season,
    })
    if (error) { setAdjustModal(s => ({ ...s, saving: false, err: error.message })); return }
    setAdjustModal(s => ({ ...s, visible: false, saving: false }))
    adjustReloadRef.current?.()
  }

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
      {/* ── Header ── */}
      <View style={{
        minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10, flexShrink: 0,
        flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
        borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
      }}>
        <Text {...H1} style={{ ...PAGE_TITLE, paddingLeft: titleInset(width) }}>
          Hours
        </Text>
        {!isMentorLayout && (
          <Pressable
            onPress={() => setSubmitModal(s => ({ ...s, visible: true }))}
            style={{
              paddingVertical: 5, paddingHorizontal: 10,
              borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control,
              borderColor: BUTTON_EDGE,
            }}
          >
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>
              + SUBMIT HOURS
            </Text>
          </Pressable>
        )}
      </View>

      <TeamTabNav />

      {/* ── Main content ── */}
      {isMentorLayout ? (
        <MentorView
          teamNumber={currentTeamNumber}
          userId={userId}
          season={season}
          openAdjust={openAdjust}
        />
      ) : (
        <MemberView
          userId={userId}
          teamNumber={currentTeamNumber}
          season={season}
        />
      )}

      {/* ── Submit Hours Modal (member) ── */}
      <HoursModal
        visible={submitModal.visible}
        title="Submit Hours"
        subtitle="Request will be reviewed by a mentor."
        minsLabel="Minutes to add"
        minsValue={submitModal.mins}
        onChangeMins={v => setSubmitModal(s => ({ ...s, mins: v.replace(/[^0-9]/g, '') }))}
        reasonValue={submitModal.reason}
        onChangeReason={v => setSubmitModal(s => ({ ...s, reason: v }))}
        err={submitModal.err}
        saving={submitModal.saving}
        onSubmit={handleSubmit}
        onCancel={() => setSubmitModal(s => ({ ...s, visible: false, err: '' }))}
        actionLabel="SUBMIT"
      />

      {/* ── Adjust Hours Modal (admin) ── */}
      <HoursModal
        visible={adjustModal.visible}
        title={`Adjust Hours — ${adjustModal.targetName}`}
        subtitle="Applied instantly. Negative values subtract hours."
        minsLabel="Minutes (negative to subtract)"
        minsValue={adjustModal.mins}
        onChangeMins={v => setAdjustModal(s => ({ ...s, mins: v.replace(/[^0-9\-]/g, '') }))}
        reasonValue={adjustModal.reason}
        onChangeReason={v => setAdjustModal(s => ({ ...s, reason: v }))}
        err={adjustModal.err}
        saving={adjustModal.saving}
        onSubmit={handleAdjust}
        onCancel={() => setAdjustModal(s => ({ ...s, visible: false, err: '' }))}
        actionLabel="APPLY"
      />
    </View>
  )
}

// ── MentorView ────────────────────────────────────────────────────────────────

function MentorView({
  teamNumber, userId, season, openAdjust,
}: {
  teamNumber: number | null
  userId: string | null
  season: number
  openAdjust: (uid: string, name: string, onSaved: () => void) => void
}) {
  const { submissions, loading: pendingLoading, reload: reloadPending } = usePendingSubmissions(teamNumber)
  const { width } = useSsrSafeWindowDimensions()
  const phoneLayout = width < 768
  const { rows, loading: lbLoading, reload: reloadLb } = useTeamSignins(teamNumber)
  const [lbSkeletonCount] = useCachedCount(`lb:${teamNumber ?? 'x'}`, 5)

  // The open row and its timeline are remembered in memory (lib/pageState.ts).
  const [expandedUid, setExpandedUid] = usePageState<string | null>('hours:expandedUid', null)
  const [expandedItems, setExpandedItems] = usePageState<TimelineItem[] | null>('hours:expandedItems', null)
  const [expandLoading, setExpandLoading] = useState(false)
  const [decidingId, setDecidingId] = useState<string | null>(null)

  useFocusEffect(useCallback(() => { reloadPending(); reloadLb() }, [reloadPending, reloadLb]))

  const reloadAll = useCallback((refreshExpanded = false) => {
    reloadPending()
    reloadLb()
    if (refreshExpanded && expandedUid && teamNumber) {
      setExpandLoading(true)
      fetchUserTimeline(expandedUid, teamNumber, season).then(items => {
        setExpandedItems(items)
        setExpandLoading(false)
      })
    }
  }, [reloadPending, reloadLb, expandedUid, teamNumber, season])

  const expandMember = async (uid: string) => {
    if (expandedUid === uid) { setExpandedUid(null); setExpandedItems(null); return }
    if (!teamNumber) return
    setExpandedUid(uid)
    setExpandedItems(null)
    setExpandLoading(true)
    const items = await fetchUserTimeline(uid, teamNumber, season)
    setExpandedItems(items)
    setExpandLoading(false)
  }

  const decide = async (id: string, status: 'approved' | 'rejected') => {
    if (!userId) return
    setDecidingId(id)
    const { error } = await supabase
      .from('hour_adjustments')
      .update({ status, decided_by: userId, decided_at: new Date().toISOString() })
      .eq('id', id)
    setDecidingId(null)
    if (!error) reloadAll(true)
  }

  const rankOf = new Map(rows.map((r, i) => [r.user_id, i + 1]))
  const leaderColumns: DataColumn<TeamSigninRow>[] = [
    { key: 'rank', label: '#', track: '64px', numeric: true, phone: 'hidden',
      render: (r) => <Text style={{ ...VALUE_TEXT, fontSize: 13, fontWeight: '700', color: cv('var(--muted-50)', MUTED_50) as any, ...TABLE_NUM }}>{rankOf.get(r.user_id)}</Text> },
    { key: 'name', label: 'MEMBER', track: 'minmax(200px, 1fr)', phone: 'title',
      render: (r) => <Text numberOfLines={2} style={{ fontFamily: SANS, fontSize: 15, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>{phoneLayout ? `${rankOf.get(r.user_id)}. ${r.display_name}` : r.display_name}</Text> },
    { key: 'hours', label: 'HOURS THIS SEASON', phoneLabel: 'HOURS', track: '200px', numeric: true,
      render: (r) => <Text style={{ ...CELL_MONO, ...TABLE_NUM, fontWeight: r.seasonTotal > 0 ? '700' : '500', color: r.seasonTotal > 0 ? cv('var(--fg)', FG) as any : cv('var(--muted)', MUTED) as any }}>{r.seasonTotal > 0 ? formatHours(r.seasonTotal) : 'NO HOURS'}</Text> },
  ]
  const pendingColumns: DataColumn<PendingSubmission>[] = [
    { key: 'who', label: 'MEMBER', track: '240px', phone: 'title',
      render: (s) => <Text numberOfLines={2} style={{ fontFamily: SANS, fontSize: 15, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>{s.submitterName}</Text> },
    { key: 'reason', label: 'REASON', track: 'minmax(220px, 1fr)', wrap: true,
      render: (s) => <Text style={{ fontFamily: SANS, fontSize: 14, color: cv('var(--muted)', MUTED) as any }}>{s.reason}</Text> },
    { key: 'date', label: 'SUBMITTED', track: '130px',
      render: (s) => <Text style={CELL_MONO}>{shortDay(s.created_at)}</Text> },
    { key: 'change', label: 'CHANGE', track: '120px', numeric: true, phone: 'badge',
      render: (s) => <Text style={{ ...CELL_MONO, ...TABLE_NUM, fontWeight: '700', color: cv('var(--ok)', OK) as any }}>{formatMinutes(s.minutes)}</Text> },
  ]

  return (
    <PageContainer>
      {/* Pending submissions — surfaced at top */}
      {(pendingLoading || submissions.length > 0) && (
        <View>
          <SectionLabel>{`Pending${!pendingLoading && submissions.length > 0 ? ` (${submissions.length})` : ''}`}</SectionLabel>
          <DataTable
            columns={pendingColumns}
            rows={submissions}
            rowKey={(s) => s.id}
            loading={pendingLoading}
            skeletonRows={2}
            actionsWidth={200}
            actions={(s) => (
              <DecideButtons
                deciding={decidingId === s.id}
                onApprove={() => decide(s.id, 'approved')}
                onReject={() => decide(s.id, 'rejected')}
              />
            )}
          />
        </View>
      )}

      {/* Open kiosk: start one, running kiosks, sessions to review (migration 205) */}
      {!!teamNumber && <OpenKioskPanel teamNumber={teamNumber} />}

      {/* Leaderboard */}
      <View>
        <SectionLabel>{`${season} Leaderboard`}</SectionLabel>
        {!lbLoading && rows.length === 0 ? (
          <Panel>
            <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--muted-50)', MUTED_50) as any }}>
              No hours recorded this season.
            </Text>
          </Panel>
        ) : (
          <DataTable
            columns={leaderColumns}
            rows={rows}
            rowKey={(r) => r.user_id}
            loading={lbLoading}
            skeletonRows={lbSkeletonCount}
            onRowPress={(r) => expandMember(r.user_id)}
            actionsWidth={48}
            expandedKey={expandedUid}
            rowStyle={(r) => (expandedUid === r.user_id ? { background: 'var(--live-10)' } : undefined)}
            actions={(r) => (
              <Text style={{ fontFamily: MONO_LABEL, fontSize: 14, color: expandedUid === r.user_id ? cv('var(--fg)', FG) as any : cv('var(--muted-50)', MUTED_50) as any }}>
                {expandedUid === r.user_id ? '˅' : '›'}
              </Text>
            )}
            renderExpanded={(r) => (
              <ExpandedMember
                items={expandedItems}
                loading={expandLoading}
                decidingId={decidingId}
                onAdjust={() => openAdjust(r.user_id, r.display_name, () => reloadAll(true))}
                onApprove={id => decide(id, 'approved')}
                onReject={id => decide(id, 'rejected')}
                last
              />
            )}
          />
        )}
      </View>
    </PageContainer>
  )
}

// ── MemberView ────────────────────────────────────────────────────────────────

function MemberView({
  userId, teamNumber, season,
}: {
  userId: string | null
  teamNumber: number | null
  season: number
}) {
  const { signins, adjustments, openSession, seasonTotal, loading, reload } = useMySignins(userId, teamNumber)
  const { width } = useSsrSafeWindowDimensions()
  const wideLayout = IS_WEB && width >= 1024
  const [liveSeconds, setLiveSeconds] = useState(0)
  const [tlSkeletonCount] = useCachedCount(`tl:${userId ?? 'x'}:${teamNumber ?? 'x'}`, 4)
  // null = "ALL" (no filter). ADJUSTMENTS_KEY = approved adjustments (they
  // have no location). Anything else is a location name as it was at sign-in
  // ("No location" for none). Migration 204 replaced sub-teams here.
  const [hoursFilter, setHoursFilter] = usePageState<string | null>('hours:locationFilter', null, { persist: true })

  useFocusEffect(useCallback(() => { reload() }, [reload]))

  useEffect(() => {
    if (!openSession) return
    const clockIn = new Date(openSession.clock_in_at).getTime()
    const tick = () => setLiveSeconds(Math.floor((Date.now() - clockIn) / 1000))
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [openSession?.clock_in_at])

  // Build chronological timeline from signins + adjustments
  const timeline = useMemo((): TimelineItem[] => {
    const signinItems: TimelineItem[] = signins
      .filter(s => (s.meetings as { season: number } | null)?.season === season)
      .map(s => {
        return {
          type: 'signin' as const,
          id: s.id,
          date: s.clock_in_at,
          title: (s.meetings as { title: string } | null)?.title ?? 'Meeting',
          duration: s.clock_out_at ? computeHours(s.clock_in_at, s.clock_out_at) : null,
          isOpen: !s.clock_out_at,
          autoClosed: !!s.clock_out_at && s.auto_closed,
          needsReview: !!s.needs_review,
          locationName: s.location_name ?? null,
        }
      })
    const adjItems: TimelineItem[] = adjustments.map(a => ({
      type: 'adjustment' as const,
      id: a.id,
      date: a.created_at,
      adjustment: a,
    }))
    return [...signinItems, ...adjItems].sort(
      (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
    )
  }, [signins, adjustments, season])

  // ── Location breakdown (migration 204) ──────────────────────────────────
  // Same inputs and the same math as seasonTotal (closed signins + approved
  // adjustments this season), grouped by the location's name at sign-in.
  // Adjustments have no location, so they are their own row and the groups
  // always sum back to seasonTotal.
  const breakdown = useMemo(() => {
    const groups = new Map<string, { label: string; hours: number }>()
    const bump = (key: string, label: string, hrs: number) => {
      const cur = groups.get(key) ?? { label, hours: 0 }
      cur.hours += hrs
      groups.set(key, cur)
    }
    const seasonClosed = signins.filter(s => s.clock_out_at && (s.meetings as { season: number } | null)?.season === season)
    for (const [name, rows] of groupByLocation(seasonClosed)) {
      for (const s of rows) bump(name, name, computeHours(s.clock_in_at, s.clock_out_at!))
    }
    const approvedMinutes = adjustments
      .filter(a => a.status === 'approved')
      .reduce((sum, a) => sum + a.minutes, 0)
    if (approvedMinutes !== 0) bump(ADJUSTMENTS_KEY, 'Adjustments', approvedMinutes / 60)
    return Array.from(groups.entries())
      .map(([key, v]) => ({ key, ...v }))
      .sort((a, b) => b.hours - a.hours)
  }, [signins, adjustments, season])

  const activeGroupLabel = hoursFilter ? breakdown.find(g => g.key === hoursFilter)?.label ?? null : null

  const filteredTimeline = useMemo(() => {
    if (hoursFilter === null) return timeline
    return timeline.filter(item => {
      if (item.type === 'adjustment') return hoursFilter === ADJUSTMENTS_KEY
      return ((item.locationName ?? '').trim() || NO_LOCATION) === hoursFilter
    })
  }, [timeline, hoursFilter])

  const liveHours = openSession ? liveSeconds / 3_600 : 0

  const downloadCsv = () => {
    if (!IS_WEB || typeof document === 'undefined') return
    const rows = [
      'meeting_title,date,season,location,clock_in,clock_out,hours,time,auto_signed_out,needs_review',
      ...signins
        .filter(s => s.clock_out_at && (s.meetings as { season?: number } | null)?.season === season)
        .map(s => {
          const title = (s.meetings as { title?: string } | null)?.title ?? ''
          const date  = s.clock_in_at ? new Date(s.clock_in_at).toISOString().slice(0, 10) : ''
          const cIn   = s.clock_in_at ? new Date(s.clock_in_at).toISOString() : ''
          const cOut  = s.clock_out_at ? new Date(s.clock_out_at).toISOString() : ''
          const h     = s.clock_in_at && s.clock_out_at ? computeHours(s.clock_in_at, s.clock_out_at) : null
          const hrs   = h === null ? '' : h.toFixed(2)
          const time  = h === null ? '' : formatHours(h)
          // auto_signed_out: End Meeting, the end-time close or Sign Out Everyone
          // closed it, not the student (signins.auto_closed).
          return `${csvCell(title)},${date},${season},${csvCell(s.location_name ?? '')},${cIn},${cOut},${hrs},${time},${s.auto_closed ? 'yes' : 'no'},${s.needs_review ? 'yes' : 'no'}`
        }),
    ]
    saveTextFile(`my-hours-team${teamNumber ?? 'x'}-${season}.csv`, rows.join('\n') + '\n')
  }

  const closedSignins = signins.filter(s => s.clock_out_at && (s.meetings as { season?: number } | null)?.season === season)

  const breakdownTotal = breakdown.reduce((n, g) => n + g.hours, 0)
  const breakdownColumns: DataColumn<typeof breakdown[number]>[] = [
    { key: 'name', label: 'LOCATION', track: 'minmax(160px, 1fr)', phone: 'title',
      render: (g) => (
        <Text numberOfLines={2} style={{ flexShrink: 1, fontFamily: SANS, fontSize: 15, fontWeight: hoursFilter === g.key ? '700' : '600', color: cv('var(--fg)', FG) as any }}>{g.label}</Text>
      ) },
    { key: 'share', label: 'SHARE', track: '100px', numeric: true,
      render: (g) => <Text style={{ ...CELL_MONO, ...TABLE_NUM }}>{breakdownTotal > 0 ? `${Math.round((g.hours / breakdownTotal) * 100)}%` : '—'}</Text> },
    { key: 'hours', label: 'HOURS', track: '140px', numeric: true, phone: 'badge',
      render: (g) => <Text style={{ ...CELL_MONO, ...TABLE_NUM, fontWeight: '700', color: cv('var(--fg)', FG) as any }}>{formatHours(g.hours)}</Text> },
  ]
  const timelineColumns: DataColumn<TimelineItem>[] = [
    { key: 'date', label: 'DATE', track: '110px',
      render: (t) => <Text style={CELL_MONO}>{shortDay(t.date)}</Text> },
    { key: 'entry', label: 'ENTRY', track: 'minmax(200px, 1fr)', phone: 'title',
      render: (t) => (
        <Text numberOfLines={2} style={{ fontFamily: SANS, fontSize: 15, fontWeight: '600', color: cv('var(--fg)', FG) as any, textDecorationLine: t.type === 'adjustment' && t.adjustment.status === 'rejected' ? 'line-through' : 'none' }}>
          {t.type === 'signin' ? t.title : t.adjustment.reason}
        </Text>
      ) },
    { key: 'kind', label: 'TYPE', track: '130px',
      render: (t) => <Text style={CELL_MONO}>{t.type === 'signin' ? 'MEETING' : t.adjustment.kind === 'admin_adjustment' ? 'ADJUSTED' : 'REQUESTED'}</Text> },
    { key: 'loc', label: 'LOCATION', track: '180px',
      render: (t) => <Text numberOfLines={1} style={CELL_MONO}>{t.type === 'signin' ? (t.locationName ?? '—').toUpperCase() : '—'}</Text> },
    { key: 'hours', label: 'HOURS', track: '130px', numeric: true, phone: 'badge',
      render: (t) => t.type === 'signin'
        ? <Text style={{ ...CELL_MONO, ...TABLE_NUM, fontWeight: '700', color: cv('var(--fg)', FG) as any }}>{t.duration !== null ? formatHours(t.duration) : '—'}</Text>
        : <Text style={{ ...CELL_MONO, ...TABLE_NUM, fontWeight: '700', color: t.adjustment.status === 'rejected' ? cv('var(--muted-50)', MUTED_50) as any : t.adjustment.minutes >= 0 ? cv('var(--ok)', OK) as any : cv('var(--danger)', DANGER) as any }}>{formatMinutes(t.adjustment.minutes)}</Text> },
    { key: 'status', label: 'STATUS', track: '150px',
      render: (t) => <TimelineStatus item={t} /> },
  ]

  return (
    <PageContainer>
      {/* Readout and the location breakdown: side by side from 1024px
          (dashboard rule), stacked below. */}
      <DashGrid>
      <DashCell span={wideLayout ? 4 : 12}>
      <Panel style={{ flex: 1 }}>
        <View style={{ alignItems: 'center', justifyContent: 'center', paddingVertical: 8, flex: 1 }}>
          <Text style={{
            fontFamily: MONO_DATA, fontSize: 38, fontWeight: '700', letterSpacing: -1,
            color: loading ? cv('var(--text-low)', theme.colors.textLow) as any : cv('var(--live)', LIVE) as any,
          }}>
            {loading ? '—' : formatHours(seasonTotal)}
          </Text>
          {!loading && !!openSession && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 }}>
              <View {...({ className: 'led-live' } as object)} style={{ width: 7, height: 7, borderRadius: theme.radius.full, backgroundColor: cv('var(--live)', LIVE) as any }} />
              <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--live)', LIVE) as any }}>
                +{formatHours(liveHours)} live
              </Text>
            </View>
          )}
          <Text style={{
            fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
            color: cv('var(--muted-50)', MUTED_50) as any, marginTop: 10,
          }}>
            {season} SEASON
          </Text>
        </View>
      </Panel>
      </DashCell>

      {/* Location breakdown — doubles as the filter: click a row to narrow the
          Timeline below to that group, click it again to clear back to ALL. */}
      {/* Always shown (owner, 2026-11-19): a placeholder while loading, an
          empty state before the first hours. */}
      <DashCell span={wideLayout ? 8 : 12}>
          <DataTable
            columns={breakdownColumns}
            rows={breakdown}
            rowKey={(g) => g.key}
            loading={loading}
            skeletonRows={2}
            empty={
              <View style={{ padding: 16 }} testID="hours-breakdown-empty">
                <Text style={{ fontFamily: SANS, fontSize: 14, lineHeight: 20, color: cv('var(--muted)', MUTED) as any }}>
                  No hours yet. Sign in at a meeting and your hours show up here, split by location.
                </Text>
              </View>
            }
            onRowPress={(g) => setHoursFilter(f => (f === g.key ? null : g.key))}
            rowStyle={(g) => (hoursFilter === g.key ? { background: 'var(--panel-raised)', boxShadow: 'inset 2px 0 0 var(--border-str)' } : undefined)}
          />
      </DashCell>
      </DashGrid>

      {/* Timeline */}
      {(loading || filteredTimeline.length > 0) && (
        <View>
          <SectionLabel>{hoursFilter ? `Timeline — ${activeGroupLabel}` : 'Timeline'}</SectionLabel>
          <DataTable
            columns={timelineColumns}
            rows={filteredTimeline}
            rowKey={(t) => t.id}
            loading={loading}
            skeletonRows={tlSkeletonCount}
          />
        </View>
      )}

      {!loading && filteredTimeline.length === 0 && (
        <Panel>
          <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--muted-50)', MUTED_50) as any }}>
            {hoursFilter
              ? `No hours logged for ${activeGroupLabel}.`
              : 'No hours recorded this season.\nClock in to a meeting to get started.'}
          </Text>
        </Panel>
      )}

      {/* CSV download */}
      {IS_WEB && !loading && closedSignins.length > 0 && (
        <Pressable
          onPress={downloadCsv}
          style={{
            alignSelf: 'flex-start', paddingVertical: 5, paddingHorizontal: 10,
            borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control, borderColor: BUTTON_EDGE,
          }}
        >
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>
            DOWNLOAD CSV
          </Text>
        </Pressable>
      )}
    </PageContainer>
  )
}

// ── Table helpers (lists rule, owner 2026-11-12) ─────────────────────────────

const CELL_MONO = { fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }

function shortDay(iso: string | null): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }).toUpperCase()
}

function TimelineStatus({ item }: { item: TimelineItem }) {
  if (item.type === 'signin') {
    if (item.isOpen) {
      return (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View {...({ className: 'led-live' } as object)} style={{ width: 6, height: 6, borderRadius: theme.radius.full, backgroundColor: cv('var(--live)', LIVE) as any }} />
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, fontWeight: '600', color: cv('var(--live)', LIVE) as any }}>LIVE</Text>
        </View>
      )
    }
    if (item.needsReview) {
      return <Text accessibilityLabel="Signed out automatically, waiting for an adult to review" style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--warn)', theme.colors.warn) as any }}>NEEDS REVIEW</Text>
    }
    return item.autoClosed
      ? <Text accessibilityLabel="Signed out automatically" style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--warn)', theme.colors.warn) as any }}>AUTO SIGN-OUT</Text>
      : <Text style={CELL_MONO}>—</Text>
  }
  const st = item.adjustment.status
  return (
    <View style={{ paddingVertical: 2, paddingHorizontal: 6, borderWidth: 1, borderRadius: theme.radius.tag, borderColor: st === 'approved' ? cv('var(--border-str)', BORDER_STR) as any : BORDER }}>
      <Text style={{ fontFamily: MONO_LABEL, fontSize: 10, fontWeight: '600', letterSpacing: 0.5, color: st === 'approved' ? cv('var(--fg)', FG) as any : MUTED_50 as any }}>
        {st === 'pending' ? 'PENDING' : st === 'approved' ? 'APPROVED' : 'REJECTED'}
      </Text>
    </View>
  )
}

function DecideButtons({ deciding, onApprove, onReject }: { deciding: boolean; onApprove: () => void; onReject: () => void }) {
  return (
    <View style={{ flexDirection: 'row', gap: 6 }}>
      <Pressable
        onPress={deciding ? undefined : onApprove}
        accessibilityLabel="Approve"
        style={{ paddingVertical: 4, paddingHorizontal: 8, borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.tag, borderColor: deciding ? BORDER : cv('var(--border-str)', BORDER_STR) as any, opacity: deciding ? 0.5 : 1 }}
      >
        <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: deciding ? MUTED : cv('var(--fg)', FG) as any }}>APPROVE</Text>
      </Pressable>
      <Pressable
        onPress={deciding ? undefined : onReject}
        accessibilityLabel="Reject"
        style={{ paddingVertical: 4, paddingHorizontal: 8, borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.tag, borderColor: BORDER, opacity: deciding ? 0.5 : 1 }}
      >
        <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: deciding ? MUTED_50 : cv('var(--muted)', MUTED) as any }}>REJECT</Text>
      </Pressable>
    </View>
  )
}

// ── ExpandedMember ────────────────────────────────────────────────────────────

function ExpandedMember({
  items, loading, decidingId, onAdjust, onApprove, onReject, last,
}: {
  items: TimelineItem[] | null
  loading: boolean
  decidingId: string | null
  onAdjust: () => void
  onApprove: (id: string) => void
  onReject: (id: string) => void
  last?: boolean
}) {
  return (
    <View style={{
      borderBottomWidth: last ? 0 : 1,
      borderBottomColor: cv('var(--border)', theme.colors.border) as any,
      backgroundColor: cv('var(--panel-inset)', PANEL_INSET) as any,
    }}>
      {loading || !items ? (
        <View style={{ padding: 16, gap: 10 }}>
          {[0, 1, 2].map(i => <SkeletonTimelineRow key={i} last={i === 2} inset />)}
        </View>
      ) : items.length === 0 ? (
        <View style={{ padding: 16 }}>
          <Text style={{ fontFamily: SANS, fontSize: 12, color: cv('var(--muted-50)', MUTED_50) as any }}>
            No activity this season.
          </Text>
        </View>
      ) : (
        items.map((item, i) => (
          <TimelineRow
            key={item.id}
            item={item}
            last={i === items.length - 1}
            inset
            decidingId={decidingId}
            onApprove={onApprove}
            onReject={onReject}
          />
        ))
      )}
      {/* + ADJUST chip */}
      <View style={{ padding: 12, paddingTop: 0, alignItems: 'flex-start' }}>
        <Pressable
          onPress={onAdjust}
          style={{
            paddingVertical: 4, paddingHorizontal: 10,
            borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.tag,
            borderColor: cv('var(--border-str)', BORDER_STR) as any,
          }}
        >
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--fg)', FG) as any }}>
            + ADJUST
          </Text>
        </Pressable>
      </View>
    </View>
  )
}

// ── TimelineRow ───────────────────────────────────────────────────────────────

function TimelineRow({
  item, last, inset, decidingId, onApprove, onReject,
}: {
  item: TimelineItem
  last?: boolean
  inset?: boolean
  decidingId?: string | null
  onApprove?: (id: string) => void
  onReject?: (id: string) => void
}) {
  const pad = inset ? 12 : 16
  const borderBg = inset ? PANEL_INSET : BORDER

  if (item.type === 'signin') {
    const date = new Date(item.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
    return (
      <View style={{
        flexDirection: 'row', alignItems: 'center', gap: 10,
        paddingHorizontal: pad, paddingVertical: 12,
        borderBottomWidth: last ? 0 : 1, borderBottomColor: borderBg,
      }}>
        {/* Left accent: blue for open, muted for closed */}
        <View style={{
          width: 2, height: 36, borderRadius: theme.radius.control,
          backgroundColor: item.isOpen ? cv('var(--live)', LIVE) as any : cv('var(--muted-50)', MUTED_50) as any,
          flexShrink: 0,
        }} />
        <View style={{ flex: 1 }}>
          <Text style={{ fontFamily: SANS, fontSize: 13, fontWeight: '600', color: cv('var(--fg)', FG) as any }} numberOfLines={1}>
            {item.title}
          </Text>
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.4, color: cv('var(--muted)', MUTED) as any, marginTop: 2 }}>
            {date}{item.locationName ? ` · ${item.locationName}` : ''}
          </Text>
        </View>
        {item.isOpen ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View {...({ className: 'led-live' } as object)} style={{ width: 6, height: 6, borderRadius: theme.radius.full, backgroundColor: cv('var(--live)', LIVE) as any }} />
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, fontWeight: '600', color: cv('var(--live)', LIVE) as any }}>
              LIVE
            </Text>
          </View>
        ) : (
          <View style={{ alignItems: 'flex-end', gap: 3 }}>
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any, textAlign: 'right' as const }}>
              {item.duration !== null ? formatHours(item.duration) : ''}
            </Text>
            {item.needsReview ? (
              <Text
                accessibilityLabel="Signed out automatically, waiting for an adult to review"
                style={{ fontFamily: MONO_LABEL, fontSize: 10, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--warn)', theme.colors.warn) as any }}
              >
                NEEDS REVIEW
              </Text>
            ) : item.autoClosed && (
              <Text
                accessibilityLabel="Signed out automatically"
                style={{ fontFamily: MONO_LABEL, fontSize: 10, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--warn)', theme.colors.warn) as any }}
              >
                AUTO SIGN-OUT
              </Text>
            )}
          </View>
        )}
      </View>
    )
  }

  // Adjustment row
  const adj = item.adjustment
  const isPending  = adj.status === 'pending'
  const isApproved = adj.status === 'approved'
  const isRejected = adj.status === 'rejected'
  const date = new Date(item.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  const deciding = decidingId === adj.id

  // "Approved" is a historical decision, not a live/current state — neutral
  // treatment, matching the same "data, not live" logic as a won-match badge.
  const statusBorderColor = isPending ? MUTED_50 : isApproved ? cv('var(--border-str)', BORDER_STR) as any : BORDER
  const statusTextColor   = isPending ? MUTED_50 : isApproved ? cv('var(--fg)', FG) as any : MUTED_50
  const statusLabel       = isPending ? 'PENDING' : isApproved ? 'APPROVED' : 'REJECTED'

  const minuteColor = isRejected ? MUTED_50 : adj.minutes >= 0 ? cv('var(--ok)', OK) : DANGER

  return (
    <View style={{
      paddingHorizontal: pad, paddingVertical: 12,
      borderBottomWidth: last ? 0 : 1, borderBottomColor: borderBg,
    }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={{
            fontFamily: SANS, fontSize: 13, fontWeight: '600',
            color: cv('var(--fg)', FG) as any,
            textDecorationLine: isRejected ? 'line-through' : 'none',
          }} numberOfLines={2}>
            {adj.reason}
          </Text>
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.4, color: cv('var(--muted-50)', MUTED_50) as any }}>
            {adj.kind === 'admin_adjustment' ? 'Admin · ' : 'Submitted · '}{date}
          </Text>
        </View>
        <View style={{ alignItems: 'flex-end', gap: 6 }}>
          <Text style={{
            fontFamily: MONO_DATA, fontSize: 13, fontWeight: '600', color: minuteColor as any,
            textDecorationLine: isRejected ? 'line-through' : 'none',
          }}>
            {formatMinutes(adj.minutes)}
          </Text>
          <View style={{ paddingVertical: 2, paddingHorizontal: 6, borderWidth: 1, borderRadius: theme.radius.tag, borderColor: statusBorderColor }}>
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 10, fontWeight: '600', letterSpacing: 0.5, color: statusTextColor as any }}>
              {statusLabel}
            </Text>
          </View>
        </View>
      </View>
      {/* Admin approve/reject chips (only in expanded member view) */}
      {isPending && onApprove && onReject && (
        <View style={{ flexDirection: 'row', gap: 6, marginTop: 8 }}>
          <Pressable
            onPress={deciding ? undefined : () => onApprove(adj.id)}
            style={{
              paddingVertical: 3, paddingHorizontal: 8, borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.tag,
              borderColor: deciding ? BORDER : cv('var(--border-str)', BORDER_STR) as any,
              opacity: deciding ? 0.5 : 1,
            }}
          >
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: deciding ? MUTED : cv('var(--fg)', FG) as any }}>
              APPROVE
            </Text>
          </Pressable>
          <Pressable
            onPress={deciding ? undefined : () => onReject(adj.id)}
            style={{
              paddingVertical: 3, paddingHorizontal: 8, borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.tag,
              borderColor: deciding ? BORDER : BUTTON_EDGE,
              opacity: deciding ? 0.5 : 1,
            }}
          >
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: deciding ? MUTED_50 : cv('var(--muted)', MUTED) as any }}>
              REJECT
            </Text>
          </Pressable>
        </View>
      )}
    </View>
  )
}

// ── Skeleton rows ─────────────────────────────────────────────────────────────

function SkeletonTimelineRow({ last, inset }: { last?: boolean; inset?: boolean }) {
  const pad = inset ? 12 : 16
  return (
    <View style={{
      flexDirection: 'row', alignItems: 'center', gap: 10,
      paddingHorizontal: pad, paddingVertical: 12,
      borderBottomWidth: last ? 0 : 1, borderBottomColor: inset ? PANEL_INSET : cv('var(--border)', theme.colors.border) as any,
    }}>
      <View style={{ width: 2, height: 36, backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.control, flexShrink: 0 }} />
      <View style={{ flex: 1, gap: 6 }}>
        <View style={{ height: 13, width: '65%', backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag }} />
        <View style={{ height: 11, width: '35%', backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag }} />
      </View>
      <View style={{ width: 50, height: 12, backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag }} />
    </View>
  )
}

// ── HoursModal ────────────────────────────────────────────────────────────────

// Exported so roster.tsx's per-member ADJUST HOURS reuses this exact form
// rather than hand-rolling a second one that could drift from it. Same
// precedent as budget.tsx importing BudgetSection from projects.tsx.
export function HoursModal({
  visible, title, subtitle, minsLabel, minsValue, onChangeMins,
  reasonValue, onChangeReason, err, saving, onSubmit, onCancel, actionLabel,
}: {
  visible: boolean; title: string; subtitle: string
  minsLabel: string; minsValue: string; onChangeMins: (v: string) => void
  reasonValue: string; onChangeReason: (v: string) => void
  err: string; saving: boolean
  onSubmit: () => void; onCancel: () => void; actionLabel: string
}) {
  return (
    <ModalSheet visible={visible} onClose={onCancel}>
          {/* Modal header */}
          <View style={{
            paddingHorizontal: 20, paddingVertical: 14,
            borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
          }}>
            <ModalTitle>{title}</ModalTitle>
            <ModalBody style={{ marginTop: 4 }}>{subtitle}</ModalBody>
          </View>

          {/* Modal body */}
          <View style={{ padding: 20, gap: 16 }}>  {/* one scroller per dialog: the sheet body scrolls (owner, 2026-12-03) */}
            <View style={{ gap: 6 }}>
              <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, fontWeight: '600', color: cv('var(--muted)', MUTED) as any }}>{minsLabel.toUpperCase()}</Text>
              <TextInput
                value={minsValue}
                onChangeText={onChangeMins}
                keyboardType="numbers-and-punctuation"
                placeholder="e.g. 60"
                placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
                style={{
                  fontFamily: MONO_LABEL, fontSize: 14, color: cv('var(--fg)', FG) as any,
                  backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
                  borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any, borderRadius: theme.radius.control,
                  paddingHorizontal: 12, paddingVertical: 12,
                  ...(IS_WEB ? { outline: 'none' } : null),
                }}
              />
            </View>
            <View style={{ gap: 6 }}>
              <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, fontWeight: '600', color: cv('var(--muted)', MUTED) as any }}>REASON</Text>
              <TextInput
                value={reasonValue}
                onChangeText={onChangeReason}
                placeholder="Required"
                placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
                multiline
                numberOfLines={3}
                style={{
                  fontFamily: SANS, fontSize: 14, color: cv('var(--fg)', FG) as any,
                  backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
                  borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any, borderRadius: theme.radius.control,
                  paddingHorizontal: 12, paddingVertical: 12,
                  minHeight: 72, textAlignVertical: 'top',
                  ...(IS_WEB ? { outline: 'none' } : null),
                }}
              />
            </View>
            {!!err && (
              <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any }}>{err}</Text>
            )}
          </View>

          {/* Modal footer */}
          <View style={{
            flexDirection: 'row', gap: 10, padding: 16,
            borderTopWidth: 1, borderTopColor: cv('var(--border)', BORDER) as any,
          }}>
            <Pressable
              onPress={onCancel}
              style={{
                flex: 1, paddingVertical: 10, borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control,
                borderColor: BUTTON_EDGE, alignItems: 'center',
              }}
            >
              <Text style={{ ...BUTTON_TEXT, color: cv('var(--muted)', MUTED) as any }}>CANCEL</Text>
            </Pressable>
            <Pressable
              onPress={saving ? undefined : onSubmit}
              style={{
                flex: 1, paddingVertical: 10, borderWidth: 1, borderRadius: theme.radius.control,
                borderColor: BUTTON_EDGE,
                backgroundColor: BUTTON_FILL,
                alignItems: 'center',
                opacity: saving ? 0.5 : 1,
              }}
            >
              <Text style={{ ...BUTTON_TEXT, color: cv('var(--fg)', FG) as any }}>
                {saving ? '…' : actionLabel}
              </Text>
            </Pressable>
          </View>
</ModalSheet>
  )
}
