import { BUTTON_EDGE, BUTTON_FILL, BUTTON_FILL_ACTIVE } from '../../../lib/buttonStyles'
import { ModalSheet } from '../../../components/ui/ModalSheet'
import { PageTitle } from '../../../components/ui/PageTitle'
import { H1 } from '../../../lib/a11y'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native'
import { useSsrSafeWindowDimensions } from '../../../lib/useHydrated'
import { router, useFocusEffect } from 'expo-router'
import { supabase } from '../../../lib/supabase'
import { useTeam } from '../../../lib/useTeam'
import { accessOf, isAdultRole } from '../../../lib/access'
import { guardContent, guardContentError } from '../../../lib/contentGuard'
import { theme } from '../../../lib/theme'
import { Spinner } from '../../../components/ui'
import { PAGE_TITLE, titleInset } from '../../../lib/pageHeader'
import { MotionModal } from '../../../components/ui/MotionModal'
import { SHEET_SCROLL_WEB } from '../../../components/ui/Modal'
import { cv } from '../../../lib/cv'
import { usePageLoading, usePageState } from '../../../lib/pageState'

const PAGE_HEADER_HEIGHT = theme.layout.pageHeaderHeight  // 72 — shared with sidebar divider
const IS_WEB = Platform.OS === 'web'
const MONO      = theme.fonts.mono      // MonaspaceKrypton_400Regular
const MONO_BOLD = theme.fonts.monoBold  // MonaspaceNeon_700Bold
const SANS      = theme.fonts.sans      // MonaSans_400Regular


const BG          = '#1A1D23'
const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const BORDER      = '#2C3540'
const BORDER_STR  = '#3B4652'
const LIVE        = '#58A6FF'
const PANEL       = '#21282F'
const PANEL_INSET = '#161A20'
const DANGER      = '#CC3333'

const MUTED_40 = MUTED + '66'
const LIVE_10  = LIVE  + '1A'
const LIVE_40  = LIVE  + '66'

// Drafting-paper background — web only, near-invisible monochrome 24px grid.
// Stroke #1D2024 is 2-3 steps above bg (#1A1D23) with NO extra blue — keeps
// the lines visible on close inspection without casting any color tint.
const GRID_BG_URI =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24'%3E" +
  "%3Cpath d='M 24 0 L 0 0 0 24' fill='none' stroke='%231D2024' stroke-width='0.5' stroke-opacity='0.65'/%3E%3C/svg%3E"

const nativePanelStyle = {
  backgroundColor: PANEL,
  borderWidth: 1 as const,
  borderColor: BORDER,
  borderRadius: theme.radius.panel,
  overflow: 'hidden' as const,
  shadowColor: '#000',
  shadowOffset: { width: 0, height: 4 },
  shadowOpacity: 0.45,
  shadowRadius: 10,
  elevation: 5,
}

// ── Types ─────────────────────────────────────────────────────────────────────

type IdeaCard = {
  id: string
  team_number: number
  name: string
  notes: string | null
  is_general: boolean
  link_count: number
  comment_count: number
  created_by: string | null
  created_at: string
}

type PermMember = {
  user_id: string
  display_name: string
  role: string
  /** An adult or a manage_projects_scouting holder: always an editor, no grant needed. */
  implicit: boolean
  has_edit: boolean
}

function cardMeta(card: IdeaCard): string {
  const parts: string[] = []
  if (card.link_count > 0)    parts.push(`${card.link_count} LINK${card.link_count !== 1 ? 'S' : ''}`)
  if (card.comment_count > 0) parts.push(`${card.comment_count} COMMENT${card.comment_count !== 1 ? 'S' : ''}`)
  return parts.join(' · ')
}

// ── Card tiles ────────────────────────────────────────────────────────────────

