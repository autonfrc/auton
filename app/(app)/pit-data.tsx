import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { ModalSheet, ModalTitle, ModalBody, ModalFooter, ModalError } from '../../components/ui/ModalSheet'
import { PageTitle } from '../../components/ui/PageTitle'
import { ChipPitData as Chip } from '../../components/ui/Chip'
import { MONO_DATA, MONO_LABEL, SANS, SANS_MED } from '../../lib/fonts'
// Pit Data — the read side of pit scouting.
//
// Renders the SAME page definitions pit-scout.tsx writes (lib/pitForm.ts), so
// a field added there shows up here with no change to this file. Nothing about
// the 16 pages is restated locally; that was the point of extracting pitForm.
//
// Three stores feed this screen:
//   pit_scouting          — one row per (team, target, event), the accordion list
//   our_robot             — one row per (team, season), the card at the top
//   team_strategic_notes  — page 16, joined per target team for the CSV
//
// Our Robot deliberately EXCLUDES page 16: a strategic assessment of your own
// robot is not a thing, and StrategicPage is keyed by target team anyway.
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Image,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native'
import { useSsrSafeWindowDimensions } from '../../lib/useHydrated'
import { router, useFocusEffect } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { useTeam } from '../../lib/useTeam'
import { useTeamModules } from '../../lib/teamModules'
import { accessOf } from '../../lib/access'
import { csvCell } from '../../lib/csv'
import { saveTextFile } from '../../lib/saveTextFile'
import { guardContent } from '../../lib/contentGuard'
import { useEventNames } from '../../lib/useEventNames'
import { LIGHTBOX_OVERLAY, theme } from '../../lib/theme'
import { PageContainer, Panel, SectionLabel, Spinner } from '../../components/ui'
import { SkeletonRows } from '../../components/ui/SkeletonRows'
import {
  PIT_PAGES, PHOTOS_PAGE, STRATEGIC_PAGE,
  type PitField,
} from '../../lib/pitForm'
import { PAGE_TITLE, titleInset } from '../../lib/pageHeader'
import { MotionModal } from '../../components/ui/MotionModal'
import { cv } from '../../lib/cv'
import { usePageLoading, usePageState } from '../../lib/pageState'

const IS_WEB = Platform.OS === 'web'

const BG          = '#1A1D23'
const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const MUTED_50    = MUTED + '80'
const BORDER      = '#2C3540'
const BORDER_STR  = '#3B4652'
const SURFACE_ALT = '#262E37'

/** Reserved key inside pit_scouting.data. Verified against lib/pitForm.ts —
 *  no preset field uses it, and custom keys are always `c_`-prefixed. */
const TAG_KEY = 'tag'
const DEFAULT_TAG = 'Unfiled'

type PitEntry = {
  id: string
  target_team_number: number
  event_key: string | null
  data: Record<string, string | boolean | number>
  photos: string[]
  updated_at: string
}

type OurRobot = {
  data: Record<string, string | boolean | number>
  photos: string[]
  updated_at: string
}

type StrategicRow = {
  target_team_number: number
  strength: string | null
  weakness: string | null
  issues: string | null
  compatibility: string | null
  notes: string | null
}

// ── Presentation helpers ──────────────────────────────────────────────────────

/** A value is "present" only if it would actually tell a reader something.
 *  Empty string, unset yes/no and a 0 slider are all absent — the spec says
 *  hide fields with no data, and 0 is this form's "unset" for a slider. */
function hasValue(v: unknown): boolean {
  if (v === null || v === undefined) return false
  if (typeof v === 'string') return v.trim() !== ''
  if (typeof v === 'number') return v > 0
  if (typeof v === 'boolean') return true
  return false
}

function displayValue(v: string | boolean | number): string {
  if (typeof v === 'boolean') return v ? 'Yes' : 'No'
  if (typeof v === 'number') return `${v} / 10`
  // Multi-select is stored comma-joined (Session A decision) — spaced out for
  // reading without changing what is stored.
  return String(v).split(',').join(', ')
}

