import { BUTTON_EDGE, BUTTON_FILL } from '../../../lib/buttonStyles'
import { topPercent } from '../../../lib/topPercent'
import { ratingOf, type StatsResponse } from '../../../lib/teamRating'
import { SkeletonBar } from '../../../components/ui/SkeletonBar'
import { PaddedBarePanel as Panel } from '../../../components/ui/Panel'
import { usePageLoading, usePageState } from '../../../lib/pageState'
import { MONO_DATA, MONO_LABEL, SANS, TAG_TEXT, BUTTON_TEXT } from '../../../lib/fonts'
import React, { useCallback, useEffect, useState } from 'react'
import { Linking, Platform, Pressable, StyleProp, Text, View, ViewStyle } from 'react-native'
import { useHydrated, useSsrSafeWindowDimensions } from '../../../lib/useHydrated'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { supabase } from '../../../lib/supabase'
import { readFnPayload } from '../../../lib/fnError'
import { useTeam } from '../../../lib/useTeam'
import { accessOf } from '../../../lib/access'
import { theme } from '../../../lib/theme'
import { PageContainer, SocialLinksRow, Spinner } from '../../../components/ui'
import { PAGE_TITLE, titleInset } from '../../../lib/pageHeader'
import { PageTitle } from '../../../components/ui/PageTitle'
import { cv } from '../../../lib/cv'

const IS_WEB = Platform.OS === 'web'

const BG      = '#1A1D23'
const FG      = '#E7ECF2'
const MUTED   = '#8A9099'
const BORDER  = '#2C3540'
const BORDER_STR = '#3B4652'
const PANEL   = '#21282F'
const LIVE    = '#58A6FF'
const LIVE_10 = LIVE + '1A'
const LIVE_40 = LIVE + '66'