function CardTile({ card, cardW }: { card: IdeaCard; cardW: number }) {
  const onPress = () => router.push(`/(app)/ideas/${card.id}` as any)
  const meta = cardMeta(card)

  const body = (
    <View style={{ padding: 16, gap: 8 }}>
      {/* Title row + GENERAL chip */}
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
        <Text
          style={{
            fontFamily: SANS, fontSize: 15, fontWeight: '600',
            color: cv('var(--fg)', FG) as any,
            flex: 1, lineHeight: 22,
          }}
          numberOfLines={2}
        >
          {card.name}
        </Text>
        {card.is_general && (
          <View style={{
            paddingHorizontal: 6, paddingVertical: 2, borderRadius: theme.radius.tag, borderWidth: 1,
            borderColor: cv('var(--live-40)', LIVE_40) as any,
            backgroundColor: cv('var(--live-10)', LIVE_10) as any,
            flexShrink: 0,
          }}>
            <Text style={{ fontFamily: MONO, fontSize: 10, letterSpacing: 0.5, color: cv('var(--live)', LIVE) as any }}>
              GENERAL
            </Text>
          </View>
        )}
      </View>
      {/* Notes excerpt */}
      {!!card.notes && (
        <Text
          style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any, lineHeight: 18 }}
          numberOfLines={2}
        >
          {card.notes}
        </Text>
      )}
      {/* Counts — bottom of card */}
      {!!meta && (
        <Text style={{ fontFamily: MONO, fontSize: 11, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any, marginTop: 'auto' as any }}>
          {meta}
        </Text>
      )}
    </View>
  )

  if (IS_WEB) {
    return React.createElement('div', { className: 'panel idea-card', onClick: onPress }, body)
  }
  return (
    <Pressable
      style={({ pressed }) => [nativePanelStyle, { width: cardW, opacity: pressed ? 0.7 : 1 }]}
      onPress={onPress}
    >
      {body}
    </Pressable>
  )
}

function SkeletonCard({ cardW }: { cardW: number }) {
  const body = (
    <View style={{ padding: 16, gap: 12 }}>
      <View style={{ height: 15, width: '60%', backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag }} />
      <View style={{ height: 13, width: '88%', backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag }} />
      <View style={{ height: 13, width: '55%', backgroundColor: cv('var(--skeleton-fill)', theme.colors.skeletonFill) as any, borderRadius: theme.radius.tag }} />
    </View>
  )
  if (IS_WEB) return React.createElement('div', { className: 'panel' }, body)
  return <View style={[nativePanelStyle, { width: cardW }]}>{body}</View>
}

// ── Main screen ───────────────────────────────────────────────────────────────

