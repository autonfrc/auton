import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { channelFeature, useTeamModules } from '../../lib/teamModules'
import { H1 } from '../../lib/a11y'
import { ModalSheet, ModalTitle, ModalBody, ModalFooter, ModalError } from '../../components/ui/ModalSheet'
import { SANS, SANS_MED } from '../../lib/fonts'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native'
import { router, useFocusEffect } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { chatTopic, teamTopic, useTopics } from '../../lib/realtimeTopics'
import { useTeam } from '../../lib/useTeam'
import { accessOf, readCachedAccess, roleLabel } from '../../lib/access'
import { MemberPickerList } from '../../components/ui/MemberPicker'
import { guardContent } from '../../lib/contentGuard'
import { useTeamChannels, createChannel, enrollCreator, type Channel } from '../../lib/useChannels'
import { readLocalScope, useIsoLayoutEffect, useLocalScope } from '../../lib/localScope'
import { readDC, readDCSync, writeDC } from '../../lib/dataCache'
import { fetchTeamRoster, type TeamRosterEntry } from '../../lib/useChannelMembers'
import { theme } from '../../lib/theme'
import { useSsrSafeWindowDimensions } from '../../lib/useHydrated'
import { PAGE_TITLE, titleInset } from '../../lib/pageHeader'
// PAGE_HEADER_HEIGHT must match theme.layout.pageHeaderHeight so the chat
// header hairline aligns flush with the sidebar wordmark divider.
const PAGE_HEADER_HEIGHT = theme.layout.pageHeaderHeight
import { EmptyNote, PageContainer, Panel, Spinner } from '../../components/ui'
import { AuditorNotice } from '../../components/ui/AuditorNotice'
import { MegaphoneIcon } from '../../components/ui/Icons'
import { useFirstReveal } from '../../lib/motion'
import { Reveal } from '../../components/ui/Reveal'
import { kv } from '../../lib/kv'
import { cv } from '../../lib/cv'

// ── Design tokens (mirrors home.tsx) ─────────────────────────────────────────

const IS_WEB    = Platform.OS === 'web'
// theme.fonts.* are native font-registry keys (e.g. 'MonaSans_400Regular') —
// on web they match no injected @font-face (registered under the family
// name 'Mona Sans'/'Monaspace ...' instead) and silently fall back to the
// browser's system font. Every other converted screen resolves through this
// same IS_WEB ternary; this file was missing it.
const MONO      = IS_WEB ? "'Monaspace Krypton', ui-monospace, monospace" : theme.fonts.mono


const BG          = '#1A1D23'
const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const BORDER      = '#2C3540'
const BORDER_STR  = '#3B4652'
const LIVE        = '#58A6FF'
const PANEL_INSET = '#161A20'

const MUTED_40 = MUTED + '66'
const LIVE_10  = LIVE  + '1A'
const LIVE_40  = LIVE  + '66'

// Fixed display order for core (system-managed) channels
const CORE_TYPES = ['announcements', 'team', 'mentors', 'leads'] as const

// Names are universal — same for every team — so they can render immediately in skeleton
const CORE_CHANNEL_META = [
  { type: 'announcements' as const, name: 'announcements' },
  { type: 'team'          as const, name: 'team' },
  { type: 'mentors'       as const, name: 'mentors' },
  { type: 'leads'         as const, name: 'leads' },
]

// ── Row components ────────────────────────────────────────────────────────────

