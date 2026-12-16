import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { H1 } from '../../lib/a11y'
import { BarePanel as Panel } from '../../components/ui/Panel'
import { MONO_DATA, MONO_LABEL, SANS } from '../../lib/fonts'
import React, { useCallback, useEffect, useState } from 'react'
import { usePageState } from '../../lib/pageState'
import { Platform, Pressable, Text, View } from 'react-native'
import { router, useFocusEffect } from 'expo-router'
import { kv } from '../../lib/kv'
import { supabase } from '../../lib/supabase'
import { EVENTS_UNAVAILABLE_MESSAGE, fetchTeamEvents } from '../../lib/teamEvents'
import { useTeam } from '../../lib/useTeam'
import { useTeamModules, type TeamModule } from '../../lib/teamModules'
import { accessOf, readCachedAccess } from '../../lib/access'
import { theme } from '../../lib/theme'
import { useSsrSafeWindowDimensions } from '../../lib/useHydrated'
import { EmptyState, PageContainer, SectionLabel } from '../../components/ui'
import { ScoutingEventPicker } from '../../components/ui/ScoutingEventPicker'
import { SegmentedControl } from '../../components/ui/SegmentedControl'
import { CalendarIcon, MapPinIcon } from '../../components/ui/Icons'
import { PAGE_TITLE, WIDE_GRID_MIN_WIDTH, titleInset } from '../../lib/pageHeader'
import { cv } from '../../lib/cv'
import { HubTools, type HubCard } from '../../components/competition/HubTools'
import { useScoutingProgress } from '../../lib/useScoutingProgress'
import { hubStatus } from '../../lib/scoutingProgress'
import { formSeason } from '../../lib/matchForm'
import { useAuth } from '../../lib/AuthContext'
import { useUploadQueue } from '../../lib/offline/queue'

const IS_WEB = Platform.OS === 'web'

const BG          = '#1A1D23'
const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const BORDER      = '#2C3540'
const LIVE        = '#58A6FF'


// On web: do NOT set overflow:hidden — it clips the .panel box-shadow below the element.
// The ::before sheen is positioned with inset so it doesn't need overflow:hidden.


// Section label: the shared tick + label + hairline (SectionLabel), as on
// Roster and Schedule. It sits straight in PageContainer's 16px gap, so the
// -8 bottom margin binds it to the panel below it (8px), with more room above
// than below (A1, polish v2; it had 26px under it).
function SLabel({ children, style, right }: { children: string; style?: any; right?: React.ReactNode }) {
  return <SectionLabel style={{ marginBottom: -8, ...style }} right={right}>{children}</SectionLabel>
}

// "FIM District Detroit Event presented by DTE" -> "FIM District Detroit Event";
// the key itself truncates anything still too long.
function shortEventName(name: string): string {
  return name.split(/ presented by /i)[0].trim()
}

const EVENT_STORAGE_KEY = 'auton:selectedEventKey'
const EVENT_NAME_KEY    = 'auton:selectedEventName'
const EVENT_END_KEY     = 'auton:selectedEventEnd'

type TBAEvent = {
  key: string; name: string; event_type_string: string
  start_date: string; end_date: string
  city: string | null; state_prov: string | null
}

// Single source of truth for vertical spacing between feature-card rows —
// every row container's marginBottom must reference this, not a literal.
const FEATURE_ROW_GAP = 12

