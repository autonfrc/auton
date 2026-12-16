import { BUTTON_EDGE, BUTTON_FILL } from '../../../lib/buttonStyles'
import { fetchEventMatches } from '../../../lib/eventReplay'
import { MONO_LABEL, SANS, BUTTON_TEXT, TAG_TEXT } from '../../../lib/fonts'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import { useSsrSafeWindowDimensions } from '../../../lib/useHydrated'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { supabase } from '../../../lib/supabase'
import { useTeam } from '../../../lib/useTeam'
import { accessOf } from '../../../lib/access'
import { useActiveEvent, type TBAEvent } from '../../../lib/useActiveEvent'
import { PRESEASON_KEY } from '../../../lib/useScoutingData'
import { theme } from '../../../lib/theme'
import { ScoutingEventPicker } from '../../../components/ui'
import { PAGE_TITLE, READABLE_WIDTH, titleInset } from '../../../lib/pageHeader'
import { PageTitle } from '../../../components/ui/PageTitle'
import { cv } from '../../../lib/cv'

const IS_WEB = Platform.OS === 'web'
const BG      = '#1A1D23'
const FG      = '#E7ECF2'
const MUTED   = '#8A9099'
const MUTED_50 = MUTED + '80'
const TEXT_LOW = '#636C78'
const BORDER  = '#2C3540'
const BORDER_STR = '#3B4652'
const LIVE    = '#58A6FF'
const ALLIANCE_RED  = '#FF4D4D'
const ALLIANCE_BLUE = '#4D8DFF'

type Alliance = { team_keys: string[] }
type TBAMatch = {
  key: string
  comp_level: 'qm' | 'ef' | 'qf' | 'sf' | 'f'
  match_number: number
  set_number: number
  alliances: { red: Alliance; blue: Alliance }
}
const LEVEL_LABELS: Record<string, string> = { qm: 'Qual', ef: 'EF', qf: 'QF', sf: 'SF', f: 'Final' }
// Matches match-day.tsx's matchLabel exactly — same match objects shown in
// two different pickers should read identically.
function matchLabel(m: TBAMatch): string {
  if (m.comp_level === 'qm') return `Q${m.match_number}`
  if (m.comp_level === 'f') return `Final ${m.match_number}`
  return `${LEVEL_LABELS[m.comp_level] ?? m.comp_level}${m.set_number}-${m.match_number}`
}
function sortMatches(a: TBAMatch, b: TBAMatch): number {
  const order: Record<string, number> = { qm: 0, ef: 1, qf: 2, sf: 3, f: 4 }
  const levelDiff = (order[a.comp_level] ?? 9) - (order[b.comp_level] ?? 9)
  if (levelDiff !== 0) return levelDiff
  if (a.set_number !== b.set_number) return a.set_number - b.set_number
  return a.match_number - b.match_number
}
function teamNum(key: string): number { return parseInt(key.replace('frc', ''), 10) }

type TeamMember = { user_id: string; role: string; profiles: { display_name: string } | null }
const ROLE_LABELS: Record<string, string> = { team_admin: 'TEAM ADMIN', mentor: 'MENTOR', student: 'STUDENT' }

