import { BUTTON_EDGE, BUTTON_FILL, buttonStyles } from '../../lib/buttonStyles'
import { EventChip } from '../../components/ui/EventChip'
import { fetchEventMatches } from '../../lib/eventReplay'
import { offlineKey, rememberQuery } from '../../lib/offline/store'
import { deviceUserId } from '../../lib/offline/session'
import { refreshSigningKey } from '../../lib/offline/signing'
import { OfflineReadyLine } from '../../components/ui/OfflineReadyLine'
import { WaitingToUpload } from '../../components/offline/WaitingToUpload'
import { HomeScreenHint } from '../../components/ui/HomeScreenHint'
import { ScanCodesPanel } from '../../components/offline/ScanCodesPanel'
import { ScanCodesDialog } from '../../components/offline/ScanCodesDialog'
import { useAuth } from '../../lib/AuthContext'
import { useSignOutFlow } from '../../components/ui/SignOutFlow'
import { ModalBtn } from '../../components/ui/ModalBtn'
import { OFFLINE_SCOUTING_VISIBLE } from '../../lib/flags'
import { ModalSheet, ModalTitle, ModalBody, ModalFooter, ModalError } from '../../components/ui/ModalSheet'
import { PageTitle } from '../../components/ui/PageTitle'
import { BarePanel as Panel } from '../../components/ui/Panel'
import { CAPS_CONTROL, MONO_DATA, MONO_LABEL, SANS, TAG_TEXT } from '../../lib/fonts'
import React, { useCallback, useEffect, useState } from 'react'
import { FlatList, Modal, Platform, Pressable, StyleProp, Text, TextInput, View, ViewStyle } from 'react-native'
import { useSsrSafeWindowDimensions } from '../../lib/useHydrated'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { useTeam } from '../../lib/useTeam'
import { useTeamModules } from '../../lib/teamModules'
import { accessOf } from '../../lib/access'
import { useEventNames } from '../../lib/useEventNames'
import { useMyAssignmentsAllEvents, dismissAssignment, PRESEASON_KEY, type Assignment } from '../../lib/useScoutingData'
import { useSeasonConfig } from '../../lib/useSeasonConfig'
import { useActiveEvent, type TBAEvent as ActiveTBAEvent } from '../../lib/useActiveEvent'
import { theme } from '../../lib/theme'
import { matchLabel } from '../../lib/matchLabel'
import { ScoutingEventPicker, SectionLabel, Spinner } from '../../components/ui'
import { SegmentedControl } from '../../components/ui/SegmentedControl'
import { PAGE_TITLE, titleInset } from '../../lib/pageHeader'
import { useTeamFormVersions } from '../../lib/useTeamFormVersions'
import { activeVersion, viewOfVersioned } from '../../lib/formEntry'
import { formSeason } from '../../lib/matchForm'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'
const BG          = '#1A1D23'
const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const MUTED_50    = MUTED + '80'
const BORDER      = '#2C3540'
const BORDER_STR  = '#3B4652'
const LIVE        = '#58A6FF'
const LIVE_10     = LIVE + '1A'
const PANEL       = '#21282F'
const PANEL_INSET = '#161A20'
const SURFACE_ALT = '#262E37'
const TEXT_LOW    = '#636C78'
const DANGER      = '#CC3333'



// ── Structured picker (item 14a "structured" mode) — self-initiated, real
// TBA match data, no assignment required. Match label + sort logic mirrors
// match-day.tsx's own matchLabel exactly, same reasoning as new.tsx's copy.
type Alliance = { team_keys: string[] }
type TBAMatch = {
  key: string
  comp_level: 'qm' | 'ef' | 'qf' | 'sf' | 'f'
  match_number: number
  set_number: number
  alliances: { red: Alliance; blue: Alliance }
}
const LEVEL_LABELS: Record<string, string> = { qm: 'Qual', ef: 'EF', qf: 'QF', sf: 'SF', f: 'Final' }
function structuredMatchLabel(m: TBAMatch): string {
  if (m.comp_level === 'qm') return `Qual ${m.match_number}`
  if (m.comp_level === 'f') return `Final ${m.match_number}`
  return `${LEVEL_LABELS[m.comp_level] ?? m.comp_level} ${m.set_number}-${m.match_number}`
}
function sortStructuredMatches(a: TBAMatch, b: TBAMatch): number {
  const order: Record<string, number> = { qm: 0, ef: 1, qf: 2, sf: 3, f: 4 }
  const levelDiff = (order[a.comp_level] ?? 9) - (order[b.comp_level] ?? 9)
  if (levelDiff !== 0) return levelDiff
  if (a.set_number !== b.set_number) return a.set_number - b.set_number
  return a.match_number - b.match_number
}
function structuredTeamNum(key: string): number { return parseInt(key.replace('frc', ''), 10) }