function relativeDays(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime()
  const days = Math.floor(ms / 86400000)
  if (days <= 0) return 'Updated today'
  if (days === 1) return 'Updated 1 day ago'
  return `Updated ${days} days ago`
}


function CameraGlyph({ color }: { color: string }) {
  if (IS_WEB) {
    return React.createElement('svg', {
      width: 12, height: 12, viewBox: '0 0 24 24', fill: 'none',
      stroke: color, strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round',
    },
      React.createElement('path', { key: 'a', d: 'M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z' }),
      React.createElement('circle', { key: 'b', cx: 12, cy: 13, r: 4 }),
    )
  }
  return (
    <View style={{
      width: 12, height: 10, borderWidth: 1.2, borderColor: color, borderRadius: 2, // drawn icon
    }} />
  )
}

// ── Read-only page summary ────────────────────────────────────────────────────
// One collapsible section per page. Fields with no value are omitted entirely
// rather than rendered blank, so a sparsely-filled entry stays scannable.
function PageSection({ title, fields, data }: {
  title: string
  fields: PitField[]
  data: Record<string, string | boolean | number>
}) {
  const [open, setOpen] = useState(false)
  // 'readonly' fields (team number / name on page 1) are never written to data
  // by the form, so they can never be "present" here — filtered out rather
  // than left to always fail hasValue().
  const filled = fields.filter(f => f.type !== 'readonly' && hasValue(data[f.key]))
  if (filled.length === 0) return null

  return (
    <View style={{
      borderTopWidth: 1, borderTopColor: cv('var(--border)', BORDER) as any,
    }}>
      <Pressable
        onPress={() => setOpen(o => !o)}
        style={({ pressed }) => ({
          flexDirection: 'row', alignItems: 'center', gap: 8,
          paddingHorizontal: 16, paddingVertical: 11,
          backgroundColor: (pressed ? cv('var(--panel-raised)', SURFACE_ALT) : 'transparent') as any,
        })}
      >
        <Text style={{
          fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5,
          color: cv('var(--muted)', MUTED) as any, width: 18,
        }}>
          {open ? '−' : '+'}
        </Text>
        <Text style={{
          fontFamily: SANS, fontSize: 14, fontWeight: '600',
          color: cv('var(--fg)', FG) as any, flex: 1, minWidth: 0,
        }} numberOfLines={1}>
          {title}
        </Text>
        <Text style={{
          fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5,
          color: cv('var(--muted-50)', MUTED_50) as any,
        }}>
          {filled.length}
        </Text>
      </Pressable>

      {open && (
        <View style={{ paddingHorizontal: 16, paddingBottom: 14, gap: 10 }}>
          {filled.map(f => (
            <View key={f.key}>
              <Text style={{
                fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
                textTransform: 'uppercase', color: cv('var(--muted)', MUTED) as any,
              }}>
                {f.label}
              </Text>
              <Text style={{
                fontFamily: SANS, fontSize: 14, color: cv('var(--fg)', FG) as any, marginTop: 2,
              }}>
                {displayValue(data[f.key])}
              </Text>
            </View>
          ))}
        </View>
      )}
    </View>
  )
}

