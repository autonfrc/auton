import { BUTTON_EDGE, BUTTON_FILL } from '../../lib/buttonStyles'
import { ModalSheet, ModalTitle, ModalBody, ModalFooter, ModalError } from '../../components/ui/ModalSheet'
import { PageTitle } from '../../components/ui/PageTitle'
import { MONO_LABEL, SANS } from '../../lib/fonts'
// Team files and links, organised by where they belong.
//
// Replaces the flat two-section screen this used to be (uploaded files +
// teams.links). The hierarchy is General → each sub-team → each project inside
// that sub-team → Unassigned Projects, and it only became buildable once
// something actually wrote context='sub_team' and context='projects' — before
// that every section below General would have been permanently empty.
//
// CONTEXT MAP, and what is deliberately excluded:
//   'general' / 'team' / 'files'  → General. 'files' is register-file's own
//                                   default, so every file uploaded before
//                                   contexts existed lands here rather than
//                                   disappearing from the screen.
//   'sub_team' + context_id       → that sub-team
//   'projects' + context_id       → that project
//   'pit_scouting' / 'our_robot'  → skipped: competition data, shown in Pit Data
//   'budget_funding' / 'budget_expenses' → skipped: financial receipts
//   'ideas'                       → skipped: shown on the idea card itself
import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Linking,
  Modal,
  Platform,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native'
import { useSsrSafeWindowDimensions } from '../../lib/useHydrated'
import { router, useFocusEffect } from 'expo-router'
import { supabase } from '../../lib/supabase'
import { useTeam } from '../../lib/useTeam'
import { accessOf } from '../../lib/access'
import { guardContent } from '../../lib/contentGuard'
import { theme } from '../../lib/theme'
import { CardGrid, EmptyNote, FileRow, FileUpload, PageContainer, Panel, Spinner } from '../../components/ui'
import { SkeletonRows } from '../../components/ui/SkeletonRows'
import { type TeamFile } from '../../lib/teamFiles'
import {
  ActionChip, FieldLabel, INPUT_BASE, ModalBtn, SANS_MED,
  type TeamLink,
} from './projects'
import { PAGE_TITLE, titleInset } from '../../lib/pageHeader'
import { usePageLoading, usePageState } from '../../lib/pageState'
import { cv } from '../../lib/cv'

const IS_WEB = Platform.OS === 'web'

const BG          = '#1A1D23'
const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const MUTED_50    = MUTED + '80'
const TEXT_LOW    = '#636C78'
const BORDER      = '#2C3540'
const BORDER_STR  = '#3B4652'
const SURFACE_ALT = '#262E37'

/** Contexts this screen never shows — each has its own home. */
const HIDDEN_CONTEXTS = ['pit_scouting', 'our_robot', 'budget_funding', 'budget_expenses', 'ideas']
/** Contexts that mean "team-wide", including register-file's legacy default. */
const GENERAL_CONTEXTS = ['general', 'team', 'files']

type ProjectLite = { id: string; title: string; sub_team_id: string | null }
type SubTeamLite = { id: string; name: string; color: string | null }
type ProjLink = { id: string; project_id: string; label: string | null; url: string; created_at: string }
// migration 100. sub_teams!inner(team_number) mirrors project_links' own
// projects!inner(team_number) join above — sub_team_links carries no
// team_number of its own either.
type SubTeamLinkLite = { id: string; sub_team_id: string; label: string | null; url: string; created_at: string }

/** One accordion. `link*` fields say where a new link would go. */
type Section = {
  key: string
  label: string
  color: string | null
  files: TeamFile[]
  links: { id: string; label: string; url: string; created_at: string; kind: 'team' | 'project' | 'sub_team'; index?: number }[]
  uploadContext: string
  uploadContextId: string | null
  canAddLink: boolean
  projectId?: string
  /** Set on sub-team sections only — tells handleAddLink which table a new
   *  link belongs in (sub_team_links, migration 100). */
  subTeamId?: string
}

