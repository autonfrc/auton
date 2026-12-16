import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { EventChip } from '../../components/ui/EventChip'
import { fetchEventMatches, ourTeamFor, useEventReplay } from '../../lib/eventReplay'
import { PANEL_TITLE } from '../../components/ui/Panel'
import { PageTitle } from '../../components/ui/PageTitle'
import { ClippedBarePanel as Panel } from '../../components/ui/Panel'
import { MONO_DATA, MONO_LABEL, SANS } from '../../lib/fonts'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { FlatList, Platform, Pressable, StyleProp, Text, View, ViewStyle } from 'react-native'
import { useSsrSafeWindowDimensions } from '../../lib/useHydrated'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { EVENTS_UNAVAILABLE_MESSAGE, fetchTeamEvents } from '../../lib/teamEvents'
import { useTeam } from '../../lib/useTeam'
import { useEventNames } from '../../lib/useEventNames'
import { theme } from '../../lib/theme'
import { SkeletonBar } from '../../components/ui'
import { PAGE_TITLE, titleInset } from '../../lib/pageHeader'
import { PageContainer } from '../../components/ui/PageContainer'
import { ScoutingEventPicker } from '../../components/ui/ScoutingEventPicker'
import { PRESEASON_KEY } from '../../lib/useScoutingData'
import { PageTabChip, PageTabRow } from '../../components/ui/TeamTabNav'
import { DayPlanTab, MyScheduleTab } from '../../components/matchday/DayPlan'
import { useDayPlan } from '../../lib/useDayPlan'
import { useAccess } from '../../lib/access'
import { usePageScope, usePageState } from '../../lib/pageState'
import type { MatchLite } from '../../lib/dayPlan'
import { hasLiveSession } from '../../lib/liveSession'
import { cv } from '../../lib/cv'

type MatchDayTab = 'matches' | 'plan' | 'mine'

const IS_WEB = Platform.OS === 'web'

const BG              = '#1A1D23'
const FG              = '#E7ECF2'
const MUTED           = '#8A9099'
const BORDER          = '#2C3540'
const LIVE            = '#58A6FF'
const DANGER          = '#CC3333'
const ALLIANCE_RED    = '#FF4D4D'
const ALLIANCE_BLUE   = '#4D8DFF'
const ALLIANCE_RED_DIM  = '#2A1515'
const ALLIANCE_BLUE_DIM = '#151E2A'
const MUTED_60 = MUTED + '99'
const BG_40    = 'rgba(26,29,35,0.4)'
const LIVE_10  = LIVE + '1A'



function PanelHeader({ label }: { label: string }) {
  return (
    <View style={{
      flexDirection: 'row', alignItems: 'center',
      paddingHorizontal: 20, paddingVertical: 12,
      borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
      backgroundColor: cv('var(--bg-40)', BG_40) as any,
    }}>
      <Text style={PANEL_TITLE}>
        {label}
      </Text>
    </View>
  )
}

type Alliance = {
  team_keys: string[]
  score: number | null
  surrogate_team_keys?: string[]
}

type TBAMatch = {
  key: string
  comp_level: 'qm' | 'ef' | 'qf' | 'sf' | 'f'
  match_number: number
  set_number: number
  alliances: { red: Alliance; blue: Alliance }
  winning_alliance: 'red' | 'blue' | ''
  actual_time: number | null
  predicted_time: number | null
}

const LEVEL_LABELS: Record<string, string> = {
  qm: 'Qual', ef: 'EF', qf: 'QF', sf: 'SF', f: 'Final',
}

function matchLabel(m: TBAMatch): string {
  if (m.comp_level === 'qm') return `Q${m.match_number}`
  if (m.comp_level === 'f') return `Final ${m.match_number}`
  return `${LEVEL_LABELS[m.comp_level] ?? m.comp_level}${m.set_number}-${m.match_number}`
}

function teamKey(n: number): string { return `frc${n}` }