// ── Photo strip + lightbox ────────────────────────────────────────────────────
// Paths are private bucket objects, so each needs a signed URL. Resolved once
// per strip mount and held in state rather than re-signed on every render.
function PhotoStrip({ paths }: { paths: string[] }) {
  const [urls, setUrls] = useState<Record<string, string>>({})
  const [lightbox, setLightbox] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const out: Record<string, string> = {}
      for (const p of paths) {
        const { data } = await supabase.storage.from('team-files').createSignedUrl(p, 3600)
        if (data?.signedUrl) out[p] = data.signedUrl
      }
      if (!cancelled) setUrls(out)
    })()
    return () => { cancelled = true }
  }, [paths])

  if (paths.length === 0) return null

  return (
    <View style={{ paddingHorizontal: 16, paddingBottom: 14, gap: 8 }}>
      <Text style={{
        fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
        textTransform: 'uppercase', color: cv('var(--muted)', MUTED) as any,
      }}>
        Photos
      </Text>
      {/* Horizontal ScrollView is correct here — children are fixed-size
          images, not chips, so the contentContainer alignItems caveat in
          CLAUDE.md's chip-row rule does not apply. */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {paths.map(p => (
            <Pressable key={p} onPress={() => urls[p] && setLightbox(urls[p])}>
              {urls[p] ? (
                <Image
                  source={{ uri: urls[p] }}
                  style={{ width: 140, height: 105, borderRadius: theme.radius.control }}
                  resizeMode="cover"
                />
              ) : (
                <View style={{
                  width: 140, height: 105, borderRadius: theme.radius.control,
                  backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any,
                }} />
              )}
            </Pressable>
          ))}
        </View>
      </ScrollView>

      {/* Real <Image> on a plain backdrop — on web that is a real <img>, so
          right-click-save and long-press-save work with no extra code, exactly
          as the build-log lightbox does. */}
      <MotionModal visible={!!lightbox} onRequestClose={() => setLightbox(null)}>
        <Pressable
          style={{ flex: 1, backgroundColor: LIGHTBOX_OVERLAY, alignItems: 'center', justifyContent: 'center' }}
          onPress={() => setLightbox(null)}
        >
          {!!lightbox && (
            <Image
              source={{ uri: lightbox }}
              style={{ width: '90%', height: '90%' }}
              resizeMode="contain"
            />
          )}
        </Pressable>
      </MotionModal>
    </View>
  )
}

// ── Our Robot ─────────────────────────────────────────────────────────────────
function OurRobotCard({ robot, season, canWrite, onEdit }: {
  robot: OurRobot | null
  season: number
  canWrite: boolean
  onEdit: () => void
}) {
  const [open, setOpen] = useState(false)
  const data = robot?.data ?? {}

  // One-line summary from the two fields that actually identify a robot at a
  // glance. Falls back to the prompt when neither is filled in.
  const drive = typeof data.drive_type === 'string' ? data.drive_type : ''
  const role = typeof data.primary_role === 'string' ? data.primary_role : ''
  const summary = [drive, role].filter(Boolean).join(' · ')

  return (
    <Panel noPadBody>
      <Pressable
        onPress={() => setOpen(o => !o)}
        style={({ pressed }) => ({
          padding: 20,
          backgroundColor: (pressed ? cv('var(--panel-raised)', SURFACE_ALT) : 'transparent') as any,
        })}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{
              fontFamily: SANS, fontSize: 18, fontWeight: '700', letterSpacing: -0.2,
              color: cv('var(--fg)', FG) as any,
            }}>
              Our Robot
            </Text>
            <Text style={{
              fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5, textTransform: 'uppercase',
              color: cv('var(--muted)', MUTED) as any, marginTop: 2,
            }}>
              {`${season} Season`}
            </Text>
          </View>
          <Text style={{
            fontFamily: MONO_LABEL, fontSize: 14,
            color: cv('var(--muted)', MUTED) as any,
          }}>
            {open ? '−' : '+'}
          </Text>
        </View>

        {!open && (
          <Text style={{
            fontFamily: SANS, fontSize: 13,
            color: cv('var(--muted-50)', MUTED_50) as any, marginTop: 10,
          }} numberOfLines={1}>
            {summary || 'Tap to view your robot overview'}
          </Text>
        )}
      </Pressable>

      {open && (
        <>
          {canWrite && (
            <View style={{
              flexDirection: 'row', alignItems: 'flex-start',
              paddingHorizontal: 16, paddingBottom: 14,
            }}>
              <Chip label="EDIT" onPress={onEdit} />
            </View>
          )}
          {/* Pages 1-15 only. Page 16 is a strategic assessment OF ANOTHER
              TEAM — StrategicPage is keyed by target team, so it has no
              meaning pointed at your own robot. */}
          {PIT_PAGES.filter(p => p.page !== STRATEGIC_PAGE).map(p => (
            <PageSection
              key={p.page}
              title={p.title}
              fields={p.fields}
              data={data}
            />
          ))}
          {!!robot && robot.photos.length > 0 && (
            <View style={{ borderTopWidth: 1, borderTopColor: cv('var(--border)', BORDER) as any, paddingTop: 14 }}>
              <PhotoStrip paths={robot.photos} />
            </View>
          )}
          {!robot && (
            <View style={{ padding: 20, borderTopWidth: 1, borderTopColor: cv('var(--border)', BORDER) as any }}>
              <Text style={{
                fontFamily: SANS, fontSize: 13, color: cv('var(--muted-50)', MUTED_50) as any,
              }}>
                Nothing recorded for your robot yet
              </Text>
            </View>
          )}
        </>
      )}
    </Panel>
  )
}