export default function ScoutIndex() {
  const { width } = useSsrSafeWindowDimensions()
  const { eventKey: rawEventKey } = useLocalSearchParams<{ eventKey: string }>()
  const isPreseason = !rawEventKey
  const eventKey = rawEventKey || PRESEASON_KEY
  const { currentTeamNumber, currentMembership, offline } = useTeam()
  const assignmentsOn = useTeamModules().isOn('scouting.assignments')  // feature controls (202)
  // Offline scouting (lib/offline): a live session uploads; the offline sign-in only saves.
  const { session, offlineUserId } = useAuth()
  const signOutFlow = useSignOutFlow()
  const canScanCodes = accessOf(currentMembership).manageProjectsScouting
  const [scanOpen, setScanOpen] = useState(false)
  const [userId, setUserId] = useState<string | null>(null)
  const [freeTargetTeam, setFreeTargetTeam] = useState('')
  const [teamFocused, setTeamFocused] = useState(false)
  const [teamExists, setTeamExists] = useState(false)
  const { config: seasonConfig } = useSeasonConfig()
  // The team's own published form (migration 182) replaces the sample in the preview.
  const { versions: formVersions, loaded: formVersionsLoaded } = useTeamFormVersions(currentTeamNumber)
  const activeForm = activeVersion(formVersions, formSeason())
  const preview = activeForm
    ? { title: `${activeForm.season} Form, Version ${activeForm.version}`, sections: viewOfVersioned(activeForm.fields, {}).sections }
    : seasonConfig ? { title: seasonConfig.config.game, sections: seasonConfig.config.sections } : null
  // Assignments: 5 shown by default, expandable to all.
  const [previewOpen, setPreviewOpen] = useState(false)
  const [assignmentsExpanded, setAssignmentsExpanded] = useState(false)
  // Structured / Unstructured tab selector — mutually exclusive panels below.
  const [scoutTab, setScoutTab] = useState<'structured' | 'unstructured'>('structured')

  // The stored session (no server round trip), so this also works offline.
  useEffect(() => {
    // This phone's signing key, kept for offline QR hand-off (online only).
    deviceUserId().then((id) => { setUserId(id); void refreshSigningKey(id) })
  }, [])

  // Directory lookup is informational only (shows a muted hint below) — it
  // never blocks submission. Any 1-9999 team number is scoutable, since teams
  // not yet synced into our `teams` table (off-season, out-of-district, etc.)
  // still show up on the field.
  const teamValid = /^\d+$/.test(freeTargetTeam) && parseInt(freeTargetTeam, 10) >= 1 && parseInt(freeTargetTeam, 10) <= 9999
  useEffect(() => {
    if (!teamValid) { setTeamExists(false); return }
    const num = parseInt(freeTargetTeam, 10)
    const t = setTimeout(async () => {
      const { data } = await supabase.from('teams').select('team_number').eq('team_number', num).maybeSingle()
      setTeamExists(!!data)
    }, 350)
    return () => clearTimeout(t)
  }, [freeTargetTeam, teamValid])

  // Unstructured Free Scout: team number only, no match context at all.
  const canOpenForm = teamValid

  // Structured picker (self-initiated, real TBA match — mode='structured').
  // Event is its own searchable picker now (ScoutingEventPicker), independent
  // of the page's URL eventKey param — defaults to the team's live/next event.
  const [structuredEvent, setStructuredEvent] = useState<ActiveTBAEvent | null>(null)
  const { event: defaultActiveEvent } = useActiveEvent(currentTeamNumber)
  useEffect(() => {
    if (!structuredEvent && defaultActiveEvent) setStructuredEvent(defaultActiveEvent)
  }, [defaultActiveEvent, structuredEvent])

  const [structuredMatches, setStructuredMatches] = useState<TBAMatch[]>([])
  const [structuredMatchesLoading, setStructuredMatchesLoading] = useState(false)
  const [structuredMatch, setStructuredMatch] = useState<TBAMatch | null>(null)
  const [structuredTeam, setStructuredTeam] = useState<number | null>(null)
  const [structuredManual, setStructuredManual] = useState(false)
  const [structuredManualInput, setStructuredManualInput] = useState('')

  const loadStructuredMatches = useCallback(async () => {
    if (!currentTeamNumber || !structuredEvent) { setStructuredMatches([]); return }
    setStructuredMatchesLoading(true)
    try {
      // The event's public schedule, kept on the device for offline scouting.
      const { data } = await rememberQuery(userId ? offlineKey(userId, currentTeamNumber, `event_matches:${structuredEvent.key}`) : null,
        () => fetchEventMatches(currentTeamNumber!, structuredEvent.key))
      setStructuredMatches(((data?.matches ?? []) as TBAMatch[]).sort(sortStructuredMatches))
    } catch { /* non-fatal */ }
    setStructuredMatchesLoading(false)
  }, [currentTeamNumber, structuredEvent, userId])

  useFocusEffect(useCallback(() => { loadStructuredMatches() }, [loadStructuredMatches]))

  const structuredAllianceTeams = structuredMatch
    ? [
        ...structuredMatch.alliances.red.team_keys.map((k) => structuredTeamNum(k)),
        ...structuredMatch.alliances.blue.team_keys.map((k) => structuredTeamNum(k)),
      ]
    : []
  const structuredResolvedTeam = structuredManual ? parseInt(structuredManualInput.trim(), 10) : structuredTeam
  const canOpenStructured = !!structuredMatch && !!structuredResolvedTeam && !isNaN(structuredResolvedTeam)

  function openStructuredForm() {
    if (!structuredMatch || !structuredResolvedTeam || !structuredEvent) return
    openForm(structuredMatch.key, structuredResolvedTeam, structuredEvent.key, 'structured')
    setStructuredMatch(null)
    setStructuredTeam(null)
    setStructuredManual(false)
    setStructuredManualInput('')
  }

  const { assignments, loading, error, reload } = useMyAssignmentsAllEvents(
    currentTeamNumber, userId,
  )
  const [dismissTarget, setDismissTarget] = useState<Assignment | null>(null)
  const [dismissing, setDismissing] = useState(false)

  // Map event_key -> full TBA event name, same pattern as assignments/index.tsx's
  // EventDropdown: event_keys are year-prefixed ("2026vabla"), so group by year
  // and issue one tba-team-events call per distinct year present. tba-team-events
  // only covers events THIS team is registered for — since the structured
  // scout picker (item 3) lets a scout log a match at ANY TBA event, an
  // assignment or entry can reference an event outside that list. For any
  // event_key still missing after that pass, fall back to tba-season-events
  // (the same team-independent, full-season lookup ScoutingEventPicker uses)
  // grouped by year, so a real TBA event always resolves to its name.
  // One shared lookup covering both this page's own event and every event
  // referenced by an assignment. Replaced a local copy of this logic; the
  // tba-season-events fallback it had now lives in the hook.
  const eventNames = useEventNames(
    currentTeamNumber,
    [eventKey, ...assignments.map((a) => a.event_key)],
  )

  useFocusEffect(useCallback(() => { reload() }, [reload]))

  async function confirmDismiss() {
    if (!dismissTarget) return
    setDismissing(true)
    await dismissAssignment(dismissTarget.id)
    setDismissing(false)
    setDismissTarget(null)
    reload()
  }

  const isAdminOrLead =
    accessOf(currentMembership).manageProjectsScouting

  // Unstructured: team number only — no match, no verified event context.
  // match_key is a synthetic, time-unique marker (scouting_entries.match_key
  // is NOT NULL and part of a uniqueness constraint) rather than a real TBA
  // match; event_key stays whatever sentinel the page already uses for "no
  // real event" (PRESEASON_KEY off-season, or the page's URL event otherwise).
  function submitFreeScout() {
    if (!canOpenForm) return
    const tt = parseInt(freeTargetTeam.trim(), 10)
    openForm(`free_${Date.now()}`, tt, eventKey, 'free')
  }

  function openForm(matchKey: string, targetTeam: number | string, forEventKey: string, mode: 'assigned' | 'structured' | 'free') {
    router.push({
      pathname: '/(app)/scout/[matchKey]',
      params: { matchKey, targetTeam: String(targetTeam), eventKey: forEventKey, mode },
    })
  }

  const styles = makeStyles()
  const visibleAssignments = assignmentsExpanded ? assignments : assignments.slice(0, 5)

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
      <View style={styles.container}>
        {signOutFlow.dialog}
        <View style={styles.header}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: width < 768 ? 6 : theme.space.s12, flex: 1, minWidth: 0, paddingLeft: titleInset(width) }}>
            <View style={[styles.headerText, { paddingLeft: 0 }]}>
              <PageTitle title="Scouting" crumbs={[{ label: 'COMPETITION', onPress: () => router.push('/(app)/competition' as any) }]} />
            </View>
          </View>
        </View>

        {loading ? (
          <View style={styles.centered}>
            <Spinner size="large" />
          </View>
        ) : (
          <FlatList
            {...({ dataSet: { wsPage: '1' } } as object)}
            data={[] as Assignment[]}
            keyExtractor={(a) => a.id}
            renderItem={() => null}
            // Passed as elements, not inline arrow functions — FlatList treats a
            // function prop as a brand-new component type on every render, which
            // remounts the whole subtree (and any TextInput inside loses focus
            // after each keystroke). Elements reconcile normally instead.
            ListHeaderComponent={
              <>
                <EventChip teamNumber={currentTeamNumber} name={isPreseason ? 'Pre-season' : (eventNames[eventKey] || eventKey)}
                  onChange={(ev) => { setStructuredEvent(ev); router.setParams({ eventKey: ev.key } as any) }} />
                <HomeScreenHint wrap={(c) => <View style={{ marginBottom: theme.space.s12 }}>{c}</View>} />
                <OfflineReadyLine userId={userId} team={currentTeamNumber} offline={offline || !!offlineUserId} loaded={formVersionsLoaded && !loading} />
                {OFFLINE_SCOUTING_VISIBLE && !session && !!offlineUserId && (
                  <View style={{ marginBottom: theme.space.s12, gap: 8, alignItems: 'flex-start' }}>
                  <Text testID="offline-signin" style={{ fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--fg)', FG) as any }}>
                    Offline: signed in for scouting only.
                  </Text>
                  <View testID="offline-sign-out"><ModalBtn label="SIGN OUT" variant="secondary" onPress={signOutFlow.signOut} /></View>
                  </View>
                )}
                {error && <Text style={styles.errorText}>{error}</Text>}
                {/* Sections, evenly spaced (owner, 2026-12-10): assignments first,
                    then the upload list, QR collection (leads) and unassigned scouting. */}
                <View style={{ gap: theme.space.s24, marginTop: theme.space.s4 }}>
                {assignmentsOn && <View testID="my-assignments">
                  <SectionLabel style={{ marginBottom: theme.space.s8 }}>My Assignments</SectionLabel>
                  <View style={styles.sectionPanel}>
                    {assignments.length === 0 ? (
                      <Text style={styles.emptyLine}>
                        {isAdminOrLead
                          ? isPreseason
                            ? 'None yet. Set them up in Assignments, or scout practice matches below.'
                            : 'None yet. Set them up in Assignments on the Competition page.'
                          : isPreseason
                            ? 'None yet. You can scout practice matches below.'
                            : 'Your mentors haven’t assigned you any matches yet.'}
                      </Text>
                    ) : visibleAssignments.map((item, i) => (
                      <View key={item.id} testID="assignment-row" style={[styles.assignmentRow, i === 0 && { borderTopWidth: 0, paddingTop: 0 }, i === visibleAssignments.length - 1 && assignments.length <= 5 && { paddingBottom: 0 }]}>
                        <Pressable
                          style={({ pressed }) => [{ flex: 1, minWidth: 0 }, pressed && styles.pressed]}
                          onPress={() => openForm(item.match_key, item.target_team, item.event_key, 'assigned')}
                        >
                          <View style={styles.assignmentLeft}>
                            {/* Two lines so the buttons always fit at 360: the team, then the
                                match (and the event, when it is not the page's). */}
                            <Text style={styles.matchKey} numberOfLines={1}>Team {item.target_team}</Text>
                            <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any }} numberOfLines={1}>
                              Match {matchLabel(item.match_key)}
                              {item.event_key !== eventKey ? ` · ${item.event_key === PRESEASON_KEY ? 'Pre-season' : (eventNames[item.event_key] || item.event_key)}` : ''}
                            </Text>
                          </View>
                        </Pressable>
                        <View style={styles.assignmentActions}>
                          {/* CAN'T SCOUT is the quiet text action; SCOUT the primary one (owner, 2026-12-10). */}
                          <CantScoutBtn
                            onPress={() => setDismissTarget(item)}
                            label={`Can't scout team ${item.target_team}, match ${matchLabel(item.match_key)}`}
                          />
                          <Pressable
                            testID="assignment-scout"
                            accessibilityRole="button"
                            style={({ pressed }) => [styles.scoutPrimary, pressed && styles.pressed]}
                            onPress={() => openForm(item.match_key, item.target_team, item.event_key, 'assigned')}
                          >
                            <Text style={styles.scoutPrimaryLabel}>SCOUT</Text>
                          </Pressable>
                        </View>
                      </View>
                    ))}
                    {assignments.length > 5 && (
                      <Pressable onPress={() => setAssignmentsExpanded((e) => !e)} style={styles.showMoreRow}>
                        <Text style={styles.showMoreLabel}>
                          {assignmentsExpanded ? 'SHOW LESS' : `SHOW ${assignments.length - 5} MORE`}
                        </Text>
                      </Pressable>
                    )}
                  </View>
                </View>}

                {OFFLINE_SCOUTING_VISIBLE && <WaitingToUpload userId={userId} team={currentTeamNumber} canUpload={!!session} />}
                {OFFLINE_SCOUTING_VISIBLE && canScanCodes && !!userId && !!currentTeamNumber && (
                  <ScanCodesPanel userId={userId} onScan={() => setScanOpen(true)} />
                )}

                {/* Unassigned scouting: the mode switch, the event or team and the
                    form preview, all in one panel (owner, 2026-12-10). */}
                <View testID="unassigned-scouting">
                <SectionLabel style={{ marginBottom: theme.space.s8 }}>Unassigned Scouting</SectionLabel>
                <View style={[styles.sectionPanel, { gap: theme.space.s12 }]}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                    <SegmentedControl
                      size="sm"
                      accessibilityLabel="Scouting mode"
                      segments={[
                        { key: 'structured', label: 'STRUCTURED', testID: 'scout-tab-structured' },
                        { key: 'unstructured', label: 'UNSTRUCTURED', testID: 'scout-tab-unstructured' },
                      ]}
                      active={scoutTab}
                      onChange={(k) => setScoutTab(k as 'structured' | 'unstructured')}
                    />
                    <Text style={styles.modeHint} numberOfLines={1}>
                      {scoutTab === 'structured' ? 'A real match at any event.' : 'Any team, no match.'}
                    </Text>
                  </View>
                    {scoutTab === 'structured' ? (
                      <View>

                        <ScoutingEventPicker
                          teamNumber={currentTeamNumber}
                          value={structuredEvent}
                          onChange={(e) => {
                            setStructuredEvent(e)
                            setStructuredMatch(null)
                            setStructuredTeam(null)
                            setStructuredManual(false)
                          }}
                          label="EVENT"
                        />

                        {!structuredEvent ? null : structuredMatchesLoading ? (
                          <Text style={styles.openFormHelper}>Loading matches…</Text>
                        ) : structuredMatches.length === 0 ? (
                          <Text style={styles.openFormHelper}>No schedule published yet for this event.</Text>
                        ) : (
                          <View style={{ gap: 8, marginTop: 8 }}>
                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                              {structuredMatches.map((m) => (
                                <Pressable
                                  key={m.key}
                                  onPress={() => { setStructuredMatch(m); setStructuredTeam(null); setStructuredManual(false) }}
                                  style={[styles.matchChip, structuredMatch?.key === m.key && styles.matchChipActive]}
                                >
                                  <Text style={[styles.matchChipLabel, structuredMatch?.key === m.key && styles.matchChipLabelActive]}>
                                    {structuredMatchLabel(m)}
                                  </Text>
                                </Pressable>
                              ))}
                            </View>

                            {structuredMatch && (
                              <View style={{ gap: 8 }}>
                                <Text style={styles.fieldLabel}>Team</Text>
                                {!structuredManual ? (
                                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                                    {structuredAllianceTeams.map((t) => (
                                      <Pressable
                                        key={t}
                                        onPress={() => setStructuredTeam(t)}
                                        style={[styles.matchChip, structuredTeam === t && styles.matchChipActive]}
                                      >
                                        <Text style={[styles.matchChipLabel, structuredTeam === t && styles.matchChipLabelActive]}>{t}</Text>
                                      </Pressable>
                                    ))}
                                    <Pressable onPress={() => { setStructuredManual(true); setStructuredTeam(null) }} style={styles.matchChip}>
                                      <Text style={styles.matchChipLabel}>Other</Text>
                                    </Pressable>
                                  </View>
                                ) : (
                                  <TextInput
                                    style={[styles.input, IS_WEB && ({ outline: 'none' } as any)]}
                                    placeholder="Team number"
                                    placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
                                    value={structuredManualInput}
                                    onChangeText={setStructuredManualInput}
                                    keyboardType="number-pad"
                                  />
                                )}

                                <Pressable
                                  onPress={openStructuredForm}
                                  disabled={!canOpenStructured}
                                  style={[styles.openFormChip, !canOpenStructured && styles.openFormChipDisabled]}
                                >
                                  <Text style={[styles.openFormChipLabel, !canOpenStructured && styles.openFormChipLabelDisabled]}>
                                    OPEN SCOUTING FORM
                                  </Text>
                                </Pressable>
                              </View>
                            )}
                          </View>
                        )}
                      </View>
                    ) : (
                      <View>

                        <Text style={styles.fieldLabel}>Team Number</Text>
                        <TextInput
                          testID="free-team"
                          style={[styles.input, IS_WEB && ({ outline: 'none' } as any), teamFocused && styles.inputFocused]}
                          placeholder="e.g. 4456"
                          placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
                          value={freeTargetTeam}
                          onChangeText={(t) => setFreeTargetTeam(t.replace(/[^0-9]/g, '').slice(0, 5))}
                          onFocus={() => setTeamFocused(true)}
                          onBlur={() => setTeamFocused(false)}
                          keyboardType="number-pad"
                        />

                        <Pressable
                          testID="open-free-form"
                          onPress={submitFreeScout}
                          disabled={!canOpenForm}
                          style={[styles.openFormChip, !canOpenForm && styles.openFormChipDisabled]}
                        >
                          <Text style={[styles.openFormChipLabel, !canOpenForm && styles.openFormChipLabelDisabled]}>
                            OPEN SCOUTING FORM
                          </Text>
                        </Pressable>
                        {!canOpenForm ? (
                          <Text style={styles.openFormHelper}>Enter a team number to begin</Text>
                        ) : !teamExists ? (
                          <Text style={styles.openFormHelper}>Team not in directory — proceeding anyway</Text>
                        ) : null}
                      </View>
                    )}
                  {preview && (
                    <View style={styles.previewBlock}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                        <Text testID="match-form-note" style={[styles.modeHint, { flex: 1 }]}>
                          {activeForm ? `Your team’s form, version ${activeForm.version}.` : 'Sample form for practice; your team’s own form replaces it.'}
                        </Text>
                        <Pressable
                          testID="preview-form"
                          accessibilityRole="button"
                          accessibilityState={{ expanded: previewOpen }}
                          onPress={() => setPreviewOpen((o) => !o)}
                          style={({ pressed }) => [styles.scoutChip, pressed && styles.pressed]}
                        >
                          <Text style={styles.scoutLabel}>{previewOpen ? 'HIDE FORM' : 'PREVIEW FORM'}</Text>
                        </Pressable>
                      </View>
                      {previewOpen && (
                        <View testID="form-preview" style={{ gap: 16, marginTop: theme.space.s12 }}>
                          {(['auto', 'teleop', 'endgame', 'meta'] as const).map((sec) => {
                            const fields = preview.sections[sec] ?? []
                            if (fields.length === 0) return null
                            return (
                              <View key={sec}>
                                <Text style={styles.previewSectionLabel}>{sec}</Text>
                                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                                  {fields.map((f) => (
                                    <View key={f.id} style={styles.previewPill}>
                                      <Text style={styles.previewPillText}>{f.label}</Text>
                                    </View>
                                  ))}
                                </View>
                              </View>
                            )
                          })}
                        </View>
                      )}
                    </View>
                  )}
                </View>
                </View>
                </View>
              </>
            }
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
          />
        )}
      </View>

      {/* Dismiss confirmation — centered modal, never a bottom sheet */}
      <ModalSheet visible={!!dismissTarget} onClose={() => setDismissTarget(null)}>
            <Text style={styles.modalTitle}>Can&rsquo;t scout this match?</Text>
            <ModalBody style={{ marginBottom: theme.space.s20 }}>
              It leaves your list, and your mentors see that you couldn&rsquo;t scout it.
            </ModalBody>
            <View style={styles.modalActions}>
              <Pressable onPress={() => setDismissTarget(null)} style={[styles.modalBtn, styles.modalBtnGhost]}>
                <Text style={styles.modalBtnGhostLabel}>CANCEL</Text>
              </Pressable>
              <DismissConfirmBtn onPress={confirmDismiss} disabled={dismissing} label={dismissing ? 'REMOVING…' : 'CAN’T SCOUT'} />
            </View>