export default function Competition() {
  const { width: winWidth } = useSsrSafeWindowDimensions()
  const { currentTeamNumber, currentMembership, loading: teamLoading } = useTeam()
  // Remembered in memory per user and team (lib/pageState.ts): a revisit shows
  // the last event list at once while it refreshes (never across a reload).
  const [events, setEvents] = usePageState<TBAEvent[]>('competition:events', [])
  const [selectedEvent, setSelectedEvent] = usePageState<TBAEvent | null>('competition:selected', null)
  const [loadingEvents, setLoadingEvents] = useState(false)
  const [eventsFetched, setEventsFetched] = usePageState('competition:fetched', false)
  const [error, setError] = useState<string | null>(null)

  // Cache read — applied right after mount (not in the useState initializer)
  // so the first client render matches the server-rendered HTML. Role is
  // written by BottomNav's useEffect after each load. Used during
  // showLoading so Assignments/Leaderboard cards don't vanish on preload.
  const [isMentorFast, setIsMentorFast] = useState(false)
  useEffect(() => {
    if (typeof window === 'undefined') return
    try {
      const tn = kv.get('auton:currentTeamNumber')
      if (!tn) return
      setIsMentorFast(readCachedAccess()?.manageProjectsScouting === true)
    } catch { /* localStorage unavailable */ }
  }, [])

  const loadEvents = useCallback(async () => {
    if (!currentTeamNumber) return
    setLoadingEvents(true); setError(null)
    try {
      const fetched = await fetchTeamEvents<TBAEvent>(currentTeamNumber, new Date().getFullYear())
      if (fetched.unavailable) { setError(EVENTS_UNAVAILABLE_MESSAGE); setEventsFetched(true); setLoadingEvents(false); return }
      const sorted: TBAEvent[] = fetched.events.sort(
        (a, b) => a.start_date.localeCompare(b.start_date)
      )
      setEvents(sorted)

      const today = new Date().toISOString().slice(0, 10)
      const liveOrUpcoming = sorted.filter((e) => e.end_date >= today)
      const saved = kv.get(EVENT_STORAGE_KEY)
      if (saved) {
        const found = liveOrUpcoming.find((e) => e.key === saved)
        if (found) { setSelectedEvent(found); setEventsFetched(true); setLoadingEvents(false); return }
      }
      const current =
        liveOrUpcoming.find((e) => e.start_date <= today && e.end_date >= today) ??
        liveOrUpcoming[0] ?? null
      setSelectedEvent(current)
      if (current) {
        kv.set(EVENT_STORAGE_KEY, current.key)
        kv.set(EVENT_NAME_KEY, current.name)
        kv.set(EVENT_END_KEY, current.end_date)
      } else {
        kv.remove(EVENT_STORAGE_KEY)
        kv.remove(EVENT_NAME_KEY)
        kv.remove(EVENT_END_KEY)
      }
    } catch { setError(EVENTS_UNAVAILABLE_MESSAGE) }
    setEventsFetched(true); setLoadingEvents(false)
  }, [currentTeamNumber])

  useFocusEffect(useCallback(() => { loadEvents() }, [loadEvents]))

  const selectEvent = async (ev: TBAEvent) => {
    setSelectedEvent(ev)
    kv.set(EVENT_STORAGE_KEY, ev.key)
    kv.set(EVENT_NAME_KEY, ev.name)
    kv.set(EVENT_END_KEY, ev.end_date)
  }

  const showLoading    = teamLoading || (!eventsFetched && (loadingEvents || !!currentTeamNumber))
  // Events still running or ahead; the header's event switcher shows with 2+.
  const switchable = (!showLoading && !error)
    ? events.filter((e) => new Date(e.end_date + 'T23:59:59') >= new Date())
    : []
  // The match form, assignments and the scouting leaderboard: manage_projects_scouting.
  const isMentor       = showLoading ? isMentorFast : accessOf(currentMembership).manageProjectsScouting

  // Live status lines on the tool cards (owner, 2026-12-10).
  const { session, offlineUserId } = useAuth()
  const userId = session?.user.id ?? offlineUserId ?? null
  const { items: queued } = useUploadQueue(userId)
  const waitingOnPhone = queued.filter((e) => e.status === 'waiting').length
  const season = selectedEvent ? Number(selectedEvent.key.slice(0, 4)) || formSeason() : formSeason()
  const { progress } = useScoutingProgress(currentTeamNumber, showLoading ? null : (selectedEvent?.key ?? null), season, userId)
  const eventParam = { eventKey: selectedEvent?.key ?? '' }
  const hubModules = useTeamModules()
  const status = (k: Parameters<typeof hubStatus>[0]) =>
    progress && !showLoading ? hubStatus(k, progress, { waitingOnPhone, event: selectedEvent }) : null
  const go = (pathname: string, withEvent = true) => () => router.push(withEvent ? { pathname: pathname as any, params: eventParam } : (pathname as any))
  // Feature controls (202): a tool the team admin turned off has no card.
  const HUB_FEATURE: Record<string, TeamModule> = {
    scout: 'scouting.scout', matchday: 'scouting.match_day', pick: 'scouting.pick_board', data: 'scouting.scouting_data',
    pitscout: 'scouting.pit_scout', pitdata: 'scouting.pit_data', lookup: 'scouting.team_lookup',
    leaderboard: 'scouting.leaderboard', form: 'scouting.match_form', assign: 'scouting.assignments',
  }
  const shown = (c: HubCard) => !HUB_FEATURE[c.key] || hubModules.isOn(HUB_FEATURE[c.key])
  // Ordered by how often a team opens them at an event.
  const eventCardsAll: HubCard[] = [
    { key: 'scout',    title: 'Scout',      text: 'Fill in the match form for a team, online or offline.', status: status('scout'),    onPress: go('/(app)/scout') },
    { key: 'matchday', title: 'Match Day',  text: 'Our matches, the day plan and my schedule.',             status: status('matchday'), onPress: go('/(app)/match-day') },
    { key: 'pick',     title: 'Pick Board', text: 'Teams ranked for alliance selection, with notes.',       status: status('pick'),     onPress: go('/(app)/picklist') },
  ]
  const eventCards = eventCardsAll.filter(shown)
  const moreCardsAll: HubCard[] = [
    { key: 'data',     title: 'Scouting Data', text: 'Every entry by team, with filters and CSV.', status: status('data'),     onPress: go('/(app)/scouting-data') },
    { key: 'pitscout', title: 'Pit Scout',     text: 'Robot specs and the pit interview.',         status: status('pitscout'), onPress: go('/(app)/pit-scout') },
    { key: 'pitdata',  title: 'Pit Data',      text: 'Every robot pit-scouted, with CSV.',         status: status('pitdata'),  onPress: go('/(app)/pit-data') },
    { key: 'lookup',   title: 'Team Lookup',   text: "Any team's TBA and Statbotics stats.",       status: status('lookup'),   onPress: go('/(app)/team-lookup', false) },
    ...(isMentor ? [{ key: 'leaderboard', title: 'Scouting Leaderboard', text: 'Who has scouted how much.', status: status('leaderboard'), onPress: go('/(app)/scouting-leaderboard', false) }] : []),
  ]
  const moreCards = moreCardsAll.filter(shown)
  const setupCardsAll: HubCard[] = [
    ...(isMentor ? [{ key: 'form', title: 'Match Form', text: 'The questions scouts answer each match.', status: status('form'), onPress: go('/(app)/match-form', false) }] : []),
    ...(isMentor ? [{ key: 'assign', title: 'Assignments', text: 'Who scouts which team in which match.', status: status('assign'), onPress: go('/(app)/assignments') }] : []),
  ]
  const setupCards = setupCardsAll.filter(shown)

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
      {/* ── Header ── */}
      <View style={{
        minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10, flexShrink: 0,
        flexDirection: 'row', alignItems: 'center',
        borderBottomWidth: 1,
        borderBottomColor: cv('var(--border)', BORDER) as any,
      }}>
        <View style={{ paddingLeft: titleInset(winWidth) }}>
          <Text {...H1} style={{ ...PAGE_TITLE }}>
            Competition
          </Text>
        </View>
      </View>

      {!teamLoading && !currentTeamNumber ? (
        <View style={{ flex: 1 }}>
          <EmptyState
            title="No team"
            caption="Join a team to access competition features."
            action={{ label: 'Join a Team', onPress: () => router.push('/entry') }}
          />
        </View>
      ) : (
        <PageContainer>
          {/* ── Active event ───────────────────────────────────── */}
          {/* Polish v2: the event switcher is a filter for this page, so it is
              the compact segmented track at the right end of this header
              (it was a row of blue-selected chips under the event panel; a
              selected event is not a live signal). Shown only with 2+ events. */}
          <SLabel right={switchable.length > 1 ? (
            <SegmentedControl
              size="sm"
              accessibilityLabel="Event"
              segments={switchable.map((e) => ({ key: e.key, label: shortEventName(e.name).toUpperCase() }))}
              active={selectedEvent?.key ?? switchable[0].key}
              onChange={(k) => { const ev = switchable.find((e) => e.key === k); if (ev) selectEvent(ev) }}
            />
          ) : undefined}>Active Event</SLabel>

          {showLoading ? (
            <Panel>
              <View style={{ padding: 20, gap: 8 }}>
                <View style={{ height: 18, width: '60%', backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag }} />
                <View style={{ height: 13, width: '80%', backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag, marginTop: 4 }} />
                <View style={{ height: 11, width: '40%', backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag, marginTop: 8 }} />
              </View>
            </Panel>
          ) : error ? (
            <Panel>
              <View style={{ padding: 20 }}>
                <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any, marginBottom: 10 }}>{error}</Text>
                <Pressable onPress={loadEvents} style={{ alignSelf: 'flex-start', paddingVertical: 6, paddingHorizontal: 12, borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control, borderColor: BUTTON_EDGE }}>
                  <Text style={{ textTransform: 'uppercase' as const, fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any }}>Retry</Text>
                </Pressable>
              </View>
            </Panel>
          ) : selectedEvent ? (
            <Panel>
              <View style={{ padding: 20 }}>
                <Text style={{ fontFamily: SANS, fontSize: 23, fontWeight: '600', letterSpacing: -0.5, color: cv('var(--fg)', FG) as any }}>
                  {selectedEvent.name}
                </Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 12 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <CalendarIcon size={14} color={MUTED} />
                    <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any }}>
                      {selectedEvent.start_date} – {selectedEvent.end_date}
                    </Text>
                  </View>
                  {!!(selectedEvent.city || selectedEvent.state_prov) && (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <MapPinIcon size={13} color={MUTED} />
                      <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any }}>
                        {[selectedEvent.city, selectedEvent.state_prov].filter(Boolean).join(', ').toUpperCase()}
                      </Text>
                    </View>
                  )}
                </View>
                {/* The raw TBA key ("2026vabla") used to render here as a
                    footnote. Removed rather than swapped for the name, since
                    selectedEvent.name is already this panel's headline above
                    and printing it twice would be worse than the key. */}
              </View>
            </Panel>
          ) : (
            // No event yet (owner, 2026-11-19): say what an event unlocks and
            // let the person choose one here.
            <Panel>
              <View style={{ padding: 20, gap: 12 }}>
                <View>
                  <Text style={{ fontFamily: SANS, fontSize: 16, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>No event selected</Text>
                  <Text style={{ fontFamily: SANS, fontSize: 14, lineHeight: 20, color: cv('var(--muted)', MUTED) as any, marginTop: 4 }}>
                    Choose the event you're attending to see its schedule, your matches and your scouting here.
                  </Text>
                </View>
                <View style={{ maxWidth: 520 }}>
                  <ScoutingEventPicker teamNumber={currentTeamNumber} value={null} label="EVENT" onChange={(ev) => selectEvent(ev as unknown as TBAEvent)} />
                </View>
              </View>
            </Panel>
          )}

          {/* ── Tools (owner, 2026-12-10): no steps and no order to follow ── */}
          {eventCards.length > 0 && <>
            <SLabel>Event Tools</SLabel>
            <HubTools tier="event" cards={eventCards} width={winWidth} testID="hub-event" />
          </>}

          {moreCards.length > 0 && <>
            <SLabel>More Tools</SLabel>
            <HubTools tier="more" cards={moreCards} width={winWidth} testID="hub-more" />
          </>}

          {setupCards.length > 0 && <>
            <SLabel>Setup</SLabel>
            <HubTools tier="setup" cards={setupCards} width={winWidth} testID="hub-setup" />
          </>}

          <Text style={{ fontFamily: SANS, fontSize: 12, color: cv('var(--muted)', MUTED) as any, textAlign: 'center', marginTop: 8 }}>
            Data: The Blue Alliance · Statbotics
          </Text>
        </PageContainer>
      )}
    </View>
  )
}

