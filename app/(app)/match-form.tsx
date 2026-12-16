import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Platform, Pressable, Text, View } from 'react-native'
import { router, useFocusEffect } from 'expo-router'
import { PageTitle } from '../../components/ui/PageTitle'
import { PageContainer, Panel, SectionLabel, Spinner } from '../../components/ui'
import { TextInput } from '../../components/ui/TextInput'
import { FieldLabel } from '../../components/ui/FieldLabel'
import { ModalSheet } from '../../components/ui/ModalSheet'
import { ModalBtn } from '../../components/ui/ModalBtn'
import { FormPreview } from '../../components/matchform/FieldInput'
import { useFieldDrag, type DragState } from '../../components/matchform/useFieldDrag'
import { GripIcon, VersionsList } from '../../components/matchform/VersionsList'
import { fetchMemberNames } from '../../lib/memberNames'
import { useSsrSafeWindowDimensions } from '../../lib/useHydrated'
import { useTeam } from '../../lib/useTeam'
import { accessOf } from '../../lib/access'
import { useSeasonConfig } from '../../lib/useSeasonConfig'
import { useMatchForm, FORM_ERROR_TEXT, type FormVersionRow } from '../../lib/useMatchForm'
import {
  FIELD_TYPES, HELP_MAX, LABEL_MAX, MAX_FIELDS, MAX_OPTIONS, NO_NAMES_HELP, SECTIONS, TYPE_LABEL,
  addField, allIds, changeType, duplicateField, emptyForm, fieldCount, fieldProblem, findField, formProblem,
  formSeason, fromSeasonConfig, moveField, newField, placeField, removeField, slugify, uniqueId, updateField,
  type FieldType, type FormDef, type FormField, type SectionId,
} from '../../lib/matchForm'
import { theme } from '../../lib/theme'
import { BUTTON_EDGE, BUTTON_FILL, BUTTON_FILL_ACTIVE } from '../../lib/buttonStyles'
import { BUTTON_TEXT, MONO_DATA, MONO_LABEL, SANS, TAG_TEXT, CAPS_LABEL } from '../../lib/fonts'
import { titleInset } from '../../lib/pageHeader'
import { cv } from '../../lib/cv'

// Match Form editor, phase 1 (owner, 2026-11-24; docs/plans/match-form-editor.md,
// migration 182). Wide screens (1200+): three panels, Fields / Edit Field /
// Preview. Narrower: section tabs, the field list, and the editor and preview
// in dialogs. Every change saves the team's draft after a short pause
// (save_form_draft); scouts keep the published version until PUBLISH VERSION N.
// Only the team admin, mentors and student leads with Projects & Scouting edit;
// everyone else sees the published form read-only.

const IS_WEB = Platform.OS === 'web'
const FG = theme.colors.textHi
const MUTED = theme.colors.textMid
const DANGER = theme.colors.danger
const SAVE_DELAY_MS = 900

type SaveState = { kind: 'idle' | 'saving' | 'saved' } | { kind: 'error'; text: string; conflict?: boolean } | { kind: 'problem'; text: string }

function Btn({ label, onPress, active, strong, disabled, small, testID }: { label: string; onPress: () => void; active?: boolean; strong?: boolean; disabled?: boolean; small?: boolean; testID?: string }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityState={{ selected: !!active, disabled: !!disabled }} testID={testID}
      style={{ minHeight: small ? 30 : 36, paddingHorizontal: small ? 10 : 14, justifyContent: 'center', alignItems: 'center', borderWidth: 1, borderRadius: theme.radius.control,
        borderColor: strong ? cv('var(--fg)', FG) as any : BUTTON_EDGE, backgroundColor: active || strong ? BUTTON_FILL_ACTIVE : BUTTON_FILL, opacity: disabled ? 0.45 : 1 }}>
      <Text style={{ ...BUTTON_TEXT, fontSize: small ? 11 : 12, color: cv(active || strong ? 'var(--fg)' : 'var(--muted)', active || strong ? FG : MUTED) as any }}>{label}</Text>
    </Pressable>
  )
}

function TypeTag({ type }: { type: FieldType }) {
  return (
    <View style={{ paddingHorizontal: 6, paddingVertical: 2, borderWidth: 1, borderRadius: theme.radius.tag, borderColor: cv('var(--border-str)', theme.colors.borderHighlight) as any, flexShrink: 0 }}>
      <Text style={{ ...TAG_TEXT, fontSize: 10, color: cv('var(--muted)', MUTED) as any }}>{TYPE_LABEL[type]}</Text>
    </View>
  )
}

