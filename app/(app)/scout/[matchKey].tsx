import { BUTTON_EDGE, BUTTON_FILL } from '../../../lib/buttonStyles'
import { BarePanel as Panel } from '../../../components/ui/Panel'
import { MONO_LABEL, SANS, CAPS_LABEL } from '../../../lib/fonts'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Platform, Pressable, StyleProp, Text, View, ViewStyle } from 'react-native'
import { useHydrated, useSsrSafeWindowDimensions } from '../../../lib/useHydrated'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { useTeam } from '../../../lib/useTeam'
import { accessOf } from '../../../lib/access'
import { guardContent, collectStrings } from '../../../lib/contentGuard'
import { useSeasonConfig, defaultFormValues, isSectionComplete } from '../../../lib/useSeasonConfig'
import { deviceUserId } from '../../../lib/offline/session'
import { mayKeepFor } from '../../../lib/offline/owner'
import { enqueue, newClientId, queuedFor, removeQueued, uploadQueue, wasUploaded, type QueuedEntry } from '../../../lib/offline/queue'
import { refreshSigningKey, signEntry } from '../../../lib/offline/signing'
import { submitScoutingEntry, type ScoutMode } from '../../../lib/useScoutingData'
import { theme } from '../../../lib/theme'
import { matchLabel, matchTitle } from '../../../lib/matchLabel'
import { PageContainer, ScoutingField, Spinner } from '../../../components/ui'
import { StrategicPage } from '../../../components/ui/StrategicPage'
import { PAGE_TITLE, PAGE_SUBTITLE, titleInset } from '../../../lib/pageHeader'
import { PageTabChip, PageTabRow } from '../../../components/ui/TeamTabNav'
import { AiNotesNotice } from '../../../components/ui/AiNotesNotice'
import { PageTitle } from '../../../components/ui/PageTitle'
import { FormNote, MATCH_FORM_NOTE } from '../../../components/ui/FormNote'
import { FieldInput, type FieldValue } from '../../../components/matchform/FieldInput'
import { useTeamFormVersions } from '../../../lib/useTeamFormVersions'
import { activeVersion, seasonForEvent } from '../../../lib/formEntry'
import { formSeason, type FormField } from '../../../lib/matchForm'
import { cv } from '../../../lib/cv'

const IS_WEB = Platform.OS === 'web'

const BG          = '#1A1D23'
const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const BORDER      = '#2C3540'
const BORDER_STR  = '#3B4652'
const LIVE        = '#58A6FF'
const LIVE_40     = LIVE + '66'
const LIVE_10     = LIVE + '1A'
const SURFACE_ALT = '#262E37'
const DANGER      = '#CC3333'
const DANGER_40   = DANGER + '66'
const DANGER_10   = DANGER + '1A'



// 'strategy' is NOT a season_configs section — the other four come from that
// JSON and write scouting_entries.data, while this one is a fixed page backed
// by team_strategic_notes. It is appended here only so it takes part in the
// same tab row and PREV/NEXT flow; nothing reads sections['strategy'].
type Section = 'auto' | 'teleop' | 'endgame' | 'meta' | 'strategy'
const SECTIONS: Section[] = ['auto', 'teleop', 'endgame', 'meta', 'strategy']
const SECTION_LABELS: Record<Section, string> = {
  auto: 'Autonomous', teleop: 'Tele-Op', endgame: 'Endgame', meta: 'Notes',
  strategy: 'Strategy',
}