</ModalSheet>
      {OFFLINE_SCOUTING_VISIBLE && canScanCodes && !!userId && !!currentTeamNumber && (
        <ScanCodesDialog visible={scanOpen} onClose={() => setScanOpen(false)} userId={userId} team={currentTeamNumber} />
      )}
    </View>
  )
}

// CAN'T SCOUT: a quiet text action beside the primary SCOUT (owner,
// 2026-12-10): muted text, no fill; the text brightens on hover or focus.
function CantScoutBtn({ onPress, label }: { onPress: () => void; label: string }) {
  const [hovered, setHovered] = useState(false)
  const styles = makeStyles()
  return (
    <Pressable
      testID="assignment-cant-scout"
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.cantScout, pressed && styles.pressed]}
    >
      <Text style={{ ...CAPS_CONTROL, color: cv(hovered ? 'var(--fg)' : 'var(--muted)', hovered ? FG : MUTED) as any }}>CAN&rsquo;T SCOUT</Text>
    </Pressable>
  )
}

// DISMISS turns danger-red only on hover/press, never resting — matches the
// app-wide destructive-menu-item convention (see CLAUDE.md's danger token rule).
function DismissConfirmBtn({ onPress, disabled, label }: { onPress: () => void; disabled: boolean; label: string }) {
  const [hovered, setHovered] = useState(false)
  const lit = hovered && !disabled
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => ({
        flex: 1, alignItems: 'center' as const, paddingVertical: 11,
        borderWidth: 1, borderRadius: theme.radius.control,
        borderColor: lit ? DANGER : BUTTON_EDGE,
        // 'var(--x)' + an alpha suffix is not a colour on web; use the 10% token.
        backgroundColor: lit ? cv('var(--danger-10)', theme.colors.danger + '18') as any : BUTTON_FILL,
        opacity: disabled || pressed ? 0.6 : 1,
      })}
    >
      <Text style={{
        fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600' as const, letterSpacing: 0.5,
        color: lit ? DANGER : cv('var(--muted)', MUTED) as any,
      }}>
        {label}
      </Text>
    </Pressable>
  )
}