// Core channel row — blue identifier (system/auto-created channels only; see design.md)
function CoreChannelRow({ channel, last, unreadCount }: { channel: Channel; last: boolean; unreadCount: number }) {
  const navigate = () => router.push(`/(app)/channel/${channel.id}` as any)
  const isAnn = channel.channel_type === 'announcements'
  // Plain dot, not a count — matches BottomNav's Chat/Team nav badges
  // exactly (8x8, --live, top:-3/right:-3 on the icon box) rather than the
  // numeric pill this used to be.
  const badge = unreadCount > 0 ? (
    IS_WEB
      ? React.createElement('span', { style: { position: 'absolute', top: -3, right: -3, width: 8, height: 8, borderRadius: theme.radius.full, backgroundColor: 'var(--live)' } })
      : <View style={{ position: 'absolute', top: -3, right: -3, width: 8, height: 8, borderRadius: theme.radius.full, backgroundColor: cv('var(--live)', theme.colors.info) as any }} />
  ) : null
  const inner = (
    <>
      <View style={{ position: 'relative', marginRight: 12, flexShrink: 0, overflow: 'visible' as any }}>
        <View style={{
          width: 28, height: 28, borderRadius: theme.radius.tag, borderWidth: 1,
          borderColor: cv('var(--live-40)', LIVE_40) as any,
          backgroundColor: cv('var(--live-10)', LIVE_10) as any,
          alignItems: 'center', justifyContent: 'center',
        }}>
          {isAnn
            ? <MegaphoneIcon size={13} color={cv('var(--live)', LIVE)} />
            : <Text style={{ fontFamily: MONO, fontSize: 11, fontWeight: '500', color: cv('var(--live)', LIVE) as any }}>#</Text>
          }
        </View>
        {badge}
      </View>
      <Text style={{ fontFamily: SANS, fontSize: 15, fontWeight: '600', color: cv('var(--fg)', FG) as any, flex: 1 }} numberOfLines={1}>
        {channel.name}
      </Text>
      <Text style={{ fontFamily: MONO, fontSize: 16, color: cv('var(--muted-40)', MUTED_40) as any }}>›</Text>
    </>
  )
  if (IS_WEB) {
    return React.createElement('div', {
      className: 'chan-row',
      style: { display: 'flex', alignItems: 'center', padding: '12px 20px', borderBottom: last ? 'none' : `1px solid ${BORDER}` },
      onClick: navigate,
    }, inner)
  }
  return (
    <Pressable
      style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 12, borderBottomWidth: last ? 0 : 1, borderBottomColor: cv('var(--border)', theme.colors.border) as any }, pressed && { opacity: 0.7 }]}
      onPress={navigate}
    >
      {inner}
    </Pressable>
  )
}

// User-created channel row — muted grey identifier
function ChannelRow({ channel, last, unreadCount }: { channel: Channel; last: boolean; unreadCount: number }) {
  const navigate = () => router.push(`/(app)/channel/${channel.id}` as any)
  // Plain dot, not a count — see CoreChannelRow's identical badge above.
  const badge = unreadCount > 0 ? (
    IS_WEB
      ? React.createElement('span', { style: { position: 'absolute', top: -3, right: -3, width: 8, height: 8, borderRadius: theme.radius.full, backgroundColor: 'var(--live)' } })
      : <View style={{ position: 'absolute', top: -3, right: -3, width: 8, height: 8, borderRadius: theme.radius.full, backgroundColor: cv('var(--live)', theme.colors.info) as any }} />
  ) : null
  const inner = (
    <>
      <View style={{ position: 'relative', marginRight: 12, flexShrink: 0, overflow: 'visible' as any }}>
        <View style={{
          width: 28, height: 28, borderRadius: theme.radius.tag, borderWidth: 1,
          borderColor: cv('var(--border)', BORDER) as any,
          backgroundColor: cv('var(--panel-inset)', PANEL_INSET) as any,
          alignItems: 'center', justifyContent: 'center',
        }}>
          <Text style={{ fontFamily: MONO, fontSize: 11, fontWeight: '500', color: cv('var(--muted)', MUTED) as any }}>#</Text>
        </View>
        {badge}
      </View>
      <Text style={{ fontFamily: SANS, fontSize: 15, fontWeight: '600', color: cv('var(--fg)', FG) as any, flex: 1 }} numberOfLines={1}>
        {channel.name}
      </Text>
      <Text style={{ fontFamily: MONO, fontSize: 16, color: cv('var(--muted-40)', MUTED_40) as any }}>›</Text>
    </>
  )
  if (IS_WEB) {
    return React.createElement('div', {
      className: 'chan-row',
      style: { display: 'flex', alignItems: 'center', padding: '12px 20px', borderBottom: last ? 'none' : `1px solid ${BORDER}` },
      onClick: navigate,
    }, inner)
  }
  return (
    <Pressable
      style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 12, borderBottomWidth: last ? 0 : 1, borderBottomColor: cv('var(--border)', theme.colors.border) as any }, pressed && { opacity: 0.7 }]}
      onPress={navigate}
    >
      {inner}
    </Pressable>
  )
}