export default function ScoutForm() {
  const { width } = useSsrSafeWindowDimensions()
  const { matchKey, targetTeam, eventKey, mode } = useLocalSearchParams<{
    matchKey: string; targetTeam: string; eventKey: string; mode?: string
  }>()
  // Every caller should pass mode explicitly (assignment tap -> 'assigned',
  // the structured event/match/team picker -> 'structured', manual Free
  // Scout entry -> 'free'); default to 'free' as the safe fallback for any
  // link that omits it, matching the column's own DB default.
  const scoutMode: ScoutMode = mode === 'assigned' || mode === 'structured' ? mode : 'free'
  const { currentTeamNumber, currentMembership } = useTeam()
  // Mirrors scout_form_config's is_team_lead write policy — leads AND
  // mentor_admins may edit which questions the strategic page shows.
  const canEditConfig =
    accessOf(currentMembership).manageProjectsScouting
  const { config, loading: seasonLoading } = useSeasonConfig()
  // Match form versions (phase 2, migration 182): when the team has published
  // a form for this match's season, scouts fill in its newest version and the
  // entry is saved with that version; otherwise the season config, as before.
  const { versions, loaded: versionsLoaded } = useTeamFormVersions(currentTeamNumber)
  const formSeasonForMatch = seasonForEvent(eventKey, formSeason())
  const active = activeVersion(versions, formSeasonForMatch)
  const configLoading = seasonLoading || !versionsLoaded
  const [vValues, setVValues] = useState<Record<string, FieldValue>>({})
  const [vInitFor, setVInitFor] = useState<string | null>(null)
  const [activeSection, setActiveSection] = useState<Section>('auto')
  const [formValues, setFormValues] = useState<Record<string, number | boolean | string>>({})
  const [initialized, setInitialized] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  // 'uploaded': on the server; 'waiting': saved on this phone, uploads when there is signal.
  const [submitted, setSubmitted] = useState<false | 'uploaded' | 'waiting'>(false)
  // One client_id per form opening (migration 185), so a retried upload is stored once.
  const [clientId, setClientId] = useState(newClientId)
  // A SUBMIT that said "Not saved" may still have reached this phone or the server: every
  // later SUBMIT of the same form replaces it with the answers on screen (owner, 2026-12-01).
  const triedSave = useRef(false)
  const lastSavedAt = useRef(0)
  // Keep this phone's signing key current while online (lib/offline/signing.ts).
  useEffect(() => { deviceUserId().then((id) => refreshSigningKey(id)) }, [])
  // Any answer entered: leaving through the back chevron/breadcrumb asks first.
  const [touched, setTouched] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)

  useFocusEffect(useCallback(() => {
    // The form starts empty again, so it is a new entry with its own client_id.
    setClientId(newClientId())
    triedSave.current = false
    setSubmitted(false)
    setSubmitError(null)
    setActiveSection('auto')
    setInitialized(false)
    setVInitFor(null)
  }, [matchKey, targetTeam]))

  if (active && vInitFor !== active.id) {
    const init: Record<string, FieldValue> = {}
    for (const sec of active.fields.sections) for (const f of sec.fields) {
      if (f.type === 'counter') init[f.id] = f.min ?? 0
      else if (f.type === 'toggle') init[f.id] = false
    }
    setVValues(init)
    setTouched(false)
    setVInitFor(active.id)
  }

  if (config && !initialized) {
    setFormValues(defaultFormValues(config.config.sections))
    setTouched(false)
    setInitialized(true)
  }

  const targetNum = parseInt(targetTeam ?? '0', 10)
  // URL values in text appear from the first render after hydration: the
  // static HTML is exported with placeholders (React #418 otherwise).
  const hydrated = useHydrated()
  const shownMatch = hydrated ? matchTitle(matchKey ?? '') : ''
  const shownTeam = hydrated ? String(targetNum) : ''

  function handleChange(id: string, value: number | boolean | string) {
    setFormValues((prev) => ({ ...prev, [id]: value }))
    setTouched(true)
  }

  async function handleSubmit() {
    if (active) return submitVersioned()
    if (!currentTeamNumber || !config || !matchKey || !targetNum || !eventKey) return
    // formValues mixes numbers, booleans and free-text fields; only strings are checked.
    if (!(await guardContent(...collectStrings(formValues)))) return
    await saveEntry(config.season, formValues, null)
  }

  // Offline scouting phase 2 (lib/offline/queue.ts): saved on this phone first,
  // then uploaded; with no signal it waits and uploads later by itself.
  async function saveEntry(season: number, data: Record<string, unknown>, formVersionId: string | null) {
    if (!currentTeamNumber || !matchKey || !targetNum || !eventKey) return
    setSubmitting(true)
    setSubmitError(null)
    const uid = await deviceUserId()
    if (!uid) { setSubmitting(false); setSubmitError('Not signed in.'); return }
    const base = {
      client_id: clientId, team_number: currentTeamNumber, season, event_key: eventKey, match_key: matchKey,
      target_team: targetNum, scout_id: uid, form_version_id: formVersionId, scout_mode: scoutMode,
    }
    // Signed by this phone's own key, so a lead can carry it by QR (lib/offline/signing.ts).
    const d = JSON.stringify(data)
    // Each SUBMIT is a later version than the last, even within one millisecond.
    const savedAt = Math.max(Date.now(), lastSavedAt.current + 1)
    lastSavedAt.current = savedAt
    const entry: QueuedEntry = {
      ...base, user_id: uid, kind: 'own', data, d, sig: await signEntry(uid, base, d),
      saved_at: savedAt, status: 'waiting', ...(triedSave.current ? { replace: true } : {}),
    }
    triedSave.current = true
    if (!(await enqueue(entry))) {
      setSubmitting(false)
      setSubmitError(mayKeepFor(uid) ? 'Not saved: this device’s storage isn’t answering. Keep this page open and press SUBMIT again.' : 'Not signed in.')
      return
    }
    const r = await uploadQueue()
    // A run already under way may have sent the earlier version: once more for this one.
    if (!r.offline && !wasUploaded(clientId, savedAt)
      && (await queuedFor(uid)).some((e) => e.client_id === clientId && e.saved_at === savedAt && e.status === 'waiting')) await uploadQueue()
    const still = (await queuedFor(uid)).find((e) => e.client_id === clientId)
    setSubmitting(false)
    // Only when the server took THESE answers: a queue that can't be read looks empty too.
    if (wasUploaded(clientId, savedAt)) { setSubmitted('uploaded'); return }
    if (!still) { setSubmitted('waiting'); return }
    if (still.status === 'conflict') {
      // Online and already scouted: nothing new to keep (as before the queue).
      await removeQueued(uid, [clientId])
      setSubmitError('You already submitted an entry for this match and team.')
      return
    }
    if (still.status === 'refused') { setSubmitError(still.note ?? 'The server did not accept this entry.'); return }
    setSubmitted('waiting')
  }

  async function submitVersioned() {
    if (!currentTeamNumber || !active || !matchKey || !targetNum || !eventKey) return
    const data: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(vValues)) if (v !== undefined && v !== '') data[k] = v
    if (!(await guardContent(...collectStrings(data)))) return
    await saveEntry(active.season, data, active.id)
  }

  function goBack() {
    router.canGoBack() ? router.back() : router.replace('/(app)/scout' as any)
  }

  const styles = makeStyles()

  const header = (
    <View style={styles.header}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: width < 768 ? 6 : theme.space.s12, flex: 1, minWidth: 0, paddingLeft: titleInset(width) }}>
        {/* Back (polish v2): desktop breadcrumb "COMPETITION / SCOUTING /
            <match>", phone ‹ chevron back to Scouting; asks before
            discarding answers that have not been submitted. */}
        <PageTitle
          title={shownMatch}
          crumbs={[
            { label: 'COMPETITION', onPress: () => router.push('/(app)/competition' as any) },
            { label: 'SCOUTING', onPress: goBack },
          ]}
          confirmLeave={touched && !submitted}
        />
      </View>
    </View>
  )

  if (configLoading) {
    return (
      <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
        {header}
        <View style={{ paddingVertical: theme.space.s24, gap: theme.space.s12 }}>
          {[0, 1, 2].map((i) => <View key={i} style={styles.skeletonBlock} />)}
        </View>
      </View>
    )
  }

  if (!config && !active) {
    return (
      <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
        {header}
        <View style={styles.centered}>
          <Panel>
            <View style={{ padding: 20, alignItems: 'center' }}>
              <Text style={styles.emptyTitle}>No season config found</Text>
              <Text style={styles.emptyHint}>
                Ask a mentor to publish this season's scouting form before matches start.
              </Text>
            </View>
          </Panel>
        </View>
      </View>
    )
  }

  if (submitted) {
    return (
      <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
        {header}
        <View style={styles.centered}>
          <Text style={styles.successIcon}>✓</Text>
          <Text style={styles.successTitle}>{submitted === 'waiting' ? 'Saved on This Phone' : 'Entry Saved'}</Text>
          <Text style={styles.successBody}>{shownMatch} · Team {shownTeam}</Text>
          {submitted === 'waiting' && (
            <Text style={[styles.successBody, { maxWidth: 360, textAlign: 'center' }]}>
              No connection right now. It uploads by itself when this phone has signal; the Scouting page shows what is waiting.
            </Text>
          )}
          <Pressable onPress={goBack} style={styles.chip}>
            <Text style={styles.chipLabel}>SCOUT ANOTHER</Text>
          </Pressable>
        </View>
      </View>
    )
  }

  const isStrategy = activeSection === 'strategy'
  // The strategy page draws none of its fields from the form, so an empty
  // lookup here is expected rather than a missing-section bug.
  const currentFields = isStrategy || active ? [] : (config!.config.sections[activeSection] ?? [])
  // A version's "after the match" section takes the season config's "meta" tab.
  const versionFields: FormField[] = active && !isStrategy
    ? (active.fields.sections.find((x) => x.id === (activeSection === 'meta' ? 'after' : activeSection))?.fields ?? [])
    : []
  const answered = (f: FormField) => {
    const v = vValues[f.id]
    return !f.required || (v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0))
  }
  const sectionIndex = SECTIONS.indexOf(activeSection)
  const isLast = sectionIndex === SECTIONS.length - 1
  // Strategy is entirely optional — every question on it may be left blank —
  // so it never blocks NEXT or SUBMIT. A version's fields block only when marked required.
  const canProceed = isStrategy || (active ? versionFields.every(answered) : isSectionComplete(currentFields, formValues))
  const seasonForStrategy = active ? active.season : config!.season

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
      {header}

      {/* Section tabs: the shared page-tab row (bordered caps chips, fits one
          line on a phone; polish v2). They were full-width underline tabs, a
          second tab style the app no longer uses. */}
      <PageTabRow>
        {SECTIONS.map((sec, i) => {
          const done = i < sectionIndex
          const label = (active && sec === 'meta' ? 'After the Match' : SECTION_LABELS[sec]).toUpperCase()
          return (
            <PageTabChip
              key={sec}
              label={(done ? '✓ ' : '') + label}
              shortLabel={(done ? '✓ ' : '') + (sec === 'auto' ? 'AUTO' : active && sec === 'meta' ? 'AFTER' : label)}
              active={sec === activeSection}
              onPress={() => setActiveSection(sec)}
            />
          )
        })}
      </PageTabRow>

      {/* Forms rule (owner, 2026-11-12): readable width, left-aligned. */}
      <PageContainer readable>
        <Text style={{ ...CAPS_LABEL, textTransform: 'uppercase', color: cv('var(--muted)', theme.colors.textMid) as any }}>{`Team ${shownTeam}${active ? ` · Form v${active.version}` : config ? ` · ${config.config.game}` : ''}`}</Text>
        {/* The match fields come from the platform's season config; teams
            cannot edit them (owner, 2026-11-19). */}
        {!isStrategy && !active && <FormNote title="Sample fields" testID="match-form-note">{MATCH_FORM_NOTE}</FormNote>}
        <View style={styles.form}>
          {isStrategy ? (
            <StrategicPage
              teamNumber={currentTeamNumber!}
              targetTeam={targetNum}
              season={seasonForStrategy}
              canEditConfig={canEditConfig}
            />
          ) : active ? (
            versionFields.length === 0 ? (
              <Text style={styles.emptyHint}>No fields in this section.</Text>
            ) : (
              <View style={{ gap: 22 }}>
                {versionFields.some((f) => f.type === 'text') && <AiNotesNotice />}
                {versionFields.map((f) => (
                  <FieldInput key={f.id} field={f} value={vValues[f.id]}
                    onChange={(v) => { setVValues((old) => ({ ...old, [f.id]: v })); setTouched(true) }} />
                ))}
              </View>
            )
          ) : currentFields.length === 0 ? (
            <Text style={styles.emptyHint}>No fields in this section.</Text>
          ) : (
            <>{currentFields.some((f) => f.type === 'text') && <AiNotesNotice style={{ marginBottom: theme.space.s20 }} />}
            {currentFields.map((field) => (
              <ScoutingField
                key={field.id}
                field={field}
                value={formValues[field.id] ?? (field.type === 'boolean' ? false : field.type === 'counter' || field.type === 'rating' ? 0 : '')}
                onChange={handleChange}
              />
            ))}</>
          )}

          {submitError && (
            <Panel style={{ marginTop: theme.space.s16, borderColor: cv('var(--danger)', theme.colors.danger) as any } as any}>
              <View style={{ padding: 16 }}>
                <Text style={styles.errorText}>{submitError}</Text>
              </View>
            </Panel>
          )}

          {/* SUBMIT SCOUT writes scouting_entries only. The strategic notes are a
              separate record with their own SAVE NOTES chip, so a scout who
              filled this page and then hit SUBMIT without saving would
              otherwise lose it silently. */}
          {isStrategy && (
            <Text style={[styles.emptyHint, { textAlign: 'left', marginTop: theme.space.s16 }]}>
              Strategic notes save separately — use SAVE NOTES above. SUBMIT SCOUT files the match entry.
            </Text>
          )}

          <View style={styles.navRow}>
            <Pressable
              onPress={() => sectionIndex > 0 ? setActiveSection(SECTIONS[sectionIndex - 1]) : goBack()}
              style={styles.navChip}
            >
              <Text style={styles.navChipLabel}>‹ BACK</Text>
            </Pressable>
            <View style={{ flex: 1 }} />
            {isLast ? (
              <Pressable
                testID="submit-scout"
                onPress={handleSubmit}
                disabled={submitting || !canProceed}
                style={[styles.submitChip, (submitting || !canProceed) && styles.submitChipDisabled]}
              >
                {submitting ? <Spinner size="small" /> : <Text style={styles.submitChipLabel}>SUBMIT SCOUT</Text>}
              </Pressable>
            ) : (
              <Pressable
                testID="form-next"
                onPress={() => setActiveSection(SECTIONS[sectionIndex + 1])}
                disabled={!canProceed}
                style={[styles.navChip, !canProceed && styles.navChipDisabled]}
              >
                <Text style={styles.navChipLabel}>NEXT ›</Text>
              </Pressable>
            )}
          </View>
          {/* Why NEXT / SUBMIT is greyed out (it used to give no reason). */}
          {!canProceed && !submitting && (
            <Text testID="form-incomplete" style={[styles.emptyHint, { textAlign: 'right', marginTop: theme.space.s8 }]}>
              {active ? 'Answer the required questions on this step to go on.' : 'Answer every question on this step to go on.'}
            </Text>
          )}
        </View>
      </PageContainer>
    </View>
  )
}