function makeStyles() {
  return {
    container: { flex: 1 },
    header: {
      minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10,
      flexDirection: 'row' as const,
      alignItems: 'center' as const,
      gap: theme.space.s12,
      borderBottomWidth: 1,
      borderBottomColor: cv('var(--border)', BORDER) as any,
    },
    headerText: { flex: 1 },
    pageTitle: { ...PAGE_TITLE },
    centered: { flex: 1, justifyContent: 'center' as const, alignItems: 'center' as const },
    // Page edge alignment (A1): the nav wrapper already pads the page.
    listContent: { paddingTop: 16, paddingBottom: theme.space.s48 },
    sectionLabel: {
      fontFamily: MONO_LABEL as any,
      fontSize: 11, fontWeight: '600' as const, letterSpacing: 0.5, textTransform: 'uppercase' as const,
      color: cv('var(--muted)', MUTED) as any,
      marginBottom: theme.space.s8, marginTop: theme.space.s8,
    },
    errorText: { fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any, marginBottom: theme.space.s12 },
    previewSectionLabel: {
      fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600' as const, letterSpacing: 0.5,
      color: cv('var(--muted)', MUTED) as any, textTransform: 'uppercase' as const,
      paddingBottom: 6, marginBottom: 8,
      borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
    },
    previewPill: {
      paddingVertical: 4, paddingHorizontal: theme.space.s8,
      borderRadius: theme.radius.tag, borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any,
      backgroundColor: cv('var(--panel-inset)', PANEL_INSET) as any,
    },
    previewPillText: { ...TAG_TEXT, color: cv('var(--muted)', MUTED) as any },
    previewDescription: { fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any, lineHeight: 19, marginTop: theme.space.s12 },
    // Assignments
    // One panel style for every section on the page (matches Waiting to Upload).
    sectionPanel: {
      padding: 12, borderWidth: 1, borderRadius: theme.radius.panel,
      borderColor: cv('var(--border)', BORDER) as any, backgroundColor: cv('var(--panel)', PANEL) as any,
    },
    emptyLine: { fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', MUTED) as any },
    modeHint: { fontFamily: SANS, fontSize: 13, lineHeight: 18, color: cv('var(--muted)', MUTED) as any, flexShrink: 1 },
    previewBlock: { borderTopWidth: 1, borderTopColor: cv('var(--border)', BORDER) as any, paddingTop: theme.space.s12 },
    assignmentRow: {
      flexDirection: 'row' as const,
      alignItems: 'center' as const,
      gap: theme.space.s8,
      paddingVertical: 10,
      borderTopWidth: 1,
      borderColor: cv('var(--border)', BORDER) as any,
    },
    // SCOUT: the Primary button role (buttonStyles.primary), the one main action per row.
    scoutPrimary: { ...buttonStyles.primary.container, minHeight: 32, paddingVertical: 0, paddingHorizontal: 14, justifyContent: 'center' as const, alignItems: 'center' as const },
    scoutPrimaryLabel: { ...buttonStyles.primary.text },
    cantScout: { minHeight: 32, paddingHorizontal: 6, justifyContent: 'center' as const, borderWidth: 1, borderColor: 'transparent' as any, borderRadius: theme.radius.control },
    assignmentLeft: { flex: 1, minWidth: 0, gap: 2 },
    assignmentActions: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, flexShrink: 0 },
    matchKey: { fontFamily: SANS, fontSize: 15, fontWeight: '600' as const, color: cv('var(--fg)', FG) as any },
    scoutChip: { minHeight: 32, paddingHorizontal: 12, justifyContent: 'center' as const, borderWidth: 1, borderColor: BUTTON_EDGE, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control },
    // An action, not a live signal: the neutral button, never blue.
    scoutLabel: { textTransform: 'uppercase' as const, fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--fg)', FG) as any, fontWeight: '500' as const },
    pressed: { opacity: 0.65 },
    // Assignments show-more/less toggle
    showMoreRow: { paddingTop: theme.space.s12, marginTop: 10, alignItems: 'center' as const, borderTopWidth: 1, borderTopColor: cv('var(--border)', BORDER) as any },
    showMoreLabel: { fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600' as const, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any },
    // Free scout
    fieldLabel: {
      fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600' as const, letterSpacing: 0.5,
      color: cv('var(--muted)', MUTED) as any, textTransform: 'uppercase' as const, marginBottom: 6,
    },
    input: {
      fontFamily: SANS,
      backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
      borderWidth: 1,
      borderColor: cv('var(--border-str)', theme.colors.borderHighlight) as any,
      borderRadius: theme.radius.control,
      color: cv('var(--fg)', FG) as any,
      padding: theme.space.s12,
      marginBottom: theme.space.s12,
      ...theme.type.body,
    },
    inputFocused: { borderColor: cv('var(--fg)', FG) as any },
    openFormChip: {
      marginTop: theme.space.s4, paddingVertical: 12, alignItems: 'center' as const,
      borderWidth: 1, borderRadius: theme.radius.control,
      borderColor: cv('var(--border-str)', BORDER_STR) as any,
      backgroundColor: 'transparent' as any,
    },
    matchChip: {
      paddingVertical: 6, paddingHorizontal: 10, borderRadius: theme.radius.control, borderWidth: 1,
      borderColor: cv('var(--border)', BORDER) as any,
      backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
    },
    matchChipActive: { borderColor: cv('var(--border-str)', BORDER_STR) as any },
    matchChipLabel: { textTransform: 'uppercase' as const, fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, color: cv('var(--muted)', MUTED) as any },
    matchChipLabelActive: { color: cv('var(--fg)', FG) as any },
    openFormChipDisabled: {
      borderColor: cv('var(--border)', BORDER) as any,
      backgroundColor: 'transparent' as any,
      opacity: 0.5,
    },
    openFormChipLabel: { fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, letterSpacing: 0.5, color: cv('var(--fg)', FG) as any },
    openFormChipLabelDisabled: { color: cv('var(--muted)', MUTED) as any },
    openFormHelper: {
      fontFamily: SANS, fontSize: 12, color: cv('var(--muted)', MUTED) as any,
      textAlign: 'center' as const, marginTop: theme.space.s8,
    },

    dismissChipLabel: { ...CAPS_CONTROL, color: cv('var(--fg)', FG) as any },

    modalOverlay: {
      flex: 1, backgroundColor: 'rgba(0,0,0,0.6)',
      justifyContent: 'center' as const, alignItems: 'center' as const, padding: theme.space.s24,
    },
    modalSheet: {
      backgroundColor: cv('var(--panel)', PANEL) as any,
      borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any, borderRadius: theme.radius.panel,
      padding: theme.space.s24, width: 360, maxWidth: '100%' as any,
    },
    modalTitle: { fontFamily: SANS, fontSize: 18, fontWeight: '600' as const, color: cv('var(--fg)', FG) as any, marginBottom: theme.space.s8 },
    modalActions: { flexDirection: 'row' as const, gap: theme.space.s12 },
    modalBtn: { flex: 1, alignItems: 'center' as const, paddingVertical: 11 },
    modalBtnGhost: { borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any },
    modalBtnGhostLabel: { fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600' as const, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any },
  }
}