function SkeletonCoreRow({ meta, last }: { meta: { type: string; name: string }; last?: boolean }) {
  const isAnn = meta.type === 'announcements'
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 12, borderBottomWidth: last ? 0 : 1, borderBottomColor: cv('var(--border)', theme.colors.border) as any }}>
      <View style={{ width: 28, height: 28, borderRadius: theme.radius.tag, borderWidth: 1, borderColor: LIVE_40, backgroundColor: LIVE_10, alignItems: 'center', justifyContent: 'center', marginRight: 12, flexShrink: 0 }}>
        {isAnn
          ? <MegaphoneIcon size={13} color={cv('var(--live)', LIVE)} />
          : <Text style={{ fontFamily: MONO, fontSize: 11, fontWeight: '500', color: cv('var(--live)', LIVE) as any }}>#</Text>
        }
      </View>
      <Text style={{ fontFamily: SANS, fontSize: 15, fontWeight: '600', color: cv('var(--fg)', FG) as any, flex: 1 }}>{meta.name}</Text>
      <Text style={{ fontFamily: MONO, fontSize: 16, color: cv('var(--muted-40)', MUTED_40) as any }}>›</Text>
    </View>
  )
}

function SkeletonChannelRow({ last }: { last?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 12, borderBottomWidth: last ? 0 : 1, borderBottomColor: cv('var(--border)', theme.colors.border) as any }}>
      <View style={{
        width: 28, height: 28, borderRadius: theme.radius.tag, borderWidth: 1,
        borderColor: cv('var(--border)', BORDER) as any,
        backgroundColor: cv('var(--panel-inset)', PANEL_INSET) as any,
        alignItems: 'center', justifyContent: 'center', marginRight: 12, flexShrink: 0,
      }}>
        <Text style={{ fontFamily: MONO, fontSize: 11, fontWeight: '500', color: cv('var(--muted)', MUTED) as any }}>#</Text>
      </View>
      <View style={{ flex: 1 }}>
        <View style={{ height: 14, borderRadius: theme.radius.tag, backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, width: '55%' }} />
      </View>
      <Text style={{ fontFamily: MONO, fontSize: 16, color: cv('var(--muted-40)', MUTED_40) as any }}>›</Text>
    </View>
  )
}

// ── Main screen ───────────────────────────────────────────────────────────────

