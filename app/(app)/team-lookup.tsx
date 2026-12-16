import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { topPercent } from '../../lib/topPercent'
import { ratingOf, type StatsResponse } from '../../lib/teamRating'
import { SkeletonBar } from '../../components/ui/SkeletonBar'
import { MonoChipRoomy as MonoChip } from '../../components/ui/MonoChip'
import { usePageState } from '../../lib/pageState'
import { PageTitle } from '../../components/ui/PageTitle'
import { MONO_DATA, MONO_LABEL, SANS, TAG_TEXT } from '../../lib/fonts'
import React, { useCallback, useEffect, useState } from 'react'
import { Linking, Platform, Pressable, Text, TextInput, View } from 'react-native'
import { useSsrSafeWindowDimensions } from '../../lib/useHydrated'
import { router } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { useTeam } from '../../lib/useTeam'
import { accessOf } from '../../lib/access'
import { useAuth } from '../../lib/AuthContext'
import { theme } from '../../lib/theme'
import { readDC, writeDC } from '../../lib/dataCache'
import { BookmarkIcon, EmptyState, PageContainer, Panel, SocialLinksRow, Spinner } from '../../components/ui'
import { PAGE_TITLE, titleInset } from '../../lib/pageHeader'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'

const BG          = '#1A1D23'
const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const BORDER      = '#2C3540'
const LIVE        = '#58A6FF'
const LIVE_40     = LIVE + '66'
const LIVE_10     = LIVE + '1A'
const PANEL_INSET = '#161A20'
const SURFACE_ALT = '#262E37'
const DANGER      = '#CC3333'
const MUTED_50    = MUTED + '80'
const TEXT_LOW    = '#636C78'

const RECENTS_LIMIT = 5

type TeamRow = {
  team_number: number
  name: string
  city: string | null
  state_prov: string | null
  country: string | null
  rookie_year: number | null
  status: string
  socials: Record<string, string> | null
}

type LookupEntry = {
  team: TeamRow | null
  stats: StatboticsStats | null
  statsUnavailable: boolean
  resp?: StatsResponse | null
  first: FirstTeamData | null
  career: CareerEntry[] | null
}

type StatboticsStats = {
  epa?: {
    total_points?: number
    stats?: { max?: number; start?: number }
    ranks?: {
      total?:    { rank?: number; percentile?: number }
      state?:    { rank?: number; percentile?: number }
      country?:  { rank?: number; percentile?: number }
      district?: { rank?: number; percentile?: number }
    }
  }
  record?: { wins?: number; losses?: number; ties?: number; winrate?: number }
  state?: string
  district?: string
}

type FirstTeamData = {
  nameFull?: string | null
  schoolName?: string | null
  website?: string | null
}

type CareerEntry = {
  year: number
  epa?: { total_points?: number }
}

type SavedRow = { team_number: number; name: string }

// ── MonoChip — standard bordered mono action chip ───────────────────────────────
// No "live" variant — search/save are not live/status signals, just a
// neutral bordered chip. LIVE stays reserved for genuine status elsewhere.

// ── LookupRow — shared shape for RECENTS + SAVED rows ───────────────────────────
function LookupRow({
  teamNumber, name, isFirst, onPress, rightSlot,
}: {
  teamNumber: number; name: string; isFirst: boolean
  onPress: () => void
  rightSlot: React.ReactNode
}) {
  const [hovered, setHovered] = useState(false)
  return (
    <Pressable
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={{
        flexDirection: 'row', alignItems: 'center', gap: 12,
        paddingHorizontal: 16, paddingVertical: 12,
        borderTopWidth: isFirst ? 0 : 1, borderTopColor: cv('var(--border)', BORDER) as any,
        backgroundColor: hovered ? cv('rgba(255,255,255,0.025)', 'rgba(255,255,255,0.03)') as any : 'transparent',
      }}
    >
      <Text style={{ fontFamily: MONO_DATA, fontSize: 15, fontWeight: '600', color: cv('var(--fg)', FG) as any, minWidth: 56 }}>
        {teamNumber}
      </Text>
      <Text style={{ fontFamily: SANS, fontSize: 14, color: cv('var(--muted)', MUTED) as any, flex: 1 }} numberOfLines={1}>
        {name}
      </Text>
      {rightSlot}
    </Pressable>
  )
}

