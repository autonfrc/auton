import { BUTTON_EDGE, BUTTON_FILL, BUTTON_FILL_ACTIVE } from '../../lib/buttonStyles'
import { FieldLabel } from '../../components/ui/FieldLabel'
import { PageTitle } from '../../components/ui/PageTitle'
import { ChipStandard as Chip } from '../../components/ui/Chip'
import { MONO_DATA, MONO_LABEL, SANS, SANS_MED, CAPS_LABEL } from '../../lib/fonts'
// Pit Scouting — a 16-page form, one page at a time.
//
// Lives directly in app/(app)/ alongside match-day.tsx, picklist.tsx, scout.tsx
// and scouting-data.tsx rather than in a (competition) group: no such group
// exists, the URL is /pit-scout either way, and a group for two files would
// give them a deeper import path than every sibling in the same section.
//
// THREE ENTRY POINTS. With no ?targetTeam it opens a team picker first; with
// one (pit-data's Edit button) it goes straight to the form; with
// ?mode=our_robot it edits YOUR OWN robot instead of a scouted team. Params
// follow scout/[matchKey].tsx's useLocalSearchParams pattern.
//
// our_robot mode is the same 16-page form pointed at a different table rather
// than a second screen: the page definitions, edit mode and every field
// renderer are identical, and duplicating them would guarantee drift. It
// differs in exactly four ways — no target team, page 16 omitted, the
// our_robot table instead of pit_scouting, and context='our_robot' for photos
// so your own robot's pictures stay distinguishable in the Files screen.
//
// WHAT SAVES WHERE, because three different tables are involved:
//   pages 1 and 3-15 -> pit_scouting.data  (jsonb, upserted by SAVE)
//   page 2           -> pit_scouting.photos (text[], written as you upload)
//   page 16          -> team_strategic_notes, owned entirely by StrategicPage,
//                       which has its own SAVE NOTES chip. SAVE here does NOT
//                       touch it, exactly as on the match-scouting form.
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Platform,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native'
import { useSsrSafeWindowDimensions } from '../../lib/useHydrated'
import { router, useLocalSearchParams } from 'expo-router'
import { supabase } from '../../lib/supabase'
import type { TeamFile } from '../../lib/teamFiles'
import { useTeam } from '../../lib/useTeam'
import { accessOf } from '../../lib/access'
import { guardContent, collectStrings, checkTexts, isBlockedCategory } from '../../lib/contentGuard'
import { theme } from '../../lib/theme'
import { EventChip } from '../../components/ui/EventChip'
import { FileUpload, PageContainer, Panel, Spinner, StrategicPage } from '../../components/ui'
import {
  MAX_CUSTOM_PER_PAGE, MAX_PHOTOS, PHOTOS_PAGE, PIT_PAGE_COUNT, STRATEGIC_PAGE,
  configDraft, newCustomKey, pageDef, visibleFields,
  type PitCustomQuestion, type PitField, type PitPageConfig,
} from '../../lib/pitForm'
import { PAGE_TITLE, titleInset } from '../../lib/pageHeader'
import { FormNote, PIT_FORM_NOTE } from '../../components/ui/FormNote'
import { useEventNames } from '../../lib/useEventNames'
import { cv } from '../../lib/cv'
import { usePageLoading, usePageState } from '../../lib/pageState'

const IS_WEB = Platform.OS === 'web'

const BG          = '#1A1D23'
const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const MUTED_50    = MUTED + '80'
const TEXT_LOW    = '#636C78'
const BORDER      = '#2C3540'
const BORDER_STR  = '#3B4652'
const SURFACE_ALT = '#262E37'

type Answers = Record<string, string | boolean | number>

const INPUT = {
  backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
  borderWidth: 1,
  borderRadius: theme.radius.control,
  paddingHorizontal: 12,
  fontSize: 16,
  color: cv('var(--fg)', theme.colors.textHi) as any,
  fontFamily: SANS,
  ...(IS_WEB ? { outline: 'none' as any } : null),
}



