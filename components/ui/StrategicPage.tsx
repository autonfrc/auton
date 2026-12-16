import { BUTTON_EDGE, BUTTON_FILL, BUTTON_FILL_ACTIVE } from '../../lib/buttonStyles'
import { FieldLabel } from './FieldLabel'
import { ChipStandard as Chip } from './Chip'
import { MONO_DATA, MONO_LABEL, SANS, SANS_MED } from '../../lib/fonts'
// Strategic Summary — the final page of the match-scouting form.
//
// TWO THINGS MAKE THIS DIFFERENT FROM EVERY OTHER SCOUTING PAGE:
//
//  1. It is NOT part of the scouting entry. The four season-config sections
//     (auto/teleop/endgame/meta) all write one scouting_entries row per match
//     via submitScoutingEntry. This page writes team_strategic_notes instead,
//     keyed (team_number, target_team_number, season) with NO match_key — one
//     running assessment per scouted team, updated in place by UPSERT. It has
//     its own SAVE NOTES chip, and SUBMIT SCOUT does not touch it. Saving one
//     never saves the other; that separation is deliberate and load-bearing.
//
//  2. Its questions are configurable per team. scout_form_config holds the
//     preset keys a team has hidden and up to five custom questions it has
//     added. Leads and mentors edit that inline via EDIT PAGE.
//
// Lives in components/ui rather than inside scout/[matchKey].tsx because it is
// ~600 lines against that file's 320 and has an entirely separate data path;
// folding it in would double the screen and bury the distinction above.
import React, { useCallback, useEffect, useState } from 'react'
import { Platform, Pressable, Text, TextInput, View } from 'react-native'
import { supabase } from '../../lib/supabase'
import { theme } from '../../lib/theme'
import { guardContent, collectStrings } from '../../lib/contentGuard'
import { Spinner } from './Spinner'
import { AiNotesNotice } from './AiNotesNotice'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'

const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const MUTED_50    = MUTED + '80'
const TEXT_LOW    = '#636C78'
const BORDER      = '#2C3540'
const BORDER_STR  = '#3B4652'
const SURFACE_ALT = '#262E37'
const DANGER      = '#CC3333'
const OK          = '#3DBE85'

// The redesign vocabulary calls the neutral accent "--steel"; there is no such
// token (see projects.tsx's note). --border-str is the app's real stronger
// hairline and is what MAYBE uses.
const STEEL_VAR = 'var(--border-str)'

export type Compatibility = 'yes' | 'maybe' | 'no'
export type CustomQuestionType = 'text' | 'yesno' | 'slider'
export type CustomQuestion = { id: string; label: string; type: CustomQuestionType }

export type StrategicNotes = {
  strength: string
  weakness: string
  issues: string
  compatibility: Compatibility | null
  notes: string
  custom_answers: Record<string, string | boolean | number>
}

const EMPTY: StrategicNotes = {
  strength: '', weakness: '', issues: '', compatibility: null, notes: '', custom_answers: {},
}

// Preset question keys. These strings are what land in
// scout_form_config.hidden_questions, so they are a stored contract — renaming
// one silently un-hides it for every team that had hidden it.
const PRESETS = [
  { key: 'strength',      label: 'Primary Strength',      placeholder: 'What do they do best?' },
  { key: 'weakness',      label: 'Primary Weakness',      placeholder: 'What holds them back?' },
  { key: 'issues',        label: 'Issues Observed',       placeholder: 'Mechanical, electrical, or software issues?' },
  { key: 'compatibility', label: 'Alliance Compatibility', placeholder: '' },
  { key: 'notes',         label: 'Additional Notes',      placeholder: 'Anything else worth recording' },
] as const

const COMPAT_OPTIONS: { value: Compatibility; label: string; varName: string; hex: string }[] = [
  { value: 'yes',   label: 'WOULD PICK',     varName: 'var(--ok)',      hex: OK },
  { value: 'maybe', label: 'MAYBE',          varName: STEEL_VAR,        hex: BORDER_STR },
  { value: 'no',    label: 'WOULD NOT PICK', varName: 'var(--danger)',  hex: DANGER },
]