type TeamRow = {
  team_number: number
  name: string
  city: string | null
  state_prov: string | null
  country: string | null
  rookie_year: number | null
  bio: string | null
  links: { label: string; url: string }[]
  status: string
  socials: Record<string, string> | null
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

function openExternal(url: string) {
  Linking.openURL(/^https?:\/\//i.test(url) ? url : `https://${url}`)
}


export default function TeamProfile() {
  const { width } = useSsrSafeWindowDimensions()
  const { teamNum } = useLocalSearchParams<{ teamNum: string }>()
  // The static HTML is exported with the [teamNum] placeholder; the number
  // shows from the first render after hydration (React #418 otherwise).
  const hydrated = useHydrated()
  const titleNum = hydrated ? (teamNum ?? '') : ''
  const teamNumber = parseInt(teamNum ?? '', 10)
  const { currentTeamNumber, currentMembership } = useTeam()
  const isOwnTeamAdmin = currentTeamNumber === teamNumber && accessOf(currentMembership).isAdult  // team profile: adults (teams RLS)
  const [userId, setUserId] = useState<string | null>(null)
  // Remembered in memory per user, team and profile (lib/pageState.ts): a
  // revisit paints the last load at once while it refreshes. TBA, Statbotics
  // and FIRST data and the overview are all public; never sessionStorage.
  const pk = `profile:${teamNumber}:`
  const [team, setTeam] = usePageState<TeamRow | null>(pk + 'team', null)
  const [stats, setStats] = usePageState<StatboticsStats | null>(pk + 'stats', null)
  const [statsChecked, setStatsChecked] = usePageState(pk + 'statsChecked', false)
  // The whole statbotics-team answer: "as of" dates and the OPR fallback.
  const [statsResp, setStatsResp] = usePageState<StatsResponse | null>(pk + 'statsResp', null)
  const rating = ratingOf(statsResp)
  const [firstData, setFirstData] = usePageState<FirstTeamData | null>(pk + 'first', null)
  const [careerStats, setCareerStats] = usePageState<CareerEntry[] | null>(pk + 'career', null)
  const [aiOverview, setAiOverview] = usePageState<string | null>(pk + 'overview', null)
  // Owner, 2026-11-13: Generate shows only once the lookup has found no overview.
  const [overviewChecked, setOverviewChecked] = usePageState(pk + 'overviewChecked', false)
  const [overviewLoading, setOverviewLoading] = useState(false)
  const [overviewError, setOverviewError] = useState<string | null>(null)
  const [isFollowing, setIsFollowing] = useState(false)
  const [followLoading, setFollowLoading] = useState(false)
  const [loading, setLoading] = usePageLoading(pk + 'load')
  const [error, setError] = useState<string | null>(null)

  const s = makeStyles()

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setUserId(data.user?.id ?? null))
  }, [])

  const load = useCallback(async () => {
    if (isNaN(teamNumber)) return
    setLoading(true)
    setError(null)

    const [{ data: teamData, error: teamErr }, { data: followRow }] = await Promise.all([
      supabase
        .from('teams')
        .select('team_number, name, city, state_prov, country, rookie_year, bio, links, status, socials')
        .eq('team_number', teamNumber)
        .maybeSingle(),
      supabase
        .from('follows')
        .select('user_id')
        .eq('team_number', teamNumber)
        .maybeSingle(),
    ])

    if (teamErr || !teamData) { setError(teamErr?.message ?? 'Team not found'); setLoading(false); return }
    setTeam(teamData as TeamRow)
    setIsFollowing(!!followRow)

    // AI overview — read from PostgREST (public SELECT granted in migration 035),
    // in parallel with the stats so a stored overview shows without waiting
    // for them. An expired one (35 days, migration 169) counts as missing.
    const overviewLookup = supabase
      .from('ai_team_overviews')
      .select('content')
      .eq('team_number', teamNumber)
      .gt('expires_at', new Date().toISOString())
      .maybeSingle()
      .then(({ data: overviewRow, error: overviewErr }) => {
        if (overviewErr) return
        setAiOverview(overviewRow?.content ?? null)
        setOverviewChecked(true)
      })

    // Statbotics + FIRST + career data — non-fatal, parallel
    if (currentTeamNumber) {
      const year = new Date().getFullYear()
      await Promise.all([
        overviewLookup,
        supabase.functions.invoke('statbotics-team', {
          body: { team_number: currentTeamNumber, target_team: teamNumber, year },
        }).then(({ data }) => {
          setStats((data?.stats ?? null) as StatboticsStats | null)
          setStatsResp((data ?? null) as StatsResponse | null)
          setStatsChecked(true)
        }).catch(() => { setStatsResp({ stats: null, source: 'unavailable' }); setStatsChecked(true) }),
        supabase.functions.invoke('statbotics-team', {
          body: { team_number: currentTeamNumber, target_team: teamNumber, year, mode: 'career' },
        }).then(({ data }) => {
          setCareerStats((data?.stats ?? null) as CareerEntry[] | null)
        }).catch(() => {}),
        supabase.functions.invoke('first-team-data', {
          body: { team_number: currentTeamNumber, target_team: teamNumber, year },
        }).then(({ data }) => {
          setFirstData((data?.team ?? null) as FirstTeamData | null)
        }).catch(() => {}),
      ])
    }

    await overviewLookup

    setLoading(false)
  }, [teamNumber, currentTeamNumber])

  useFocusEffect(useCallback(() => { load() }, [load]))

  async function toggleFollow() {
    if (!userId || !teamNumber) return
    setFollowLoading(true)
    if (isFollowing) {
      await supabase.from('follows').delete().eq('user_id', userId).eq('team_number', teamNumber)
      setIsFollowing(false)
    } else {
      await supabase.from('follows').insert({ user_id: userId, team_number: teamNumber })
      setIsFollowing(true)
    }
    setFollowLoading(false)
  }

  if (!loading && (error || !team)) {
    return (
      <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
        <View style={s.header}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: width < 768 ? 6 : theme.space.s12, flex: 1, minWidth: 0, paddingLeft: titleInset(width) }}>
            {/* Back (polish v2): breadcrumb / phone ‹ to Team Lookup, as the old chip. */}
            <PageTitle title={`Team ${titleNum}`} crumbs={[
              { label: 'COMPETITION', onPress: () => router.push('/(app)/competition' as any) },
              { label: 'TEAM LOOKUP', onPress: () => router.replace('/(app)/team-lookup' as any) },
            ]} />
          </View>
        </View>
        <View style={s.centered}>
          <Text style={s.errorText}>{error ?? 'Team not found.'}</Text>
          <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace('/(app)/team-lookup'))} style={[s.chipBtn, s.mt]}>
            <Text style={s.chipBtnLabel}>GO BACK</Text>
          </Pressable>
        </View>
      </View>
    )
  }

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
      <View style={s.header}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: width < 768 ? 6 : theme.space.s12, flex: 1, minWidth: 0, paddingLeft: titleInset(width) }}>
          {/* Back (polish v2): breadcrumb / phone ‹ to Team Lookup, as the old chip. */}
          <PageTitle title={`Team ${titleNum}`} crumbs={[
              { label: 'COMPETITION', onPress: () => router.push('/(app)/competition' as any) },
              { label: 'TEAM LOOKUP', onPress: () => router.replace('/(app)/team-lookup' as any) },
            ]} />
        </View>
      </View>
      <PageContainer>
        {!team ? (
          <View style={s.centered}>
            <Spinner size="large" />
          </View>
        ) : (<>

        {/* Team header */}
        <View style={s.teamHeader}>
          <View style={s.teamInfo}>
            <Text style={s.teamNumber}>Team {team.team_number}</Text>
            <Text style={s.teamName}>{team.name}</Text>
            {(team.city || team.state_prov) && (
              <Text style={s.teamLoc}>
                {[team.city, team.state_prov, team.country].filter(Boolean).join(', ')}
              </Text>
            )}
            {!!firstData?.schoolName && (
              <Text style={s.schoolName}>{firstData.schoolName}</Text>
            )}
            <View style={s.tagRow}>
              {team.rookie_year ? (
                <View style={s.tag}>
                  <Text style={s.tagText}>Rookie {team.rookie_year}</Text>
                </View>
              ) : null}
              {team.status === 'active' && (
                <View style={[s.tag, s.tagActive]}>
                  <Text style={[s.tagText, s.tagTextActive]}>On Auton</Text>
                </View>
              )}
            </View>
            <SocialLinksRow socials={team.socials} />
          </View>
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
            {isOwnTeamAdmin && (
              <Pressable
                onPress={() => router.push('/(app)/edit-team' as any)}
                style={[s.chipBtn, s.chipBtnGhost]}
              >
                <Text style={s.chipBtnGhostLabel}>✎ EDIT</Text>
              </Pressable>
            )}
            <Pressable
              onPress={toggleFollow}
              style={[s.chipBtn, isFollowing ? s.chipBtnGhost : s.chipBtnPrimary]}
            >
              <Text style={isFollowing ? s.chipBtnGhostLabel : s.chipBtnPrimaryLabel}>
                {followLoading ? '…' : isFollowing ? 'SAVED' : 'SAVE'}
              </Text>
            </Pressable>
          </View>
        </View>

        {/* Bio */}
        {team.bio ? (
          <Panel>
            <Text style={s.bio}>{team.bio}</Text>
          </Panel>
        ) : null}

        {/* Links */}
        {team.links && team.links.length > 0 ? (
          <View style={s.linksRow}>
            {team.links.map((link, i) => (
              <Pressable key={i} style={s.linkChip} onPress={() => openExternal(link.url)}>
                <Text style={s.linkLabel}>{link.label}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        {/* AI overview */}
        {aiOverview ? (
          <>
            <Text style={s.sectionLabel}>Team Overview</Text>
            <Panel>
              <Text style={s.bio}>{aiOverview.replace(/^#+\s+[^\n]*\n?/, '').trim()}</Text>
              <Text style={s.aiAttr}>AI overview by Anthropic · May contain inaccuracies</Text>
            </Panel>
          </>
        ) : !overviewChecked ? (
          // Still looking for a stored overview: a placeholder, never Generate.
          <>
            <Text style={s.sectionLabel}>Team Overview</Text>
            <Panel>
              <View style={{ gap: 10 }}>
                <SkeletonBar width="92%" />
                <SkeletonBar width="84%" />
                <SkeletonBar width="60%" />
              </View>
            </Panel>
          </>
        ) : (
          <View style={s.generateBtn}>
            <Pressable
              style={[s.chipBtn, s.chipBtnGhost, { alignSelf: 'flex-start' as const }]}
              disabled={overviewLoading}
              onPress={async () => {
                if (!currentTeamNumber || overviewLoading) return
                setOverviewLoading(true)
                setOverviewError(null)
                try {
                  const { data, error } = await supabase.functions.invoke('generate-team-overview', {
                    body: { team_number: currentTeamNumber, target_team: teamNumber },
                  })
                  const payload = await readFnPayload(data, error)
                  if (payload?.overview) setAiOverview(payload.overview)
                  else setOverviewError(payload?.code === 'ai_daily_limit' ? payload.error : "Couldn't write an overview right now. Try again later.")
                } catch {
                  setOverviewError("Couldn't write an overview right now. Try again later.")
                }
                setOverviewLoading(false)
              }}
            >
              <Text style={s.chipBtnGhostLabel}>{overviewLoading ? 'GENERATING…' : 'GENERATE AI OVERVIEW'}</Text>
            </Pressable>
            {!!overviewError && <Text style={s.aiError}>{overviewError}</Text>}
          </View>
        )}

        {/* Statbotics stats — current season */}
        {stats && (
          <Panel style={{ marginBottom: theme.space.s24 } as any}>
            <Text style={s.sectionLabel}>{new Date().getFullYear()} Season · Statbotics</Text>
            <View style={s.statsGrid}>
              {stats.epa?.total_points !== undefined && (
                <StatCell label="EPA" value={stats.epa.total_points.toFixed(1)} s={s} />
              )}
              {stats.epa?.stats?.max !== undefined && (
                <StatCell label="Peak EPA" value={stats.epa.stats.max.toFixed(1)} s={s} />
              )}
              {stats.record?.winrate !== undefined && (
                <StatCell label="Win Rate" value={`${(stats.record.winrate * 100).toFixed(0)}%`} s={s} />
              )}
              {stats.record && (
                <StatCell
                  label="Record"
                  value={`${stats.record.wins ?? 0}-${stats.record.losses ?? 0}-${stats.record.ties ?? 0}`}
                  s={s}
                />
              )}
              {stats.epa?.ranks?.total?.rank !== undefined && (
                <StatCell
                  label={`World Rank${stats.epa.ranks.total.percentile !== undefined ? ` · ${topPercent(stats.epa.ranks.total.percentile)}` : ''}`}
                  value={`#${stats.epa.ranks.total.rank}`} s={s}
                />
              )}
              {stats.epa?.ranks?.state?.rank !== undefined && (
                <StatCell
                  label={`State Rank${stats.epa.ranks.state.percentile !== undefined ? ` · ${topPercent(stats.epa.ranks.state.percentile)}` : ''}`}
                  value={`#${stats.epa.ranks.state.rank}`} s={s}
                />
              )}
              {stats.epa?.ranks?.district?.rank !== undefined && (
                <StatCell
                  label={`District Rank${stats.epa.ranks.district.percentile !== undefined ? ` · ${topPercent(stats.epa.ranks.district.percentile)}` : ''}`}
                  value={`#${stats.epa.ranks.district.rank}`} s={s}
                />
              )}
            </View>
            {!!rating.note && <Text style={[s.bio, { fontSize: 12, marginBottom: 12 }]}>{rating.note}</Text>}
            <Pressable
              style={s.statboticsLink}
              onPress={() => openExternal(`https://www.statbotics.io/team/${teamNumber}`)}
            >
              <Text style={s.statboticsLinkText}>View on Statbotics →</Text>
            </Pressable>
          </Panel>
        )}
        {/* Our OPR from TBA results when Statbotics has no data (owner,
            2026-12-08): labelled OPR, never EPA. */}
        {!stats && rating.kind === 'OPR' && (
          <Panel style={{ marginBottom: theme.space.s24 } as any}>
            <Text style={s.sectionLabel}>{new Date().getFullYear()} Season · OPR</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16, marginBottom: 12 }}>
              <StatCell label="OPR" value={rating.value ?? '—'} s={s} />
              {rating.components.map((c) => <StatCell key={c.label} label={`${c.label} OPR`} value={c.value} s={s} />)}
              {!!rating.winRate && <StatCell label="Win Rate" value={rating.winRate} s={s} />}
            </View>
            <Text style={[s.bio, { fontSize: 12 }]}>{rating.note}</Text>
          </Panel>
        )}
        {!stats && rating.kind !== 'OPR' && (
          <Panel style={{ marginBottom: theme.space.s24 } as any}>
            <Text style={s.sectionLabel}>{new Date().getFullYear()} Season · Statbotics</Text>
            {statsChecked ? (
              <Text style={s.bio}>
                {rating.empty ?? "No stats yet: Statbotics isn't responding and this team has no match results this season."}
              </Text>
            ) : (
              <View style={{ gap: 10 }}>
                <SkeletonBar width="70%" />
                <SkeletonBar width="45%" />
              </View>
            )}
          </Panel>
        )}

        {/* Career history */}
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
            <Panel style={{ marginBottom: theme.space.s24 } as any}>
              <Text style={s.sectionLabel}>Career History</Text>
              <View style={s.statsGrid}>
                {best && <StatCell label={`Best Season EPA (${best.year})`} value={best.epa.toFixed(1)} s={s} />}
                <StatCell label="Seasons Competed" value={String(careerStats.length)} s={s} />
              </View>
              <EpaSparkline trend={trend} />
            </Panel>
          ) : null
        })()}

        {/* No Build Log section here, by design: a team's build log is
            team-private (migration 113) — other teams' profiles never show it. */}

        <Text style={s.attribution}>Stats: Statbotics · Team data: The Blue Alliance · Official data: FIRST Inspires</Text>
        </>)}
      </PageContainer>
    </View>
  )
}