function TextBox({ value, onChange, placeholder, multiline }: {
  value: string; onChange: (v: string) => void; placeholder?: string; multiline?: boolean
}) {
  const [focused, setFocused] = useState(false)
  return (
    <TextInput
      style={[
        INPUT,
        multiline
          ? { minHeight: 84, paddingTop: 12, paddingBottom: 12, textAlignVertical: 'top' as const }
          : { height: 48 },
        { borderColor: focused ? cv('var(--fg)', theme.colors.textHi) as any : cv('var(--border-str)', theme.colors.borderHighlight) as any },
        multiline && IS_WEB && ({ resize: 'vertical' } as any),
      ]}
      value={value}
      onChangeText={onChange}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      placeholder={placeholder ?? ''}
      placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
      multiline={multiline}
      numberOfLines={multiline ? 3 : undefined}
      maxLength={multiline ? 2000 : 200}
    />
  )
}

// 1-10 stepper, matching StrategicPage exactly. react-native has no built-in
// Slider any more, and ten discrete taps beat dragging for precision on a
// phone in a pit.
function Slider1to10({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, flex: 1 }}>
        {Array.from({ length: 10 }).map((_, i) => {
          const n = i + 1
          const on = value >= n
          return (
            <Pressable
              key={n}
              onPress={() => onChange(value === n ? 0 : n)}
              style={({ pressed }) => ({
                width: 26, height: 30, alignItems: 'center', justifyContent: 'center',
                borderWidth: 1, borderRadius: theme.radius.control,
                borderColor: (on ? cv('var(--border-str)', BORDER_STR) : BUTTON_EDGE) as any,
                backgroundColor: ((on) ? BUTTON_FILL_ACTIVE : BUTTON_FILL) as any,
                opacity: pressed ? 0.7 : 1,
              })}
            >
              <Text style={{
                fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '600',
                color: (on ? cv('var(--fg)', FG) : cv('var(--muted-50)', MUTED_50)) as any,
              }}>
                {n}
              </Text>
            </Pressable>
          )
        })}
      </View>
      <Text style={{
        fontFamily: MONO_DATA, fontSize: 16, fontWeight: '700', minWidth: 28, textAlign: 'right',
        color: (value > 0 ? cv('var(--fg)', FG) : cv('var(--muted)', theme.colors.textMid)) as any,
      }}>
        {value > 0 ? value : '—'}
      </Text>
    </View>
  )
}

function Checkbox({ checked, onToggle }: { checked: boolean; onToggle: () => void }) {
  return (
    <Pressable
      onPress={onToggle}
      hitSlop={8}
      style={({ pressed }) => ({
        width: 18, height: 18, borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.tag, flexShrink: 0,
        alignItems: 'center', justifyContent: 'center',
        borderColor: (checked ? cv('var(--fg)', FG) : cv('var(--border-str)', BORDER_STR)) as any,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      {checked && (
        <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, lineHeight: 13, color: cv('var(--fg)', FG) as any }}>✓</Text>
      )}
    </Pressable>
  )
}

// ── One rendered field ────────────────────────────────────────────────────────
function FieldRenderer({ field, answers, onChange, teamNumberDisplay, teamNameDisplay }: {
  field: PitField
  answers: Answers
  onChange: (key: string, v: string | boolean | number) => void
  teamNumberDisplay: string
  teamNameDisplay: string
}) {
  const raw = answers[field.key]

  if (field.type === 'readonly') {
    const text = field.key === 'team_number_display' ? teamNumberDisplay : teamNameDisplay
    return (
      <View>
        <FieldLabel>{field.label}</FieldLabel>
        <View style={{
          height: 48, justifyContent: 'center', paddingHorizontal: 12,
          borderWidth: 1, borderRadius: theme.radius.control,
          borderColor: cv('var(--border)', BORDER) as any,
          backgroundColor: cv('var(--panel-inset)', '#161A20') as any,
        }}>
          <Text style={{ fontFamily: SANS, fontSize: 16, color: cv('var(--fg)', FG) as any }} numberOfLines={1}>
            {text || '—'}
          </Text>
        </View>
      </View>
    )
  }

  return (
    <View>
      <FieldLabel>{field.label}</FieldLabel>

      {(field.type === 'text' || field.type === 'multiline') && (
        <TextBox
          value={typeof raw === 'string' ? raw : ''}
          onChange={v => onChange(field.key, v)}
          placeholder={field.placeholder}
          multiline={field.type === 'multiline'}
        />
      )}

      {field.type === 'yesno' && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 6 }}>
          {/* Re-tapping clears — unanswered is meaningful and there is no
              other route back to it. */}
          <Chip label="YES" active={raw === true}  onPress={() => onChange(field.key, raw === true ? '' : true)} />
          <Chip label="NO"  active={raw === false} onPress={() => onChange(field.key, raw === false ? '' : false)} />
        </View>
      )}

      {field.type === 'slider' && (
        <Slider1to10 value={typeof raw === 'number' ? raw : 0} onChange={v => onChange(field.key, v)} />
      )}

      {field.type === 'chips' && (
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 6 }}>
            {(field.options ?? []).map(o => (
              <Chip
                key={o}
                label={o}
                active={raw === o}
                onPress={() => onChange(field.key, raw === o ? '' : o)}
              />
            ))}
          </View>
          {/* OTHER reveals a free-text box stored under its own key, so
              switching away from OTHER never silently discards the text. */}
          {!!field.otherKey && raw === field.otherOption && (
            <TextBox
              value={typeof answers[field.otherKey] === 'string' ? (answers[field.otherKey] as string) : ''}
              onChange={v => onChange(field.otherKey!, v)}
              placeholder="Describe the drivetrain"
            />
          )}
        </View>
      )}

      {field.type === 'multichips' && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 6 }}>
          {(field.options ?? []).map(o => {
            // Stored as a comma-joined string rather than an array: data is a
            // flat jsonb of scalars everywhere else, and a CSV export of a
            // nested array would need special-casing in pit-data.
            const list = typeof raw === 'string' && raw ? raw.split(',') : []
            const on = list.includes(o)
            return (
              <Chip
                key={o}
                label={o}
                active={on}
                onPress={() => onChange(
                  field.key,
                  (on ? list.filter(x => x !== o) : [...list, o]).join(','),
                )}
              />
            )
          })}
        </View>
      )}
    </View>
  )
}