const MAX_CUSTOM = 5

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



function TextField({ value, onChange, placeholder, multiline }: {
  value: string; onChange: (v: string) => void; placeholder: string; multiline?: boolean
}) {
  const [focused, setFocused] = useState(false)
  return (
    <TextInput
      style={[
        INPUT,
        multiline
          ? { minHeight: 76, paddingTop: 12, paddingBottom: 12, textAlignVertical: 'top' as const }
          : { height: 48 },
        { borderColor: focused ? cv('var(--fg)', theme.colors.textHi) as any : cv('var(--border-str)', theme.colors.borderHighlight) as any },
        multiline && IS_WEB && ({ resize: 'vertical' } as any),
      ]}
      value={value}
      onChangeText={onChange}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      placeholder={placeholder}
      placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
      multiline={multiline}
      numberOfLines={multiline ? 3 : undefined}
      maxLength={multiline ? 2000 : 200}
    />
  )
}

// 1-10 stepper rather than a drag slider: react-native has no built-in Slider
// (it was extracted to a community package this project does not depend on),
// and adding one for a single optional question is not worth a dependency.
// Ten discrete taps also beat dragging for precision on a phone at an event.
function SliderField({ value, onChange }: { value: number; onChange: (v: number) => void }) {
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
        <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, lineHeight: 13, color: cv('var(--fg)', FG) as any }}>
          ✓
        </Text>
      )}
    </Pressable>
  )
}