function StatCell({ label, value, s }: { label: string; value: string; s: ReturnType<typeof makeStyles> }) {
  return (
    <View style={s.statCell}>
      <Text style={s.statValue}>{value}</Text>
      <Text style={s.statLabel}>{label}</Text>
    </View>
  )
}

function EpaSparkline({ trend }: { trend: { year: number; epa: number }[] }) {
  if (trend.length < 2) return null
  const maxEpa = Math.max(...trend.map(s => s.epa), 1)
  const currentYear = new Date().getFullYear()
  const BAR_H = 40
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 3, marginTop: theme.space.s12 }}>
      {trend.map(s => {
        const h = Math.max(3, (s.epa / maxEpa) * BAR_H)
        const isCurrent = s.year === currentYear
        return (
          <View key={s.year} style={{ alignItems: 'center', gap: 3 }}>
            <View style={{
              width: 18, height: h,
              backgroundColor: isCurrent ? cv('var(--live)', LIVE) as any : cv('var(--panel-raised)', '#262E37') as any,
              borderTopWidth: 1,
              borderTopColor: isCurrent ? cv('var(--live)', LIVE) as any : cv('var(--border-str)', '#3B4652') as any,
            }} />
            <Text style={{ fontSize: 10, color: cv('var(--muted)', MUTED) as any, fontFamily: MONO_DATA }}>
              {`'${String(s.year).slice(2)}`}
            </Text>
          </View>
        )
      })}
    </View>
  )
}