type TBAEventLite = {
  key: string
  name: string
  short_name: string | null
  start_date: string
  end_date: string
  city: string | null
  state_prov: string | null
  country: string | null
}

export default function MatchDay() {
  const { width } = useSsrSafeWindowDimensions()
  const { eventKey } = useLocalSearchParams<{ eventKey: string }>()
  const { currentTeamNumber, loading: teamLoading } = useTeam()
  const eventNames = useEventNames(currentTeamNumber, [eventKey])
  const [matches, setMatches] = useState<TBAMatch[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [queue, setQueue] = useState<string[]>([])
  const nexusTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const [pastEvents, setPastEvents] = useState<TBAEventLite[]>([])
  const [pastLoading, setPastLoading] = useState(false)
  const [pastUnavailable, setPastUnavailable] = useState(false)
  // Day Plan and My Schedule (owner, 2026-11-19; migration 176).
  const [tab, setTab] = usePageState<MatchDayTab>('matchday:tab', 'matches')
  // With no event the plan still works, for any date (owner, 2026-11-19): it is
  // kept under the preseason key, like unassigned scouting.
  const plan = useDayPlan(currentTeamNumber, eventKey || PRESEASON_KEY)
  const access = useAccess()
  const { userId } = usePageScope()
  // Event replay on a test team (migration 179): the replayed event opens by
  // default and runs as live; its stand-in team's matches count as ours.
  const replay = useEventReplay(currentTeamNumber)
  const replaying = !!replay && eventKey === replay.event_key
  // A replay moves on every minute: matches whose time passed show results.
  const replayingRef = useRef(false)
  replayingRef.current = replaying
  useEffect(() => {
    if (!eventKey && replay) router.setParams({ eventKey: replay.event_key } as any)
  }, [eventKey, replay?.event_key])

  const load = useCallback(async () => {
    if (!currentTeamNumber || !eventKey) return
    setLoading(true); setError(null)
    try {
      const { data, error: fnErr } = await fetchEventMatches(currentTeamNumber, eventKey)
      if (fnErr) { setError(fnErr.message ?? 'Failed to load matches'); setLoading(false); return }
      const sorted: TBAMatch[] = (data?.matches ?? []).sort((a: TBAMatch, b: TBAMatch) => {
        const order: Record<string, number> = { qm: 0, ef: 1, qf: 2, sf: 3, f: 4 }
        const levelDiff = (order[a.comp_level] ?? 9) - (order[b.comp_level] ?? 9)
        if (levelDiff !== 0) return levelDiff
        if (a.set_number !== b.set_number) return a.set_number - b.set_number
        return a.match_number - b.match_number
      })
      setMatches(sorted)
    } catch { setError('Network error') }
    setLoading(false)
  }, [currentTeamNumber, eventKey])

  const loadNexus = useCallback(async () => {
    // A replayed event has no live queue.
    if (!currentTeamNumber || !eventKey || replaying) { setQueue([]); return }
    try {
      const { data } = await supabase.functions.invoke('nexus-event-status', {
        body: { team_number: currentTeamNumber, event_key: eventKey },
      })
      setQueue(Array.isArray(data?.queue) ? data.queue : [])
    } catch { /* non-fatal */ }
  }, [currentTeamNumber, eventKey, replaying])

  const loadPastEvents = useCallback(async () => {
    if (!currentTeamNumber) return
    setPastLoading(true)
    try {
      const year = new Date().getFullYear()
      const [thisYearRes, lastYearRes] = await Promise.all([
        fetchTeamEvents<TBAEventLite>(currentTeamNumber, year),
        fetchTeamEvents<TBAEventLite>(currentTeamNumber, year - 1),
      ])
      const today = new Date().toLocaleDateString('en-CA')
      const all: TBAEventLite[] = [...thisYearRes.events, ...lastYearRes.events]
      const past = all
        .filter((e) => e.end_date < today)
        .sort((a, b) => b.start_date.localeCompare(a.start_date))
      setPastEvents(past)
      // Only when there is nothing to show: one year failing while the other
      // returned events still leaves a useful list.
      setPastUnavailable(past.length === 0 && (thisYearRes.unavailable || lastYearRes.unavailable))
    } catch { setPastUnavailable(true) }
    setPastLoading(false)
  }, [currentTeamNumber])

  const reloadPlan = plan.reload
  useFocusEffect(useCallback(() => {
    if (!eventKey) { loadPastEvents(); reloadPlan(); return }
    load(); loadNexus(); reloadPlan()
    // The queue, and the plan (an editor may have changed it), every minute.
    // Never without a live session (lib/liveSession.ts).
    nexusTimerRef.current = setInterval(() => { hasLiveSession().then((ok) => { if (ok) { loadNexus(); reloadPlan(); if (replayingRef.current) load() } }) }, 60_000)
    return () => { if (nexusTimerRef.current) clearInterval(nexusTimerRef.current) }
  }, [eventKey, load, loadNexus, loadPastEvents, reloadPlan]))

  if (!eventKey) {
    return (
      <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
        <View style={{
          minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10, flexShrink: 0,
          flexDirection: 'row', alignItems: 'center', gap: theme.space.s12,
          borderBottomWidth: 1,
          borderBottomColor: cv('var(--border)', BORDER) as any,
        }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: width < 768 ? 6 : theme.space.s12, flex: 1, minWidth: 0, paddingLeft: titleInset(width) }}>
            <View style={{ paddingLeft: 0, flexShrink: 1, minWidth: 0 }}>
              <PageTitle title="Match Day" crumbs={[{ label: 'COMPETITION', onPress: () => router.push('/(app)/competition' as any) }]} />
            </View>
          </View>
        </View>

        {/* The tabs always show (owner, 2026-11-19); Day Plan and My Schedule
            work without an event. */}
        <PageTabRow>
          <PageTabChip label="MATCHES" active={tab === 'matches'} onPress={() => setTab('matches')} testID="matchday-tab-matches" />
          <PageTabChip label="DAY PLAN" active={tab === 'plan'} onPress={() => setTab('plan')} testID="matchday-tab-plan" />
          <PageTabChip label="MY SCHEDULE" shortLabel="MINE" active={tab === 'mine'} onPress={() => setTab('mine')} testID="matchday-tab-mine" />
        </PageTabRow>
        {tab !== 'matches' && currentTeamNumber ? (
          <PageContainer>
            {tab === 'plan'
              ? <DayPlanTab plan={plan} matches={[]} ourTeam={currentTeamNumber} canEdit={access.manageProjectsScouting} width={width} eventKey={PRESEASON_KEY} />
              : <MyScheduleTab plan={plan} matches={[]} ourTeam={currentTeamNumber} userId={userId} width={width} eventKey={PRESEASON_KEY} />}
          </PageContainer>
        ) : (
        <View style={{ flex: 1 }}>
          <FlatList
            {...({ dataSet: { wsPage: '1' } } as object)}
            data={pastEvents}
            keyExtractor={(e) => e.key}
            contentContainerStyle={{ paddingTop: 20, paddingBottom: theme.space.s48 }}
            showsVerticalScrollIndicator={false}
            ListHeaderComponent={() => (
              <>
              {/* No event selected: choose one here (owner, 2026-11-19). */}
              <Panel style={{ marginBottom: 20 }}>
                <View style={{ padding: 20, gap: 12 }}>
                  <View>
                    <Text style={{ fontFamily: SANS, fontSize: 16, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>No event selected</Text>
                    <Text style={{ fontFamily: SANS, fontSize: 14, lineHeight: 20, color: cv('var(--muted)', MUTED) as any, marginTop: 4 }}>
                      Choose an event to see its schedule and your matches. Day Plan works without one.
                    </Text>
                  </View>
                  <View style={{ maxWidth: 520 }}>
                    <ScoutingEventPicker teamNumber={currentTeamNumber} value={null} label="EVENT" onChange={(ev) => router.setParams({ eventKey: ev.key } as any)} />
                  </View>
                </View>
              </Panel>
              {pastEvents.length > 0 ? (
                <Text style={{
                  fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5,
                  color: cv('var(--muted)', MUTED) as any, marginBottom: 8,
                }}>
                  Past Seasons ({pastEvents.length})
                </Text>
              ) : null}
              </>
            )}
            ListEmptyComponent={() => {
              if (pastLoading || teamLoading) return (
                <>
                  {[0, 1, 2].map(i => (
                    <View key={i} style={{
                      flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
                      paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
                    }}>
                      <View style={{ flex: 1, gap: 6, paddingRight: 12 }}>
                        <SkeletonBar height={15} width="55%" />
                        <SkeletonBar height={12} width="70%" />
                      </View>
                      <SkeletonBar height={13} width={60} borderRadius={theme.radius.tag} />
                    </View>
                  ))}
                </>
              )
              if (pastUnavailable) return (
                <Panel>
                  <View style={{ padding: 20, alignItems: 'center' }}>
                    <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any, textAlign: 'center', lineHeight: 18 }}>
                      {EVENTS_UNAVAILABLE_MESSAGE}
                    </Text>
                  </View>
                </Panel>
              )
              return (
                <Panel>
                  <View style={{ padding: 20, alignItems: 'center' }}>
                    <Text style={{ fontFamily: SANS, fontSize: 15, fontWeight: '600', color: cv('var(--fg)', FG) as any, marginBottom: 6 }}>
                      No events yet this season
                    </Text>
                    <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any, textAlign: 'center', lineHeight: 19 }}>
                      Once your team competes, match results and this event's schedule will show up here.
                    </Text>
                  </View>
                </Panel>
              )
            }}
            renderItem={({ item }) => (
              <Pressable
                onPress={() => router.push({ pathname: '/(app)/match-day', params: { eventKey: item.key } } as any)}
                style={({ pressed }) => [{
                  flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
                  paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
                }, pressed && { opacity: 0.65 }]}
              >
                <View style={{ flex: 1 }}>
                  <Text style={{ fontFamily: SANS, fontSize: 15, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>
                    {item.name}
                  </Text>
                  <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any, marginTop: 2 }}>
                    {item.start_date} · {[item.city, item.state_prov].filter(Boolean).join(', ')}
                  </Text>
                </View>
                <Text style={{ textTransform: 'uppercase' as const, fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--live)', LIVE) as any, fontWeight: '500' }}>
                  Results →
                </Text>
              </Pressable>
            )}
          />
        </View>
        )}
      </View>
    )
  }

  const ourTeam   = ourTeamFor(currentTeamNumber, replay, eventKey)
  const ourKey    = ourTeam ? teamKey(ourTeam) : null
  const ourMatches = ourKey
    ? matches.filter((m) =>
        m.alliances.red.team_keys.includes(ourKey) ||
        m.alliances.blue.team_keys.includes(ourKey)
      )
    : matches
  const now       = Math.floor(Date.now() / 1000)
  const nextMatch = ourMatches.find((m) => !m.actual_time && (m.predicted_time ?? Infinity) >= now)
    ?? ourMatches.find((m) => !m.actual_time)
  const matchLites: MatchLite[] = matches.map((m) => ({
    key: m.key, label: matchLabel(m),
    time: m.actual_time ?? m.predicted_time ?? (m as TBAMatch & { time?: number | null }).time ?? null,
    red: m.alliances.red.team_keys, blue: m.alliances.blue.team_keys,
  }))

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
      {/* ── Header ─────────────────────────────────────────── */}
      <View style={{
        minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10, flexShrink: 0,
        flexDirection: 'row', alignItems: 'center', gap: theme.space.s12,
        borderBottomWidth: 1,
        borderBottomColor: cv('var(--border)', BORDER) as any,
      }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: width < 768 ? 6 : theme.space.s12, flex: 1, minWidth: 0, paddingLeft: titleInset(width) }}>
          <View style={{ paddingLeft: 0, flexShrink: 1, minWidth: 0 }}>
            <PageTitle title="Match Day" crumbs={[{ label: 'COMPETITION', onPress: () => router.push('/(app)/competition' as any) }]} />
          </View>
        </View>
      </View>

      {/* Pinned under the header with it (lib/windowScroll.ts pins what comes before the page). */}
      <PageTabRow>
        <PageTabChip label="MATCHES" active={tab === 'matches'} onPress={() => setTab('matches')} testID="matchday-tab-matches" />
        <PageTabChip label="DAY PLAN" active={tab === 'plan'} onPress={() => setTab('plan')} testID="matchday-tab-plan" />
        <PageTabChip label="MY SCHEDULE" shortLabel="MINE" active={tab === 'mine'} onPress={() => setTab('mine')} testID="matchday-tab-mine" />
      </PageTabRow>
      <View style={{ paddingTop: 12 }}>
        <EventChip teamNumber={currentTeamNumber} name={replaying ? `Test replay · ${eventNames[eventKey] || eventKey} · as ${replay!.as_team}` : (eventNames[eventKey] || eventKey)}
          onChange={(ev) => router.setParams({ eventKey: ev.key } as any)} />
      </View>

      {tab !== 'matches' && currentTeamNumber ? (
        <PageContainer>
          {tab === 'plan'
            ? <DayPlanTab plan={plan} matches={matchLites} ourTeam={ourTeam ?? currentTeamNumber} canEdit={access.manageProjectsScouting} width={width} eventKey={eventKey} />
            : <MyScheduleTab plan={plan} matches={matchLites} ourTeam={ourTeam ?? currentTeamNumber} userId={userId} width={width} eventKey={eventKey} />}
        </PageContainer>
      ) : (
      <View style={{ flex: 1 }}>
        <FlatList
          {...({ dataSet: { wsPage: '1' } } as object)}
          data={ourMatches}
          keyExtractor={(m) => m.key}
          ListHeaderComponent={() => (
            <>
              {!loading && !error && nextMatch && (
                <Panel style={{ marginTop: 20, marginLeft: theme.space.s24, marginRight: theme.space.s24, marginBottom: 24 }}>
                  <PanelHeader label="Next Up" />
                  <View style={{ padding: 20 }}>
                    <Text style={{ fontFamily: SANS, fontSize: 23, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>
                      {matchLabel(nextMatch)}
                    </Text>
                    {!!nextMatch.predicted_time && (
                      <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any, marginTop: 4, marginBottom: 12 }}>
                        ~{new Date(nextMatch.predicted_time * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </Text>
                    )}
                    <AllianceRow match={nextMatch} ourKey={ourKey} />
                    {queue.length > 0 && <QueueRow queue={queue} ourKey={ourKey} />}
                  </View>
                </Panel>
              )}
              {!loading && !error && ourMatches.length > 0 && (
                <Text style={{
                  fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5,
                  color: cv('var(--muted)', MUTED) as any,
                  paddingHorizontal: theme.space.s24, marginTop: theme.space.s20, marginBottom: 8,
                }}>
                  Our Schedule ({ourMatches.length} matches)
                </Text>
              )}
            </>
          )}
          renderItem={({ item }) => (
            <MatchRow match={item} ourKey={ourKey} isNext={item.key === nextMatch?.key} />
          )}
          ListEmptyComponent={() => {
            if (loading || teamLoading) return (
              <View style={{ paddingHorizontal: theme.space.s24, marginTop: 20 }}>
                {[0, 1, 2, 3, 4].map(i => (
                  <View key={i} style={{
                    flexDirection: 'row', alignItems: 'center',
                    paddingVertical: 8,
                    borderBottomWidth: 1, borderBottomColor: cv('var(--border)', theme.colors.border) as any, gap: 12,
                  }}>
                    <SkeletonBar height={13} width={40} borderRadius={theme.radius.tag} />
                    <View style={{ flex: 1, flexDirection: 'row', gap: 8 }}>
                      <SkeletonBar height={36} borderRadius={theme.radius.control} style={{ flex: 1 }} />
                      <SkeletonBar height={36} borderRadius={theme.radius.control} style={{ flex: 1 }} />
                    </View>
                  </View>
                ))}
              </View>
            )
            if (error) return (
              <View style={{ marginTop: 20 }}>
                <Panel>
                  <View style={{ padding: 20 }}>
                    <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any, marginBottom: 10 }}>{error}</Text>
                    <Pressable onPress={load} style={{ alignSelf: 'flex-start', paddingVertical: 6, paddingHorizontal: 12, borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control, borderColor: BUTTON_EDGE }}>
                      <Text style={{ textTransform: 'uppercase' as const, fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any }}>Retry</Text>
                    </Pressable>
                  </View>
                </Panel>
              </View>
            )
            return (
              <View style={{ marginTop: 20 }}>
                <Panel>
                  <View style={{ padding: 20, gap: 4 }}>
                    <Text style={{ fontFamily: SANS, fontSize: 15, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>
                      {matches.length === 0 ? 'No schedule yet' : 'Not on this schedule'}
                    </Text>
                    <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', MUTED) as any }}>
                      {matches.length === 0
                        ? 'The Blue Alliance has not posted matches for this event yet. They usually appear the evening before qualifications start.'
                        : `This event has ${matches.length} matches, none with our team. Check that this is the event you're attending.`}
                    </Text>
                  </View>
                </Panel>
              </View>
            )
          }}
          ListFooterComponent={() => (
            (!loading && !error) ? (
              <Text style={{ fontFamily: SANS, fontSize: 12, fontWeight: '500', color: cv('var(--muted)', MUTED) as any, textAlign: 'center', marginTop: 24, paddingHorizontal: theme.space.s24 }}>
                Data provided by The Blue Alliance
              </Text>
            ) : null
          )}
          contentContainerStyle={{ paddingBottom: theme.space.s48 }}
          showsVerticalScrollIndicator={false}
        />
      </View>
      )}
    </View>
  )
}

