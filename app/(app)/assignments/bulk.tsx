import { BUTTON_EDGE, BUTTON_FILL } from '../../../lib/buttonStyles'
import { fetchEventMatches } from '../../../lib/eventReplay'
import { MONO_LABEL, SANS, BUTTON_TEXT } from '../../../lib/fonts'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Platform, Pressable, ScrollView, Text, View } from 'react-native'
import { useSsrSafeWindowDimensions } from '../../../lib/useHydrated'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { supabase } from '../../../lib/supabase'
import { useTeam } from '../../../lib/useTeam'
import { accessOf } from '../../../lib/access'
import { useAssignments, type Assignment } from '../../../lib/useScoutingData'
import { useActiveEvent, type TBAEvent } from '../../../lib/useActiveEvent'
import { theme } from '../../../lib/theme'
import { ScoutingEventPicker } from '../../../components/ui'
import { PAGE_TITLE, READABLE_WIDTH, titleInset } from '../../../lib/pageHeader'
import { PageTitle } from '../../../components/ui/PageTitle'
import { cv } from '../../../lib/cv'

const IS_WEB = Platform.OS === 'web'
const BG      = '#1A1D23'
const FG      = '#E7ECF2'
const MUTED   = '#8A9099'
const BORDER  = '#2C3540'
const BORDER_STR = '#3B4652'
const LIVE    = '#58A6FF'