// ── Scouted team entry ────────────────────────────────────────────────────────
function EntryCard({ entry, teamName, eventName, expanded, canWrite, onToggle, onEdit, onTag }: {
  entry: PitEntry
  teamName: string
  eventName: string
  expanded: boolean
  canWrite: boolean
  onToggle: () => void
  onEdit: () => void
  onTag: (t: string) => void
}) {
  const [editingTag, setEditingTag] = useState(false)
  const rawTag = entry.data[TAG_KEY]
  const tag = typeof rawTag === 'string' && rawTag.trim() ? rawTag : DEFAULT_TAG
  const [draft, setDraft] = useState(tag)

  return (
    <Panel noPadBody>
      <Pressable
        onPress={onToggle}
        style={({ pressed }) => ({
          padding: 16,
          backgroundColor: (pressed ? cv('var(--panel-raised)', SURFACE_ALT) : 'transparent') as any,
        })}
      >
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{
              fontFamily: MONO_DATA, fontSize: 20, fontWeight: '700', letterSpacing: -0.5,
              color: cv('var(--fg)', FG) as any,
            }}>
              {entry.target_team_number}
            </Text>
            {!!teamName && (
              <Text style={{
                fontFamily: SANS, fontSize: 14, color: cv('var(--fg)', FG) as any, marginTop: 1,
              }} numberOfLines={1}>
                {teamName}
              </Text>
            )}
            <Text style={{
              fontFamily: SANS_MED, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
              color: cv('var(--muted)', MUTED) as any, marginTop: 3,
            }} numberOfLines={1}>
              {eventName}
            </Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 6 }}>
              {entry.photos.length > 0 && (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  <CameraGlyph color={cv('var(--muted)', MUTED)} />
                  <Text style={{
                    fontFamily: SANS_MED, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
                    color: cv('var(--muted)', MUTED) as any,
                  }}>
                    {entry.photos.length}
                  </Text>
                </View>
              )}
              <Text style={{
                fontFamily: SANS_MED, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
                color: cv('var(--muted)', MUTED) as any,
              }}>
                {relativeDays(entry.updated_at)}
              </Text>
            </View>
          </View>

          {/* Tag. A nested Pressable, so its onPress stops propagation —
              otherwise editing the tag would also collapse the card. */}
          <View style={{ flexShrink: 0 }}>
            {editingTag ? (
              <TextInput
                style={[{
                  minWidth: 110, height: 30, paddingHorizontal: 8,
                  borderWidth: 1, borderRadius: theme.radius.control,
                  borderColor: cv('var(--fg)', FG) as any,
                  backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
                  color: cv('var(--fg)', theme.colors.textHi) as any, fontFamily: MONO_LABEL, fontSize: 11,
                }, IS_WEB && ({ outline: 'none' } as any)]}
                value={draft}
                onChangeText={setDraft}
                autoFocus
                maxLength={40}
                returnKeyType="done"
                // Saves on blur, per spec; submit blurs, so both routes land here.
                onBlur={() => { setEditingTag(false); onTag(draft.trim() || DEFAULT_TAG) }}
                onSubmitEditing={() => { setEditingTag(false); onTag(draft.trim() || DEFAULT_TAG) }}
              />
            ) : (
              <Pressable
                onPress={(e) => { e.stopPropagation(); setDraft(tag === DEFAULT_TAG ? '' : tag); setEditingTag(true) }}
                style={({ pressed }) => ({
                  paddingVertical: 4, paddingHorizontal: 8,
                  borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.tag,
                  borderColor: BUTTON_EDGE,
                  opacity: pressed ? 0.7 : 1,
                })}
              >
                <Text style={{
                  fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5,
                  color: (tag === DEFAULT_TAG
                    ? cv('var(--muted-50)', MUTED_50)
                    : cv('var(--fg)', FG)) as any,
                }} numberOfLines={1}>
                  {tag}
                </Text>
              </Pressable>
            )}
          </View>
        </View>
      </Pressable>

      {expanded && (
        <>
          {canWrite && (
            <View style={{
              flexDirection: 'row', alignItems: 'flex-start',
              paddingHorizontal: 16, paddingBottom: 14,
            }}>
              <Chip label="EDIT" onPress={onEdit} />
            </View>
          )}
          {PIT_PAGES.map(p => (
            <PageSection
              key={p.page}
              title={p.title}
              fields={p.fields}
              data={entry.data}
            />
          ))}
          {entry.photos.length > 0 && (
            <View style={{ borderTopWidth: 1, borderTopColor: cv('var(--border)', BORDER) as any, paddingTop: 14 }}>
              <PhotoStrip paths={entry.photos} />
            </View>
          )}
        </>
      )}
    </Panel>
  )
}