export default function IdeasBoard() {
  const { currentTeamNumber, currentMembership, loading: teamLoading } = useTeam()
  const { width: screenWidth } = useSsrSafeWindowDimensions()

  const [userId, setUserId]     = useState<string | null>(null)
  // Remembered in memory per user and team (lib/pageState.ts): a return visit
  // paints at once and the load below refreshes it (owner, 2026-11-27).
  const [cards, setCards]       = usePageState<IdeaCard[]>('ideas:cards', [])
  const [loading, setLoading]   = usePageLoading('ideas')
  const [error, setError]       = useState<string | null>(null)
  const [isEditor, setIsEditor] = useState(false)
  const [isAdmin, setIsAdmin]   = useState(false)

  const [newCardModal, setNewCardModal] = useState(false)
  const [newCardName, setNewCardName]   = useState('')
  const [creating, setCreating]         = useState(false)
  const [createError, setCreateError]   = useState<string | null>(null)

  const [permModal, setPermModal]     = useState(false)
  const [permMembers, setPermMembers] = useState<PermMember[]>([])
  const [permLoading, setPermLoading] = useState(false)
  const [permSaving, setPermSaving]   = useState<string | null>(null)
  const [permError, setPermError]     = useState<string | null>(null)

  const loadedRef = useRef(false)

  // Grid sizing — sidebar width matches BottomNav breakpoints
  const sidebarW  = screenWidth >= 1100 ? 180 : screenWidth >= 860 ? 64 : 0
  const contentW  = screenWidth - sidebarW
  const H_PAD     = 24
  const GAP       = 16
  const COLS      = contentW >= 680 ? 2 : 1
  const cardW     = (contentW - H_PAD * 2 - GAP * (COLS - 1)) / COLS

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setUserId(data.user?.id ?? null))
  }, [])

  useEffect(() => {
    const role = currentMembership?.role
    const ideasAccess = accessOf(currentMembership)
    // Edit grants are adults-only (idea_members RLS, migration 148).
    setIsAdmin(ideasAccess.isAdult)
    // Implicit editors: adults and holders of manage_projects_scouting (is_idea_editor()).
    if (ideasAccess.isAdult || ideasAccess.manageProjectsScouting) { setIsEditor(true); return }
    if (!userId || !currentTeamNumber || !role) return
    supabase
      .from('idea_members')
      .select('user_id')
      .eq('team_number', currentTeamNumber)
      .eq('user_id', userId)
      .maybeSingle()
      .then(({ data }) => setIsEditor(!!data))
  }, [currentMembership?.role, userId, currentTeamNumber])

  const loadCards = useCallback(async () => {
    if (!currentTeamNumber) return
    setLoading(true)
    setError(null)
    const { data, error: err } = await supabase
      .from('idea_cards')
      .select('*')
      .eq('team_number', currentTeamNumber)
      .order('is_general', { ascending: false })
      .order('created_at', { ascending: true })
    setLoading(false)
    loadedRef.current = true
    if (err) { setError(err.message); return }
    setCards((data ?? []) as IdeaCard[])
  }, [currentTeamNumber])

  useEffect(() => {
    if (!teamLoading && !currentTeamNumber) setLoading(false)
  }, [teamLoading, currentTeamNumber])

  useFocusEffect(useCallback(() => { loadCards() }, [loadCards]))

  async function handleCreate() {
    const name = newCardName.trim()
    if (!name || !currentTeamNumber || !userId) return
    if (!(await guardContent(name))) return
    setCreating(true)
    setCreateError(null)
    const { data, error: err } = await supabase
      .from('idea_cards')
      .insert({ team_number: currentTeamNumber, name, created_by: userId })
      .select()
      .single()
    setCreating(false)
    if (err) { setCreateError(guardContentError(err) ? null : err.message); return }
    setNewCardModal(false)
    setNewCardName('')
    router.push(`/(app)/ideas/${data.id}` as any)
  }

  async function loadPermissions() {
    if (!currentTeamNumber) return
    setPermLoading(true)
    setPermError(null)
    const [membersRes, editorsRes] = await Promise.all([
      supabase
        .from('team_members')
        .select('user_id, role, perm_manage_projects_scouting, profiles!user_id(display_name)')
        .eq('team_number', currentTeamNumber)
        .neq('role', 'pending_mentor'),
      supabase
        .from('idea_members')
        .select('user_id')
        .eq('team_number', currentTeamNumber),
    ])
    setPermLoading(false)
    if (membersRes.error) { setPermError(membersRes.error.message); return }
    const editSet = new Set((editorsRes.data ?? []).map((e) => e.user_id))
    // Implicit editors, matching is_idea_editor(): adults and manage_projects_scouting holders.
    const isImplicitEditor = (m: { role: string; perm_manage_projects_scouting?: boolean }) =>
      isAdultRole(m.role) || m.perm_manage_projects_scouting === true
    const list: PermMember[] = ((membersRes.data ?? []) as any[])
      .map((m) => ({
        user_id:      m.user_id,
        display_name: (m.profiles as { display_name: string } | null)?.display_name ?? 'Unknown',
        role:         m.role,
        implicit:     isImplicitEditor(m),
        has_edit:     isImplicitEditor(m) || editSet.has(m.user_id),
      }))
      // Adults first, then students — each tier alphabetical by display name.
      .sort((a, b) => {
        const tierOf = (role: string) => role === 'team_admin' ? 0 : role === 'mentor' ? 1 : 2
        const tierDiff = tierOf(a.role) - tierOf(b.role)
        if (tierDiff !== 0) return tierDiff
        return a.display_name.localeCompare(b.display_name)
      })
    setPermMembers(list)
  }

  async function toggleEdit(member: PermMember) {
    if (!currentTeamNumber || member.implicit) return
    setPermSaving(member.user_id)
    const { error: err } = member.has_edit
      ? await supabase.from('idea_members').delete().eq('team_number', currentTeamNumber).eq('user_id', member.user_id)
      : await supabase.from('idea_members').insert({ team_number: currentTeamNumber, user_id: member.user_id, granted_by: userId })
    setPermSaving(null)
    if (!err) {
      setPermMembers((prev) =>
        prev.map((m) => m.user_id === member.user_id ? { ...m, has_edit: !member.has_edit } : m)
      )
    } else {
      setPermError(err.message)
    }
  }

  // Grants edit to every member who doesn't already have it (mentor_admin/lead
  // are already implicit editors and are skipped — no idea_members row needed).
  async function giveEveryoneEditAccess() {
    if (!currentTeamNumber) return
    const targets = permMembers.filter((m) => !m.has_edit)
    if (targets.length === 0) return
    setPermSaving('__all__')
    const { error: err } = await supabase.from('idea_members').insert(
      targets.map((m) => ({ team_number: currentTeamNumber, user_id: m.user_id, granted_by: userId })),
    )
    setPermSaving(null)
    if (!err) {
      setPermMembers((prev) => prev.map((m) => ({ ...m, has_edit: true })))
    } else {
      setPermError(err.message)
    }
  }

  const showSkeleton = (loading || teamLoading) && cards.length === 0

  // CSS grid on web: auto-fill at minmax(360px, 1fr) gives exactly 2 cols on the
  // standard sidebar+content layout (~1200px content area) without JS math.
  // No horizontal padding here — mobile edge spacing is handled once, at the
  // root, by BottomNav.tsx's sidebar-less content wrapper. Card left edge
  // aligns with chat channel rows on desktop, per the locked edge-to-edge
  // panel convention.
  const webGridStyle = {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(360px, 1fr))',
    gap: '16px',
    paddingTop: '20px',
    paddingBottom: '48px',
  } as React.CSSProperties

  const nativeGridStyle = {
    flexDirection: 'row' as const,
    flexWrap: 'wrap' as const,
    alignItems: 'flex-start' as const,
    gap: GAP,
    paddingTop: 20,
    paddingBottom: 48,
  }

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
      {/* ── Page header — height shared with sidebar divider ── */}
      <View style={{
        height: PAGE_HEADER_HEIGHT,
        flexShrink: 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        borderBottomWidth: 1,
        borderBottomColor: cv('var(--border)', BORDER) as any,
      }}>
        <View style={{ flex: 1, minWidth: 0, paddingLeft: titleInset(screenWidth) }}>
          <PageTitle title="Ideas" parent={{ label: 'Projects', href: '/projects' }} />
        </View>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {isAdmin && (
            <Pressable
              style={({ pressed }) => [{
                minHeight: 44, justifyContent: 'center',
                paddingVertical: 5, paddingHorizontal: 10,
                borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control,
                borderColor: BUTTON_EDGE,
                opacity: pressed ? 0.7 : 1,
              }]}
              onPress={() => { setPermModal(true); loadPermissions() }}
            >
              <Text style={{ fontFamily: MONO, fontSize: 10, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>
                PERMISSIONS
              </Text>
            </Pressable>
          )}
          {isEditor && (
            <Pressable
              style={({ pressed }) => [{
                minHeight: 44, justifyContent: 'center',
                paddingVertical: 5, paddingHorizontal: 10,
                borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.control,
                // Primary action CTA — neutral bordered mono chip, never blue.
                // --live is reserved for status/live signals (see CLAUDE.md).
                borderColor: cv('var(--border-str)', BORDER_STR) as any,
                opacity: pressed ? 0.7 : 1,
              }]}
              onPress={() => { setNewCardModal(true); setNewCardName(''); setCreateError(null) }}
            >
              <Text style={{ fontFamily: MONO, fontSize: 10, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--fg)', FG) as any }}>
                + NEW CARD
              </Text>
            </Pressable>
          )}
        </View>
      </View>

      {/* ── Drafting-paper canvas ── */}
      {/* Three-layer backgroundImage: H-vignette + V-vignette on top of grid.
          Gradients use var(--bg) at edges → opaque over grid; transparent in
          centre → grid shows through. background-color fills gaps between lines. */}
      <View style={[
        { flex: 1, backgroundColor: cv('var(--bg)', BG) as any },
        IS_WEB && ({
          backgroundImage: [
            'linear-gradient(to right, var(--bg) 0, transparent 48px, transparent calc(100% - 48px), var(--bg) 100%)',
            'linear-gradient(to bottom, var(--bg) 0, transparent 48px, transparent calc(100% - 48px), var(--bg) 100%)',
            `url("${GRID_BG_URI}")`,
          ].join(', '),
        } as any),
      ]}>


        {!!error && (
          <View style={{ margin: 16, padding: 12, borderWidth: 1, borderColor: DANGER, borderRadius: theme.radius.panel }}>
            <Text style={{ fontFamily: SANS, fontSize: 13, color: DANGER }}>{error}</Text>
          </View>
        )}

        <ScrollView
          {...({ dataSet: { wsPage: '1' } } as object)}
          showsVerticalScrollIndicator={false}
          contentContainerStyle={IS_WEB ? undefined : nativeGridStyle}
        >
          {showSkeleton ? (
            IS_WEB
              ? React.createElement('div', { style: webGridStyle as any },
                  Array.from({ length: 4 }).map((_, i) => <SkeletonCard key={i} cardW={cardW} />))
              : Array.from({ length: 4 }).map((_, i) => <SkeletonCard key={i} cardW={cardW} />)
          ) : cards.length === 0 && loadedRef.current ? (
            <View style={{ paddingTop: 64, alignItems: 'center', gap: 8 }}>
              <Text style={{ fontFamily: MONO, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, textTransform: 'uppercase', color: MUTED + '80' }}>
                No Cards Yet
              </Text>
              <Text style={{ fontFamily: SANS, fontSize: 13, color: MUTED + '99', textAlign: 'center' }}>
                {isEditor ? 'Use + NEW CARD to create the first idea.' : 'Editors can add cards here.'}
              </Text>
            </View>
          ) : IS_WEB ? (
            React.createElement('div', { style: webGridStyle as any },
              cards.map(card => <CardTile key={card.id} card={card} cardW={cardW} />))
          ) : (
            cards.map(card => <CardTile key={card.id} card={card} cardW={cardW} />)
          )}
        </ScrollView>
      </View>

      {/* ── New Card modal ── */}
      <ModalSheet visible={newCardModal} onClose={() => setNewCardModal(false)} title="New Card" footer={<>
            <Pressable
              style={({ pressed }) => [MODAL_BTN_GHOST, pressed && { opacity: 0.7 }]}
              onPress={() => setNewCardModal(false)}
            >
              <Text style={MODAL_BTN_GHOST_LABEL}>Cancel</Text>
            </Pressable>
            <Pressable
              style={({ pressed }) => [MODAL_BTN_PRIMARY, (pressed || creating) && { opacity: 0.7 }]}
              onPress={handleCreate}
              disabled={creating}
            >
              <Text style={MODAL_BTN_PRIMARY_LABEL}>{creating ? 'Creating…' : 'Create'}</Text>
            </Pressable>
      </>}>
            <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any, lineHeight: 18, marginBottom: 14 }}>
              Give your idea a short name — add notes, links, and files after.
            </Text>
            <TextInput
              style={[INPUT, IS_WEB && ({ outline: 'none' } as any)]}
              placeholder="Card name"
              placeholderTextColor={MUTED_40}
              value={newCardName}
              onChangeText={setNewCardName}
              autoFocus
              maxLength={100}
              returnKeyType="done"
              onSubmitEditing={handleCreate}
            />
            {!!createError && <Text style={{ fontFamily: SANS, fontSize: 12, color: DANGER, marginTop: 6 }}>{createError}</Text>}
      </ModalSheet>

      {/* ── Permissions modal ── */}
      <ModalSheet visible={permModal} onClose={() => setPermModal(false)} title="Board Permissions" sheetStyle={{ width: 420 }} footer={<>
            <Pressable
              style={({ pressed }) => [MODAL_BTN_PRIMARY, pressed && { opacity: 0.7 }]}
              onPress={() => setPermModal(false)}
            >
              <Text style={MODAL_BTN_PRIMARY_LABEL}>Save</Text>
            </Pressable>
      </>}>
            <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--muted)', MUTED) as any, lineHeight: 18, marginBottom: 14 }}>
              Mentors and leads always have edit access. Read-only members can view everything.
            </Text>
            {!permLoading && permMembers.some((m) => !m.has_edit) && (
              <Pressable
                style={({ pressed }) => [{
                  alignSelf: 'flex-start', marginBottom: 14,
                  paddingVertical: 6, paddingHorizontal: 12, borderRadius: theme.radius.control, borderWidth: 1, backgroundColor: BUTTON_FILL,
                  borderColor: cv('var(--border-str)', BORDER_STR) as any,
                  opacity: pressed || permSaving === '__all__' ? 0.6 : 1,
                }]}
                onPress={giveEveryoneEditAccess}
                disabled={!!permSaving}
              >
                {permSaving === '__all__'
                  ? <Spinner size="small" />
                  : <Text style={{ fontFamily: MONO, fontSize: 11, fontWeight: '600', letterSpacing: 0.5, color: cv('var(--fg)', FG) as any }}>
                      GIVE EVERYONE EDIT ACCESS
                    </Text>
                }
              </Pressable>
            )}
            {permLoading ? (
              <Spinner style={{ paddingVertical: 24 }} />
            ) : (
              <View>
                {!!permError && <Text style={{ fontFamily: SANS, fontSize: 12, color: DANGER, marginBottom: 8 }}>{permError}</Text>}
                {permMembers.map((m) => (
                  <View key={m.user_id} style={{
                    flexDirection: 'row', alignItems: 'center', gap: 12,
                    paddingVertical: 12,
                    borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
                  }}>
                    <View style={{ flex: 1, gap: 3 }}>
                      <Text style={{ fontFamily: SANS, fontSize: 14, fontWeight: '500', color: cv('var(--fg)', FG) as any }}>
                        {m.display_name}
                      </Text>
                      <Text style={{ fontFamily: MONO, fontSize: 10, letterSpacing: 0.5, color: cv('var(--muted)', MUTED) as any }}>
                        {m.role.replace('_', ' ').toUpperCase()}
                      </Text>
                    </View>
                    {m.implicit ? (
                      <View style={{
                        paddingVertical: 4, paddingHorizontal: 10, borderRadius: theme.radius.tag, borderWidth: 1,
                        borderColor: cv('var(--border-str)', BORDER_STR) as any,
                        backgroundColor: 'transparent',
                      }}>
                        <Text style={{ fontFamily: MONO, fontSize: 10, letterSpacing: 0.5, color: cv('var(--fg)', FG) as any }}>
                          ALWAYS EDIT
                        </Text>
                      </View>
                    ) : (
                      <Pressable
                        style={({ pressed }) => [{
                          paddingVertical: 4, paddingHorizontal: 10, borderRadius: theme.radius.tag, borderWidth: 1,
                          minWidth: 60, alignItems: 'center' as const,
                          borderColor: m.has_edit ? cv('var(--border-str)', BORDER_STR) as any : BUTTON_EDGE,
                          backgroundColor: ((m.has_edit) ? BUTTON_FILL_ACTIVE : BUTTON_FILL) as any,
                          opacity: pressed || permSaving === m.user_id ? 0.6 : 1,
                        }]}
                        onPress={() => toggleEdit(m)}
                        disabled={!!permSaving}
                      >
                        {permSaving === m.user_id
                          ? <Spinner size="small" />
                          : <Text style={{ fontFamily: MONO, fontSize: 10, letterSpacing: 0.5, color: m.has_edit ? cv('var(--fg)', FG) as any : cv('var(--muted)', MUTED) as any }}>
                              {m.has_edit ? 'EDIT' : 'READ'}
                            </Text>
                        }
                      </Pressable>
                    )}
                  </View>
                ))}
              </View>
            )}
      </ModalSheet>
    </View>
  )
}