type Alliance = { team_keys: string[] }
type TBAMatch = {
  key: string
  comp_level: 'qm' | 'ef' | 'qf' | 'sf' | 'f'
  match_number: number
  set_number: number
  alliances: { red: Alliance; blue: Alliance }
  actual_time: number | null
}
const LEVEL_LABELS: Record<string, string> = { qm: 'Qual', ef: 'EF', qf: 'QF', sf: 'SF', f: 'Final' }
function matchLabel(m: TBAMatch): string {
  if (m.comp_level === 'qm') return `Qual ${m.match_number}`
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

type PreviewRow = { matchKey: string; matchLabel: string; team: number; scoutId: string; scoutName: string }

// Distributes each match's 6 alliance slots across the selected scouts. Slot
// and scout start-offsets both rotate by matchIndex so — when there are fewer
// scouts than slots (the common case) — which alliance positions go uncovered
// and which scout pairs up with which rotates over the event instead of
// always dropping the same three positions. Within one match, i never repeats
// mod either length, so a scout/team can never appear twice in the same match.
function generateDistribution(matches: TBAMatch[], scouts: TeamMember[], existing: Assignment[]): PreviewRow[] {
  const existingPairs = new Set(existing.map(a => `${a.match_key}|${a.target_team}`))
  const busyInMatch = new Map<string, Set<string>>()
  for (const a of existing) {
    if (!busyInMatch.has(a.match_key)) busyInMatch.set(a.match_key, new Set())
    busyInMatch.get(a.match_key)!.add(a.scout_id)
  }

  const results: PreviewRow[] = []
  matches.forEach((m, matchIndex) => {
    const positions = [...m.alliances.red.team_keys, ...m.alliances.blue.team_keys].map(teamNum)
    const availableSlots = positions.filter(team => !existingPairs.has(`${m.key}|${team}`))
    if (availableSlots.length === 0) return
    const busy = busyInMatch.get(m.key) ?? new Set<string>()
    const availableScouts = scouts.filter(s => !busy.has(s.user_id))
    if (availableScouts.length === 0) return

    const n = Math.min(availableSlots.length, availableScouts.length)
    const slotOffset = matchIndex % availableSlots.length
    const scoutOffset = matchIndex % availableScouts.length
    for (let i = 0; i < n; i++) {
      const team = availableSlots[(slotOffset + i) % availableSlots.length]
      const scout = availableScouts[(scoutOffset + i) % availableScouts.length]
      results.push({
        matchKey: m.key, matchLabel: matchLabel(m), team,
        scoutId: scout.user_id, scoutName: scout.profiles?.display_name ?? '(unknown)',
      })
    }
  })
  return results
}

export default function BulkAssign() {
  const { width } = useSsrSafeWindowDimensions()
  const { eventKey: rawEventKey } = useLocalSearchParams<{ eventKey: string }>()
  const { currentTeamNumber, currentMembership, loading: teamLoading } = useTeam()
  const isMentor = accessOf(currentMembership).manageProjectsScouting  // scouting assignments: manage_projects_scouting
  const activeEvent = useActiveEvent(currentTeamNumber)

  const [selectedEvent, setSelectedEvent] = useState<TBAEvent | null>(null)
  const seededEvent = useRef(false)
  useEffect(() => {
    if (seededEvent.current || activeEvent.loading || !activeEvent.event) return
    seededEvent.current = true
    setSelectedEvent(activeEvent.event)
    loadMatches(activeEvent.event)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeEvent])

  const [matches, setMatches] = useState<TBAMatch[]>([])
  const [matchesLoading, setMatchesLoading] = useState(false)
  const [selectedMatchKeys, setSelectedMatchKeys] = useState<Set<string>>(new Set())

  const [members, setMembers] = useState<TeamMember[]>([])
  const [selectedScoutIds, setSelectedScoutIds] = useState<Set<string>>(new Set())

  const [preview, setPreview] = useState<PreviewRow[] | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)

  const { assignments: existing, reload: reloadExisting } = useAssignments(
    currentTeamNumber, selectedEvent?.key ?? null,
  )

  const loadMembers = useCallback(async () => {
    if (!currentTeamNumber) return
    const { data } = await supabase
      .from('team_members')
      .select('user_id, role, profiles!user_id(display_name)')
      .eq('team_number', currentTeamNumber)
      .in('role', ['team_admin', 'mentor', 'student'])
    setMembers((data ?? []) as unknown as TeamMember[])
  }, [currentTeamNumber])

  useFocusEffect(useCallback(() => { loadMembers() }, [loadMembers]))

  const loadMatches = useCallback(async (event: TBAEvent) => {
    if (!currentTeamNumber) return
    setMatchesLoading(true)
    setMatches([]); setSelectedMatchKeys(new Set()); setPreview(null)
    try {
      const { data } = await fetchEventMatches(currentTeamNumber!, event.key)
      setMatches(((data?.matches ?? []) as TBAMatch[]).sort(sortMatches))
    } catch { /* non-fatal */ }
    setMatchesLoading(false)
  }, [currentTeamNumber])

  function pickEvent(e: TBAEvent) {
    setSelectedEvent(e)
    loadMatches(e)
  }

  function toggleMatch(key: string) {
    setPreview(null)
    setSelectedMatchKeys(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key); else next.add(key)
      return next
    })
  }

  function selectUnplayed() {
    setPreview(null)
    setSelectedMatchKeys(new Set(matches.filter(m => !m.actual_time).map(m => m.key)))
  }

  function toggleScout(id: string) {
    setPreview(null)
    setSelectedScoutIds(prev => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id); else next.add(id)
      return next
    })
  }

  const selectedMatches = useMemo(
    () => matches.filter(m => selectedMatchKeys.has(m.key)),
    [matches, selectedMatchKeys],
  )
  const selectedScouts = useMemo(
    () => members.filter(m => selectedScoutIds.has(m.user_id)),
    [members, selectedScoutIds],
  )
  const canPreview = selectedMatches.length > 0 && selectedScouts.length > 0

  function runPreview() {
    setPreview(generateDistribution(selectedMatches, selectedScouts, existing))
  }

  async function confirmSave() {
    if (!currentTeamNumber || !selectedEvent || !preview || preview.length === 0) return
    setSaving(true)
    setSaveError(null)
    const rows = preview.map(p => ({
      team_number: currentTeamNumber, event_key: selectedEvent.key,
      match_key: p.matchKey, scout_id: p.scoutId, target_team: p.team,
    }))
    const { error: err } = await supabase.from('scouting_assignments').insert(rows)
    setSaving(false)
    if (err) {
      if (err.code === '23505') setSaveError('An assignment already exists for this match and team — check existing assignments.')
      else setSaveError(err.message)
      return
    }
    setSaved(true)
    reloadExisting()
  }

  const styles = makeStyles()

  if (!teamLoading && !isMentor) {
    return (
      <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
        <View style={styles.centered}>
          <Text style={styles.body}>Only mentors, and student leads with the projects and scouting permission, can bulk-assign scouts.</Text>
          <Pressable onPress={() => router.replace({ pathname: '/(app)/assignments', params: { eventKey: rawEventKey ?? '' } } as any)} style={styles.goBackBtn}>
            <Text style={styles.goBackLabel}>Go Back</Text>
          </Pressable>
        </View>
      </View>
    )
  }

  if (saved) {
    return (
      <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
        <View style={styles.centered}>
          <Text style={styles.body}>{preview?.length ?? 0} assignments created.</Text>
          <Pressable
            onPress={() => router.replace({ pathname: '/(app)/assignments', params: { eventKey: selectedEvent?.key ?? '' } } as any)}
            style={styles.goBackBtn}
          >
            <Text style={styles.goBackLabel}>View Assignments</Text>
          </Pressable>
        </View>
      </View>
    )
  }

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
      <View style={styles.header}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: width < 768 ? 6 : theme.space.s12, flex: 1, minWidth: 0, paddingLeft: titleInset(width) }}>
          {/* Back (polish v2): desktop breadcrumb, phone ‹ chevron to Assignments
              (as the old chip). Asks before discarding picks not yet saved. */}
          <PageTitle
            title="Bulk Assign"
            crumbs={[
              { label: 'COMPETITION', onPress: () => router.push('/(app)/competition' as any) },
              { label: 'ASSIGNMENTS', onPress: () => router.push({ pathname: '/(app)/assignments', params: rawEventKey ? { eventKey: rawEventKey } : {} } as any) },
            ]}
            confirmLeave={!saved && !saving && (selectedMatchKeys.size > 0 || selectedScoutIds.size > 0)}
          />
        </View>
      </View>

      <ScrollView {...({ dataSet: { wsPage: '1' } } as object)} contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <ScoutingEventPicker teamNumber={currentTeamNumber} value={selectedEvent} onChange={pickEvent} />

        {!!selectedEvent && (
          <>
            <View style={styles.section}>
              <View style={styles.sectionHeaderRow}>
                <Text style={styles.sectionLabel}>Matches</Text>
                {matches.length > 0 && (
                  <Pressable onPress={selectUnplayed} style={styles.linkBtn}>
                    <Text style={styles.linkBtnLabel}>Select all unplayed</Text>
                  </Pressable>
                )}
              </View>
              {matchesLoading ? (
                <Text style={styles.sectionHint}>Loading matches...</Text>
              ) : matches.length === 0 ? (
                <Text style={styles.sectionHint}>No schedule published yet for this event.</Text>
              ) : (
                <View style={styles.matchList}>
                  {matches.map((m) => {
                    const checked = selectedMatchKeys.has(m.key)
                    return (
                      <Pressable key={m.key} onPress={() => toggleMatch(m.key)} style={[styles.checkRow, checked && styles.checkRowActive]}>
                        <View style={[styles.checkbox, checked && styles.checkboxChecked]}>
                          {checked && <Text style={styles.checkboxMark}>✓</Text>}
                        </View>
                        <Text style={[styles.checkRowLabel, checked && styles.checkRowLabelActive]}>{matchLabel(m)}</Text>
                        {!!m.actual_time && <Text style={styles.matchRowSub}>played</Text>}
                      </Pressable>
                    )
                  })}
                </View>
              )}
            </View>

            <View style={styles.section}>
              <Text style={styles.sectionLabel}>Scouts For The Day</Text>
              <View style={styles.matchList}>
                {members.map((m) => {
                  const checked = selectedScoutIds.has(m.user_id)
                  return (
                    <Pressable key={m.user_id} onPress={() => toggleScout(m.user_id)} style={[styles.checkRow, checked && styles.checkRowActive]}>
                      <View style={[styles.checkbox, checked && styles.checkboxChecked]}>
                        {checked && <Text style={styles.checkboxMark}>✓</Text>}
                      </View>
                      <Text style={[styles.checkRowLabel, checked && styles.checkRowLabelActive, { flex: 1 }]}>
                        {m.profiles?.display_name ?? '(unknown)'}
                      </Text>
                      <View style={styles.roleBadge}>
                        <Text style={styles.roleBadgeLabel}>{ROLE_LABELS[m.role] ?? m.role.toUpperCase()}</Text>
                      </View>
                    </Pressable>
                  )
                })}
              </View>
            </View>

            {!preview ? (
              <Pressable onPress={runPreview} disabled={!canPreview} style={[styles.saveBtn, !canPreview && styles.saveBtnDisabled]}>
                <Text style={styles.saveBtnLabel}>Preview Distribution</Text>
              </Pressable>
            ) : (
              <View style={styles.section}>
                <Text style={styles.sectionLabel}>Preview ({preview.length} assignments)</Text>
                {preview.length === 0 ? (
                  <Text style={styles.sectionHint}>
                    Nothing to assign — every selected match/team slot already has an assignment, or every selected scout is already busy in those matches.
                  </Text>
                ) : (
                  <View style={styles.matchList}>
                    {preview.map((p, i) => (
                      <View key={`${p.matchKey}-${p.team}-${i}`} style={styles.previewRow}>
                        <Text style={styles.previewMatch}>{p.matchLabel}</Text>
                        <Text style={styles.previewTeam}>Team {p.team}</Text>
                        <Text style={styles.previewScout}>{p.scoutName}</Text>
                      </View>
                    ))}
                  </View>
                )}
                {saveError && <Text style={styles.errorText}>{saveError}</Text>}
                <View style={styles.modalActions}>
                  <Pressable onPress={() => setPreview(null)} style={[styles.modalBtn, styles.modalBtnGhost]}>
                    <Text style={styles.modalBtnGhostLabel}>Back</Text>
                  </Pressable>
                  <Pressable
                    onPress={confirmSave}
                    disabled={preview.length === 0 || saving}
                    style={[styles.modalBtn, styles.saveBtn, (preview.length === 0 || saving) && styles.saveBtnDisabled]}
                  >
                    <Text style={styles.saveBtnLabel}>{saving ? 'Saving...' : 'Confirm & Save'}</Text>
                  </Pressable>
                </View>
              </View>
            )}
          </>
        )}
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
    centered: { flex: 1, justifyContent: 'center' as const, alignItems: 'center' as const, padding: theme.space.s24, gap: theme.space.s16 },
    body: { fontFamily: SANS, fontSize: 15, color: cv('var(--muted)', MUTED) as any, textAlign: 'center' as const },
    goBackBtn: { paddingVertical: 8, paddingHorizontal: 14, borderWidth: 1, borderRadius: theme.radius.control, borderColor: BUTTON_EDGE, backgroundColor: BUTTON_FILL },
    goBackLabel: { ...BUTTON_TEXT, textTransform: 'uppercase' as const, color: cv('var(--muted)', MUTED) as any },
    // Flush with the page title like every other screen, at the readable form width (polish v2, A1).
    scroll: { paddingTop: 16, paddingBottom: theme.space.s48, gap: theme.space.s20, width: '100%' as const, maxWidth: READABLE_WIDTH },
    section: { gap: theme.space.s8 },
    sectionHeaderRow: { flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const },
    sectionLabel: { fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, letterSpacing: 0.5, textTransform: 'uppercase' as const, color: cv('var(--muted)', MUTED) as any },
    sectionHint: { fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any, lineHeight: 18 },
    linkBtn: { paddingVertical: theme.space.s4 },
    linkBtnLabel: { textTransform: 'uppercase' as const, fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--live)', LIVE) as any },
    matchList: { gap: theme.space.s8, maxHeight: 320, overflow: 'scroll' as any },
    matchRow: {
      paddingVertical: theme.space.s8, paddingHorizontal: theme.space.s12,
      borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any, borderRadius: theme.radius.control,
      backgroundColor: cv('var(--panel-raised)', '#262E37') as any,
      flexDirection: 'row' as const, alignItems: 'center' as const, justifyContent: 'space-between' as const,
    },
    matchRowActive: { borderColor: cv('var(--border-str)', BORDER_STR) as any },
    matchRowLabel: { fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, color: cv('var(--muted)', MUTED) as any },
    matchRowLabelActive: { color: cv('var(--fg)', FG) as any },
    matchRowSub: { textTransform: 'uppercase' as const, fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any },
    checkRow: {
      flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.space.s8,
      paddingVertical: theme.space.s8, paddingHorizontal: theme.space.s12,
      borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any, borderRadius: theme.radius.control,
      backgroundColor: cv('var(--panel-raised)', '#262E37') as any,
    },
    checkRowActive: { borderColor: cv('var(--border-str)', BORDER_STR) as any },
    checkRowLabel: { fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, color: cv('var(--muted)', MUTED) as any },
    checkRowLabelActive: { color: cv('var(--fg)', FG) as any },
    checkbox: {
      width: 16, height: 16, borderWidth: 1, borderColor: cv('var(--border-str)', BORDER_STR) as any,
      borderRadius: theme.radius.tag, alignItems: 'center' as const, justifyContent: 'center' as const,
    },
    checkboxChecked: { backgroundColor: cv('var(--panel-raised)', '#262E37') as any },
    checkboxMark: { fontSize: 11, color: cv('var(--fg)', FG) as any, fontWeight: '700' as const },
    roleBadge: { borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any, borderRadius: theme.radius.tag, paddingHorizontal: 6, paddingVertical: 3 },
    roleBadgeLabel: { fontFamily: MONO_LABEL, fontSize: 10, fontWeight: '500' as const, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any },
    previewRow: {
      flexDirection: 'row' as const, alignItems: 'center' as const, gap: theme.space.s12,
      paddingVertical: theme.space.s8, paddingHorizontal: theme.space.s12,
      borderBottomWidth: 1, borderColor: cv('var(--border)', BORDER) as any,
    },
    previewMatch: { fontFamily: SANS, fontSize: 13, fontWeight: '600' as const, color: cv('var(--fg)', FG) as any, width: 90 },
    previewTeam: { fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any, width: 70 },
    previewScout: { fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any, flex: 1 },
    errorText: { fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any },
    modalActions: { flexDirection: 'row' as const, gap: theme.space.s12 },
    modalBtn: { flex: 1, alignItems: 'center' as const, paddingVertical: 12 },
    modalBtnGhost: { borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any },
    modalBtnGhostLabel: { textTransform: 'uppercase' as const, fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, color: cv('var(--muted)', MUTED) as any },
    saveBtn: {
      alignItems: 'center' as const, paddingVertical: 12,
      borderWidth: 1, borderRadius: theme.radius.control, borderColor: cv('var(--border-str)', BORDER_STR) as any,
    },
    saveBtnDisabled: { opacity: 0.5 },
    saveBtnLabel: { textTransform: 'uppercase' as const, fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, letterSpacing: 0.5, color: cv('var(--fg)', FG) as any },
  }
}