function domainOf(url: string): string {
  try {
    return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

function openUrl(url: string) {
  Linking.openURL(/^https?:\/\//i.test(url) ? url : `https://${url}`)
}

function fmtDay(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}


// ── Link row ──────────────────────────────────────────────────────────────────
function LinkRow({ link, canWrite, last, onRemove }: {
  link: Section['links'][number]
  canWrite: boolean
  last: boolean
  onRemove: () => void
}) {
  const [hovered, setHovered] = useState(false)
  return (
    <Pressable
      onPress={() => openUrl(link.url)}
      style={({ pressed }) => ({
        flexDirection: 'row', alignItems: 'center', gap: 10,
        paddingHorizontal: 16, paddingVertical: 12,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: cv('var(--border)', BORDER) as any,
        backgroundColor: (hovered || pressed ? cv('var(--panel-raised)', SURFACE_ALT) : 'transparent') as any,
      })}
      {...(IS_WEB ? { onMouseEnter: () => setHovered(true), onMouseLeave: () => setHovered(false) } : null)}
    >
      <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5, width: 34, color: cv('var(--muted)', MUTED) as any }}>LINK</Text>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{
          fontFamily: SANS, fontSize: 14, fontWeight: '500', color: cv('var(--fg)', FG) as any,
        }} numberOfLines={1}>
          {link.label || domainOf(link.url)}
        </Text>
        <Text style={{
          fontFamily: SANS_MED, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
          color: cv('var(--muted)', MUTED) as any, marginTop: 2,
        }} numberOfLines={1}>
          {`${domainOf(link.url)} · ${fmtDay(link.created_at)}`}
        </Text>
      </View>
      {canWrite && (
        <Pressable
          // No confirmation: a link is two fields to re-add, unlike a file,
          // whose bytes are gone for good.
          onPress={(e) => { e.stopPropagation(); onRemove() }}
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
    </Pressable>
  )
}

// ── Add link modal ────────────────────────────────────────────────────────────
function AddLinkModal({ onClose, onSave }: {
  onClose: () => void
  onSave: (label: string, url: string) => Promise<string | null>
}) {
  const [label, setLabel] = useState('')
  const [url, setUrl] = useState('')
  const [focused, setFocused] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const trimmed = url.trim()

  async function go() {
    if (!trimmed) return
    setSaving(true)
    const err = await onSave(label.trim(), trimmed)
    setSaving(false)
    if (err) { setError(err); return }
    onClose()
  }

  return (
    <ModalSheet visible={true} onClose={onClose}
      footer={<><ModalBtn label="CANCEL" variant="secondary" onPress={onClose} />
            <ModalBtn label="ADD" onPress={go} disabled={!trimmed || saving} loading={saving} /></>}
      title="Add Link"
    >
          <FieldLabel>URL</FieldLabel>
          <TextInput
            style={[INPUT_BASE, { height: 44, borderColor: focused === 'u' ? cv('var(--fg)', theme.colors.textHi) as any : cv('var(--border-str)', theme.colors.borderHighlight) as any }]}
            value={url}
            onChangeText={t => { setUrl(t); setError('') }}
            onFocus={() => setFocused('u')}
            onBlur={() => setFocused(null)}
            placeholder="drive.google.com/…"
            placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            autoFocus
          />
          <FieldLabel>Label (optional)</FieldLabel>
          <TextInput
            style={[INPUT_BASE, { height: 44, borderColor: focused === 'l' ? cv('var(--fg)', theme.colors.textHi) as any : cv('var(--border-str)', theme.colors.borderHighlight) as any }]}
            value={label}
            onChangeText={setLabel}
            onFocus={() => setFocused('l')}
            onBlur={() => setFocused(null)}
            placeholder="Team Drive, Robot CAD…"
            placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
            maxLength={60}
            returnKeyType="done"
            onSubmitEditing={go}
          />
          {!!error && (
            <ModalError>{error}</ModalError>
          )}
</ModalSheet>
  )
}

// ── Accordion ─────────────────────────────────────────────────────────────────
function SectionAccordion({ section, canWrite, teamNumber, onChanged, onAddLink, onRemoveLink }: {
  section: Section
  canWrite: boolean
  teamNumber: number
  onChanged: () => void
  onAddLink: (s: Section) => void
  onRemoveLink: (s: Section, link: Section['links'][number]) => void
}) {
  // General (team-wide storage) starts open so its upload button is in view;
  // with no files yet it was the only way to add the team's first file.
  const [open, setOpen] = useState(section.key === 'general')
  const count = section.files.length + section.links.length

  return (
    <Panel noPadBody>
      <Pressable
        onPress={() => setOpen(o => !o)}
        style={({ pressed }) => ({
          flexDirection: 'row', alignItems: 'center', gap: 10,
          paddingHorizontal: 16, paddingVertical: 14,
          backgroundColor: (pressed ? cv('var(--panel-raised)', SURFACE_ALT) : 'transparent') as any,
        })}
      >
        {!!section.color && (
          <View style={{ width: 8, height: 8, borderRadius: theme.radius.full, backgroundColor: section.color, flexShrink: 0 }} />
        )}
        <Text style={{
          fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
          color: cv('var(--fg)', FG) as any, flex: 1, minWidth: 0,
        }} numberOfLines={1}>
          {section.label}
        </Text>
        <Text style={{
          fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.5,
          color: cv('var(--muted)', MUTED) as any,
        }}>
          {count}
        </Text>
        <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any }}>
          {open ? '−' : '+'}
        </Text>
      </Pressable>

      {open && (
        <>
          {canWrite && (
            <View style={{
              flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8,
              paddingHorizontal: 16, paddingBottom: 12,
              borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
            }}>
              <FileUpload
                teamNumber={teamNumber}
                context={section.uploadContext}
                contextId={section.uploadContextId ?? undefined}
                chipVariant
                chipStyle="white"
                onUploaded={onChanged}
                onError={() => {}}
              />
              {section.canAddLink && (
                <ActionChip label="+ ADD LINK" onPress={() => onAddLink(section)} />
              )}
            </View>
          )}

          {section.files.map((f, i) => (
            <FileRow
              key={f.id}
              file={f}
              onDeleted={onChanged}
            />
          ))}
          {section.links.map((l, i) => (
            <LinkRow
              key={l.id}
              link={l}
              canWrite={canWrite}
              last={i === section.links.length - 1}
              onRemove={() => onRemoveLink(section, l)}
            />
          ))}
        </>
      )}
    </Panel>
  )
}