// ── Team picker ───────────────────────────────────────────────────────────────
// There is no TBA "teams at event" function deployed — the available ones are
// tba-event-matches / tba-season-events / tba-sync-teams / tba-team-event-status
// / tba-team-events. assignments/new.tsx solves the same problem by unioning
// the alliance team keys out of the match schedule, and this does the same.
// Manual entry covers a team with no posted match yet.
function TeamPicker({ eventKey, onPick }: { eventKey: string; onPick: (n: number) => void }) {
  // The event's team list, remembered in memory per event (lib/pageState.ts).
  const [teams, setTeams] = usePageState<number[]>(`pitScout:teams:${eventKey}`, [])
  const [loading, setLoading] = usePageLoading(`pitScout:teams:${eventKey}`)
  const [query, setQuery] = useState('')
  const [focused, setFocused] = useState(false)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      if (!eventKey) { setLoading(false); return }
      const { data } = await supabase.functions.invoke('tba-event-matches', {
        body: { event_key: eventKey },
      })
      if (cancelled) return
      const set = new Set<number>()
      for (const m of ((data as any)?.matches ?? []) as any[]) {
        for (const side of ['red', 'blue'] as const) {
          for (const k of (m?.alliances?.[side]?.team_keys ?? []) as string[]) {
            const n = parseInt(String(k).replace('frc', ''), 10)
            if (!isNaN(n)) set.add(n)
          }
        }
      }
      setTeams([...set].sort((a, b) => a - b))
      setLoading(false)
    })()
    return () => { cancelled = true }
  }, [eventKey])

  const q = query.trim()
  const manual = parseInt(q, 10)
  const filtered = teams.filter(t => q === '' || String(t).includes(q))
  // Offered whenever a valid number was typed that the schedule does not list
  // — a team can be in the pits before its first match is posted.
  const showManual = !isNaN(manual) && manual > 0 && !teams.includes(manual)

  return (
    <PageContainer>
      <TextInput
        style={[INPUT, { height: 44, borderColor: focused ? cv('var(--fg)', theme.colors.textHi) as any : cv('var(--border-str)', theme.colors.borderHighlight) as any }]}
        value={query}
        onChangeText={setQuery}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        placeholder="Search or enter a team number"
        placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
        keyboardType="number-pad"
        inputMode="numeric"
      />

      {showManual && (
        <Chip label={`SCOUT TEAM ${manual}`} onPress={() => onPick(manual)} />
      )}

      <Panel noPadBody>
        {loading ? (
          <View style={{ padding: 20 }}><Spinner size="small" /></View>
        ) : filtered.length === 0 ? (
          <View style={{ padding: 20 }}>
            <Text style={{
              fontFamily: SANS, fontSize: 13, lineHeight: 19,
              color: cv('var(--muted)', MUTED) as any,
            }}>
              {q
                ? 'No team at this event matches. Type the full team number to scout it anyway.'
                : eventKey
                  ? 'This event has no team list yet. Type a team number to start a pit interview.'
                  : 'Type a team number to start a pit interview.'}
            </Text>
          </View>
        ) : (
          filtered.map((t, i) => (
            <Pressable
              key={t}
              onPress={() => onPick(t)}
              style={({ pressed }) => ({
                paddingHorizontal: 16, paddingVertical: 14,
                borderBottomWidth: i === filtered.length - 1 ? 0 : 1,
                borderBottomColor: cv('var(--border)', BORDER) as any,
                backgroundColor: (pressed ? cv('var(--panel-raised)', SURFACE_ALT) : 'transparent') as any,
              })}
            >
              <Text style={{
                fontFamily: MONO_DATA, fontSize: 16, fontWeight: '700',
                color: cv('var(--fg)', FG) as any,
              }}>
                {t}
              </Text>
            </Pressable>
          ))
        )}
      </Panel>
    </PageContainer>
  )
}