/** A number field that lets people type freely and reports a number (or undefined while empty). */
function NumField({ value, onChange, testID }: { value: number | undefined; onChange: (n: number | undefined) => void; testID?: string }) {
  const [text, setText] = useState(value === undefined ? '' : String(value))
  useEffect(() => { if (Number(text) !== value && !(text === '' && value === undefined) && text !== '-') setText(value === undefined ? '' : String(value)) }, [value]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <TextInput value={text} testID={testID} keyboardType="numbers-and-punctuation" inputMode="decimal" maxLength={6}
      onChangeText={(t) => { setText(t); if (t.trim() === '') onChange(undefined); else if (/^-?\d+(\.\d+)?$/.test(t.trim())) onChange(Number(t.trim())) }}
      style={{ fontFamily: MONO_DATA } as any} />
  )
}

function Row({ children, gap = 12 }: { children: React.ReactNode; gap?: number }) {
  return <View style={{ flexDirection: 'row', gap, flexWrap: 'wrap' }}>{children}</View>
}
function Col({ label, children }: { label: string; children: React.ReactNode }) {
  return <View style={{ flex: 1, minWidth: 90 }}><FieldLabel>{label}</FieldLabel>{children}</View>
}

/** The settings of one field (the Edit Field panel, or the phone dialog's body). */
function EditField({ field, onChange, idNote }: { field: FormField; onChange: (f: FormField) => void; idNote: string }) {
  const set = (patch: Partial<FormField>) => onChange({ ...field, ...patch })
  const problem = fieldProblem(field)
  const show = field.show_in ?? {}
  const toggleShow = (k: 'data' | 'pick_board' | 'ai') => set({ show_in: { ...show, [k]: !show[k] } })
  return (
    <View style={{ gap: 16 }}>
      <View>
        <FieldLabel>Type</FieldLabel>
        <Row gap={6}>{FIELD_TYPES.map((t) => <Btn key={t.id} small label={t.label} active={field.type === t.id} onPress={() => onChange(changeType(field, t.id))} />)}</Row>
      </View>
      <View>
        <FieldLabel>Label scouts see</FieldLabel>
        <TextInput value={field.label} maxLength={LABEL_MAX} onChangeText={(t) => set({ label: t })} testID="mf-label" />
      </View>

      {field.type === 'counter' && (
        <Row>
          <Col label="Min"><NumField value={field.min} onChange={(n) => set({ min: n })} /></Col>
          <Col label="Max"><NumField value={field.max} onChange={(n) => set({ max: n })} /></Col>
          <Col label="Points each"><NumField value={field.points} onChange={(n) => set({ points: n })} /></Col>
        </Row>
      )}
      {field.type === 'toggle' && (
        <Row><Col label="Points if yes"><NumField value={field.points} onChange={(n) => set({ points: n })} /></Col><View style={{ flex: 2 }} /></Row>
      )}
      {field.type === 'choice' && (
        <View style={{ gap: 8 }}>
          <FieldLabel>Options and points</FieldLabel>
          {(field.options ?? []).map((o, i) => (
            <View key={i} style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
              <View style={{ flex: 3, minWidth: 0 }}>
                <TextInput value={o.label} maxLength={LABEL_MAX} onChangeText={(t) => {
                  const opts = [...(field.options ?? [])]
                  const taken = new Set(opts.filter((_, j) => j !== i).map((x) => x.id))
                  opts[i] = { ...o, label: t, id: uniqueId(slugify(t || 'option'), taken) }
                  set({ options: opts })
                }} />
              </View>
              <View style={{ flex: 1, minWidth: 64 }}>
                <NumField value={o.points} onChange={(n) => { const opts = [...(field.options ?? [])]; opts[i] = { ...o, points: n }; set({ options: opts }) }} />
              </View>
              <Btn small label="×" disabled={(field.options ?? []).length <= 2} onPress={() => set({ options: (field.options ?? []).filter((_, j) => j !== i) })} />
            </View>
          ))}
          <Row gap={6}>
            <Btn small label="+ OPTION" disabled={(field.options ?? []).length >= MAX_OPTIONS} onPress={() => {
              const opts = field.options ?? []
              const taken = new Set(opts.map((x) => x.id))
              const label = `Option ${String.fromCharCode(65 + opts.length)}`
              set({ options: [...opts, { id: uniqueId(slugify(label), taken), label, points: 0 }] })
            }} />
            <Btn small label="PICK ONE" active={!field.multi} onPress={() => set({ multi: false })} />
            <Btn small label="PICK SEVERAL" active={!!field.multi} onPress={() => set({ multi: true })} />
          </Row>
        </View>
      )}
      {field.type === 'rating' && (
        <View>
          <FieldLabel>Scale, 1 to</FieldLabel>
          <Row gap={6}>{[3, 4, 5, 6, 7, 8, 9, 10].map((n) => <Btn key={n} small label={String(n)} active={field.max === n} onPress={() => set({ max: n })} />)}</Row>
        </View>
      )}
      {field.type === 'text' && (
        <View>
          <FieldLabel>Box</FieldLabel>
          <Row gap={6}>
            <Btn small label="ONE LINE" active={field.multiline === false} onPress={() => set({ multiline: false })} />
            <Btn small label="SEVERAL LINES" active={field.multiline !== false} onPress={() => set({ multiline: true })} />
          </Row>
        </View>
      )}
      {field.type === 'auto_path' && (
        <View>
          <FieldLabel>Points kept per path</FieldLabel>
          <Row gap={6}>{[8, 16, 32, 64].map((n) => <Btn key={n} small label={String(n)} active={(field.max_points ?? 32) === n} onPress={() => set({ max_points: n })} />)}</Row>
        </View>
      )}

      {field.type === 'text' ? (
        <View>
          <FieldLabel>Help under the box</FieldLabel>
          <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 18, color: cv('var(--muted)', MUTED) as any }}>{NO_NAMES_HELP} Scouts see this once, above the notes fields.</Text>
        </View>
      ) : (
        <View>
          <FieldLabel>Help under the field (optional)</FieldLabel>
          <TextInput value={field.help ?? ''} maxLength={HELP_MAX} placeholder="For example: count only pieces that stay in" onChangeText={(t) => set({ help: t ? t : undefined })} />
        </View>
      )}

      <View>
        <FieldLabel>Show in</FieldLabel>
        <Row gap={6}>
          <Btn small label="SCOUTING DATA" active={!!show.data} onPress={() => toggleShow('data')} />
          {field.type !== 'text' && field.type !== 'auto_path' && <Btn small label="PICK BOARD" active={!!show.pick_board} onPress={() => toggleShow('pick_board')} />}
          {field.type !== 'auto_path' && <Btn small label="AI SUMMARY" active={!!show.ai} onPress={() => toggleShow('ai')} />}
          <Btn small label={field.required ? 'REQUIRED' : 'OPTIONAL'} active={!!field.required} onPress={() => set({ required: !field.required })} />
        </Row>
      </View>

      {!!problem && <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--danger)', DANGER) as any }} accessibilityLiveRegion="polite">{problem}</Text>}

      <View style={{ padding: 14, borderWidth: 1, borderRadius: theme.radius.control, borderColor: cv('var(--border)', theme.colors.border) as any, backgroundColor: cv('var(--panel-inset)', theme.colors.inputBg) as any }}>
        <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', MUTED) as any }}>
          Field ID <Text style={{ fontFamily: MONO_DATA, color: cv('var(--fg)', FG) as any }}>{field.id}</Text> {idNote}
        </Text>
      </View>
    </View>
  )
}