export function StrategicPage({ teamNumber, targetTeam, season, canEditConfig }: {
  teamNumber: number
  targetTeam: number
  season: number
  /** Lead or mentor_admin — mirrors scout_form_config's is_team_lead write policy. */
  canEditConfig: boolean
}) {
  const [notes, setNotes] = useState<StrategicNotes>(EMPTY)
  const [hidden, setHidden] = useState<string[]>([])
  const [custom, setCustom] = useState<CustomQuestion[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [savedAt, setSavedAt] = useState<string | null>(null)
  const [error, setError] = useState('')

  // Edit mode holds its own copies so CANCEL can restore without a refetch.
  const [editing, setEditing] = useState(false)
  const [draftHidden, setDraftHidden] = useState<string[]>([])
  const [draftCustom, setDraftCustom] = useState<CustomQuestion[]>([])
  const [newLabel, setNewLabel] = useState('')
  const [newType, setNewType] = useState<CustomQuestionType>('text')
  const [newFocused, setNewFocused] = useState(false)
  const [configSaving, setConfigSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    const [noteRes, cfgRes] = await Promise.all([
      supabase
        .from('team_strategic_notes')
        .select('strength, weakness, issues, compatibility, notes, custom_answers')
        .eq('team_number', teamNumber)
        .eq('target_team_number', targetTeam)
        .eq('season', season)
        .maybeSingle(),
      supabase
        .from('scout_form_config')
        .select('hidden_questions, custom_questions')
        .eq('team_number', teamNumber)
        .maybeSingle(),
    ])

    if (noteRes.data) {
      const d = noteRes.data as any
      setNotes({
        strength: d.strength ?? '',
        weakness: d.weakness ?? '',
        issues: d.issues ?? '',
        compatibility: d.compatibility ?? null,
        notes: d.notes ?? '',
        custom_answers: (d.custom_answers ?? {}) as StrategicNotes['custom_answers'],
      })
    } else {
      setNotes(EMPTY)
    }

    setHidden(((cfgRes.data as any)?.hidden_questions ?? []) as string[])
    setCustom(((cfgRes.data as any)?.custom_questions ?? []) as CustomQuestion[])
    setLoading(false)
  }, [teamNumber, targetTeam, season])

  useEffect(() => { load() }, [load])

  // UPSERT on the unique (team_number, target_team_number, season) — one
  // running assessment per scouted team, never a second row for a second match.
  async function handleSave() {
    if (!(await guardContent(notes.strength, notes.weakness, notes.issues, notes.notes, ...collectStrings(notes.custom_answers)))) return
    setSaving(true)
    setError('')
    const { data: { user } } = await supabase.auth.getUser()
    const { error: e } = await supabase
      .from('team_strategic_notes')
      .upsert({
        team_number: teamNumber,
        target_team_number: targetTeam,
        season,
        strength: notes.strength.trim() || null,
        weakness: notes.weakness.trim() || null,
        issues: notes.issues.trim() || null,
        compatibility: notes.compatibility,
        notes: notes.notes.trim() || null,
        custom_answers: notes.custom_answers,
        updated_by: user?.id ?? null,
      }, { onConflict: 'team_number,target_team_number,season' })
    setSaving(false)
    if (e) { setError(e.message); return }
    setSavedAt(new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }))
  }

  function startEdit() {
    setDraftHidden([...hidden])
    setDraftCustom([...custom])
    setNewLabel('')
    setNewType('text')
    setEditing(true)
  }

  function addCustom() {
    const label = newLabel.trim()
    if (!label || draftCustom.length >= MAX_CUSTOM) return
    // Id is generated once, here, and is what custom_answers is keyed by — it
    // must never be derived from the label, or renaming a question would orphan
    // every answer already recorded against it.
    const id = `c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
    setDraftCustom(prev => [...prev, { id, label, type: newType }])
    setNewLabel('')
    setNewType('text')
  }

  async function saveConfig() {
    if (!(await guardContent(...draftCustom.map(c => c.label)))) return
    setConfigSaving(true)
    setError('')
    const { data: { user } } = await supabase.auth.getUser()
    const { error: e } = await supabase
      .from('scout_form_config')
      .upsert({
        team_number: teamNumber,
        hidden_questions: draftHidden,
        custom_questions: draftCustom,
        updated_by: user?.id ?? null,
      }, { onConflict: 'team_number' })
    setConfigSaving(false)
    if (e) { setError(e.message); return }
    setHidden(draftHidden)
    setCustom(draftCustom)
    setEditing(false)
  }

  const visiblePresets = PRESETS.filter(p => !hidden.includes(p.key))

  function setAnswer(id: string, v: string | boolean | number) {
    setNotes(n => ({ ...n, custom_answers: { ...n.custom_answers, [id]: v } }))
  }

  // ── Edit mode ──────────────────────────────────────────────────────────────
  if (editing) {
    return (
      <View style={{ gap: 18 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Text style={{
            fontFamily: SANS, fontSize: 16, fontWeight: '600',
            color: cv('var(--fg)', FG) as any, flex: 1,
          }}>
            Edit Strategic Page
          </Text>
        </View>
        <Text style={{
          fontFamily: SANS_MED, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
          color: cv('var(--muted)', MUTED) as any,
        }}>
          Unchecked questions are hidden from scouts. Existing answers are kept.
        </Text>

        {/* Preset toggles */}
        <View style={{ gap: 10 }}>
          {PRESETS.map(p => (
            <View key={p.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Checkbox
                checked={!draftHidden.includes(p.key)}
                onToggle={() => setDraftHidden(h =>
                  h.includes(p.key) ? h.filter(k => k !== p.key) : [...h, p.key])}
              />
              <Text style={{ fontFamily: SANS, fontSize: 14, color: cv('var(--fg)', FG) as any }}>
                {p.label}
              </Text>
            </View>
          ))}
        </View>

        {/* Custom questions */}
        {draftCustom.length > 0 && (
          <View style={{ gap: 8 }}>
            <FieldLabel>Custom Questions</FieldLabel>
            {draftCustom.map(q => (
              <View key={q.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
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
                  onPress={() => setDraftCustom(c => c.filter(x => x.id !== q.id))}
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

        {/* Inline add form — NOT a modal, per spec */}
        {draftCustom.length < MAX_CUSTOM ? (
          <View style={{ gap: 8 }}>
            <FieldLabel>{`Add Question (${draftCustom.length}/${MAX_CUSTOM})`}</FieldLabel>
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
            {`Custom question limit reached (${MAX_CUSTOM}/${MAX_CUSTOM})`}
          </Text>
        )}

        {!!error && (
          <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any }}>{error}</Text>
        )}

        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
          <Chip label="CANCEL" onPress={() => { setEditing(false); setError('') }} />
          <Chip
            label={configSaving ? 'SAVING…' : 'SAVE PAGE'}
            onPress={saveConfig}
            disabled={configSaving}
          />
        </View>
      </View>
    )
  }

  // ── Scout mode ─────────────────────────────────────────────────────────────
  return (
    <View style={{ gap: 18 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Text style={{
          fontFamily: SANS, fontSize: 17, fontWeight: '600',
          color: cv('var(--fg)', FG) as any, flex: 1, minWidth: 0,
        }}>
          Strategic Summary
        </Text>
        {canEditConfig && <Chip label="EDIT PAGE" onPress={startEdit} />}
      </View>

      {/* Says plainly that this is a running record, not a per-match answer —
          a scout seeing pre-filled text would otherwise assume it was a bug. */}
      <Text style={{
        fontFamily: SANS_MED, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
        color: cv('var(--muted)', MUTED) as any,
      }}>
        {`Kept for team ${targetTeam} across every match this season. Saved separately from the scouting entry.`}
      </Text>

      {loading ? (
        <Spinner size="small" />
      ) : (
        <>
          {visiblePresets.some(p => p.key !== 'compatibility') && <AiNotesNotice />}
          {visiblePresets.map(p => (
            <View key={p.key}>
              <FieldLabel>{p.label}</FieldLabel>
              {p.key === 'compatibility' ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 6 }}>
                  {COMPAT_OPTIONS.map(o => (
                    <Chip
                      key={o.value}
                      label={o.label}
                      color={cv(o.varName, o.hex)}
                      active={notes.compatibility === o.value}
                      // Re-tapping the active chip clears it — unset is a valid
                      // answer and there is no other way back to it.
                      onPress={() => setNotes(n => ({
                        ...n, compatibility: n.compatibility === o.value ? null : o.value,
                      }))}
                    />
                  ))}
                </View>
              ) : (
                <>
                  <TextField
                    value={notes[p.key as 'strength' | 'weakness' | 'issues' | 'notes']}
                    onChange={v => setNotes(n => ({ ...n, [p.key]: v }))}
                    placeholder={p.placeholder}
                    multiline={p.key === 'notes'}
                  />
                </>
              )}
            </View>
          ))}

          {/* Custom questions render after the presets */}
          {custom.map(q => {
            const raw = notes.custom_answers[q.id]
            return (
              <View key={q.id}>
                <FieldLabel>{q.label}</FieldLabel>
                {q.type === 'text' && (
                  <TextField
                    value={typeof raw === 'string' ? raw : ''}
                    onChange={v => setAnswer(q.id, v)}
                    placeholder=""
                  />
                )}
                {q.type === 'yesno' && (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 6 }}>
                    <Chip label="YES" active={raw === true}  onPress={() => setAnswer(q.id, raw === true ? '' : true)} />
                    <Chip label="NO"  active={raw === false} onPress={() => setAnswer(q.id, raw === false ? '' : false)} />
                  </View>
                )}
                {q.type === 'slider' && (
                  <SliderField
                    value={typeof raw === 'number' ? raw : 0}
                    onChange={v => setAnswer(q.id, v)}
                  />
                )}
              </View>
            )
          })}

          {!!error && (
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any }}>{error}</Text>
          )}

          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Chip label={saving ? 'SAVING…' : 'SAVE NOTES'} onPress={handleSave} disabled={saving} />
            {!!savedAt && !saving && (
              <Text style={{
                fontFamily: SANS_MED, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
                color: cv('var(--muted)', MUTED) as any,
              }}>
                {`Saved ${savedAt}`}
              </Text>
            )}
          </View>
        </>
      )}
    </View>
  )
}
