import { BUTTON_EDGE, BUTTON_FILL, BUTTON_FILL_ACTIVE } from '../../../../lib/buttonStyles'
import { MonoChip } from '../../../../components/ui/MonoChip'
import { PageTitle } from '../../../../components/ui/PageTitle'
import { MONO_LABEL, SANS, BUTTON_TEXT } from '../../../../lib/fonts'
import { PAGE_TITLE, titleInset } from '../../../../lib/pageHeader'
﻿import React, { useCallback, useEffect, useState } from 'react'
import { Image, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import { useSsrSafeWindowDimensions } from '../../../../lib/useHydrated'
import { router, useFocusEffect } from 'expo-router'
import { supabase } from '../../../../lib/supabase'
import { FORMER_MEMBER } from '../../../../lib/formerMember'
import { useCachedCount } from '../../../../lib/skeletonCache'
import { useMyTeamBuildLog, type BuildLogEntry } from '../../../../lib/useBuildLog'
import { usePageState } from '../../../../lib/pageState'
import { useTeam } from '../../../../lib/useTeam'
import { accessOf } from '../../../../lib/access'
import { usePostMediaUrls } from '../../../../lib/postMedia'
import { readDC, writeDC } from '../../../../lib/dataCache'
import { theme } from '../../../../lib/theme'
import { CardGrid, EmptyNote, PageContainer, Panel, Spinner } from '../../../../components/ui'
import { BuildLogBody } from '../../../../components/ui/BuildLogBody'
import { BuildLogEditModal } from '../../../../components/ui/BuildLogEditModal'
import { ColorDot, INPUT_BASE, SANS_MED } from '../../projects'
import { cv } from '../../../../lib/cv'

const TEXT_LOW = '#636C78'

const IS_WEB = Platform.OS === 'web'


const BG          = '#1A1D23'
const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const BORDER      = '#2C3540'
const BORDER_STR  = '#3B4652'
const LIVE        = '#58A6FF'
const LIVE_40     = LIVE + '66'
const LIVE_10     = LIVE + '1A'
const PANEL_BG    = '#21282F'
const PANEL_INSET = '#161A20'
const MUTED_50    = MUTED + '80'

// Relative for the first 24 hours ("just now", "3h ago"), then an absolute date
// in the same format project/[id].tsx uses for its build-log rows ("Sep 12"),
// with the year added only once the entry is from an earlier year. The old
// version kept counting days forever ("400d ago").
function entryDate(iso: string): string {
  const then = new Date(iso)
  const diff = (Date.now() - then.getTime()) / 1000
  if (diff < 60)    return 'just now'
  if (diff < 3600)  return `${Math.floor(diff / 60)}m ago`
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`
  const sameYear = then.getFullYear() === new Date().getFullYear()
  return then.toLocaleDateString(
    undefined,
    sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' },
  )
}

function getInitials(
  firstName: string | null, lastName: string | null, displayName: string,
): string {
  if (firstName && lastName) return (firstName[0] + lastName[0]).toUpperCase()
  if (firstName) return firstName[0].toUpperCase()
  return displayName ? displayName[0].toUpperCase() : '?'
}

// ── Sub-components ─────────────────────────────────────────────────────────────


type ProfileInfo = {
  display_name: string; first_name: string | null
  last_name: string | null; avatar_url: string | null
}

type CardProps = {
  entry: BuildLogEntry
  expanded: boolean
  onPress: () => void
  /** Author, or a lead or mentor_admin (same gate as the detail page's edit). */
  canEdit: boolean
  onEdit: () => void
}

// Sub-team / meeting / project tags — a deleted target's id goes null (its
// FK's ON DELETE SET NULL, or for project_ids, migration 122's own
// projects-delete trigger) while its *_snapshot name is left in place, so
// "(deleted)" is just "name present, id null" — never a separate flag.
function TagChip({ label, deleted }: { label: string; deleted: boolean }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
      <ColorDot color={null} size={7} />
      <Text style={{
        fontFamily: SANS_MED, fontSize: 11, fontWeight: '500', letterSpacing: 0.5,
        color: cv('var(--muted)', MUTED) as any,
      }} numberOfLines={1}>
        {deleted ? `${label} (deleted)` : label}
      </Text>
    </View>
  )
}

function BuildLogCard({ entry, expanded, onPress, canEdit, onEdit }: CardProps) {
  const [hovered, setHovered] = useState(false)
  const { width: screenWidth } = useSsrSafeWindowDimensions()
  const isPhone = screenWidth <= 768
  // entry.media holds private-bucket storage paths; sign them for display. A
  // photo that can't be signed (or is still resolving) is simply not rendered.
  const photoUrls = usePostMediaUrls(entry.media).filter((u): u is string => !!u)
  const p = entry.profiles as ProfileInfo | null
  const initials = p ? getInitials(p.first_name, p.last_name, p.display_name) : '?'

  const tagChips: React.ReactNode[] = []
  if (entry.sub_team_name_snapshot) {
    tagChips.push(
      <TagChip key="st" label={entry.sub_team_name_snapshot} deleted={!entry.sub_team_id} />,
    )
  }
  if (entry.meeting_name_snapshot) {
    tagChips.push(
      <TagChip key="mt" label={entry.meeting_name_snapshot} deleted={!entry.meeting_id} />,
    )
  }
  ;(entry.project_name_snapshots ?? []).forEach((name, i) => {
    if (!name) return
    tagChips.push(
      <TagChip key={`p${i}`} label={name} deleted={!entry.project_ids?.[i]} />,
    )
  })

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => ({
        backgroundColor: (hovered || pressed)
          ? 'rgba(255,255,255,0.025)' as any
          : cv('var(--panel)', PANEL_BG) as any,
        borderWidth: 1,
        borderColor: cv('var(--border)', BORDER) as any,
        borderRadius: theme.radius.panel,
        overflow: 'hidden' as const,
        ...(IS_WEB ? {} : {
          shadowColor: '#000', shadowOffset: { width: 0, height: 4 },
          shadowOpacity: 0.4, shadowRadius: 8, elevation: 4,
        }),
      })}
      {...(IS_WEB ? {
        onMouseEnter: () => setHovered(true),
        onMouseLeave: () => setHovered(false),
      } : {})}
    >
      <View style={{
        flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between',
        paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6, gap: 8,
      }}>
        <Text style={{
          fontFamily: SANS, fontSize: 15, fontWeight: '600',
          color: cv('var(--fg)', FG) as any, flex: 1, minWidth: 0,
          lineHeight: 22,
        }} numberOfLines={3}>
          {entry.title}
        </Text>
        <Text style={{ fontFamily: MONO_LABEL, fontSize: 11, color: cv('var(--muted)', MUTED) as any }}>
          {expanded ? '︿' : '﹀'}
        </Text>
      </View>

      {tagChips.length > 0 && (
        <View style={{
          flexDirection: 'row', flexWrap: 'wrap', gap: 10,
          paddingHorizontal: 16, paddingBottom: 8,
        }}>
          {tagChips}
        </View>
      )}

      {!!entry.body && <BuildLogBody body={entry.body} collapsed={!expanded} />}

      {photoUrls.length > 0 && (
        photoUrls.length === 1
          ? (
            // Phone: full-bleed card image (already correct — unchanged).
            // iPad/desktop: same fixed 200x150 crop as the multi-photo row
            // below, instead of stretching to the card's full (much wider)
            // width at a fixed 220px height — that was the 10:1 ratio bug.
            <Image
              source={{ uri: photoUrls[0] }}
              style={isPhone
                ? { width: '100%', height: 220, marginBottom: 12 }
                : { width: 200, height: 150, borderRadius: theme.radius.control, marginLeft: 16, marginBottom: 12 }}
              resizeMode="cover"
            />
          ) : (
            <ScrollView
              horizontal showsHorizontalScrollIndicator={false}
              style={{ marginBottom: 12 }}
              contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}
            >
              {photoUrls.map((url, i) => (
                <Image key={i} source={{ uri: url }}
                  style={{ width: 200, height: 150, borderRadius: theme.radius.control }} resizeMode="cover" />
              ))}
            </ScrollView>
          )
      )}

      {/* Delete and the photo lightbox both still live on the detail page
          (build-log/[id].tsx) — expanding a card shows its content inline,
          but doesn't rebuild those there, so this is the one way back to
          them from the list. */}
      {expanded && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, paddingBottom: 10 }}>
          {canEdit && (
            <Pressable onPress={onEdit} hitSlop={4}>
              <Text style={{
                fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.4,
                color: cv('var(--muted)', MUTED) as any,
              }}>
                EDIT ENTRY
              </Text>
            </Pressable>
          )}
          <Pressable
            onPress={() => router.push({ pathname: '/build-log/[id]', params: { id: entry.id } })}
            hitSlop={4}
          >
            <Text style={{
              fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.4,
              color: cv('var(--muted)', MUTED) as any,
            }}>
              OPEN ↗
            </Text>
          </Pressable>
        </View>
      )}

      <View style={{
        flexDirection: 'row', alignItems: 'center',
        paddingHorizontal: 16, paddingVertical: 10,
        borderTopWidth: 1, borderTopColor: cv('var(--border)', BORDER) as any,
      }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, flex: 1, minWidth: 0 }}>
          {p && (
            <View style={{
              width: 20, height: 20, borderRadius: theme.radius.tag, flexShrink: 0,
              backgroundColor: cv('var(--live-10)', LIVE_10) as any,
              borderWidth: 1, borderColor: cv('var(--live-40)', LIVE_40) as any,
              alignItems: 'center', justifyContent: 'center',
            }}>
              <Text style={{ fontFamily: MONO_LABEL, fontSize: 9, fontWeight: '600', color: cv('var(--live)', LIVE) as any }}>
                {initials}
              </Text>
            </View>
          )}
          <Text style={{
            fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.4,
            color: cv('var(--muted)', MUTED) as any,
          }} numberOfLines={1}>
            {p?.display_name ?? FORMER_MEMBER} · {entryDate(entry.created_at)}
          </Text>
        </View>
      </View>
    </Pressable>
  )
}

// Mirrors BuildLogCard's real structure — title+expand-glyph row, a tag-chip
// row, body lines, then the author/time footer (no right-side elements: the
// real footer only ever has the left-aligned author chip).
function SkeletonCard() {
  return (
    <View style={{
      backgroundColor: cv('var(--panel)', PANEL_BG) as any,
      borderWidth: 1, borderColor: cv('var(--border)', theme.colors.border) as any, borderRadius: theme.radius.panel, overflow: 'hidden',
    }}>
      <View style={{
        flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
        paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6, gap: 8,
      }}>
        <View style={{ height: 16, width: '72%', backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag }} />
        <View style={{ height: 13, width: 13, backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag }} />
      </View>
      <View style={{ flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingBottom: 8 }}>
        <View style={{ height: 11, width: 70, backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag }} />
        <View style={{ height: 11, width: 90, backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag }} />
      </View>
      <View style={{ paddingHorizontal: 16, paddingBottom: 12, gap: 5 }}>
        <View style={{ height: 13, backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag }} />
        <View style={{ height: 13, width: '58%', backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag }} />
      </View>
      <View style={{
        paddingHorizontal: 16, paddingVertical: 10,
        borderTopWidth: 1, borderTopColor: cv('var(--border)', theme.colors.border) as any,
      }}>
        <View style={{ height: 11, width: 130, backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag }} />
      </View>
    </View>
  )
}

// ── Screen ─────────────────────────────────────────────────────────────────────

// Entries open in place, so cards align to the top rather than stretch.
function EntriesFrame({ gridded, children }: { gridded: boolean; children: React.ReactNode }) {
  return gridded ? <CardGrid align="start">{children}</CardGrid> : <>{children}</>
}

export default function BuildLogIndex() {
  const { width: pageWidth } = useSsrSafeWindowDimensions()
  // Collections rule (owner, 2026-11-12): entries are a card grid from 768px.
  const gridded = Platform.OS === 'web' && pageWidth >= 768
  // Filter, search and the sub-team list are remembered (lib/pageState.ts).
  const [subTeamFilter, setSubTeamFilter] = usePageState<string | null>('buildlog:subTeam', null, { persist: true })
  const [query, setQuery] = usePageState('buildlog:query', '')
  const [subTeams, setSubTeams] = usePageState<{ id: string; name: string }[]>('buildlog:subTeams', [])
  const { currentMembership, currentTeamNumber, loading: teamLoading } = useTeam()
  const [skeletonCount, persistCount] = useCachedCount('buildlog:' + (currentTeamNumber ?? 'x'))

  useEffect(() => {
    if (!currentTeamNumber) return
    let cancelled = false
    supabase
      .from('sub_teams')
      .select('id, name')
      .eq('team_number', currentTeamNumber)
      .order('name', { ascending: true })
      .then(({ data }) => {
        if (!cancelled) setSubTeams((data ?? []) as { id: string; name: string }[])
      })
    return () => { cancelled = true }
  }, [currentTeamNumber])

  const canPost =
    accessOf(currentMembership).manageProjectsScouting

  const [userId, setUserId]               = useState<string | null>(null)
  const [cachedCanPost, setCachedCanPost] = useState<boolean | null>(null)
  const [editingEntry, setEditingEntry]   = useState<BuildLogEntry | null>(null)

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setUserId(session?.user?.id ?? null)
    })
  }, [])

  useEffect(() => {
    if (!userId || !currentTeamNumber) return
    readDC<boolean>(userId, currentTeamNumber, 'canPost').then(v => { if (v !== null) setCachedCanPost(v) })
  }, [userId, currentTeamNumber])

  useEffect(() => {
    if (teamLoading || !userId || !currentTeamNumber) return
    writeDC(userId, currentTeamNumber, 'canPost', canPost)
  }, [teamLoading, canPost, userId, currentTeamNumber])

  const showNewBtn = teamLoading ? cachedCanPost !== false : canPost

  const { entries, loading, error, hasMore, reload, loadMore } = useMyTeamBuildLog(currentTeamNumber)
  useFocusEffect(useCallback(() => { reload() }, [reload]))
  useEffect(() => { if (!loading) persistCount(entries.length) }, [loading, entries.length])

  // Already newest-first (useMyTeamBuildLog orders by created_at desc) —
  // filtering below narrows the list without touching that order.
  const q = query.trim().toLowerCase()
  const filtered = entries.filter(e => {
    if (subTeamFilter && e.sub_team_id !== subTeamFilter) return false
    if (!q) return true
    const haystack = [
      e.title, e.body, e.meeting_name_snapshot, e.sub_team_name_snapshot,
      ...(e.project_name_snapshots ?? []),
    ].filter(Boolean).join(' ').toLowerCase()
    return haystack.includes(q)
  })

  // Tapping a card expands it in place (full body, untruncated) rather than
  // navigating — per spec, this page has no per-project filtering and no
  // per-entry route of its own to push to. Several can be open at once.
  const [expandedIds, setExpandedIds] = usePageState<Set<string>>('buildlog:expanded', () => new Set())
  function toggleExpanded(id: string) {
    setExpandedIds(prev => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  }

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>

      {/* Header */}
      <View style={{
        minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10, flexShrink: 0,
        flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
        borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
      }}>
        {/* Phone: the title starts after the ‹ / ☰, at the same x as every page. */}
        <View style={{ flex: 1, minWidth: 0, paddingLeft: titleInset(pageWidth) }}>
          <PageTitle title="Build Logs" crumbs={[{ label: 'PROJECTS', onPress: () => router.push('/(app)/projects' as any) }]} />
        </View>
        {showNewBtn && (
          <MonoChip
            label="+ NEW LOG"
            // C10: the page's primary action (the strong-border, --fg tier).
            active
            onPress={() => router.push('/build-log/new')}
            disabled={!canPost}
          />
        )}
      </View>

      {/* Search + filter chips + entry list — all inside PageContainer so left
          edges align. No per-project filtering on this page (per spec) —
          every team entry is always listed unless narrowed by search or the
          sub-team filter below. */}
      <PageContainer>

        {/* Search — title, body, meeting/sub-team/project tag names all match. */}
        <TextInput
          style={[INPUT_BASE, { height: 44, borderColor: cv('var(--border)', BORDER) as any }]}
          value={query}
          onChangeText={setQuery}
          placeholder="Search title, meeting, project…"
          placeholderTextColor={cv('var(--muted)', theme.colors.textMid) as any}
          autoCapitalize="none"
          autoCorrect={false}
        />

        {/* Sub-team filter — the only filter besides search (per spec). */}
        {subTeams.length > 0 && (
          <Panel noPadBody>
            <View style={{
              flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start',
              gap: 6, paddingHorizontal: 16, paddingVertical: 12,
            }}>
              {subTeams.map(st => {
                const active = subTeamFilter === st.id
                return (
                  <Pressable
                    key={st.id}
                    onPress={() => setSubTeamFilter(active ? null : st.id)}
                    style={({ pressed }) => ({
                      paddingVertical: 3, paddingHorizontal: 8,
                      borderWidth: 1, borderRadius: theme.radius.tag,
                      borderColor: active ? cv('var(--border-str)', BORDER_STR) as any : BUTTON_EDGE,
                      backgroundColor: ((active) ? BUTTON_FILL_ACTIVE : BUTTON_FILL) as any,
                      opacity: pressed ? 0.7 : 1,
                    })}
                  >
                    <Text style={{
                      ...BUTTON_TEXT,
                      color: active ? cv('var(--fg)', FG) as any : cv('var(--muted)', MUTED) as any,
                    }}>
                      {st.name.toUpperCase()}
                    </Text>
                  </Pressable>
                )
              })}
            </View>
          </Panel>
        )}

        {/* Entries */}
        {(loading && entries.length === 0) || teamLoading ? (
          <EntriesFrame gridded={gridded}>
          {Array.from({ length: skeletonCount || 3 }).map((_, i) => (
            <SkeletonCard key={i} />
          ))}
          </EntriesFrame>
        ) : filtered.length === 0 ? (
          <Panel>
            {!!error
              ? <EmptyNote label="COULDN'T LOAD" text={error} />
              : subTeamFilter || query.trim()
              ? <EmptyNote label="NO MATCHING ENTRIES" text="Try another search or sub-team." />
              : <EmptyNote label="NO ENTRIES YET" text="Write the first one with + NEW LOG, or from a meeting's Write Build Log button." />}
          </Panel>
        ) : (
          <>
            <EntriesFrame gridded={gridded}>
            {filtered.map(entry => (
              <BuildLogCard
                key={entry.id}
                entry={entry}
                expanded={expandedIds.has(entry.id)}
                onPress={() => toggleExpanded(entry.id)}
                canEdit={canPost || entry.author_id === userId}
                onEdit={() => setEditingEntry(entry)}
              />
            ))}
            </EntriesFrame>
            {!!editingEntry && (
              <BuildLogEditModal
                entry={editingEntry}
                onClose={() => setEditingEntry(null)}
                onSaved={() => { setEditingEntry(null); reload() }}
              />
            )}
            {loading ? (
              <View style={{ paddingVertical: 16, alignItems: 'center' }}>
                <Spinner size="small" />
              </View>
            ) : hasMore ? (
              <Pressable
                onPress={loadMore}
                style={({ pressed }) => ({
                  paddingVertical: 10, alignItems: 'center',
                  borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control,
                  borderColor: BUTTON_EDGE,
                  opacity: pressed ? 0.7 : 1,
                })}
              >
                <Text style={{
                  ...BUTTON_TEXT,
                  color: cv('var(--muted)', MUTED) as any,
                }}>
                  LOAD MORE
                </Text>
              </Pressable>
            ) : null}
          </>
        )}

      </PageContainer>
    </View>
  )
}