// ── Shared modal primitives ───────────────────────────────────────────────────

const OVERLAY = {
  flex: 1,
  backgroundColor: 'rgba(0,0,0,0.6)',
  justifyContent: 'center' as const,
  alignItems: 'center' as const,
}

const DIALOG = {
  // Never taller than the screen; scrolls instead (live feedback 2026-11-10).
  ...SHEET_SCROLL_WEB,
  backgroundColor: cv('var(--panel)', '#21282F'),
  borderTopWidth: 1,
  borderBottomWidth: 1,
  borderLeftWidth: 1,
  borderRightWidth: 1,
  borderTopColor: cv('var(--border-str)', '#3B4652'),
  borderBottomColor: '#0F1218',
  borderLeftColor: cv('var(--border)', '#2C3540'),
  borderRightColor: cv('var(--border)', '#2C3540'),
  borderRadius: theme.radius.panel,
  padding: 24,
  width: 380,
}

const INPUT = {
  backgroundColor: cv('var(--panel-inset)', '#161A20'),
  borderWidth: 1,
  borderColor: cv('var(--border)', '#2C3540'),
  borderRadius: theme.radius.control,
  color: cv('var(--fg)', '#E7ECF2'),
  padding: 12,
  fontFamily: theme.fonts.sans,
  fontSize: 14,
}

// Modal action chips — bordered, sharp corners, never the old white-pill Button.
const MODAL_BTN = {
  flex: 1,
  alignItems: 'center' as const,
  paddingVertical: 12,
  borderWidth: 1,
  borderRadius: theme.radius.control,
}
const MODAL_BTN_LABEL = {
  fontFamily: theme.fonts.mono,
  fontSize: 13,
  fontWeight: '600' as const,
  letterSpacing: 1.0,
}
const MODAL_BTN_GHOST = { ...MODAL_BTN, borderColor: cv('var(--border)', '#2C3540') }
const MODAL_BTN_GHOST_LABEL = { ...MODAL_BTN_LABEL, color: cv('var(--muted)', '#8A9099') }
// Primary is not a live/status signal — neutral bordered chip, distinguished
// from ghost only by a stronger border and brighter text, never blue.
const MODAL_BTN_PRIMARY = { ...MODAL_BTN, borderColor: cv('var(--border-str)', '#3B4652'), backgroundColor: 'transparent' }
const MODAL_BTN_PRIMARY_LABEL = { ...MODAL_BTN_LABEL, color: cv('var(--fg)', '#E7ECF2') }