function AllianceRow({ match, ourKey }: { match: TBAMatch; ourKey: string | null }) {
  return (
    <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
      {(['red', 'blue'] as const).map((color) => {
        const alliance = match.alliances[color]
        const isRed = color === 'red'
        return (
          <View key={color} style={{
            flex: 1, borderRadius: theme.radius.control, padding: 8,
            backgroundColor: isRed ? ALLIANCE_RED_DIM : ALLIANCE_BLUE_DIM,
          }}>
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', marginBottom: 2, color: isRed ? ALLIANCE_RED : ALLIANCE_BLUE }}>
              {color.toUpperCase()}
            </Text>
            {alliance.team_keys.map((tk) => (
              <Text key={tk} style={{
                fontFamily: MONO_LABEL, fontSize: 11,
                color: (tk === ourKey ? cv('var(--fg)', FG) : cv('var(--muted)', MUTED)) as any,
                fontWeight: tk === ourKey ? '700' : '400',
              }}>
                {tk.replace('frc', '')}
              </Text>
            ))}
            {alliance.score !== null && alliance.score >= 0 && (
              <Text style={{ fontFamily: MONO_DATA, fontSize: 16, fontWeight: '600', color: isRed ? ALLIANCE_RED : ALLIANCE_BLUE, marginTop: 4 }}>
                {alliance.score}
              </Text>
            )}
          </View>
        )
      })}
    </View>
  )
}