// ── Screen ────────────────────────────────────────────────────────────────────
// Collections rule (owner, 2026-11-12): a card grid from 768px; sections open in
// place, so cards align to the top rather than stretch.
function SectionsFrame({ gridded, children }: { gridded: boolean; children: React.ReactNode }) {
  return gridded ? <CardGrid align="start">{children}</CardGrid> : <View style={{ gap: 12 }}>{children}</View>
}

export default function Files() {
  const { width } = useSsrSafeWindowDimensions()
  const gridded = Platform.OS === 'web' && width >= 768
  const { currentTeamNumber, currentMembership, loading: teamLoading } = useTeam()
  const canWrite =
    accessOf(currentMembership).manageProjectsScouting

  // Remembered per user and team (lib/pageState.ts): a revisit paints the
  // last lists at once and refreshes them in the background.
  const [files, setFiles] = usePageState<TeamFile[]>('files:files', [], { persist: true })
  const [projLinks, setProjLinks] = usePageState<ProjLink[]>('files:projLinks', [], { persist: true })
  const [teamLinks, setTeamLinks] = usePageState<TeamLink[]>('files:teamLinks', [], { persist: true })
  const [subTeams, setSubTeams] = usePageState<SubTeamLite[]>('files:subTeams', [], { persist: true })
  const [projects, setProjects] = usePageState<ProjectLite[]>('files:projects', [], { persist: true })
  const [subTeamLinks, setSubTeamLinks] = usePageState<SubTeamLinkLite[]>('files:subTeamLinks', [], { persist: true })
  const [loading, setLoading] = usePageLoading('files', { persist: true })
  const [error, setError] = useState('')
  const [addLinkTo, setAddLinkTo] = useState<Section | null>(null)

  const load = useCallback(async () => {
    if (!currentTeamNumber) return
    setLoading(true)
    setError('')

    // Six reads in parallel. project_links/sub_team_links have no
    // team_number of their own, so each is scoped by an inner join on its
    // parent (projects / sub_teams) — the same shape the BOARD view uses
    // for project_tasks.
    const [fileRes, subRes, projRes, linkRes, subLinkRes, teamRes] = await Promise.all([
      supabase.from('team_files').select('*')
        .eq('team_number', currentTeamNumber)
        .not('context', 'in', `(${HIDDEN_CONTEXTS.join(',')})`)
        .order('created_at', { ascending: false }),
      supabase.from('sub_teams').select('id, name, color')
        .eq('team_number', currentTeamNumber).order('name'),
      supabase.from('projects').select('id, title, sub_team_id')
        .eq('team_number', currentTeamNumber).order('title'),
      supabase.from('project_links')
        .select('id, project_id, label, url, created_at, projects!inner(team_number)')
        .eq('projects.team_number', currentTeamNumber),
      // migration 100.
      supabase.from('sub_team_links')
        .select('id, sub_team_id, label, url, created_at, sub_teams!inner(team_number)')
        .eq('sub_teams.team_number', currentTeamNumber),
      supabase.from('teams').select('links').eq('team_number', currentTeamNumber).single(),
    ])

    if (fileRes.error) { setError(fileRes.error.message); setLoading(false); return }

    setFiles((fileRes.data ?? []) as TeamFile[])
    setSubTeams((subRes.data ?? []) as SubTeamLite[])
    setProjects((projRes.data ?? []) as ProjectLite[])
    setProjLinks((linkRes.data ?? []) as unknown as ProjLink[])
    setSubTeamLinks((subLinkRes.data ?? []) as unknown as SubTeamLinkLite[])
    setTeamLinks(((teamRes.data as any)?.links ?? []) as TeamLink[])
    setLoading(false)
  }, [currentTeamNumber])

  useFocusEffect(useCallback(() => { load() }, [load]))

  // ── Build the hierarchy ────────────────────────────────────────────────────
  const sections = useMemo<Section[]>(() => {
    const out: Section[] = []

    // General — team-wide files plus teams.links. teams.links is a jsonb array
    // with no ids, so the array INDEX is its identity for removal.
    out.push({
      key: 'general',
      label: 'General',
      color: null,
      files: files.filter(f => GENERAL_CONTEXTS.includes(f.context)),
      links: teamLinks.map((l, i) => ({
        id: `team-${i}`,
        label: l.label,
        url: l.url,
        // teams.links carries no timestamp; the row still needs one for the
        // shared shape, so it shows the domain only rather than a fake date.
        created_at: '',
        kind: 'team' as const,
        index: i,
      })),
      uploadContext: 'general',
      // context_id is a UUID column and a team number is an int, so team-wide
      // files carry null rather than the team number.
      uploadContextId: null,
      canAddLink: true,
    })

    const projLinksFor = (pid: string) =>
      projLinks.filter(l => l.project_id === pid).map(l => ({
        id: l.id,
        label: l.label ?? '',
        url: l.url,
        created_at: l.created_at,
        kind: 'project' as const,
      }))

    // migration 100 — closes the gap the removed comment here used to flag
    // ("no store exists for a sub-team link").
    const subTeamLinksFor = (stId: string) =>
      subTeamLinks.filter(l => l.sub_team_id === stId).map(l => ({
        id: l.id,
        label: l.label ?? '',
        url: l.url,
        created_at: l.created_at,
        kind: 'sub_team' as const,
      }))

    for (const st of subTeams) {
      out.push({
        key: `st-${st.id}`,
        label: st.name,
        color: st.color,
        files: files.filter(f => f.context === 'sub_team' && f.context_id === st.id),
        links: subTeamLinksFor(st.id),
        uploadContext: 'sub_team',
        uploadContextId: st.id,
        canAddLink: true,
        subTeamId: st.id,
      })
      for (const pr of projects.filter(x => x.sub_team_id === st.id)) {
        out.push({
          key: `pr-${pr.id}`,
          label: `${st.name} › ${pr.title}`,
          color: st.color,
          files: files.filter(f => f.context === 'projects' && f.context_id === pr.id),
          links: projLinksFor(pr.id),
          uploadContext: 'projects',
          uploadContextId: pr.id,
          canAddLink: true,
          projectId: pr.id,
        })
      }
    }

    for (const pr of projects.filter(x => !x.sub_team_id)) {
      out.push({
        key: `un-${pr.id}`,
        label: `Unassigned › ${pr.title}`,
        color: null,
        files: files.filter(f => f.context === 'projects' && f.context_id === pr.id),
        links: projLinksFor(pr.id),
        uploadContext: 'projects',
        uploadContextId: pr.id,
        canAddLink: true,
        projectId: pr.id,
      })
    }

    // Only sections with something in them — except General, which always
    // shows so there is always somewhere to put a team-wide file.
    return out.filter(s => s.key === 'general' || s.files.length + s.links.length > 0)
  }, [files, teamLinks, subTeams, projects, projLinks, subTeamLinks])

  const totalItems = files.length + teamLinks.length + projLinks.length + subTeamLinks.length

  async function handleAddLink(section: Section, label: string, url: string): Promise<string | null> {
    if (!currentTeamNumber) return 'No team.'
    // Only the label is prose; the URL is not filtered.
    if (!(await guardContent(label))) return 'Link not saved.'
    if (section.key === 'general') {
      const next = [...teamLinks, { url, label: label || url }]
      const { error: e } = await supabase
        .from('teams').update({ links: next }).eq('team_number', currentTeamNumber)
      if (e) return e.message
      setTeamLinks(next)
      return null
    }
    const { data: { user } } = await supabase.auth.getUser()
    if (section.subTeamId) {
      // migration 100.
      const { error: e } = await supabase.from('sub_team_links').insert({
        sub_team_id: section.subTeamId,
        label: label || null,
        url,
        created_by: user?.id ?? null,
      })
      if (e) return e.message
      load()
      return null
    }
    if (!section.projectId) return 'This section cannot hold links.'
    const { error: e } = await supabase.from('project_links').insert({
      project_id: section.projectId,
      label: label || null,
      url,
      created_by: user?.id ?? null,
    })
    if (e) return e.message
    load()
    return null
  }

  async function handleRemoveLink(section: Section, link: Section['links'][number]) {
    if (link.kind === 'team') {
      if (!currentTeamNumber || link.index === undefined) return
      const prev = teamLinks
      // Splice by INDEX, not by url: two links may legitimately point at the
      // same place under different labels, and a url filter would remove both.
      const next = teamLinks.filter((_, i) => i !== link.index)
      setTeamLinks(next)
      const { error: e } = await supabase
        .from('teams').update({ links: next }).eq('team_number', currentTeamNumber)
      if (e) { setError(e.message); setTeamLinks(prev) }
      return
    }
    if (link.kind === 'sub_team') {
      const prev = subTeamLinks
      setSubTeamLinks(list => list.filter(l => l.id !== link.id))
      const { error: e } = await supabase.from('sub_team_links').delete().eq('id', link.id)
      if (e) { setError(e.message); setSubTeamLinks(prev) }
      return
    }
    const prev = projLinks
    setProjLinks(list => list.filter(l => l.id !== link.id))
    const { error: e } = await supabase.from('project_links').delete().eq('id', link.id)
    if (e) { setError(e.message); setProjLinks(prev) }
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
          <PageTitle title="Files & Links" crumbs={[{ label: 'PROJECTS', onPress: () => router.push('/(app)/projects' as any) }]} />
        </View>
      </View>

      <PageContainer>
        {!!error && (
          <Panel>
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--danger)', theme.colors.danger) as any }}>{error}</Text>
          </Panel>
        )}

        {loading || teamLoading ? (
          <Panel noPadBody><SkeletonRows count={3} right /></Panel>
        ) : totalItems === 0 && !canWrite ? (
          <Panel>
            <EmptyNote label="NO FILES OR LINKS" text="Files and links added to the team or to a project show up here." />
          </Panel>
        ) : (
          <SectionsFrame gridded={gridded}>
            {sections.map(s => (
              <SectionAccordion
                key={s.key}
                section={s}
                canWrite={canWrite}
                teamNumber={currentTeamNumber!}
                onChanged={load}
                onAddLink={setAddLinkTo}
                onRemoveLink={handleRemoveLink}
              />
            ))}
          </SectionsFrame>
        )}
      </PageContainer>

      {!!addLinkTo && (
        <AddLinkModal
          onClose={() => setAddLinkTo(null)}
          onSave={(label, url) => handleAddLink(addLinkTo, label, url)}
        />
      )}
    </View>
  )
}