export default function MatchFormEditor() {
  const { width } = useSsrSafeWindowDimensions()
  const phone = width > 0 && width < 768
  const wide = width >= 1200
  const { currentTeamNumber, currentMembership, loading: teamLoading } = useTeam()
  const canEdit = accessOf(currentMembership).manageProjectsScouting
  const season = formSeason()
  const mf = useMatchForm(currentTeamNumber, season)
  const sample = useSeasonConfig(season - 1)
  useFocusEffect(useCallback(() => { mf.reload() }, [mf.reload])) // eslint-disable-line react-hooks/exhaustive-deps

  const [form, setForm] = useState<FormDef | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [section, setSection] = useState<SectionId>('auto')
  const [saveState, setSaveState] = useState<SaveState>({ kind: 'idle' })
  const [dialog, setDialog] = useState<{ kind: 'edit'; field: FormField } | { kind: 'preview' } | { kind: 'publish' }
    | { kind: 'view'; v: FormVersionRow } | { kind: 'restore'; v: FormVersionRow } | { kind: 'discard' } | null>(null)
  const [restoreErr, setRestoreErr] = useState<string | null>(null)
  const [restoring, setRestoring] = useState(false)
  const [names, setNames] = useState<Record<string, string>>({})
  const [publishErr, setPublishErr] = useState<string | null>(null)
  const [publishing, setPublishing] = useState(false)
  const dirty = useRef(false)
  const basedOn = useRef<{ version?: string } | undefined>(undefined)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // The working copy: the draft, else the newest published version, else nothing (start screen).
  const initFor = useRef<string | null>(null)
  useEffect(() => {
    if (!mf.loaded) return
    const key = mf.draft ? 'd:' + mf.draft.id : mf.latest ? 'p:' + mf.latest.id : 'none'
    if (initFor.current === key || dirty.current) return
    initFor.current = key
    if (mf.draft) { setForm(mf.draft.fields); basedOn.current = undefined }
    else if (mf.latest) { setForm(mf.latest.fields); basedOn.current = { version: mf.latest.id } }
    else setForm(null)
  }, [mf.loaded, mf.draft, mf.latest])

  // Who published each version (former teammates too: lib/memberNames.ts).
  const publisherKey = mf.published.map((v) => v.published_by ?? '').join(',')
  useEffect(() => {
    const ids = mf.published.map((v) => v.published_by).filter((x): x is string => !!x)
    if (!ids.length) return
    let live = true
    fetchMemberNames(ids).then((m) => {
      if (live) setNames(Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v.display_name ?? '']).filter(([, v]) => v)))
    })
    return () => { live = false }
  }, [publisherKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const publishedIds = useMemo(() => new Set(mf.published.flatMap((v) => v.fields.sections.flatMap((s) => s.fields.map((f) => f.id)))), [mf.published])

  // One save at a time: on a slow connection a second save sent before the first
  // answers would carry a stale updated_at and come back as a conflict.
  const saving = useRef(false)
  const queued = useRef<FormDef | null>(null)
  const latestEdit = useRef<FormDef | null>(null)
  const flush = useCallback(async (next: FormDef): Promise<void> => {
    const p = formProblem(next)
    if (p) { setSaveState({ kind: 'problem', text: p.problem }); return }
    if (saving.current) { queued.current = next; return }
    saving.current = true
    setSaveState({ kind: 'saving' })
    const r = await mf.save(next, basedOn.current)
    saving.current = false
    if (r.ok) {
      basedOn.current = undefined; initFor.current = 'd:' + r.id
      if (latestEdit.current === next) dirty.current = false
      setSaveState({ kind: 'saved' })
    } else {
      queued.current = null
      setSaveState({ kind: 'error', text: r.error === 'invalid' && r.detail ? `Not saved: ${r.detail}.` : FORM_ERROR_TEXT[r.error] ?? FORM_ERROR_TEXT.network, conflict: r.error === 'conflict' })
      return
    }
    const q = queued.current
    if (q) { queued.current = null; await flush(q) }
  }, [mf.save]) // eslint-disable-line react-hooks/exhaustive-deps

  const change = useCallback((next: FormDef) => {
    if (!canEdit) return
    dirty.current = true
    latestEdit.current = next
    setForm(next)
    setSaveState({ kind: 'idle' })
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => flush(next), SAVE_DELAY_MS)
  }, [canEdit, flush])
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])

  const def = form ?? emptyForm()
  const sel = selected ? findField(def, selected) : null
  // Drag-to-reorder: across sections on the three-panel layout, within the
  // section on screen below 1200 (components/matchform/useFieldDrag.ts).
  const { drag, handleProps } = useFieldDrag((id, t) => change(placeField(def, id, t.section, t.index)), wide ? null : [section])
  const count = fieldCount(def)
  const nextVersion = (mf.latest?.version ?? 0) + 1
  const hasDraft = !!mf.draft || dirty.current

  const editField = (id: string, next: FormField) => {
    // A field never published takes its id from its label; a published one keeps it forever.
    let f = next
    if (!publishedIds.has(id) && next.label.trim()) {
      const taken = allIds(def); taken.delete(id)
      f = { ...next, id: uniqueId(slugify(next.label), taken) }
    }
    change(updateField(def, id, f))
    if (f.id !== id && selected === id) setSelected(f.id)
    return f
  }
  const add = (sec: SectionId) => {
    if (count >= MAX_FIELDS) return
    const f = newField('counter', allIds(def))
    change(addField(def, sec, f))
    setSelected(f.id)
    if (!wide) setDialog({ kind: 'edit', field: f })
  }
  const idNote = (f: FormField) => publishedIds.has(f.id)
    ? `stays the same when you rename it, so old entries keep their data. Entries saved with version ${mf.latest?.version} keep version ${mf.latest?.version}'s fields.`
    : 'follows the label until this field is published; after that it never changes, so old entries keep their data.'

  const publish = async () => {
    setPublishing(true); setPublishErr(null)
    if (timer.current) { clearTimeout(timer.current); timer.current = null }
    if (dirty.current && form) await flush(form)
    if (dirty.current) { setPublishing(false); setPublishErr('Save the draft first (it has a problem).'); return }
    const r = await mf.publish()
    setPublishing(false)
    if (r.ok) { setDialog(null); initFor.current = null; setSaveState({ kind: 'idle' }) }
    else setPublishErr(r.error === 'invalid' && r.detail ? `Not published: ${r.detail}.` : FORM_ERROR_TEXT[r.error] ?? FORM_ERROR_TEXT.network)
  }

  // RESTORE: the draft becomes a copy of an older version (it is published as
  // the next version only when someone publishes). DISCARD DRAFT: back to the
  // version scouts use. Both wait for any save in flight and stop the autosave.
  const stopAutosave = () => { if (timer.current) { clearTimeout(timer.current); timer.current = null }; queued.current = null }
  const restore = async (v: FormVersionRow) => {
    if (saving.current) { setRestoreErr('Still saving. Try again in a moment.'); return }
    setRestoring(true); setRestoreErr(null); stopAutosave()
    const r = await mf.save(v.fields, mf.draft ? undefined : { version: v.id })
    setRestoring(false)
    if (!r.ok) { setRestoreErr(r.error === 'invalid' && r.detail ? `Not restored: ${r.detail}.` : FORM_ERROR_TEXT[r.error] ?? FORM_ERROR_TEXT.network); return }
    dirty.current = false; latestEdit.current = null; basedOn.current = undefined
    initFor.current = 'd:' + r.id
    setForm(v.fields); setSelected(null); setSaveState({ kind: 'saved' }); setDialog(null)
  }
  const discard = async () => {
    if (saving.current) { setRestoreErr('Still saving. Try again in a moment.'); return }
    setRestoring(true); setRestoreErr(null); stopAutosave()
    const r = await mf.discard()
    setRestoring(false)
    if (!r.ok) { setRestoreErr(FORM_ERROR_TEXT[r.error] ?? FORM_ERROR_TEXT.network); return }
    dirty.current = false; latestEdit.current = null; initFor.current = null
    setSelected(null); setSaveState({ kind: 'idle' }); setDialog(null)
  }
  const versionsPanel = (
    <Panel label="Versions">
      <VersionsList versions={mf.published} hasDraft={hasDraft} nextVersion={nextVersion} canEdit={canEdit}
        busy={restoring || saveState.kind === 'saving'} names={names}
        onView={(v) => setDialog({ kind: 'view', v })}
        onRestore={(v) => { setRestoreErr(null); setDialog({ kind: 'restore', v }) }}
        onDiscard={() => { setRestoreErr(null); setDialog({ kind: 'discard' }) }} />
    </Panel>
  )

  const status = (() => {
    // Short on a phone, as in the mock: "2027 · V3 DRAFT · V2 PUBLISHED".
    const parts = [phone ? String(season) : `${season} SEASON`]
    if (hasDraft) parts.push(phone ? `V${nextVersion} DRAFT` : `VERSION ${nextVersion} · DRAFT`)
    parts.push(mf.latest ? (phone ? `V${mf.latest.version} PUBLISHED` : `VERSION ${mf.latest.version} PUBLISHED`) : (phone ? 'NOT PUBLISHED' : 'NOTHING PUBLISHED YET'))
    return parts.join(' · ')
  })()
  const saveText = saveState.kind === 'saving' ? 'SAVING…' : saveState.kind === 'saved' ? 'SAVED' : ''

  // ── Header ──────────────────────────────────────────────────────────────────
  const header = (
    <View style={{ minHeight: theme.layout.pageHeaderHeight, flexDirection: 'row', alignItems: 'center', gap: 12, borderBottomWidth: 1, borderBottomColor: cv('var(--border)', theme.colors.border) as any }}>
      <View style={{ flex: 1, minWidth: 0, paddingLeft: titleInset(width) }}>
        <PageTitle title="Match Form" crumbs={[{ label: 'COMPETITION', onPress: () => router.push('/(app)/competition' as any) }]} />
      </View>
      {!phone && canEdit && form && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          {!!saveText && <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>{saveText}</Text>}
          {!wide && <Btn label="PREVIEW" onPress={() => setDialog({ kind: 'preview' })} />}
          {hasDraft && <Btn strong label={`PUBLISH VERSION ${nextVersion}`} onPress={() => { setPublishErr(null); setDialog({ kind: 'publish' }) }} testID="mf-publish" />}
        </View>
      )}
    </View>
  )

  const saveLine = (saveState.kind === 'error' || saveState.kind === 'problem') && (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: 12, borderWidth: 1, borderRadius: theme.radius.control, borderColor: cv('var(--danger-40)', DANGER + '66') as any }}>
      <Text style={{ flex: 1, minWidth: 200, fontFamily: SANS, fontSize: 13, color: cv('var(--fg)', FG) as any }}>
        {saveState.kind === 'problem' ? `Not saved yet: ${saveState.text}.` : saveState.text}
      </Text>
      {saveState.kind === 'error' && saveState.conflict && <Btn small label="RELOAD" onPress={() => { dirty.current = false; initFor.current = null; setSaveState({ kind: 'idle' }); mf.reload() }} />}
      {saveState.kind === 'error' && !saveState.conflict && form && <Btn small label="TRY AGAIN" onPress={() => flush(form)} />}
    </View>
  )

  // ── Not allowed / loading / start screen ────────────────────────────────────
  let body: React.ReactNode
  if (!mf.loaded || teamLoading) {
    body = <View style={{ paddingVertical: 48, alignItems: 'center' }}><Spinner /></View>
  } else if (!form) {
    body = canEdit ? (
      <View style={{ maxWidth: 720, gap: 16 }}>
        <Panel label={`Start Your ${season} Match Form`}>
          <View style={{ gap: 14 }}>
            <Text style={{ fontFamily: SANS, fontSize: 14, lineHeight: 21, color: cv('var(--fg)', FG) as any }}>
              Build the form your scouts fill in for every match: counters, yes/no, choices, ratings, notes and an auto path. Changes save as a draft; scouts keep the current form until you publish.
            </Text>
            <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', MUTED) as any }}>
              The default {season} form arrives after Kickoff. Until then, start from last season's sample to practise, or from a blank form.
            </Text>
            <Row gap={8}>
              <Btn strong label={`COPY THE ${season - 1} SAMPLE`} disabled={!sample.config} onPress={() => { if (sample.config) { const d = fromSeasonConfig(sample.config.config); change(d); setSelected(d.sections.find((s) => s.fields.length)?.fields[0]?.id ?? null) } }} testID="mf-copy-sample" />
              <Btn label="START BLANK" onPress={() => change(emptyForm())} testID="mf-blank" />
            </Row>
          </View>
        </Panel>
      </View>
    ) : (
      <Text style={{ fontFamily: SANS, fontSize: 14, color: cv('var(--muted)', MUTED) as any }}>
        Your team hasn't published a {season} match form yet. Mentors, and student leads with the projects and scouting permission, can build one here.
      </Text>
    )
  } else if (!canEdit && !mf.latest) {
    body = (
      <Text style={{ fontFamily: SANS, fontSize: 14, color: cv('var(--muted)', MUTED) as any }}>
        Your team hasn't published a {season} match form yet. Mentors, and student leads with the projects and scouting permission, can build one here.
      </Text>
    )
  } else if (!canEdit) {
    body = (
      <View style={{ maxWidth: 520, gap: 12 }}>
        <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any }}>This is the published form. Only mentors, and student leads with the projects and scouting permission, can change it.</Text>
        <Panel label="Preview"><FormPreview def={mf.latest!.fields} /></Panel>
        {versionsPanel}
      </View>
    )
  } else if (wide) {
    // ── Three panels ──────────────────────────────────────────────────────────
    body = (
      <View style={{ gap: 12 }}>
        {saveLine}
        <View style={{ flexDirection: 'row', gap: 16, alignItems: 'flex-start' }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Panel label="Fields" right={<Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>{count} {count === 1 ? 'FIELD' : 'FIELDS'}</Text>}>
              <View style={{ gap: 14 }}>
                {def.sections.map((s) => (
                  <View key={s.id} style={{ gap: 8 }}>
                    <SectionLabel right={<Btn small label="+ ADD" disabled={count >= MAX_FIELDS} onPress={() => add(s.id)} />}>{SECTIONS.find((x) => x.id === s.id)!.label}</SectionLabel>
                    <View {...({ dataSet: { mfSec: s.id } } as object)} style={{ gap: 8 }}>
                      {s.fields.length === 0 && <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 32, color: cv('var(--muted)', MUTED) as any }}>{drag ? 'Drop here.' : 'No fields yet.'}</Text>}
                      {s.fields.map((f) => <FieldRow key={f.id} section={s.id} field={f} selected={selected === f.id} dragging={drag?.id === f.id} handle={handleProps(f.id)} onPress={() => setSelected(f.id)} />)}
                    </View>
                  </View>
                ))}
              </View>
            </Panel>
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Panel label="Edit Field" right={sel ? (
              <View style={{ flexDirection: 'row', gap: 6 }}>
                <Btn small label="DUPLICATE" disabled={count >= MAX_FIELDS} onPress={() => { const r = duplicateField(def, sel.field.id); change(r.def); setSelected(r.id) }} />
                <Btn small label="DELETE" onPress={() => { change(removeField(def, sel.field.id)); setSelected(null) }} />
              </View>
            ) : undefined}>
              {sel ? (
                <View style={{ gap: 16 }}>
                  <EditField field={sel.field} onChange={(f) => editField(sel.field.id, f)} idNote={idNote(sel.field)} />
                  <Row gap={6}>
                    <Btn small label="MOVE UP" onPress={() => change(moveField(def, sel.field.id, -1))} />
                    <Btn small label="MOVE DOWN" onPress={() => change(moveField(def, sel.field.id, 1))} />
                  </Row>
                </View>
              ) : <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any }}>Pick a field on the left, or add one.</Text>}
            </Panel>
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Panel label="Preview" right={<Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>AS A SCOUT SEES IT</Text>}>
              <View style={{ alignSelf: 'center', width: '100%', maxWidth: 420, padding: 16, borderWidth: 1, borderRadius: theme.radius.panel, borderColor: cv('var(--border-str)', theme.colors.borderHighlight) as any }}>
                <FormPreview def={def} header="QUAL 12 · SAMPLE MATCH · RED 2" />
              </View>
            </Panel>
          </View>
        </View>
        {versionsPanel}
      </View>
    )
  } else {
    // ── Phone and iPad: section tabs, the list, dialogs ───────────────────────
    const sec = def.sections.find((s) => s.id === section)!
    body = (
      <View style={{ gap: 14, maxWidth: 720 }}>
        {saveLine}
        <Row gap={6}>{SECTIONS.map((s) => <Btn key={s.id} label={s.short} active={section === s.id} onPress={() => setSection(s.id)} />)}</Row>
        <View {...({ dataSet: { mfSec: section } } as object)} style={{ borderWidth: 1, borderRadius: theme.radius.panel, borderColor: cv('var(--border)', theme.colors.border) as any, backgroundColor: cv('var(--panel)', theme.colors.surface) as any, overflow: 'hidden' }}>
          {sec.fields.length === 0 && <Text style={{ padding: 16, fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any }}>No fields in {SECTIONS.find((x) => x.id === section)!.label} yet.</Text>}
          {sec.fields.map((f, i) => (
            <View key={f.id} {...({ dataSet: { mfRow: `${section}|${f.id}` } } as object)}
              style={{ flexDirection: 'row', alignItems: 'center', minHeight: 56, borderTopWidth: i ? 1 : 0, borderTopColor: cv('var(--border)', theme.colors.border) as any, opacity: drag?.id === f.id ? 0.4 : 1 }}>
              <Grip label={f.label} handle={handleProps(f.id)} />
              <Pressable onPress={() => setDialog({ kind: 'edit', field: f })} accessibilityRole="button"
                style={{ flex: 1, minWidth: 0, alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: 10, paddingRight: 16 }}>
                <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, fontFamily: SANS, fontSize: 15, color: cv('var(--fg)', FG) as any }}>{f.label}</Text>
                <TypeTag type={f.type} />
              </Pressable>
            </View>
          ))}
        </View>
        <Row gap={8}>
          <Btn label="+ ADD FIELD" disabled={count >= MAX_FIELDS} onPress={() => add(section)} testID="mf-add" />
          <Btn label="PREVIEW" onPress={() => setDialog({ kind: 'preview' })} />
        </Row>
        {phone && (
          <View style={{ padding: 14, borderWidth: 1, borderRadius: theme.radius.control, borderColor: cv('var(--border)', theme.colors.border) as any }}>
            <Text style={{ fontFamily: SANS, fontSize: 13, lineHeight: 19, color: cv('var(--muted)', MUTED) as any }}>Editing works best on a computer, but everything works here too. Changes save as you go.</Text>
          </View>
        )}
        {phone && !!saveText && <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>{saveText}</Text>}
        {phone && hasDraft && <Btn strong label={`PUBLISH VERSION ${nextVersion}`} onPress={() => { setPublishErr(null); setDialog({ kind: 'publish' }) }} />}
        {versionsPanel}
      </View>
    )
  }

  // The phone edit dialog works on a copy; SAVE applies it.
  const editing = dialog?.kind === 'edit' ? dialog.field : null
  const editingNow = editing ? findField(def, editing.id) : null

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', theme.colors.bg) as any }}>
      {header}
      <PageContainer>
        <Text style={{ ...CAPS_LABEL, textTransform: 'uppercase', color: cv('var(--muted)', theme.colors.textMid) as any }}>{status}</Text>
        {body}
      </PageContainer>

      <ModalSheet visible={!!editing} onClose={() => setDialog(null)} title="Edit Field"
        footer={editing && (
          <>
            <ModalBtn label="CANCEL" variant="secondary" onPress={() => setDialog(null)} />
            <ModalBtn label="SAVE" disabled={!!fieldProblem(editing)} onPress={() => {
              const orig = editingNow?.field.id ?? editing.id
              if (findField(def, orig)) editField(orig, editing)
              setDialog(null)
            }} />
          </>
        )}>
        {editing && (
          <>
            <EditField field={editing} onChange={(f) => setDialog({ kind: 'edit', field: f })} idNote={idNote(editing)} />
            <Row gap={6}>
              <Btn small label="MOVE UP" onPress={() => change(moveField(def, editing.id, -1))} />
              <Btn small label="MOVE DOWN" onPress={() => change(moveField(def, editing.id, 1))} />
              <Btn small label="DUPLICATE" disabled={count >= MAX_FIELDS} onPress={() => { change(duplicateField(def, editing.id).def); setDialog(null) }} />
              <Btn small label="DELETE" onPress={() => { change(removeField(def, editing.id)); setDialog(null) }} />
            </Row>
          </>
        )}
      </ModalSheet>

      <ModalSheet visible={dialog?.kind === 'preview'} onClose={() => setDialog(null)} title="Preview" closeButton>
        <FormPreview def={def} header="QUAL 12 · SAMPLE MATCH · RED 2" />
      </ModalSheet>

      {!!drag?.line && <DropLine line={drag.line} />}

      <ModalSheet visible={dialog?.kind === 'view'} onClose={() => setDialog(null)} title={dialog?.kind === 'view' ? `Version ${dialog.v.version}` : ''} closeButton>
        {dialog?.kind === 'view' && <FormPreview def={dialog.v.fields} header="QUAL 12 · SAMPLE MATCH · RED 2" />}
      </ModalSheet>

      <ModalSheet visible={dialog?.kind === 'restore'} onClose={() => !restoring && setDialog(null)} title={dialog?.kind === 'restore' ? `Restore Version ${dialog.v.version}?` : ''} error={restoreErr} busy={restoring}
        footer={dialog?.kind === 'restore' && <>
          <ModalBtn label="CANCEL" variant="secondary" disabled={restoring} onPress={() => setDialog(null)} />
          <ModalBtn label="RESTORE" loading={restoring} onPress={() => restore(dialog.v)} />
        </>}>
        {dialog?.kind === 'restore' && (
          <Text style={{ fontFamily: SANS, fontSize: 14, lineHeight: 21, color: cv('var(--fg)', FG) as any }}>
            The draft becomes a copy of version {dialog.v.version} ({fieldCount(dialog.v.fields)} {fieldCount(dialog.v.fields) === 1 ? 'field' : 'fields'}).{hasDraft ? ' The changes in your current draft are replaced.' : ''} Scouts keep version {mf.latest?.version} until you publish it as version {nextVersion}.
          </Text>
        )}
      </ModalSheet>

      <ModalSheet visible={dialog?.kind === 'discard'} onClose={() => !restoring && setDialog(null)} title="Discard Draft?" error={restoreErr} busy={restoring}
        footer={<>
          <ModalBtn label="CANCEL" variant="secondary" disabled={restoring} onPress={() => setDialog(null)} />
          <ModalBtn label="DISCARD DRAFT" variant="destructive" loading={restoring} onPress={discard} />
        </>}>
        <Text style={{ fontFamily: SANS, fontSize: 14, lineHeight: 21, color: cv('var(--fg)', FG) as any }}>
          The draft's changes are deleted and the editor goes back to version {mf.latest?.version}, the form scouts use now.
        </Text>
      </ModalSheet>

      <ModalSheet visible={dialog?.kind === 'publish'} onClose={() => !publishing && setDialog(null)} title={`Publish Version ${nextVersion}?`} error={publishErr} busy={publishing}
        footer={<>
          <ModalBtn label="CANCEL" variant="secondary" disabled={publishing} onPress={() => setDialog(null)} />
          <ModalBtn label={`PUBLISH VERSION ${nextVersion}`} loading={publishing} onPress={publish} />
        </>}>
        <Text style={{ fontFamily: SANS, fontSize: 14, lineHeight: 21, color: cv('var(--fg)', FG) as any }}>
          New scouting entries will use version {nextVersion} ({count} {count === 1 ? 'field' : 'fields'}). Entries already saved keep the version they were saved with, and a published version can't be changed; later edits become version {nextVersion + 1}.
        </Text>
      </ModalSheet>
    </View>
  )
}