// ── Screen ────────────────────────────────────────────────────────────────────
export default function PitData() {
  const { width } = useSsrSafeWindowDimensions()
  const { currentTeamNumber, currentMembership } = useTeam()
  // Feature controls (202): pit data is changed only through Pit Scout, so
  // with Pit Scout off this page is read-only (the database agrees).
  const pitScoutOn = useTeamModules().isOn('scouting.pit_scout')
  const canWrite =
    accessOf(currentMembership).manageProjectsScouting && pitScoutOn
  const season = new Date().getFullYear()

  // Remembered in memory per user and team (lib/pageState.ts): a return visit
  // paints at once and the load below refreshes it (owner, 2026-11-27).
  const [entries, setEntries] = usePageState<PitEntry[]>('pitData:entries', [])
  const [robot, setRobot] = usePageState<OurRobot | null>('pitData:robot', null)
  const [strategic, setStrategic] = usePageState<StrategicRow[]>('pitData:strategic', [])
  const [names, setNames] = usePageState<Record<number, string>>('pitData:names', {})
  const [loading, setLoading] = usePageLoading('pitData')
  const [error, setError] = useState('')
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [eventFilter, setEventFilter] = useState<string>('all')
  const [filterOpen, setFilterOpen] = useState(false)

  const load = useCallback(async () => {
    if (!currentTeamNumber) return
    setLoading(true)
    setError('')

    const [entRes, robotRes, stratRes] = await Promise.all([
      supabase
        .from('pit_scouting')
        .select('id, target_team_number, event_key, data, photos, updated_at')
        .eq('team_number', currentTeamNumber)
        .order('updated_at', { ascending: false }),
      supabase
        .from('our_robot')
        .select('data, photos, updated_at')
        .eq('team_number', currentTeamNumber)
        .eq('season', season)
        .maybeSingle(),
      supabase
        .from('team_strategic_notes')
        .select('target_team_number, strength, weakness, issues, compatibility, notes')
        .eq('team_number', currentTeamNumber)
        .eq('season', season),
    ])

    if (entRes.error) { setError(entRes.error.message); setLoading(false); return }

    const rows = (entRes.data ?? []) as PitEntry[]
    setEntries(rows)
    setRobot((robotRes.data ?? null) as OurRobot | null)
    setStrategic((stratRes.data ?? []) as StrategicRow[])

    // Team names in one batch, not per card.
    const targets = [...new Set(rows.map(r => r.target_team_number))]
    if (targets.length > 0) {
      const { data: teamRows } = await supabase
        .from('teams').select('team_number, name').in('team_number', targets)
      const map: Record<number, string> = {}
      for (const t of (teamRows ?? []) as { team_number: number; name: string }[]) {
        map[t.team_number] = t.name
      }
      setNames(map)
    }
    setLoading(false)
  }, [currentTeamNumber, season])

  useFocusEffect(useCallback(() => { load() }, [load]))

  const eventKeys = useMemo(
    () => [...new Set(entries.map(e => e.event_key).filter(Boolean))] as string[],
    [entries],
  )
  const eventNames = useEventNames(currentTeamNumber, eventKeys)
  // Always fall back to the raw key — the lookup is async and can fail, and a
  // key is a poor label but an empty string is a broken one (useEventNames' own
  // documented rule).
  const eventLabel = (k: string | null) => (k ? (eventNames[k] || k) : 'No event')

  const visible = eventFilter === 'all'
    ? entries
    : entries.filter(e => (e.event_key ?? '') === eventFilter)

  // Tag writes only the one key it owns, merged over the existing data — a
  // whole-object write from this screen could clobber a concurrent form edit.
  async function saveTag(entry: PitEntry, tag: string) {
    if (!(await guardContent(tag))) return
    const next = { ...entry.data, [TAG_KEY]: tag }
    setEntries(list => list.map(e => (e.id === entry.id ? { ...e, data: next } : e)))
    const { error: e } = await supabase
      .from('pit_scouting').update({ data: next }).eq('id', entry.id)
    if (e) { setError(e.message); load() }
  }

  function editEntry(entry: PitEntry) {
    // Param names MUST be targetTeam/eventKey — pit-scout.tsx:405 reads exactly
    // those, and ?team=/?event= would leave target null and drop the user on
    // the team picker instead of the pre-filled form.
    router.push({
      pathname: '/(app)/pit-scout' as any,
      params: { targetTeam: String(entry.target_team_number), eventKey: entry.event_key ?? '' },
    })
  }

  // Web-only, matching scouting-data.tsx:733 exactly. A mobile share sheet
  // would need expo-sharing + expo-file-system, neither of which is a
  // dependency of this project — flagged rather than half-built.
  function exportCSV() {
    if (!IS_WEB || visible.length === 0) return

    const dataFields = PIT_PAGES
      .filter(p => p.page !== STRATEGIC_PAGE && p.page !== PHOTOS_PAGE)
      .flatMap(p => p.fields.filter(f => f.type !== 'readonly'))

    const header = [
      'Team Number', 'Team Name', 'Event', 'Tag', 'Photos Count', 'Last Updated',
      // Labels come from the page definitions, so a column header is always
      // the exact text the scout saw next to the box.
      ...dataFields.map(f => f.label),
      'Strategic Strength', 'Strategic Weakness', 'Strategic Issues',
      'Strategic Compatibility', 'Strategic Notes',
    ]

    const rows = visible.map(e => {
      const s = strategic.find(x => x.target_team_number === e.target_team_number)
      const tag = typeof e.data[TAG_KEY] === 'string' && (e.data[TAG_KEY] as string).trim()
        ? (e.data[TAG_KEY] as string)
        : DEFAULT_TAG
      return [
        String(e.target_team_number),
        names[e.target_team_number] ?? '',
        eventLabel(e.event_key),
        tag,
        String(e.photos.length),
        e.updated_at,
        ...dataFields.map(f => {
          const v = e.data[f.key]
          if (v === undefined || v === null || v === '') return ''
          if (typeof v === 'boolean') return v ? 'Yes' : 'No'
          // Comma-joined multi-selects export as stored, per the spec — the
          // quoting below keeps the commas inside one cell.
          return String(v)
        }),
        s?.strength ?? '', s?.weakness ?? '', s?.issues ?? '',
        s?.compatibility ?? '', s?.notes ?? '',
      ]
    })

    const csv = [header, ...rows]
      .map(row => row.map(cell => csvCell(cell)).join(','))
      .join('\n')
    saveTextFile(`pit-data-${eventFilter === 'all' ? 'all-events' : eventFilter}-${new Date().toISOString().slice(0, 10)}.csv`, csv)
  }

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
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
          <PageTitle title="Pit Data" crumbs={[{ label: 'COMPETITION', onPress: () => router.push('/(app)/competition' as any) }]} />
        </View>
        {canWrite && (
          <Chip
            label={width > 0 && width < 480 ? 'CSV' : 'EXPORT CSV'}
            onPress={exportCSV}
            // Shown but inert with nothing to export, and off-web where the
            // download path does not exist.
            disabled={!IS_WEB || visible.length === 0}
          />
        )}
      </View>

      <PageContainer>
        {!!error && (
          <Panel>
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any }}>{error}</Text>
          </Panel>
        )}

        <OurRobotCard
          robot={robot}
          season={season}
          canWrite={canWrite}
          // Reuses the pit-scout form in our_robot mode rather than a
          // second screen — same pages, same edit mode, different table.
          onEdit={() => router.push({
            pathname: '/(app)/pit-scout' as any,
            params: { mode: 'our_robot' },
          })}
        />

        <View>
          {/* The shared section label, as on every other page. */}
          <SectionLabel style={{ marginBottom: 10 }}>Scouted Teams</SectionLabel>

          {/* Event filter: only when there is more than one event to choose. */}
          {eventKeys.length > 1 && <View style={{ marginBottom: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
              <Chip
                label={(eventFilter === 'all' ? 'All Events' : eventLabel(eventFilter)).toUpperCase()}
                onPress={() => setFilterOpen(o => !o)}
              />
            </View>
            {filterOpen && (
              <View style={{
                marginTop: 8, borderWidth: 1, borderRadius: theme.radius.panel, overflow: 'hidden',
                borderColor: cv('var(--border)', BORDER) as any,
              }}>
                {[{ k: 'all', label: 'All Events' },
                  ...eventKeys.map(k => ({ k, label: eventLabel(k) }))].map((o, i, arr) => (
                  <Pressable
                    key={o.k}
                    onPress={() => { setEventFilter(o.k); setFilterOpen(false) }}
                    style={({ pressed }) => ({
                      paddingHorizontal: 14, paddingVertical: 12,
                      borderBottomWidth: i === arr.length - 1 ? 0 : 1,
                      borderBottomColor: cv('var(--border)', BORDER) as any,
                      backgroundColor: (pressed ? cv('var(--panel-raised)', SURFACE_ALT) : 'transparent') as any,
                    })}
                  >
                    <Text style={{
                      fontFamily: SANS, fontSize: 14,
                      color: (o.k === eventFilter ? cv('var(--fg)', FG) : cv('var(--muted)', MUTED)) as any,
                    }} numberOfLines={1}>
                      {o.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}
          </View>}

          {loading ? (
            <Panel noPadBody><SkeletonRows count={4} right /></Panel>
          ) : visible.length === 0 ? (
            <Panel>
              <Text style={{
                fontFamily: SANS, fontSize: 13, lineHeight: 19,
                color: cv('var(--muted)', MUTED) as any,
              }}>
                {entries.length === 0 ? 'No robots pit-scouted yet. Pit Scout interviews show up here, with a CSV export.' : 'No robots pit-scouted at this event.'}
              </Text>
              {entries.length === 0 && pitScoutOn && (
                <View style={{ flexDirection: 'row', marginTop: 12 }}>
                  <Chip label="PIT SCOUT" onPress={() => router.push('/(app)/pit-scout' as any)} />
                </View>
              )}
            </Panel>
          ) : (
            <View style={{ gap: 12 }}>
              {visible.map(e => (
                <EntryCard
                  key={e.id}
                  entry={e}
                  teamName={names[e.target_team_number] ?? ''}
                  eventName={eventLabel(e.event_key)}
                  expanded={expandedId === e.id}
                  canWrite={canWrite}
                  onToggle={() => setExpandedId(id => (id === e.id ? null : e.id))}
                  onEdit={() => editEntry(e)}
                  onTag={t => saveTag(e, t)}
                />
              ))}
            </View>
          )}
        </View>
      </PageContainer>
    </View>
  )
}