function MatchRow({ match, ourKey, isNext }: { match: TBAMatch; ourKey: string | null; isNext: boolean }) {
  const played = match.actual_time !== null
  const won = ourKey && match.winning_alliance && (
    (match.alliances.red.team_keys.includes(ourKey) && match.winning_alliance === 'red') ||
    (match.alliances.blue.team_keys.includes(ourKey) && match.winning_alliance === 'blue')
  )
  return (
    <View style={[{
      flexDirection: 'row', alignItems: 'center',
      paddingVertical: 8, paddingHorizontal: theme.space.s24,
      borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any, gap: 12,
    }, isNext && {
      backgroundColor: cv('var(--live-10)', LIVE_10) as any,
      borderLeftWidth: 2, borderLeftColor: cv('var(--live)', LIVE) as any,
      borderBottomWidth: 0, marginBottom: 4, paddingVertical: 10,
    }]}>
      <View style={{ width: 52 }}>
        <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', color: (played ? cv('var(--muted-60)', MUTED_60) : cv('var(--muted)', MUTED)) as any }}>
          {matchLabel(match)}
        </Text>
        {played && (
          // Explicit exception (2026-08-07) to the "no decorative blue" rule —
          // W/L is a win/loss color pairing (blue W, red L), not a live/status
          // misuse. See the sanctioned-exceptions list in CLAUDE.md.
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', marginTop: 2, color: (won ? cv('var(--live)', LIVE) : cv('var(--danger)', DANGER)) as any }}>
            {won ? '● W' : '● L'}
          </Text>
        )}
      </View>
      <View style={{ flex: 1, flexDirection: 'row', gap: 8 }}>
        {(['red', 'blue'] as const).map((color) => {
          const alliance = match.alliances[color]
          const isRed = color === 'red'
          return (
            <View key={color} style={{ flex: 1, borderRadius: theme.radius.control, padding: 6, backgroundColor: isRed ? ALLIANCE_RED_DIM : ALLIANCE_BLUE_DIM }}>
              {alliance.team_keys.map((tk) => (
                <Text key={tk} style={{
                  fontFamily: MONO_LABEL, fontSize: 11,
                  color: (tk === ourKey ? cv('var(--fg)', FG) : cv('var(--muted)', MUTED)) as any,
                  fontWeight: tk === ourKey ? '700' : '400',
                }}>
                  {tk.replace('frc', '')}
                </Text>
              ))}
            </View>
          )
        })}
      </View>
    </View>
  )
}