type HandleProps = ReturnType<ReturnType<typeof useFieldDrag>['handleProps']>

/** The drag handle at the start of a row: six dots, grab cursor, no touch scrolling on it. */
function Grip({ label, handle }: { label: string; handle: HandleProps }) {
  if (!IS_WEB) return <View style={{ width: 12 }} />
  return (
    <View {...(handle as object)} accessibilityLabel={`Drag to reorder ${label || 'field'}`}
      style={{ width: 36, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center', cursor: 'grab', touchAction: 'none' } as any}>
      <GripIcon color={theme.colors.textMid} />
    </View>
  )
}

/** Where a dragged field will land. */
function DropLine({ line }: { line: NonNullable<DragState['line']> }) {
  return (
    <View pointerEvents="none" style={{ position: 'fixed', top: line.top, left: line.left, width: line.width, height: 2, borderRadius: theme.radius.full,
      backgroundColor: cv('var(--fg)', FG), zIndex: 1000 } as any} />
  )
}

function FieldRow({ section, field, selected, dragging, handle, onPress }: {
  section: SectionId; field: FormField; selected: boolean; dragging: boolean; handle: HandleProps; onPress: () => void
}) {
  const problem = fieldProblem(field)
  return (
    <View {...({ dataSet: { mfRow: `${section}|${field.id}` } } as object)}
      style={{ flexDirection: 'row', alignItems: 'center', minHeight: 48, borderWidth: 1, borderRadius: theme.radius.control, opacity: dragging ? 0.4 : 1,
        borderColor: selected ? cv('var(--fg)', FG) as any : cv('var(--border)', theme.colors.border) as any,
        backgroundColor: selected ? cv('var(--panel-raised)', theme.colors.surfaceAlt) as any : cv('var(--panel-inset)', theme.colors.inputBg) as any }}>
      <Grip label={field.label} handle={handle} />
      <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected }}
        style={{ flex: 1, minWidth: 0, alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: 10, paddingRight: 14 }}>
        <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, fontFamily: SANS, fontSize: 15, color: cv('var(--fg)', FG) as any }}>{field.label || 'Untitled'}</Text>
        {!!problem && <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', DANGER) as any }}>!</Text>}
        <TypeTag type={field.type} />
      </Pressable>
    </View>
  )
}