// ── QuietIconChip — small bordered icon-only action (✕ / bookmark) ──────────────
function QuietIconChip({ onPress, children }: { onPress: () => void; children: React.ReactNode }) {
  return (
    <Pressable
      onPress={(e: any) => { e.stopPropagation?.(); onPress() }}
      style={({ pressed }) => ({
        width: 28, height: 28, alignItems: 'center', justifyContent: 'center',
        borderWidth: 1, borderRadius: theme.radius.tag, borderColor: cv('var(--border)', BORDER) as any,
        opacity: pressed ? 0.6 : 1,
      })}
      hitSlop={6}
    >
      {children}
    </Pressable>
  )
}

// The search field and its button share one height (44: the touch target).
const SEARCH_ROW_H = 44

export default function TeamLookup() {
  const { width } = useSsrSafeWindowDimensions()
  const { currentTeamNumber, currentMembership } = useTeam()
  const { session } = useAuth()
  const userId = session?.user?.id ?? null
  const isLead = accessOf(currentMembership).manageProjectsScouting

  // The search and its result are remembered (lib/pageState.ts, memory only:
  // public TBA, Statbotics and FIRST data), and every team looked up this
  // session is kept, so going back to Team Lookup or searching a team again
  // shows it at once while it refreshes.
  const [query, setQuery] = usePageState('lookup:query', '')
  const [inputFocused, setInputFocused] = useState(false)
  const [teamData, setTeamData] = usePageState<TeamRow | null>('lookup:team', null)
  const [stats, setStats] = usePageState<StatboticsStats | null>('lookup:stats', null)
  const [statsUnavailable, setStatsUnavailable] = usePageState('lookup:statsUnavailable', false)
  // The whole statbotics-team answer: "as of" dates and the OPR fallback.
  const [statsResp, setStatsResp] = usePageState<StatsResponse | null>('lookup:statsResp', null)
  const rating = ratingOf(statsResp)
  const [firstData, setFirstData] = usePageState<FirstTeamData | null>('lookup:first', null)
  const [careerStats, setCareerStats] = usePageState<CareerEntry[] | null>('lookup:career', null)
  const [lookups, setLookups] = usePageState<Record<number, LookupEntry>>('lookup:byTeam', {})
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notFound, setNotFound] = useState(false)

  const [recents, setRecents] = useState<SavedRow[]>([])
  const [saved, setSaved] = useState<SavedRow[]>([])

  // Recents: AsyncStorage, scoped to (user, currentTeam) — reuses lib/dataCache.ts,
  // which is already swept on logout (clearUserDC) and team-switch (clearScopeDC).
  useEffect(() => {
    if (!userId || !currentTeamNumber) { setRecents([]); return }
    readDC<SavedRow[]>(userId, currentTeamNumber, 'teamLookupRecents').then((r) => setRecents(r ?? []))
  }, [userId, currentTeamNumber])

  function persistRecents(next: SavedRow[]) {
    setRecents(next)
    if (userId && currentTeamNumber) writeDC(userId, currentTeamNumber, 'teamLookupRecents', next)
  }

  function addRecent(teamNumber: number, name: string) {
    const next = [{ team_number: teamNumber, name }, ...recents.filter((r) => r.team_number !== teamNumber)].slice(0, RECENTS_LIMIT)
    persistRecents(next)
  }

  function removeRecent(teamNumber: number) {
    persistRecents(recents.filter((r) => r.team_number !== teamNumber))
  }

  // Saved: DB-backed, RLS self-scoped
  const loadSaved = useCallback(async () => {
    if (!userId) { setSaved([]); return }
    const { data } = await supabase
      .from('saved_teams')
      .select('team_number, teams(name)')
      .eq('user_id', userId)
      .order('saved_at', { ascending: false })
    setSaved((data ?? []).map((r: any) => ({
      team_number: r.team_number,
      name: (r.teams as unknown as { name: string } | null)?.name ?? `Team ${r.team_number}`,
    })))
  }, [userId])

  useEffect(() => { loadSaved() }, [loadSaved])

  const isSaved = (teamNumber: number) => saved.some((s) => s.team_number === teamNumber)

  async function toggleSave() {
    if (!userId || !teamData) return
    if (isSaved(teamData.team_number)) {
      await supabase.from('saved_teams').delete().eq('user_id', userId).eq('team_number', teamData.team_number)
    } else {
      await supabase.from('saved_teams').insert({ user_id: userId, team_number: teamData.team_number })
    }
    loadSaved()
  }

  async function search(overrideNum?: number) {
    const num = overrideNum ?? parseInt(query.trim(), 10)
    if (isNaN(num) || num <= 0) { setError('Enter a valid team number'); return }
    setQuery(String(num))
    setLoading(true); setError(null); setNotFound(false)
    const cached = lookups[num]
    if (cached) {
      // Seen this session: show it at once, refresh below.
      setTeamData(cached.team); setStats(cached.stats); setStatsUnavailable(cached.statsUnavailable); setStatsResp(cached.resp ?? null)
      setFirstData(cached.first); setCareerStats(cached.career)
    } else {
      setTeamData(null); setStats(null); setStatsUnavailable(false); setStatsResp(null); setFirstData(null); setCareerStats(null)
    }
    const entry: LookupEntry = cached ? { ...cached } : { team: null, stats: null, statsUnavailable: false, first: null, career: null }

    const { data: team, error: teamErr } = await supabase
      .from('teams')
      .select('team_number, name, city, state_prov, country, rookie_year, status, socials')
      .eq('team_number', num)
      .maybeSingle()

    if (teamErr) { setError(teamErr.message); setLoading(false); return }
    if (!team) { setNotFound(true); setTeamData(null); setLoading(false); return }
    setTeamData(team as TeamRow)
    entry.team = team as TeamRow
    addRecent(num, (team as TeamRow).name)

    if (currentTeamNumber) {
      const year = new Date().getFullYear()
      await Promise.all([
        supabase.functions.invoke('statbotics-team', {
          body: { team_number: currentTeamNumber, target_team: num, year },
        }).then(({ data }) => {
          entry.stats = (data?.stats ?? null) as StatboticsStats | null
          // statbotics-team returns {stats:null, source:'unavailable'} when
          // Statbotics is down and no cache/fallback exists — distinct from
          // a team that legitimately has no stats yet (which never sets this).
          entry.statsUnavailable = data?.source === 'unavailable'
          entry.resp = (data ?? null) as StatsResponse | null
          setStats(entry.stats); setStatsUnavailable(entry.statsUnavailable); setStatsResp(entry.resp)
        }).catch(() => { entry.statsUnavailable = true; setStatsUnavailable(true); setStatsResp({ stats: null, source: 'unavailable' }) }),
        supabase.functions.invoke('statbotics-team', {
          body: { team_number: currentTeamNumber, target_team: num, year, mode: 'career' },
        }).then(({ data }) => { entry.career = (data?.stats ?? null) as CareerEntry[] | null; setCareerStats(entry.career) }).catch(() => {}),
        supabase.functions.invoke('first-team-data', {
          body: { team_number: currentTeamNumber, target_team: num, year },
        }).then(({ data }) => { entry.first = (data?.team ?? null) as FirstTeamData | null; setFirstData(entry.first) }).catch(() => {}),
      ])
    }
    setLookups(prev => ({ ...prev, [num]: entry }))
    setLoading(false)
  }

  function handleQueryChange(text: string) {
    setQuery(text)
    if (text.trim() === '') {
      setTeamData(null); setStats(null); setStatsResp(null); setFirstData(null); setCareerStats(null); setNotFound(false); setError(null)
    }
  }

  // Recents/saved show only when the input is empty and no result is displayed.
  const showBrowse = query.trim() === '' && !teamData && !notFound && !loading

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>

      {/* Header — no paddingHorizontal on the View */}
      <View style={{
        minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10, flexShrink: 0,
        flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: theme.space.s12,
        borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
      }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: width < 768 ? 6 : theme.space.s12, flex: 1, minWidth: 0, paddingLeft: titleInset(width) }}>
          <View style={{ flex: 1, paddingLeft: 0 }}>
            <PageTitle title="Team Lookup" crumbs={[{ label: 'COMPETITION', onPress: () => router.push('/(app)/competition' as any) }]} />
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any, marginTop: 2 }}>
              TBA + STATBOTICS
            </Text>
          </View>
        </View>
      </View>

      <PageContainer>
        {/* ── Search ─────────────────────────────────────────── */}
        {/* iPhone round 2 (owner): the field and SEARCH are one height and
            centred on one line at every width. */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TextInput
            style={{
              flex: 1, minWidth: 0, height: SEARCH_ROW_H, borderWidth: 1,
              borderColor: inputFocused ? cv('var(--fg)', FG) as any : cv('var(--border-str)', theme.colors.borderHighlight) as any,
              borderRadius: theme.radius.tag, paddingHorizontal: 14, paddingVertical: 0,
              color: cv('var(--fg)', FG) as any,
              backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
              // Input text and placeholder are the body font (type roles, owner 2026-11-19).
              fontFamily: SANS, fontSize: 16,
              // The custom borderColor above is the only focus indicator —
              // without this, the browser's own native focus ring (which
              // extends slightly outside the input's border box) is also
              // drawn, and PageContainer has no horizontal padding, so that
              // outer ring gets clipped by the page edge on the left side.
              ...(IS_WEB ? { outlineStyle: 'none' as any } : null),
            }}
            value={query}
            onChangeText={handleQueryChange}
            onFocus={() => setInputFocused(true)}
            onBlur={() => setInputFocused(false)}
            placeholder="Team number, e.g. 4456"
            placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
            keyboardType="numeric"
            returnKeyType="search"
            onSubmitEditing={() => search()}
            autoFocus
          />
          <MonoChip label="SEARCH" onPress={() => search()} style={{ height: SEARCH_ROW_H, justifyContent: 'center', paddingHorizontal: 16 }} />
        </View>

        {!!error && (
          <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--danger)', theme.colors.danger) as any }}>{error}</Text>
        )}
        {loading && (
          <Spinner size="large" style={{ marginTop: 16 }} />
        )}

        {notFound && !loading && (
          <EmptyState
            title="Team not found"
            caption={`Team ${query.trim()} isn't in our database yet. It may not be synced from TBA.`}
          />
        )}

        {/* ── Recents / Saved ────────────────────────────────── */}
        {showBrowse && recents.length > 0 && (
          <Panel label="Recents" noPadBody>
            {recents.map((r, i) => (
              <LookupRow
                key={r.team_number}
                teamNumber={r.team_number}
                name={r.name}
                isFirst={i === 0}
                onPress={() => search(r.team_number)}
                rightSlot={
                  <QuietIconChip onPress={() => removeRecent(r.team_number)}>
                    <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any }}>✕</Text>
                  </QuietIconChip>
                }
              />
            ))}
          </Panel>
        )}

        {showBrowse && saved.length > 0 && (
          <Panel label="Saved" noPadBody>
            {saved.map((s, i) => (
              <LookupRow
                key={s.team_number}
                teamNumber={s.team_number}
                name={s.name}
                isFirst={i === 0}
                onPress={() => search(s.team_number)}
                rightSlot={
                  <QuietIconChip onPress={async () => {
                    if (!userId) return
                    await supabase.from('saved_teams').delete().eq('user_id', userId).eq('team_number', s.team_number)
                    loadSaved()
                  }}>
                    <BookmarkIcon size={12} filled color={cv('var(--live)', LIVE) as any} />
                  </QuietIconChip>
                }
              />
            ))}
          </Panel>
        )}

        {teamData && !loading && (
          <>
            {/* ── Team identity ──────────────────────────────── */}
            <Panel
              label={`Team ${teamData.team_number}`}
              right={isLead ? (
                <MonoChip
                  label={isSaved(teamData.team_number) ? 'SAVED' : 'SAVE'}
                  onPress={toggleSave}
                />
              ) : undefined}
            >
              <Text style={{ fontFamily: SANS, fontSize: 20, fontWeight: '600', color: cv('var(--fg)', FG) as any, marginBottom: 4 }}>
                {teamData.name}
              </Text>
              {!!(teamData.city || teamData.state_prov) && (
                <Text style={{ fontFamily: SANS, fontSize: 14, color: cv('var(--muted)', MUTED) as any, marginBottom: 2 }}>
                  {[teamData.city, teamData.state_prov, teamData.country].filter(Boolean).join(', ')}
                </Text>
              )}
              {!!firstData?.schoolName && (
                <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--muted-50)', MUTED_50) as any, marginTop: 2, marginBottom: 10 }}>
                  {firstData.schoolName}
                </Text>
              )}
              <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
                {teamData.rookie_year ? (
                  <View style={{ paddingVertical: 4, paddingHorizontal: 8, borderRadius: theme.radius.tag, borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any }}>
                    <Text style={{ ...TAG_TEXT, color: cv('var(--muted)', MUTED) as any }}>
                      Rookie {teamData.rookie_year}
                    </Text>
                  </View>
                ) : null}
                <View style={{
                  paddingVertical: 4, paddingHorizontal: 8, borderRadius: theme.radius.tag, borderWidth: 1,
                  borderColor: teamData.status === 'active' ? cv('var(--live)', LIVE) as any : cv('var(--border)', BORDER) as any,
                  backgroundColor: teamData.status === 'active' ? cv('var(--live-10)', LIVE_10) as any : 'transparent' as any,
                }}>
                  <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', color: teamData.status === 'active' ? cv('var(--live)', LIVE) as any : cv('var(--muted)', MUTED) as any }}>
                    {teamData.status === 'active' ? 'On Auton' : 'Not On Auton'}
                  </Text>
                </View>
              </View>
              <SocialLinksRow socials={teamData.socials} />
              <Pressable
                onPress={() => router.push(`/(app)/profile/${teamData.team_number}` as any)}
                style={({ pressed }) => ({
                  flexDirection: 'row', alignItems: 'center', gap: 6,
                  alignSelf: 'flex-start', marginTop: 14,
                  paddingVertical: 6, paddingHorizontal: 10,
                  borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control, borderColor: BUTTON_EDGE,
                  opacity: pressed ? 0.7 : 1,
                })}
              >
                <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>
                  VIEW PROFILE
                </Text>
              </Pressable>
            </Panel>

            {/* ── Season stats ───────────────────────────────── */}
            {stats && (
              <Panel label={`${new Date().getFullYear()} Season`} tag="STATBOTICS">
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16, marginBottom: 16 }}>
                  {stats.epa?.total_points !== undefined && (
                    <StatCell label="EPA" value={stats.epa.total_points.toFixed(1)} />
                  )}
                  {stats.epa?.stats?.max !== undefined && (
                    <StatCell label="Peak EPA" value={stats.epa.stats.max.toFixed(1)} />
                  )}
                  {stats.record?.winrate !== undefined && (
                    <StatCell label="Win Rate" value={`${(stats.record.winrate * 100).toFixed(0)}%`} />
                  )}
                  {stats.record && (
                    <StatCell label="Record" value={`${stats.record.wins ?? 0}-${stats.record.losses ?? 0}-${stats.record.ties ?? 0}`} />
                  )}
                  {stats.epa?.ranks?.total?.rank !== undefined && (
                    <StatCell
                      label={`World Rank${stats.epa.ranks.total.percentile !== undefined ? ` · ${topPercent(stats.epa.ranks.total.percentile)}` : ''}`}
                      value={`#${stats.epa.ranks.total.rank}`}
                    />
                  )}
                  {stats.epa?.ranks?.state?.rank !== undefined && (
                    <StatCell
                      label={`State Rank${stats.epa.ranks.state.percentile !== undefined ? ` · ${topPercent(stats.epa.ranks.state.percentile)}` : ''}`}
                      value={`#${stats.epa.ranks.state.rank}`}
                    />
                  )}
                  {stats.epa?.ranks?.district?.rank !== undefined && (
                    <StatCell
                      label={`District Rank${stats.epa.ranks.district.percentile !== undefined ? ` · ${topPercent(stats.epa.ranks.district.percentile)}` : ''}`}
                      value={`#${stats.epa.ranks.district.rank}`}
                    />
                  )}
                </View>
                {!!rating.note && (
                  <Text style={{ fontFamily: SANS, fontSize: 12, color: cv('var(--muted)', MUTED) as any, lineHeight: 17, marginBottom: 12 }}>{rating.note}</Text>
                )}
                <Pressable
                  style={{ paddingTop: 8, borderTopWidth: 1, borderTopColor: cv('var(--border)', BORDER) as any, alignSelf: 'flex-start' }}
                  onPress={() => { Linking.openURL(`https://www.statbotics.io/team/${teamData!.team_number}`) }}
                >
                  <Text style={{ textTransform: 'uppercase' as const, fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--live)', LIVE) as any, fontWeight: '500' }}>
                    View on Statbotics →
                  </Text>
                </Pressable>
              </Panel>
            )}
            {/* One message when Statbotics is down (owner, 2026-11-13), and a
                placeholder while the stats are still loading. */}
            {/* Our OPR from TBA results when Statbotics has no data (owner,
                2026-12-08): labelled OPR, never EPA. */}
            {!stats && rating.kind === 'OPR' && (
              <Panel label={`${new Date().getFullYear()} Season`} tag="OPR">
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16, marginBottom: 12 }}>
                  <StatCell label="OPR" value={rating.value ?? '—'} />
                  {rating.components.map((c) => <StatCell key={c.label} label={`${c.label} OPR`} value={c.value} />)}
                  {!!rating.winRate && <StatCell label="Win Rate" value={rating.winRate} />}
                </View>
                <Text style={{ fontFamily: SANS, fontSize: 12, color: cv('var(--muted)', MUTED) as any, lineHeight: 17 }}>{rating.note}</Text>
              </Panel>
            )}
            {!stats && rating.kind !== 'OPR' && (
              <Panel label={`${new Date().getFullYear()} Season`} tag="STATBOTICS">
                {loading ? (
                  <View style={{ gap: 10 }}>
                    <SkeletonBar width="70%" />
                    <SkeletonBar width="45%" />
                  </View>
                ) : (
                  <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any, lineHeight: 18 }}>
                    {rating.empty ?? (statsUnavailable
                      ? "No stats yet: Statbotics isn't responding and this team has no match results this season."
                      : `No ${new Date().getFullYear()} stats for this team yet.`)}
                  </Text>
                )}
              </Panel>
            )}

            {/* ── Career history ──────────────────────────────── */}
            {careerStats && careerStats.length >= 2 && (() => {
              const trend = careerStats
                .filter(s => s.epa?.total_points != null)
                .map(s => ({ year: s.year, epa: s.epa!.total_points! }))
                .sort((a, b) => a.year - b.year)
                .slice(-10)
              const best = trend.reduce<{ year: number; epa: number } | null>(
                (b, s) => (!b || s.epa > b.epa ? s : b), null,
              )
              return trend.length >= 2 ? (
                <Panel label="Career History">
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16, marginBottom: 16 }}>
                    {best && <StatCell label={`Best Season EPA (${best.year})`} value={best.epa.toFixed(1)} />}
                    <StatCell label="Seasons Competed" value={String(careerStats.length)} />
                  </View>
                  <EpaSparkline trend={trend} />
                </Panel>
              ) : null
            })()}

            <Text style={{ fontFamily: SANS, fontSize: 12, color: cv('var(--muted)', MUTED) as any, textAlign: 'center' }}>
              Team data: The Blue Alliance · Stats: Statbotics (OPR: ours, from TBA results) · Official data: FIRST Inspires
            </Text>
          </>
        )}
      </PageContainer>
    </View>
  )
}