export default function NewAssignment() {
  // rawEventKey is only the Competition hub's globally-selected event —
  // used for Cancel/Go-Back, which returns to wherever the mentor came
  // from. The scouting event itself (which match/team pool this
  // assignment draws from) is independent — see ScoutingEventPicker.
  // On Save, the list must be reopened scoped to `eventKey` (the event
  // actually written to below), not rawEventKey — otherwise a saved
  // assignment can silently not appear if the hub's selected event
  // differs from the team's active TBA event (bulk.tsx's equivalent
  // Save flow already does this; this file previously didn't, which was
  // the actual cause of "assignments not showing on mentor side").
  const { width } = useSsrSafeWindowDimensions()
  const { eventKey: rawEventKey } = useLocalSearchParams<{ eventKey: string }>()
  const { currentTeamNumber, currentMembership, loading: teamLoading } = useTeam()
  const activeEvent = useActiveEvent(currentTeamNumber)

  const [scoutingEvent, setScoutingEvent] = useState<TBAEvent | null>(null)
  const seededEvent = useRef(false)
  useEffect(() => {
    if (seededEvent.current || activeEvent.loading || !activeEvent.event) return
    seededEvent.current = true
    setScoutingEvent(activeEvent.event)
  }, [activeEvent])

  const isPreseason = !scoutingEvent
  const eventKey = scoutingEvent?.key ?? PRESEASON_KEY

  const [members, setMembers] = useState<TeamMember[]>([])
  const [matches, setMatches] = useState<TBAMatch[]>([])
  const [matchesLoading, setMatchesLoading] = useState(false)

  const [selectedMatch, setSelectedMatch] = useState<TBAMatch | null>(null)
  const [manualMatchKey, setManualMatchKey] = useState('')
  const [targetTeam, setTargetTeam] = useState<number | null>(null)
  const [manualTeam, setManualTeam] = useState(false)
  const [manualTeamInput, setManualTeamInput] = useState('')
  const [scoutId, setScoutId] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  const isMentor = accessOf(currentMembership).manageProjectsScouting  // scouting assignments: manage_projects_scouting

  const loadMembers = useCallback(async () => {
    if (!currentTeamNumber) return
    const { data } = await supabase
      .from('team_members')
      .select('user_id, role, profiles!user_id(display_name)')
      .eq('team_number', currentTeamNumber)
      .in('role', ['team_admin', 'mentor', 'student'])
    setMembers((data ?? []) as unknown as TeamMember[])
  }, [currentTeamNumber])

  const loadMatches = useCallback(async () => {
    setSelectedMatch(null); setTargetTeam(null)
    if (!currentTeamNumber || isPreseason) { setMatches([]); return }
    setMatchesLoading(true)
    try {
      const { data } = await fetchEventMatches(currentTeamNumber!, eventKey)
      setMatches(((data?.matches ?? []) as TBAMatch[]).sort(sortMatches))
    } catch { /* non-fatal, shows manual fallback */ }
    setMatchesLoading(false)
  }, [currentTeamNumber, eventKey, isPreseason])

  useFocusEffect(useCallback(() => { loadMembers(); loadMatches() }, [loadMembers, loadMatches]))

  const allianceTeams = useMemo(() => {
    if (!selectedMatch) return []
    return [
      ...selectedMatch.alliances.red.team_keys.map(k => ({ team: teamNum(k), alliance: 'red' as const })),
      ...selectedMatch.alliances.blue.team_keys.map(k => ({ team: teamNum(k), alliance: 'blue' as const })),
    ]
  }, [selectedMatch])

  const styles = makeStyles()

  if (!teamLoading && !isMentor) {
    return (
      <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
        <View style={styles.centered}>
          <Text style={styles.body}>Only mentors, and student leads with the projects and scouting permission, can create scouting assignments.</Text>
          <Pressable onPress={() => router.replace({ pathname: '/(app)/assignments', params: { eventKey: rawEventKey ?? '' } } as any)} style={styles.goBackBtn}>
            <Text style={styles.goBackLabel}>Go Back</Text>
          </Pressable>
        </View>
      </View>
    )
  }

  const resolvedMatchKey = isPreseason ? manualMatchKey.trim() : (selectedMatch?.key ?? '')
  const resolvedTeam = manualTeam ? parseInt(manualTeamInput.trim(), 10) : targetTeam
  const canSave = !!resolvedMatchKey && !!resolvedTeam && !isNaN(resolvedTeam) && !!scoutId

  async function createAssignment() {
    if (!currentTeamNumber || !canSave || !resolvedTeam) return
    setSaving(true)
    setSaveError(null)
    const { error: err } = await supabase
      .from('scouting_assignments')
      .insert({ team_number: currentTeamNumber, event_key: eventKey, match_key: resolvedMatchKey, scout_id: scoutId, target_team: resolvedTeam })
    setSaving(false)
    if (err) {
      if (err.code === '23505') setSaveError('An assignment already exists for this match and team — check existing assignments.')
      else setSaveError(err.message)
      return
    }
    router.replace({ pathname: '/(app)/assignments', params: { eventKey: isPreseason ? '' : eventKey } } as any)
  }

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
      <View style={styles.header}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: width < 768 ? 6 : theme.space.s12, flex: 1, minWidth: 0, paddingLeft: titleInset(width) }}>
          {/* Back (polish v2): desktop breadcrumb, phone ‹ chevron to Assignments
              (as the old chip). Asks before discarding picks not yet saved. */}
          <PageTitle
            title="New Assignment"
            crumbs={[
              { label: 'COMPETITION', onPress: () => router.push('/(app)/competition' as any) },
              { label: 'ASSIGNMENTS', onPress: () => router.push({ pathname: '/(app)/assignments', params: rawEventKey ? { eventKey: rawEventKey } : {} } as any) },
            ]}
            confirmLeave={!saving && (!!selectedMatch || !!manualMatchKey.trim() || targetTeam !== null || !!manualTeamInput.trim() || !!scoutId)}
          />
        </View>
      </View>

      <ScrollView {...({ dataSet: { wsPage: '1' } } as object)} contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <ScoutingEventPicker teamNumber={currentTeamNumber} value={scoutingEvent} onChange={setScoutingEvent} />

        {isPreseason ? (
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>Match Key</Text>
            <TextInput
              style={[styles.input, IS_WEB && ({ outline: 'none' } as any)]}
              placeholder="e.g. 2026casj_qm12"
              placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
              value={manualMatchKey}
              onChangeText={setManualMatchKey}
              autoCapitalize="none"
            />
            <Text style={styles.sectionHint}>No event selected: type a match key.</Text>
          </View>
        ) : (
          <View style={styles.section}>
            <Text style={styles.sectionLabel}>Match</Text>
            {matchesLoading ? (
              <Text style={styles.sectionHint}>Loading matches...</Text>
            ) : matches.length === 0 ? (
              <Text style={styles.sectionHint}>No schedule published yet for this event.</Text>
            ) : (
              <View style={styles.matchList}>
                {matches.map((m) => (
                  <Pressable
                    key={m.key}
                    onPress={() => { setSelectedMatch(m); setTargetTeam(null); setManualTeam(false) }}
                    style={[styles.matchRow, selectedMatch?.key === m.key && styles.matchRowActive]}
                  >
                    <Text style={[styles.matchRowLabel, selectedMatch?.key === m.key && styles.matchRowLabelActive]}>
                      {matchLabel(m)}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}
          </View>
        )}

        <View style={styles.section}>
          <Text style={styles.sectionLabel}>Target Team</Text>
          {!isPreseason && selectedMatch && !manualTeam ? (
            <View style={styles.teamChipRow}>
              {allianceTeams.map(({ team, alliance }) => (
                <Pressable
                  key={team}
                  onPress={() => setTargetTeam(team)}
                  style={[
                    styles.teamChip,
                    { borderColor: alliance === 'red' ? ALLIANCE_RED + '66' : ALLIANCE_BLUE + '66' },
                    targetTeam === team && { borderColor: alliance === 'red' ? ALLIANCE_RED : ALLIANCE_BLUE },
                  ]}
                >
                  <Text style={[styles.teamChipLabel, targetTeam === team && { color: cv('var(--fg)', FG) as any }]}>
                    {team}
                  </Text>
                </Pressable>
              ))}
              <Pressable onPress={() => { setManualTeam(true); setTargetTeam(null) }} style={styles.teamChip}>
                <Text style={styles.teamChipLabel}>Other</Text>
              </Pressable>
            </View>
          ) : (
            <>
              <TextInput
                style={[styles.input, IS_WEB && ({ outline: 'none' } as any)]}
                placeholder="Team number"
                placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
                value={manualTeamInput}
                onChangeText={setManualTeamInput}
                keyboardType="number-pad"
              />
              {!isPreseason && selectedMatch && (
                <Pressable onPress={() => { setManualTeam(false); setManualTeamInput('') }} style={styles.linkBtn}>
                  <Text style={styles.linkBtnLabel}>Pick from this match's alliances instead</Text>
                </Pressable>
              )}
            </>
          )}
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionLabel}>Scout</Text>
          <View style={styles.scoutList}>
            {members.map((m) => (
              <Pressable
                key={m.user_id}
                onPress={() => setScoutId(m.user_id)}
                style={[styles.scoutRow, scoutId === m.user_id && styles.scoutRowActive]}
              >
                <Text style={[styles.scoutRowName, scoutId === m.user_id && styles.scoutRowNameActive]}>
                  {m.profiles?.display_name ?? '(unknown)'}
                </Text>
                <View style={styles.roleBadge}>
                  <Text style={styles.roleBadgeLabel}>{ROLE_LABELS[m.role] ?? m.role.toUpperCase()}</Text>
                </View>
              </Pressable>
            ))}
          </View>
        </View>

        {saveError && <Text style={styles.errorText}>{saveError}</Text>}

        <View style={styles.actionsRow}>
          <Pressable
            onPress={() => router.replace({ pathname: '/(app)/assignments', params: { eventKey: rawEventKey ?? '' } } as any)}
            style={styles.cancelBtn}
          >
            <Text style={styles.cancelBtnLabel}>Cancel</Text>
          </Pressable>
          <Pressable
            onPress={createAssignment}
            disabled={!canSave || saving}
            style={[styles.saveBtn, styles.saveBtnFlex, (!canSave || saving) && styles.saveBtnDisabled]}
          >
            <Text style={styles.saveBtnLabel}>{saving ? 'Saving...' : 'Save Assignment'}</Text>
          </Pressable>
        </View>
      </ScrollView>
    </View>
  )
}

function makeStyles() {
  return {
    header: {
      minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10,
      flexDirection: 'row' as const,
      alignItems: 'center' as const,
      gap: theme.space.s12,
      borderBottomWidth: 1,
      borderBottomColor: cv('var(--border)', BORDER) as any,
    },
    title: { ...PAGE_TITLE, flex: 1 },
    centered: { flex: 1, justifyContent: 'center' as const, alignItems: 'center' as const, padding: theme.space.s24 },
    body: { fontFamily: SANS, fontSize: 15, color: cv('var(--muted)', MUTED) as any, textAlign: 'center' as const },
    goBackBtn: { marginTop: theme.space.s16, paddingVertical: 8, paddingHorizontal: 14, borderWidth: 1, borderRadius: theme.radius.control, borderColor: BUTTON_EDGE, backgroundColor: BUTTON_FILL },
    goBackLabel: { ...BUTTON_TEXT, textTransform: 'uppercase' as const, color: cv('var(--muted)', MUTED) as any },
    // Flush with the page title like every other screen, at the readable form width (polish v2, A1).
    scroll: { paddingTop: 16, paddingBottom: theme.space.s48, gap: theme.space.s20, width: '100%' as const, maxWidth: READABLE_WIDTH },
    section: { gap: theme.space.s8 },
    sectionLabel: { fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, letterSpacing: 0.5, textTransform: 'uppercase' as const, color: cv('var(--muted)', MUTED) as any },
    sectionHint: { fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any, lineHeight: 19 },
    input: {
      fontFamily: SANS,
      backgroundColor: cv('var(--panel-raised)', '#262E37') as any,
      borderWidth: 1,
      borderColor: cv('var(--border-str)', theme.colors.borderHighlight) as any,
      borderRadius: theme.radius.control,
      color: cv('var(--fg)', FG) as any,
      padding: theme.space.s12,
    },
    matchList: { gap: theme.space.s8 },
    matchRow: {
      paddingVertical: theme.space.s8, paddingHorizontal: theme.space.s12,
      borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any, borderRadius: theme.radius.control,
      backgroundColor: cv('var(--panel-raised)', '#262E37') as any,
    },
    matchRowActive: { borderColor: cv('var(--border-str)', BORDER_STR) as any },
    matchRowLabel: { fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, color: cv('var(--muted)', MUTED) as any },
    matchRowLabelActive: { color: cv('var(--fg)', FG) as any },
    teamChipRow: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, alignItems: 'flex-start' as const, gap: theme.space.s8 },
    teamChip: {
      paddingVertical: theme.space.s8, paddingHorizontal: theme.space.s12,
      borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any, borderRadius: theme.radius.control,
      backgroundColor: cv('var(--panel-raised)', '#262E37') as any,
    },
    teamChipLabel: { textTransform: 'uppercase' as const, fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, color: cv('var(--muted)', MUTED) as any },
    linkBtn: { paddingVertical: theme.space.s4 },
    linkBtnLabel: { textTransform: 'uppercase' as const, fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--live)', LIVE) as any },
    scoutList: { gap: theme.space.s8, maxHeight: 320, overflow: 'scroll' as any },
    scoutRow: {
      flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const,
      paddingVertical: theme.space.s8, paddingHorizontal: theme.space.s12,
      borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any, borderRadius: theme.radius.control,
      backgroundColor: cv('var(--panel-raised)', '#262E37') as any,
    },
    scoutRowActive: { borderColor: cv('var(--border-str)', BORDER_STR) as any },
    scoutRowName: { fontFamily: SANS, fontSize: 14, fontWeight: '500' as const, color: cv('var(--muted)', MUTED) as any },
    scoutRowNameActive: { color: cv('var(--fg)', FG) as any },
    roleBadge: { borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any, borderRadius: theme.radius.tag, paddingHorizontal: 6, paddingVertical: 3 },
    roleBadgeLabel: { ...TAG_TEXT, color: cv('var(--muted)', MUTED) as any },
    errorText: { fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any },
    actionsRow: { flexDirection: 'row' as const, gap: theme.space.s12 },
    cancelBtn: {
      alignItems: 'center' as const, justifyContent: 'center' as const, paddingVertical: 12, paddingHorizontal: theme.space.s16,
      borderWidth: 1, borderRadius: theme.radius.control, borderColor: BUTTON_EDGE, backgroundColor: BUTTON_FILL,
    },
    cancelBtnLabel: { ...BUTTON_TEXT, textTransform: 'uppercase' as const, color: cv('var(--muted)', MUTED) as any },
    saveBtn: {
      alignItems: 'center' as const, paddingVertical: 12,
      borderWidth: 1, borderRadius: theme.radius.control, borderColor: cv('var(--border-str)', BORDER_STR) as any,
    },
    saveBtnFlex: { flex: 1 },
    saveBtnDisabled: { opacity: 0.5 },
    saveBtnLabel: { ...BUTTON_TEXT, textTransform: 'uppercase' as const, color: cv('var(--fg)', FG) as any },
  }
}