export default function Chat() {
  const { width } = useSsrSafeWindowDimensions()
  const { currentTeamNumber, currentMembership, loading: teamLoading } = useTeam()
  // Group 5 (stale-while-revalidate): start the channel query with the team
  // this browser last stored and show the last channel list at once
  // (lib/localScope.ts; RLS still decides what the query returns).
  const scope = useLocalScope()
  const queryTeam = currentTeamNumber ?? scope?.teamNumber ?? null
  const { channels: liveChannels, loading, error, reload } = useTeamChannels(queryTeam)
  const [cachedChannels, setCachedChannels] = useState<Channel[] | null>(null)

  const [newChannelModal, setNewChannelModal]   = useState(false)
  const [newChannelName, setNewChannelName]     = useState('')
  const [creating, setCreating]                 = useState(false)
  const [createError, setCreateError]           = useState<string | null>(null)
  const [roster, setRoster]                     = useState<TeamRosterEntry[]>([])
  const [rosterLoading, setRosterLoading]       = useState(false)
  const [selectedIds, setSelectedIds]           = useState<Set<string>>(new Set())

  // Tier-2: channel count — applied right after mount (not in the useState
  // initializer) so the first client render matches the server-rendered HTML.
  const [cachedCount, setCachedCount] = useState<number>(5)
  useIsoLayoutEffect(() => {
    try {
      const teamStr = kv.get('auton:currentTeamNumber')
      const ccRaw = teamStr ? kv.get(`auton:cc:${teamStr}`) : null
      if (!teamStr || !ccRaw) return
      const v = Number(ccRaw)
      if (v > 0) setCachedCount(v)
    } catch { /* localStorage unavailable */ }
  }, [])

  const [userId, setUserId]               = useState<string | null>(null)
  const [unreadCounts, setUnreadCounts]   = useState<Record<string, number>>({})

  const loadStartedRef = useRef(false)
  const [channelsFetched, setChannelsFetched] = useState(false)

  // Live list once this team's fetch has finished; the cached one until then.
  const liveReady = channelsFetched && !loading && !teamLoading
  const channels = (!liveReady && cachedChannels !== null) ? cachedChannels : liveChannels

  // Creating channels needs manage_roster (channels RLS, migration 148).
  // Adults are implicit members of every channel, so a channel an adult creates
  // needs no explicit row for them; anyone else is enrolled as its creator.
  const chatAccess = accessOf(currentMembership)
  const isMentorAdmin = chatAccess.manageRoster
  const isAdultMember = chatAccess.isAdult

  // Cache read — applied right after mount (not in the useState initializer)
  // so the first client render matches the server-rendered HTML.
  const [cachedRole, setCachedRole] = useState<string | null>(null)
  useIsoLayoutEffect(() => {
    try {
      const tn = kv.get('auton:currentTeamNumber')
      if (!tn) return
      setCachedRole(readCachedAccess()?.manageRoster ? 'roster' : null)
    } catch { /* localStorage unavailable */ }
  }, [])
  const isMentorAdminLayout = teamLoading ? cachedRole === 'roster' : isMentorAdmin

  // The local session is enough to key the unread counts (no network call).
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setUserId(data.session?.user?.id ?? null))
  }, [])

  const cacheUser = userId ?? scope?.userId ?? null
  // Cached channel list in the pass that hydrates the page (before paint).
  useIsoLayoutEffect(() => {
    const sc = readLocalScope()
    if (!sc) return
    const c = readDCSync<Channel[]>(sc.userId, sc.teamNumber, 'channels'); if (c) setCachedChannels(c)
  }, [])
  useEffect(() => {
    if (!cacheUser || !queryTeam) return
    readDC<Channel[]>(cacheUser, queryTeam, 'channels').then(c => { if (c) setCachedChannels(c) })
  }, [cacheUser, queryTeam])

  const loadUnreads = useCallback(async () => {
    if (!userId || !queryTeam || channels.length === 0) return
    try {
      const counts: Record<string, number> = {}
      await Promise.all(channels.map(async (ch) => {
        const lastRead = (() => {
          try { return kv.get(`auton:lr:${userId}:${ch.id}`) } catch { return null }
        })()
        // Never visited — don't mark everything as unread
        if (!lastRead) { counts[ch.id] = 0; return }
        if (ch.channel_type === 'announcements') {
          const { count } = await supabase
            .from('announcements')
            .select('id', { count: 'exact', head: true })
            .eq('team_number', queryTeam)
            .neq('author_id', userId)
            .gt('created_at', lastRead)
          counts[ch.id] = count ?? 0
        } else {
          const { count } = await supabase
            .from('messages')
            .select('id', { count: 'exact', head: true })
            .eq('channel_id', ch.id)
            .neq('author_id', userId)
            .gt('created_at', lastRead)
          counts[ch.id] = count ?? 0
        }
      }))
      setUnreadCounts(counts)
    } catch {}
  }, [userId, queryTeam, channels])

  useFocusEffect(useCallback(() => { reload() }, [reload]))

  useEffect(() => {
    if (loading) { loadStartedRef.current = true; return }
    if (loadStartedRef.current) setChannelsFetched(true)
  }, [loading])

  useEffect(() => {
    if (!liveReady || error || !cacheUser || !currentTeamNumber) return
    writeDC(cacheUser, currentTeamNumber, 'channels', liveChannels)
    setCachedChannels(liveChannels)
  }, [liveReady, liveChannels, cacheUser, currentTeamNumber, error])

  // Unread counts once per set of channel ids (the cached list's ids start
  // them early; the live list only re-runs them if the channels changed).
  const channelIdsKey = channels.map(c => c.id).join(',')
  useEffect(() => {
    if (userId && channels.length > 0) loadUnreads()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, queryTeam, channelIdsKey])

  // Live unread badges for whoever's parked on this channel list (not inside
  // any specific channel — channel/[channelId].tsx has its own realtime feed
  // and marks itself read on enter/leave, so it doesn't need this). Without
  // this, a badge here only reflects loadUnreads()'s last snapshot and stays
  // stale until the next focus/reload, even while a new message or
  // announcement arrives right now. Mirrors loadUnreads()'s own rules: a
  // channel never opened before (no `lr` key) stays at 0, and a viewer's own
  // messages never count against them.
  // Migration 168: each shown channel's private topic (chat:<id>) and the
  // team's topic (team:<n>, for announcements), ids only.
  const announcementsChannelId = channels.find((c) => c.channel_type === 'announcements')?.id ?? null
  const unreadTopics = userId && currentTeamNumber && channels.length > 0
    ? [teamTopic(currentTeamNumber), ...channels.filter(c => c.channel_type !== 'announcements').map(c => chatTopic(c.id))]
    : []
  useTopics(unreadTopics, (e) => {
    if (e.op !== 'INSERT' || !userId || e.author_id === userId) return
    const chId = e.table === 'messages' ? e.channel_id ?? null
      : e.table === 'announcements' ? announcementsChannelId
      : null
    if (!chId || !channels.some(c => c.id === chId)) return
    let visited = false
    try { visited = !!kv.get(`auton:lr:${userId}:${chId}`) } catch { visited = false }
    if (!visited) return
    setUnreadCounts((prev) => ({ ...prev, [chId]: (prev[chId] ?? 0) + 1 }))
  })

  useEffect(() => {
    if (loading || !currentTeamNumber || channels.length === 0) return
    try {
      {
        kv.set(`auton:cc:${currentTeamNumber}`, String(channels.length))
      }
    } catch {}
    setCachedCount(channels.length)
  }, [loading, channels.length, currentTeamNumber])

  const chatModules = useTeamModules()
  const showSkeleton = cachedChannels === null && (loading || teamLoading || !channelsFetched)
  const enter = useFirstReveal(showSkeleton)

  // CORE: 4 system channels in fixed display order
  // Feature controls (202): a channel whose feature is off is not listed (the
  // database hides it too; this covers the cached list painted first).
  const coreMeta = CORE_CHANNEL_META.filter((m) => chatModules.isOn(channelFeature(m.type)))
  const coreChannels = CORE_TYPES
    .filter(t => chatModules.isOn(channelFeature(t)))
    .map(t => channels.find(c => c.channel_type === t))
    .filter(Boolean) as Channel[]
  // CHANNELS: user-created only
  const channelsOn = chatModules.isOn('chat.channels')
  const userChannels = channelsOn ? channels.filter(c => c.channel_type === 'standard') : []

  // Skeleton counts: core always 4; user channels = remainder (min 1)
  const userSkeletonCount = Math.max(1, cachedCount - 4)

  useEffect(() => {
    if (!newChannelModal || !currentTeamNumber) return
    setRosterLoading(true)
    fetchTeamRoster(currentTeamNumber).then(rows => {
      setRoster(rows)
      if (!isAdultMember && currentMembership?.user_id) {
        setSelectedIds(new Set([currentMembership.user_id]))
      } else {
        setSelectedIds(new Set())
      }
      setRosterLoading(false)
    })
  }, [newChannelModal, currentTeamNumber, currentMembership?.role, currentMembership?.user_id])

  function openModal() {
    setCreateError(null)
    setNewChannelName('')
    setRoster([])
    setSelectedIds(new Set())
    setNewChannelModal(true)
  }

  async function handleCreate() {
    const name = newChannelName.trim().toLowerCase().replace(/\s+/g, '-')
    if (!name || !currentTeamNumber) return
    if (!(await guardContent(newChannelName))) return
    setCreating(true)
    setCreateError(null)
    try {
      const channel = await createChannel(currentTeamNumber, name)
      if (!isAdultMember && currentMembership?.user_id) {
        await enrollCreator(channel.id, currentMembership.user_id)
      }
      const others = [...selectedIds].filter(uid => uid !== currentMembership?.user_id)
      if (others.length > 0) {
        const { error: bulkErr } = await supabase.from('channel_members').insert(
          others.map(uid => ({ channel_id: channel.id, user_id: uid }))
        )
        if (bulkErr) throw new Error(bulkErr.message)
      }
      setNewChannelModal(false)
      setNewChannelName('')
      reload()
    } catch (e) {
      setCreateError(String(e).replace('Error: ', ''))
    }
    setCreating(false)
  }

  const newChannelBtn = isMentorAdminLayout ? (
    <Pressable
      onPress={openModal}
      // B1: the standard 32px chip (touch screens get a larger tap area from
      // lib/touchHitAreas.ts). The -8px vertical margin lets it overhang the
      // header's 12px padding, so the Channels header stays the same height as
      // the Core header above it (a 32px chip would otherwise add 16px).
      hitSlop={6}
      style={{ height: 32, marginVertical: -8, justifyContent: 'center', paddingHorizontal: 10, borderWidth: 1, borderRadius: theme.radius.control, borderColor: cv('var(--border-str)', BORDER_STR) as any, backgroundColor: 'rgba(255,255,255,0.05)' }}
    >
      <Text style={{ fontFamily: MONO, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--fg)', FG) as any }}>+ CHANNEL</Text>
    </Pressable>
  ) : undefined

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any, overflow: 'visible' }}>
      {/* ── Page header — height from shared constant, transparent bg, SANS title
           so the hairline aligns with sidebar wordmark section divider ── */}
      <View style={{
        height: PAGE_HEADER_HEIGHT, flexShrink: 0,
        flexDirection: 'row', alignItems: 'center',
        borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
      }}>
        <Text {...H1} style={{ ...PAGE_TITLE, paddingLeft: titleInset(width) }}>
          Chat
        </Text>
      </View>

      {!!error && (
        <View style={{ marginHorizontal: 16, marginTop: 12, padding: 12, borderWidth: 1, borderColor: cv('var(--danger)', '#CC3333') as any, borderRadius: theme.radius.panel }}>
          <Text style={{ fontFamily: SANS, fontSize: 14, color: cv('var(--danger)', '#CC3333') as any }}>{error}</Text>
        </View>
      )}

      <PageContainer holdUntilHydrated>
        <AuditorNotice teamNumber={currentTeamNumber} />
        {/* CORE panel — announcements, team, mentors, leads in fixed order */}
        {coreMeta.length > 0 && <Panel label="Core" noPadBody>
          {showSkeleton
            ? coreMeta.map((meta, i) => (
                <SkeletonCoreRow key={meta.type} meta={meta} last={i === coreMeta.length - 1} />
              ))
            : coreChannels.map((c, i) => (
                <Reveal key={c.id} enter={enter} i={i}>
                  <CoreChannelRow channel={c} last={i === coreChannels.length - 1} unreadCount={unreadCounts[c.id] ?? 0} />
                </Reveal>
              ))
          }
        </Panel>}

        {/* CHANNELS panel — user-created channels only */}
        {channelsOn && <Panel label="Channels" right={newChannelBtn} noPadBody>
          {showSkeleton ? (
            Array.from({ length: userSkeletonCount }).map((_, i) => (
              <SkeletonChannelRow key={i} last={i === userSkeletonCount - 1} />
            ))
          ) : userChannels.length === 0 ? (
            <View style={{ paddingHorizontal: 20, paddingVertical: 20 }}>
              <EmptyNote
                label="NO CHANNELS YET"
                text={isMentorAdminLayout ? 'Make a channel for a sub-team or group with + CHANNEL.' : 'Channels you are added to show up here.'}
              />
            </View>
          ) : (
            userChannels.map((c, i) => (
              <Reveal key={c.id} enter={enter} i={coreChannels.length + i}>
                <ChannelRow channel={c} last={i === userChannels.length - 1} unreadCount={unreadCounts[c.id] ?? 0} />
              </Reveal>
            ))
          )}
        </Panel>}
      </PageContainer>

      {/* ── Create channel modal ──
           Centered modal (not a bottom sheet — banned, see CLAUDE.md). Same
           pattern as the meeting-close / hour-adjust confirm modals. */}
      <ModalSheet visible={newChannelModal} onClose={() => setNewChannelModal(false)}>
            <View style={S.modalHeader}>
              <Text style={S.modalTitle}>New Channel</Text>
              <Pressable style={S.modalCloseBtn} onPress={() => setNewChannelModal(false)}>
                <Text style={S.modalCloseBtnLabel}>✕</Text>
              </Pressable>
            </View>

            <View style={{ paddingHorizontal: 24, paddingTop: 16 }}>  {/* one scroller per dialog: the sheet body scrolls (owner, 2026-12-03) */}
              <Text style={S.fieldLabel}>CHANNEL NAME</Text>
              <TextInput
                style={[S.modalInput, IS_WEB && ({ outline: 'none' } as any)]}
                placeholder="e.g. drive, software, outreach"
                placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
                value={newChannelName}
                onChangeText={setNewChannelName}
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={32}
              />

              <View style={S.memberPickerHeader}>
                <Text style={S.fieldLabel}>MEMBERS</Text>
                <ModalBody style={{ marginTop: 2, marginBottom: 8 }}>Mentors always have access — pick who else can join.</ModalBody>
              </View>

              {/* The shared member picker (owner, 2026-11-20): search, Select all per
                  sub-team, a count. A student creator is always in the channel. */}
              {rosterLoading ? (
                <Spinner style={{ marginVertical: 16 }} />
              ) : roster.length === 0 ? (
                <ModalBody style={{ marginBottom: 16 }}>No other team members yet.</ModalBody>
              ) : (
                <View style={{ marginBottom: 16 }}>
                  <MemberPickerList
                    teamNumber={currentTeamNumber}
                    people={roster.map(m => ({ id: m.user_id, name: m.display_name, tag: roleLabel(m.role) }))}
                    addedIds={!isAdultMember && currentMembership?.user_id ? [currentMembership.user_id] : []}
                    selected={[...selectedIds].filter(id => id !== currentMembership?.user_id)}
                    setSelected={(ids) => setSelectedIds(new Set([...ids, ...(!isAdultMember && currentMembership?.user_id ? [currentMembership.user_id] : [])]))}
                    testID="new-channel-picker"
                  />
                </View>
              )}

              {!!createError && <Text style={S.createError}>{createError}</Text>}
            </View>

            <View style={S.modalActions}>
              <Pressable style={S.modalBtnGhost} onPress={() => setNewChannelModal(false)}>
                <Text style={S.modalBtnGhostLabel}>CANCEL</Text>
              </Pressable>
              <Pressable
                style={[S.modalBtnPrimary, (creating || !newChannelName.trim()) && { opacity: 0.5 }]}
                onPress={handleCreate}
                disabled={creating || !newChannelName.trim()}
              >
                <Text style={S.modalBtnPrimaryLabel}>
                  {(creating ? 'CREATING…' : `CREATE${selectedIds.size > 0 ? ` (${selectedIds.size})` : ''}`).toUpperCase()}
                </Text>
              </Pressable>
            </View>