function StatCell({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ minWidth: 90 }}>
      <Text style={{ fontFamily: MONO_DATA, fontSize: 21, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>{value}</Text>
      <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any, marginTop: 2 }}>{label}</Text>
    </View>
  )
}

function EpaSparkline({ trend }: { trend: { year: number; epa: number }[] }) {
  if (trend.length < 2) return null
  const maxEpa = Math.max(...trend.map(s => s.epa), 1)
  const currentYear = new Date().getFullYear()
  const BAR_H = 40
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 3 }}>
      {trend.map(s => {
        const h = Math.max(3, (s.epa / maxEpa) * BAR_H)
        const isCurrent = s.year === currentYear
        return (
          <View key={s.year} style={{ alignItems: 'center', gap: 3 }}>
            <View style={{
              width: 18, height: h,
              backgroundColor: isCurrent ? cv('var(--live)', LIVE) as any : SURFACE_ALT,
              borderRadius: theme.radius.tag,
              borderTopWidth: 1,
              borderTopColor: isCurrent ? cv('var(--live)', LIVE) as any : BORDER,
            }} />
            <Text style={{ fontSize: 9, fontFamily: MONO_DATA, color: cv('var(--muted)', MUTED) as any }}>
              {`'${String(s.year).slice(2)}`}
            </Text>
          </View>
        )
      })}
    </View>
  )
}