// ── Screen ────────────────────────────────────────────────────────────────────
export default function PitScout() {
  const { width } = useSsrSafeWindowDimensions()
  const params = useLocalSearchParams<{ targetTeam?: string; eventKey?: string; mode?: string }>()
  const isOurRobot = params.mode === 'our_robot'
  const { currentTeamNumber, currentMembership } = useTeam()
  const canWrite =
    accessOf(currentMembership).manageProjectsScouting

  const paramTeam = parseInt(params.targetTeam ?? '', 10)
  // our_robot has no target team at all. It cannot be seeded from
  // currentTeamNumber here — that is null on the first render and a useState
  // initializer runs once, so it would freeze at null forever. The guards
  // below branch on isOurRobot instead.
  const [target, setTarget] = useState<number | null>(isNaN(paramTeam) ? null : paramTeam)
  const eventKey = params.eventKey ?? ''
  // One meta line under every Competition title (owner, 2026-11-19).
  const pitEventNames = useEventNames(currentTeamNumber, [eventKey])
  const metaLine = eventKey ? (pitEventNames[eventKey] || eventKey).toUpperCase() : 'PRE-SEASON'

  // our_robot stops at 15: page 16 is a strategic assessment OF ANOTHER TEAM,
  // and StrategicPage is keyed by target team, so it has no meaning here.
  const lastPage = isOurRobot ? STRATEGIC_PAGE - 1 : PIT_PAGE_COUNT
  const [page, setPage] = useState(1)
  const [answers, setAnswers] = useState<Answers>({})
  const [photos, setPhotos] = useState<string[]>([])
  const [configs, setConfigs] = useState<Record<number, PitPageConfig>>({})
  const [teamName, setTeamName] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [savedAt, setSavedAt] = useState<string | null>(null)
  const [error, setError] = useState('')

  // Edit mode (per page)
  const [editing, setEditing] = useState(false)
  const [draftPresets, setDraftPresets] = useState<{ key: string; label: string; hidden: boolean }[]>([])
  const [draftCustom, setDraftCustom] = useState<PitCustomQuestion[]>([])
  const [newLabel, setNewLabel] = useState('')
  const [newType, setNewType] = useState<PitCustomQuestion['type']>('text')
  const [newFocused, setNewFocused] = useState(false)
  const [cfgSaving, setCfgSaving] = useState(false)

  const load = useCallback(async () => {
    if (!currentTeamNumber) return
    if (!isOurRobot && target === null) return
    setLoading(true)
    setError('')

    const entryQ = (() => {
      if (isOurRobot) {
        return supabase
          .from('our_robot')
          .select('data, photos')
          .eq('team_number', currentTeamNumber)
          .eq('season', new Date().getFullYear())
          .maybeSingle()
      }
      let q = supabase
        .from('pit_scouting')
        .select('data, photos')
        .eq('team_number', currentTeamNumber)
        .eq('target_team_number', target)
      // .is() vs .eq() matters: event_key is nullable and `= NULL` never matches.
      q = eventKey ? q.eq('event_key', eventKey) : q.is('event_key', null)
      return q.maybeSingle()
    })()

    const [entryRes, cfgRes, teamRes] = await Promise.all([
      entryQ,
      supabase
        .from('pit_form_config')
        .select('page_number, page_title, questions')
        .eq('team_number', currentTeamNumber),
      supabase.from('teams').select('name').eq('team_number', target ?? currentTeamNumber).maybeSingle(),
    ])

    setAnswers(((entryRes.data as any)?.data ?? {}) as Answers)
    setPhotos(((entryRes.data as any)?.photos ?? []) as string[])
    const map: Record<number, PitPageConfig> = {}
    for (const c of ((cfgRes.data ?? []) as PitPageConfig[])) map[c.page_number] = c
    setConfigs(map)
    setTeamName(((teamRes.data as any)?.name ?? '') as string)
    setLoading(false)
  }, [currentTeamNumber, target, eventKey, isOurRobot])

  useEffect(() => { load() }, [load])

  function setAnswer(key: string, v: string | boolean | number) {
    setAnswers(a => ({ ...a, [key]: v }))
  }

  // Upserts the WHOLE data object, not a page slice — answers is a single
  // in-memory object for all 15 data pages, so a page-scoped write would have
  // to read-modify-write and could clobber another page on a race.
  const persist = useCallback(async (silent: boolean) => {
    if (!currentTeamNumber) return
    if (!isOurRobot && target === null) return
    // Answers are jsonb, so every string inside is checked. Autosave (silent) must
    // never pop a modal on its own: it just skips the write. An explicit save shows
    // the notice.
    const texts = collectStrings(answers)
    if (silent ? isBlockedCategory(await checkTexts(texts, { flag: false })) : !(await guardContent(...texts))) return
    if (!silent) setSaving(true)
    const { data: { user } } = await supabase.auth.getUser()
    const { error: e } = isOurRobot
      ? await supabase.from('our_robot').upsert({
          team_number: currentTeamNumber,
          season: new Date().getFullYear(),
          data: answers,
          photos,
          updated_by: user?.id ?? null,
        }, { onConflict: 'team_number,season' })
      : await supabase.from('pit_scouting').upsert({
          team_number: currentTeamNumber,
          target_team_number: target,
          event_key: eventKey || null,
          data: answers,
          photos,
          created_by: user?.id ?? null,
          updated_by: user?.id ?? null,
        }, { onConflict: 'team_number,target_team_number,event_key' })
    if (!silent) setSaving(false)
    if (e) { setError(e.message); return }
    setError('')
    if (!silent) setSavedAt(new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }))
  }, [currentTeamNumber, target, eventKey, answers, photos, isOurRobot])

  // Auto-save on page change, per the spec. Fire-and-forget and silent: a
  // failed autosave must not block navigation, and the error surfaces on the
  // next explicit SAVE.
  function goTo(next: number) {
    if (canWrite) persist(true)
    setEditing(false)
    setPage(next)
  }

  const cfg = configs[page]
  const fields = useMemo(() => visibleFields(page, cfg), [page, cfg])

  function startEdit() {
    const d = configDraft(page, cfg)
    setDraftPresets(d.presets)
    setDraftCustom(d.custom)
    setNewLabel('')
    setNewType('text')
    setEditing(true)
  }

  function addCustom() {
    const label = newLabel.trim()
    if (!label || draftCustom.length >= MAX_CUSTOM_PER_PAGE) return
    setDraftCustom(c => [...c, { key: newCustomKey(), label, type: newType }])
    setNewLabel('')
    setNewType('text')
  }

  async function saveConfig() {
    if (!currentTeamNumber) return
    // Custom question labels are shown to every scout on the team.
    if (!(await guardContent(...draftCustom.map(c => c.label)))) return
    setCfgSaving(true)
    const { data: { user } } = await supabase.auth.getUser()
    const questions = [
      ...draftPresets.map(p => ({ key: p.key, label: p.label, type: 'preset', hidden: p.hidden, custom: false })),
      ...draftCustom.map(c => ({ key: c.key, label: c.label, type: c.type, hidden: false, custom: true })),
    ]
    const { error: e } = await supabase
      .from('pit_form_config')
      .upsert({
        team_number: currentTeamNumber,
        page_number: page,
        page_title: pageDef(page).title,
        questions,
        updated_by: user?.id ?? null,
      }, { onConflict: 'team_number,page_number' })
    setCfgSaving(false)
    if (e) { setError(e.message); return }
    setConfigs(m => ({
      ...m,
      [page]: { page_number: page, page_title: pageDef(page).title, questions },
    }))
    setEditing(false)
  }

  const def = pageDef(page)

  const header = (
    <View style={{
      minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10, flexShrink: 0,
      flexDirection: 'row', alignItems: 'center',
      borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
    }}>
      <View style={{
        flexDirection: 'row', alignItems: 'center', flex: 1, minWidth: 0,
        gap: width < 768 ? 6 : theme.space.s12,
        paddingLeft: titleInset(width),
      }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <PageTitle title={isOurRobot ? 'Our Robot' : 'Pit Scout'} crumbs={[{ label: 'COMPETITION', onPress: () => router.push('/(app)/competition' as any) }]} />
        </View>
      </View>
    </View>
  )

  // ── Team picker ── (never for our_robot, which has no target)
  if (!isOurRobot && target === null) {
    return (
      <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
        {header}
        <View style={{ paddingTop: 12 }}>
          <EventChip teamNumber={currentTeamNumber} name={eventKey ? (pitEventNames[eventKey] || eventKey) : 'Pre-season'}
            onChange={(ev) => router.setParams({ eventKey: ev.key } as any)} />
        </View>
        <TeamPicker eventKey={eventKey} onPick={setTarget} />
      </View>
    )
  }

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
      {header}

      {/* Forms rule (owner, 2026-11-12): readable width, left-aligned. */}
      <PageContainer readable>
        <Text style={{ ...CAPS_LABEL, textTransform: 'uppercase', color: cv('var(--muted)', theme.colors.textMid) as any }}>{!isOurRobot && target !== null ? `Team ${target}${teamName ? ` · ${teamName}` : ''} · ${metaLine}` : metaLine}</Text>
        {/* Until the team edits its pit form, its fields are the sample presets (owner, 2026-11-19). */}
        {!loading && Object.keys(configs).length === 0 && <FormNote title="Sample fields" testID="pit-form-note">{PIT_FORM_NOTE}</FormNote>}
        {/* Page header */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{
              fontFamily: SANS, fontSize: 17, fontWeight: '600',
              color: cv('var(--fg)', FG) as any,
            }} numberOfLines={1}>
              {def.title}
            </Text>
            <Text style={{
              fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5,
              color: cv('var(--muted)', MUTED) as any, marginTop: 2,
            }}>
              {`Page ${page} of ${lastPage}`}
            </Text>
          </View>
          {/* Pages 2 and 16 have no configurable field list — photos and the
              strategic page are owned by other stores. */}
          {canWrite && !editing && page !== PHOTOS_PAGE && page !== STRATEGIC_PAGE && (
            <Chip label="EDIT PAGE" onPress={startEdit} />
          )}
        </View>

        {!!error && (
          <Panel>
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any }}>{error}</Text>
          </Panel>
        )}

        {loading ? (
          <Spinner size="small" />
        ) : editing ? (
          /* ── Edit mode ── */
          <View style={{ gap: 16 }}>
            <Text style={{
              fontFamily: SANS_MED, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
              color: cv('var(--muted)', MUTED) as any,
            }}>
              Unchecked fields are hidden from scouts on this page. Existing answers are kept.
            </Text>

            <View style={{ gap: 10 }}>
              {draftPresets.map((p, i) => (
                <View key={p.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <Checkbox
                    checked={!p.hidden}
                    onToggle={() => setDraftPresets(list =>
                      list.map((x, j) => j === i ? { ...x, hidden: !x.hidden } : x))}
                  />
                  <Text style={{ fontFamily: SANS, fontSize: 14, color: cv('var(--fg)', FG) as any }}>
                    {p.label}
                  </Text>
                </View>
              ))}
            </View>

            {draftCustom.length > 0 && (
              <View style={{ gap: 8 }}>
                <FieldLabel>Custom Questions</FieldLabel>
                {draftCustom.map(q => (
                  <View key={q.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Text style={{
                      fontFamily: SANS, fontSize: 14, color: cv('var(--fg)', FG) as any,
                      flex: 1, minWidth: 0,
                    }} numberOfLines={1}>
                      {q.label}
                    </Text>
                    <View style={{
                      paddingVertical: 2, paddingHorizontal: 6, borderWidth: 1, borderRadius: theme.radius.tag,
                      borderColor: cv('var(--border)', BORDER) as any, flexShrink: 0,
                    }}>
                      <Text style={{
                        fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5,
                        color: cv('var(--muted)', MUTED) as any,
                      }}>
                        {q.type === 'yesno' ? 'YES·NO' : q.type.toUpperCase()}
                      </Text>
                    </View>
                    <Pressable
                      onPress={() => setDraftCustom(c => c.filter(x => x.key !== q.key))}
                      hitSlop={8}
                      style={({ pressed }) => ({
                        width: 28, height: 28, alignItems: 'center', justifyContent: 'center',
                        borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.tag, flexShrink: 0,
                        borderColor: BUTTON_EDGE,
                        opacity: pressed ? 0.7 : 1,
                      })}
                    >
                      <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any }}>✕</Text>
                    </Pressable>
                  </View>
                ))}
              </View>
            )}

            {draftCustom.length < MAX_CUSTOM_PER_PAGE ? (
              <View style={{ gap: 8 }}>
                <FieldLabel>{`Add Question (${draftCustom.length}/${MAX_CUSTOM_PER_PAGE})`}</FieldLabel>
                <TextInput
                  style={[INPUT, { height: 44, borderColor: newFocused ? cv('var(--fg)', theme.colors.textHi) as any : cv('var(--border-str)', theme.colors.borderHighlight) as any }]}
                  value={newLabel}
                  onChangeText={setNewLabel}
                  onFocus={() => setNewFocused(true)}
                  onBlur={() => setNewFocused(false)}
                  placeholder="Question text"
                  placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
                  maxLength={120}
                />
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 6 }}>
                  <Chip label="TEXT"   active={newType === 'text'}   onPress={() => setNewType('text')} />
                  <Chip label="YES/NO" active={newType === 'yesno'}  onPress={() => setNewType('yesno')} />
                  <Chip label="SLIDER" active={newType === 'slider'} onPress={() => setNewType('slider')} />
                  <View style={{ flex: 1 }} />
                  <Chip label="+ ADD" onPress={addCustom} disabled={!newLabel.trim()} />
                </View>
              </View>
            ) : (
              <Text style={{
                fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5,
                color: cv('var(--muted-50)', MUTED_50) as any,
              }}>
                {`Custom question limit reached (${MAX_CUSTOM_PER_PAGE}/${MAX_CUSTOM_PER_PAGE})`}
              </Text>
            )}

            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
              <Chip label="CANCEL" onPress={() => setEditing(false)} />
              <Chip label={cfgSaving ? 'SAVING…' : 'SAVE PAGE'} onPress={saveConfig} disabled={cfgSaving} />
            </View>
          </View>
        ) : page === STRATEGIC_PAGE ? (
          /* ── Page 16: owned entirely by StrategicPage (093) ── */
          <StrategicPage
            teamNumber={currentTeamNumber!}
            targetTeam={target!}
            season={new Date().getFullYear()}
            canEditConfig={canWrite}
          />
        ) : page === PHOTOS_PAGE ? (
          /* ── Page 2: pit_scouting.photos ── */
          <View style={{ gap: 12 }}>
            <Text style={{
              fontFamily: SANS_MED, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
              color: cv('var(--muted)', MUTED) as any,
            }}>
              {`${photos.length} of ${MAX_PHOTOS} photos. Stored privately in the team files bucket.`}
            </Text>
            <Panel noPadBody>
              {photos.length === 0 ? (
                <View style={{ padding: 20 }}>
                  <Text style={{
                    fontFamily: SANS, fontSize: 13, color: cv('var(--muted-50)', MUTED_50) as any,
                  }}>
                    No photos yet
                  </Text>
                </View>
              ) : (
                photos.map((p, i) => (
                  <View
                    key={p}
                    style={{
                      flexDirection: 'row', alignItems: 'center', gap: 10,
                      paddingHorizontal: 16, paddingVertical: 12,
                      borderBottomWidth: i === photos.length - 1 ? 0 : 1,
                      borderBottomColor: cv('var(--border)', BORDER) as any,
                    }}
                  >
                    <Text style={{
                      fontFamily: SANS, fontSize: 13, color: cv('var(--fg)', FG) as any,
                      flex: 1, minWidth: 0,
                    }} numberOfLines={1}>
                      {p.split('/').pop()}
                    </Text>
                    {canWrite && (
                      <Pressable
                        onPress={() => setPhotos(list => list.filter(x => x !== p))}
                        hitSlop={8}
                        style={({ pressed }) => ({
                          width: 28, height: 28, alignItems: 'center', justifyContent: 'center',
                          borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.tag, flexShrink: 0,
                          borderColor: BUTTON_EDGE,
                          opacity: pressed ? 0.7 : 1,
                        })}
                      >
                        <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any }}>✕</Text>
                      </Pressable>
                    )}
                  </View>
                ))
              )}
            </Panel>
            {canWrite && photos.length < MAX_PHOTOS && !!currentTeamNumber && (
              <FileUpload
                teamNumber={currentTeamNumber}
                // Session A decision: our own robot's photos carry their own
                // context so they stay distinguishable in the Files screen.
                context={isOurRobot ? 'our_robot' : 'pit_scouting'}
                // NO contextId. team_files.context_id is a UUID column, and the
                // only id available here is a TEAM NUMBER (an int) — passing
                // String(254) made every pit photo upload fail on an invalid
                // uuid cast in register-file. The scouted team is already
                // recoverable from the pit_scouting row that owns these photos,
                // so the column carries nothing for these two contexts.
                // TeamFile.storage_path — a bucket path, never a public URL.
                // The row is registered by register-file; pit_scouting.photos
                // only records where it landed, and is persisted by the next
                // SAVE or page change like every other answer.
                onUploaded={(f: TeamFile) => setPhotos(list => [...list, f.storage_path])}
                onError={(m: string) => setError(m)}
              />
            )}
          </View>
        ) : (
          /* ── Pages 1, 3-15 ── */
          <View style={{ gap: 16 }}>
            {fields.length === 0 ? (
              <Text style={{
                fontFamily: SANS, fontSize: 13, color: cv('var(--muted-50)', MUTED_50) as any,
              }}>
                Every field on this page is hidden
              </Text>
            ) : (
              fields.map(f => (
                <FieldRenderer
                  key={f.key}
                  field={f}
                  answers={answers}
                  onChange={setAnswer}
                  teamNumberDisplay={String(target ?? currentTeamNumber ?? '')}
                  teamNameDisplay={teamName}
                />
              ))
            )}
          </View>
        )}

        {/* Nav */}
        {!editing && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8 }}>
            {page > 1 && <Chip label="‹ PREV" onPress={() => goTo(page - 1)} />}
            <View style={{ flex: 1 }} />
            {!!savedAt && !saving && (
              <Text style={{
                fontFamily: SANS_MED, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
                color: cv('var(--muted)', MUTED) as any,
              }}>
                {`Saved ${savedAt}`}
              </Text>
            )}
            {page < lastPage ? (
              <Chip label="NEXT ›" onPress={() => goTo(page + 1)} />
            ) : (
              <Chip
                label={saving ? 'SAVING…' : 'SAVE'}
                onPress={() => persist(false)}
                disabled={saving || !canWrite}
              />
            )}
          </View>
        )}

        {/* The strategic page keeps its own store, exactly as on the match
            form — said at the point of action so a scout does not assume SAVE
            covers it. */}
        {page === STRATEGIC_PAGE && !editing && (
          <Text style={{
            fontFamily: SANS, fontSize: 13, color: cv('var(--muted-50)', MUTED_50) as any,
          }}>
            Strategic notes save separately — use SAVE NOTES above. SAVE files the pit entry.
          </Text>
        )}
      </PageContainer>
    </View>
  )
}