function makeStyles() {
  return {
    centered: { flex: 1, justifyContent: 'center' as const, alignItems: 'center' as const, padding: theme.space.s24 },
    header: {
      minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10, flexShrink: 0,
      flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.space.s12,
      borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
    },
    headerTitle: { ...PAGE_TITLE },
    chipBtn: { paddingVertical: 8, paddingHorizontal: 14, borderWidth: 1, borderRadius: theme.radius.control, borderColor: BUTTON_EDGE, backgroundColor: BUTTON_FILL, alignItems: 'center' as const },
    chipBtnLabel: { ...BUTTON_TEXT, color: cv('var(--muted)', MUTED) as any },
    chipBtnGhost: { borderColor: BUTTON_EDGE, backgroundColor: BUTTON_FILL },
    chipBtnGhostLabel: { ...BUTTON_TEXT, color: cv('var(--muted)', MUTED) as any },
    chipBtnPrimary: { borderColor: BUTTON_EDGE, backgroundColor: BUTTON_FILL },
    chipBtnPrimaryLabel: { ...BUTTON_TEXT, color: cv('var(--fg)', FG) as any },
    teamHeader: {
      flexDirection: 'row' as const, justifyContent: 'space-between' as const, alignItems: 'flex-start' as const,
      marginBottom: theme.space.s16,
    },
    teamInfo: { flex: 1, marginRight: theme.space.s12 },
    teamNumber: {
      fontFamily: MONO_DATA, fontSize: 12, color: cv('var(--muted)', MUTED) as any, marginBottom: 2,
    },
    teamName: { fontFamily: SANS, fontSize: 30, fontWeight: '700' as const, letterSpacing: -0.5, color: cv('var(--fg)', FG) as any, marginBottom: 4 },
    teamLoc: { fontFamily: SANS, fontSize: 15, color: cv('var(--muted)', MUTED) as any, marginBottom: theme.space.s8 },
    tagRow: { flexDirection: 'row' as const, gap: theme.space.s8, flexWrap: 'wrap' as const },
    tag: {
      paddingVertical: 4, paddingHorizontal: theme.space.s8,
      borderWidth: 1, borderRadius: theme.radius.tag, borderColor: cv('var(--border)', BORDER) as any,
    },
    tagActive: { borderColor: cv('var(--live-40)', LIVE_40) as any, backgroundColor: cv('var(--live-10)', LIVE_10) as any },
    tagText: { ...TAG_TEXT, color: cv('var(--muted)', MUTED) as any },
    tagTextActive: { color: cv('var(--live)', LIVE) as any },
    schoolName: { fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any, marginTop: 2, marginBottom: theme.space.s8 },
    aiAttr: { fontFamily: SANS, fontSize: 12, color: cv('var(--muted)', MUTED) as any, opacity: 0.7, marginTop: theme.space.s8 },
    generateBtn: { alignSelf: 'flex-start' as const, marginBottom: theme.space.s16 },
    aiError: { fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any, marginTop: theme.space.s8 },
    bio: { fontFamily: SANS, fontSize: 15, color: cv('var(--muted)', MUTED) as any, lineHeight: 22 },
    linksRow: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: theme.space.s8, marginBottom: theme.space.s16 },
    linkChip: {
      paddingVertical: 4, paddingHorizontal: theme.space.s12,
      borderWidth: 1, borderRadius: theme.radius.tag, borderColor: cv('var(--border)', BORDER) as any,
      backgroundColor: cv('var(--panel)', PANEL) as any,
    },
    linkLabel: { fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--live)', LIVE) as any, fontWeight: '500' as const },
    sectionLabel: {
      fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any, fontWeight: '600' as const,
      letterSpacing: 0.5, textTransform: 'uppercase' as const, marginBottom: theme.space.s12,
    },
    statsGrid: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: theme.space.s16 },
    statCell: { minWidth: 80 },
    statValue: { fontFamily: MONO_DATA, fontSize: 24, fontWeight: '600' as const, color: cv('var(--fg)', FG) as any },
    statLabel: { fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any, marginTop: 2 },
    statboticsLink: {
      marginTop: theme.space.s12, paddingTop: theme.space.s8,
      borderTopWidth: 1, borderTopColor: cv('var(--border)', BORDER) as any,
      alignSelf: 'flex-start' as const,
    },
    statboticsLinkText: { textTransform: 'uppercase' as const, fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--live)', LIVE) as any, fontWeight: '500' as const },
    emptyBody: { fontFamily: SANS, fontSize: 15, color: cv('var(--muted)', MUTED) as any, marginBottom: theme.space.s24 },
    attribution: {
      fontFamily: SANS, fontSize: 12, color: cv('var(--muted)', MUTED) as any,
      textAlign: 'center' as const, marginTop: theme.space.s24,
    },
    errorText: { fontFamily: SANS, fontSize: 15, color: cv('var(--danger)', theme.colors.danger) as any },
    mt: { marginTop: theme.space.s12 },
  }
}