function QueueRow({ queue, ourKey }: { queue: string[]; ourKey: string | null }) {
  const ourPos = ourKey ? queue.indexOf(ourKey) : -1
  return (
    <View style={{ marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: cv('var(--border)', BORDER) as any }}>
      <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any, marginBottom: 6 }}>
        ON DECK
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
        {queue.slice(0, 6).map((tk) => (
          <View key={tk} style={{
            paddingVertical: 2, paddingHorizontal: 6, borderRadius: theme.radius.tag, borderWidth: 1,
            borderColor: tk === ourKey ? cv('var(--live)', LIVE) as any : cv('var(--border)', BORDER) as any,
            backgroundColor: tk === ourKey ? cv('var(--live-10)', LIVE_10) as any : 'transparent' as any,
          }}>
            <Text style={{
              fontFamily: MONO_LABEL, fontSize: 11,
              color: (tk === ourKey ? cv('var(--live)', LIVE) : cv('var(--muted)', MUTED)) as any,
              fontWeight: tk === ourKey ? '700' : '400',
            }}>
              {tk.replace('frc', '')}
            </Text>
          </View>
        ))}
        {queue.length > 6 && (
          <View style={{ paddingVertical: 2, paddingHorizontal: 6, borderRadius: theme.radius.tag, borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any }}>
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any }}>+{queue.length - 6}</Text>
          </View>
        )}
      </View>
      {ourPos >= 0 && (
        <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--live)', LIVE) as any, marginTop: 6, fontWeight: '500' }}>
          {ourPos === 0 ? 'You are next!' : `Position ${ourPos + 1} in queue`}
        </Text>
      )}
    </View>
  )
}