function makeStyles() {
  return {
    header: {
      minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10,
      flexShrink: 0,
      flexDirection: 'row' as const,
      alignItems: 'center' as const,
      gap: theme.space.s12,
      borderBottomWidth: 1,
      borderBottomColor: cv('var(--border)', BORDER) as any,
    },
    pageTitle: { ...PAGE_TITLE },
    pageSubtitle: { ...PAGE_SUBTITLE },

    centered: { flex: 1, justifyContent: 'center' as const, alignItems: 'center' as const, padding: theme.space.s24 },
    skeletonBlock: {
      height: 64, borderRadius: theme.radius.control, borderWidth: 1,
      backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
      borderColor: cv('var(--border)', BORDER) as any,
    },

    emptyTitle: { fontFamily: SANS, fontSize: 15, fontWeight: '600' as const, color: cv('var(--fg)', FG) as any, marginBottom: 6 },
    emptyHint: { fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any, textAlign: 'center' as const, lineHeight: 18 },
    errorText: { fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any, lineHeight: 18 },

    successIcon: { fontFamily: MONO_LABEL, fontSize: 48, color: cv('var(--live)', LIVE) as any, marginBottom: theme.space.s16 },
    successTitle: { fontFamily: SANS, fontSize: 21, fontWeight: '600' as const, color: cv('var(--fg)', FG) as any, marginBottom: 6 },
    successBody: { fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any, marginBottom: theme.space.s24 },
    chip: {
      paddingVertical: 10, paddingHorizontal: 20, borderWidth: 1, borderRadius: theme.radius.control,
      borderColor: cv('var(--live-40)', LIVE_40) as any, backgroundColor: cv('var(--live-10)', LIVE_10) as any,
    },
    chipLabel: { fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, letterSpacing: 0.5, color: cv('var(--live)', LIVE) as any },

    tabRow: {
      flexDirection: 'row' as const,
      borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
      paddingHorizontal: theme.space.s24,
    },
    tabChip: {
      flex: 1, alignItems: 'center' as const, paddingVertical: theme.space.s12,
      borderBottomWidth: 2, borderBottomColor: 'transparent',
    },
    // Active tab is a filter/selection state, not live/status — neutral.
    tabChipActive: { borderBottomColor: cv('var(--border-str)', BORDER_STR) as any },
    tabChipLabel: { fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600' as const, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any },
    tabChipLabelActive: { color: cv('var(--fg)', FG) as any },

    // PageContainer already supplies paddingTop/paddingBottom — this only adds
    // the horizontal breathing room PageContainer deliberately never exposes.
    // Flush with the tab row and the title (polish v2): no inset of its own.
    form: { paddingHorizontal: 0 },

    navRow: { flexDirection: 'row' as const, alignItems: 'center' as const, marginTop: theme.space.s16, gap: theme.space.s12 },
    navChip: {
      minHeight: 44, justifyContent: 'center' as const,
      paddingVertical: 10, paddingHorizontal: 16, borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control,
      borderColor: BUTTON_EDGE,
    },
    navChipLabel: { fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any },
    navChipDisabled: { opacity: 0.4 },
    submitChip: {
      paddingVertical: 12, paddingHorizontal: 24, borderWidth: 1, borderRadius: theme.radius.control,
      borderColor: cv('var(--border-str)', BORDER_STR) as any, backgroundColor: 'transparent',
      alignItems: 'center' as const, minWidth: 140,
    },
    submitChipDisabled: { opacity: 0.6 },
    submitChipLabel: { fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500' as const, letterSpacing: 0.5, color: cv('var(--fg)', FG) as any },
  }
}