</ModalSheet>
    </View>
  )
}

// ── Modal styles (non-color styles can be plain objects since no StyleSheet.create needed) ──

const S = {
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center' as const,
    alignItems: 'center' as const,
    padding: 24,
  },
  modalSheet: {
    backgroundColor: cv('var(--panel)', theme.colors.surface) as any,
    borderRadius: theme.radius.panel,
    borderWidth: 1,
    borderColor: cv('var(--border)', BORDER) as any,
    width: 420,
    maxWidth: '100%' as const,
    maxHeight: '80%' as const,
    overflow: 'hidden' as const,
  },
  modalHeader: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    paddingHorizontal: 24,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderColor: cv('var(--border)', BORDER) as any,
  },
  modalTitle:      { fontFamily: SANS, fontSize: 16, fontWeight: '600' as const, color: cv('var(--fg)', FG) as any, flex: 1 },
  modalCloseBtn:   { width: 28, height: 28, borderRadius: theme.radius.tag, borderWidth: 1, backgroundColor: BUTTON_FILL, borderColor: BUTTON_EDGE, alignItems: 'center' as const, justifyContent: 'center' as const },
  modalCloseBtnLabel: { fontFamily: SANS, fontSize: 12, color: cv('var(--muted)', MUTED) as any, fontWeight: '700' as const },
  modalScroll:     { flex: 1, paddingHorizontal: 24, paddingTop: 16 },

  fieldLabel: { fontFamily: SANS_MED, fontSize: 11, fontWeight: '500' as const, letterSpacing: 0.5, color: cv('var(--muted-60)', MUTED + '99') as any, marginBottom: 8 },
  modalInput: { backgroundColor: cv('var(--panel-inset)', PANEL_INSET) as any, borderWidth: 1, borderColor: cv('var(--border-str)', theme.colors.borderHighlight) as any, borderRadius: theme.radius.control, color: cv('var(--fg)', FG) as any, padding: 12, marginBottom: 20, fontFamily: SANS, fontSize: 14 },

  memberPickerHeader: { marginBottom: 12 },
  // Select-all, member checkboxes, and Create are not live/status signals —
  // neutral bordered treatment, no blue fill.
  selectAllBtn:       { alignSelf: 'flex-start' as const, paddingVertical: 4, paddingHorizontal: 8, borderRadius: theme.radius.tag, borderWidth: 1, borderColor: cv('var(--border-str)', BORDER_STR) as any },
  selectAllLabel:     { fontFamily: SANS, fontSize: 12, color: cv('var(--fg)', FG) as any, fontWeight: '600' as const },

  memberRow:             { flexDirection: 'row' as const, alignItems: 'center' as const, paddingVertical: 12, paddingHorizontal: 4, borderBottomWidth: 1, borderColor: cv('var(--border)', BORDER) as any, gap: 12, borderRadius: theme.radius.control },
  memberRowSelected:     { backgroundColor: cv('var(--panel-raised)', theme.colors.surfaceAlt) as any },
  memberCheckbox:        { width: 22, height: 22, borderRadius: theme.radius.tag, borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any, alignItems: 'center' as const, justifyContent: 'center' as const, flexShrink: 0 },
  memberCheckboxSelected:{ backgroundColor: 'transparent', borderColor: cv('var(--border-str)', BORDER_STR) as any },
  memberCheckmark:       { fontSize: 13, color: cv('var(--fg)', FG) as any, fontWeight: '700' as const },
  memberName:            { fontFamily: SANS, fontSize: 14, color: cv('var(--fg)', FG) as any, flex: 1 },
  memberRole:            { fontFamily: SANS, fontSize: 12, color: cv('var(--muted-60)', MUTED + '99') as any },
  memberYouBadge:        { fontFamily: SANS, fontSize: 12, color: cv('var(--muted-60)', MUTED + '99') as any, backgroundColor: cv('var(--panel-inset)', PANEL_INSET) as any, borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any, borderRadius: theme.radius.tag, paddingHorizontal: 8, paddingVertical: 2 },
  createError:           { fontFamily: SANS, fontSize: 12, color: cv('var(--danger)', '#CC3333') as any, marginTop: 8 },
  modalActions:          { flexDirection: 'row' as const, gap: 12, paddingHorizontal: 24, paddingTop: 16, paddingBottom: 20, borderTopWidth: 1, borderColor: cv('var(--border)', BORDER) as any },
  modalBtn:              { flex: 1 },
  modalBtnGhost:         { flex: 1, alignItems: 'center' as const, paddingVertical: 12, borderWidth: 1, borderRadius: theme.radius.control, borderColor: cv('var(--border)', BORDER) as any },
  modalBtnGhostLabel:    { fontFamily: MONO, fontSize: 11, fontWeight: '500' as const, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any },
  modalBtnPrimary:       { flex: 1, alignItems: 'center' as const, paddingVertical: 12, borderWidth: 1, borderRadius: theme.radius.control, borderColor: cv('var(--border-str)', BORDER_STR) as any, backgroundColor: 'transparent' },
  modalBtnPrimaryLabel:  { fontFamily: MONO, fontSize: 11, fontWeight: '500' as const, letterSpacing: 0.5, color: cv('var(--fg)', FG) as any },
}
