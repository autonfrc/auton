import { BUTTON_EDGE, BUTTON_FILL } from '../../../../lib/buttonStyles'
import { DeleteConfirmModal } from '../../../../components/ui/DeleteConfirmModal'
import { ActionChipCompact as ActionChip } from '../../../../components/ui/ActionChip'
import { MONO_LABEL, SANS, BUTTON_TEXT } from '../../../../lib/fonts'
import { useCallback, useEffect, useState } from 'react'
import { Image, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import { useSsrSafeWindowDimensions } from '../../../../lib/useHydrated'
import { PageContainer, Panel, Spinner } from '../../../../components/ui'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { supabase } from '../../../../lib/supabase'
import { FORMER_MEMBER } from '../../../../lib/formerMember'
import { useBuildLogPost } from '../../../../lib/useBuildLog'
import { usePostMediaUrls } from '../../../../lib/postMedia'
import { useTeam } from '../../../../lib/useTeam'
import { accessOf } from '../../../../lib/access'
import { theme } from '../../../../lib/theme'
import { LIGHTBOX_OVERLAY } from '../../../../lib/theme'
import { BuildLogBody } from '../../../../components/ui/BuildLogBody'
import { BuildLogEditModal } from '../../../../components/ui/BuildLogEditModal'
import { PAGE_TITLE, titleInset } from '../../../../lib/pageHeader'
import { PageTitle } from '../../../../components/ui/PageTitle'
import { MotionModal } from '../../../../components/ui/MotionModal'
import { cv } from '../../../../lib/cv'

const IS_WEB = Platform.OS === 'web'


const BG          = '#1A1D23'
const FG          = '#E7ECF2'
const MUTED       = '#8A9099'
const BORDER      = '#2C3540'
const PANEL_BG    = '#21282F'
const PANEL_INSET = '#161A20'
const SURFACE_ALT = '#262E37'
const MUTED_50    = MUTED + '80'
const DANGER      = '#CC3333'
const DANGER_40   = DANGER + '66'
const DANGER_10   = DANGER + '1A'

type ProfileInfo = { display_name: string; first_name: string | null; last_name: string | null; avatar_url: string | null }

function getInitials(p: ProfileInfo | null): string {
  if (!p) return '?'
  if (p.first_name && p.last_name) return (p.first_name[0] + p.last_name[0]).toUpperCase()
  if (p.first_name) return p.first_name[0].toUpperCase()
  return p.display_name ? p.display_name[0].toUpperCase() : '?'
}

// Monochrome — no blue; blue is reserved for live/status signals
function InitialsChip({ p, size = 22 }: { p: ProfileInfo | null; size?: number }) {
  return (
    <View style={{
      width: size, height: size, borderRadius: theme.radius.control,
      backgroundColor: cv('var(--panel-raised)', SURFACE_ALT) as any,
      borderWidth: 1, borderColor: cv('var(--border)', BORDER) as any,
      alignItems: 'center', justifyContent: 'center', flexShrink: 0,
    }}>
      <Text style={{
        fontFamily: MONO_LABEL, fontSize: Math.max(8, Math.floor(size * 0.42)),
        fontWeight: '600', color: cv('var(--muted)', MUTED) as any,
      }}>
        {getInitials(p)}
      </Text>
    </View>
  )
}


// ── Screen ─────────────────────────────────────────────────────────────────────

export default function BuildLogDetail() {
  const { width } = useSsrSafeWindowDimensions()
  const { id } = useLocalSearchParams<{ id: string }>()
  const { entry, loading, error, reload, userId } = useBuildLogPost(id ?? null)
  // entry.media holds private-bucket storage paths; sign them for display. Called
  // before any early return so hook order is stable while `entry` is still null.
  const photoUrls = usePostMediaUrls(entry?.media).filter((u): u is string => !!u)
  const { currentMembership } = useTeam()
  const isLeadOrAdmin =
    accessOf(currentMembership).manageProjectsScouting

  const [deleting, setDeleting]           = useState(false)
  const [deleteError, setDeleteError]     = useState<string | null>(null)
  const [deleteModal, setDeleteModal]     = useState(false)
  const [lightboxUrl, setLightboxUrl]     = useState<string | null>(null)
  // Edit is mounted only while open (BuildLogEditModal seeds itself on mount).
  const [editOpen, setEditOpen]           = useState(false)

  async function confirmDeleteEntry() {
    if (!entry) return
    setDeleting(true)
    setDeleteError(null)
    const { data: deleted, error: delErr } = await supabase
      .from('build_log_entries')
      .delete()
      .eq('id', entry.id)
      .select('id')
    setDeleting(false)
    if (delErr) { setDeleteError(delErr.message); return }
    if (!deleted || deleted.length === 0) {
      setDeleteError('Delete failed — check your connection and try again.')
      return
    }
    setDeleteModal(false)
    router.canGoBack() ? router.back() : router.replace('/build-log')
  }

  useFocusEffect(useCallback(() => { reload() }, [reload]))

  // Escape dismisses the photo lightbox (web only — native has no keyboard).
  useEffect(() => {
    if (!IS_WEB || !lightboxUrl) return
    function onKey(e: KeyboardEvent) { if (e.key === 'Escape') setLightboxUrl(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lightboxUrl])

  // ── not-found / error ───────────────────────────────────────────────────────
  if (!loading && (error || !entry)) {
    return (
      <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>
        <View style={{
          minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10, flexShrink: 0,
          flexDirection: 'row', alignItems: 'center',
          borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
        }}>
          <View style={{ flex: 1, minWidth: 0, paddingLeft: titleInset(width) }}>
            <PageTitle title="Build Log" crumbs={[
              { label: 'PROJECTS', onPress: () => router.push('/(app)/projects' as any) },
              { label: 'BUILD LOG', onPress: () => router.push('/(app)/build-log' as any) },
            ]} />
          </View>
        </View>
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 32 }}>
          <Text style={{ fontFamily: SANS, fontSize: 14, color: cv('var(--danger)', theme.colors.danger) as any, marginBottom: 16, textAlign: 'center' }}>
            {error ?? 'Entry not found.'}
          </Text>
          <Pressable
            onPress={() => router.canGoBack() ? router.back() : router.replace('/build-log')}
            style={({ pressed }) => ({
              paddingVertical: 4, paddingHorizontal: 10,
              borderWidth: 1, backgroundColor: BUTTON_FILL, borderRadius: theme.radius.tag,
              borderColor: BUTTON_EDGE,
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <Text style={{ ...BUTTON_TEXT, color: cv('var(--muted)', MUTED) as any }}>
              GO BACK
            </Text>
          </Pressable>
        </View>
      </View>
    )
  }

  const teamName = entry ? ((entry.teams as { name: string } | null)?.name ?? `Team ${entry.team_number}`) : ''
  const p = entry ? (entry.profiles as ProfileInfo | null) : null

  return (
    <View style={{ flex: 1, flexDirection: 'column', backgroundColor: cv('var(--bg)', BG) as any }}>

      {/* Header — no paddingHorizontal on the View */}
      <View style={{
        minHeight: theme.layout.pageHeaderHeight, paddingVertical: 10, flexShrink: 0,
        flexDirection: 'row', alignItems: 'center', gap: theme.space.s12,
        borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
      }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: width < 768 ? 6 : theme.space.s12, flex: 1, minWidth: 0, paddingLeft: titleInset(width) }}>
          {/* Back (polish v2): breadcrumb "PROJECTS / BUILD LOG / <entry>",
              phone ‹ chevron to the build log, as the old chip. */}
          <PageTitle title={entry?.title || 'Build Log'} crumbs={[
              { label: 'PROJECTS', onPress: () => router.push('/(app)/projects' as any) },
              { label: 'BUILD LOG', onPress: () => router.push('/(app)/build-log' as any) },
            ]} />
        </View>
      </View>

      <PageContainer>

        {!entry ? (
          <View style={{ paddingTop: 48, alignItems: 'center' }}>
            <Spinner size="large" />
          </View>
        ) : (<>

        {/* ── Entry Panel ─────────────────────────────────────────── */}
        <Panel noPadBody>

          {/* Title */}
          <Text style={{
            fontFamily: SANS, fontSize: 20, fontWeight: '600', lineHeight: 28,
            color: cv('var(--fg)', FG) as any,
            paddingHorizontal: 16, paddingTop: 14, paddingBottom: 10,
          }}>
            {entry.title}
          </Text>

          {/* Body */}
          {!!entry.body && <BuildLogBody body={entry.body} size="page" />}

          {/* Media */}
          {photoUrls.length > 0 && (
            <ScrollView
              horizontal showsHorizontalScrollIndicator={false}
              style={{ marginBottom: 12 }}
              contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}
            >
              {photoUrls.map((url, i) => (
                <Pressable key={i} onPress={() => setLightboxUrl(url)}>
                  <Image source={{ uri: url }} style={{ width: 200, height: 150, borderRadius: theme.radius.control }} resizeMode="cover" />
                </Pressable>
              ))}
            </ScrollView>
          )}

          {/* Author line — monochrome chip, chat author pattern */}
          <View style={{
            flexDirection: 'row', alignItems: 'center', gap: 7,
            paddingHorizontal: 16, paddingBottom: 12,
            borderBottomWidth: 1, borderBottomColor: cv('var(--border)', BORDER) as any,
          }}>
            {p && <InitialsChip p={p} size={20} />}
            <Text style={{
              fontFamily: MONO_LABEL, fontSize: 11, fontWeight: '500', letterSpacing: 0.3,
              color: cv('var(--fg)', FG) as any,
            }}>
              {p?.display_name ?? FORMER_MEMBER}
            </Text>
            <Text style={{
              fontFamily: MONO_LABEL, fontSize: 11, letterSpacing: 0.3,
              color: cv('var(--muted)', MUTED) as any,
            }}>
              · {new Date(entry.created_at).toLocaleDateString()}
            </Text>
          </View>

          {/* Actions — DELETE muted at rest, red on hover. Author OR team
              lead/mentor_admin (migration 068); no action row at all for
              other viewers (Report/Block removed). */}
          {(entry.author_id === userId || isLeadOrAdmin) && (
            <View style={{
              flexDirection: 'row', alignItems: 'center', gap: 8,
              paddingHorizontal: 16, paddingBottom: 14, flexWrap: 'wrap',
              borderTopWidth: 1, borderTopColor: cv('var(--border)', BORDER) as any,
              paddingTop: 10,
            }}>
              <ActionChip label="EDIT ENTRY" onPress={() => setEditOpen(true)} />
              <ActionChip
                label={deleting ? 'DELETING...' : 'DELETE ENTRY'}
                onPress={() => { setDeleteError(null); setDeleteModal(true) }}
                danger
                disabled={deleting}
              />
            </View>
          )}

          {!!deleteError && (
            <Text style={{ fontFamily: SANS, fontSize: 13, color: cv('var(--danger)', theme.colors.danger) as any, paddingHorizontal: 16, paddingBottom: 10 }}>
              {deleteError}
            </Text>
          )}
        </Panel>

        </>)}
      </PageContainer>

      {editOpen && entry && (
        <BuildLogEditModal
          entry={entry}
          onClose={() => setEditOpen(false)}
          onSaved={() => { setEditOpen(false); reload() }}
        />
      )}

      <DeleteConfirmModal
        visible={deleteModal}
        title="Delete this build log entry?"
        busy={deleting}
        error={deleteError}
        onCancel={() => setDeleteModal(false)}
        onConfirm={confirmDeleteEntry}
      />

      {/* ── Photo lightbox — dark backdrop, dismiss via the ✕ chip or Escape
          only (tap-outside-to-dismiss was tried twice and removed — it kept
          catching taps meant for the photo). Image is a real <Image> (real
          <img> on web via react-native-web), so browser-native
          long-press/right-click save-and-copy just works — no extra code
          needed for that part. ── */}
      <MotionModal visible={!!lightboxUrl} onRequestClose={() => setLightboxUrl(null)}>
        <View style={{ flex: 1, backgroundColor: LIGHTBOX_OVERLAY, alignItems: 'center', justifyContent: 'center' }}>
          <Pressable
            onPress={() => setLightboxUrl(null)}
            style={{
              position: 'absolute', top: 16, right: 16, zIndex: 10,
              width: 36, height: 36, borderRadius: theme.radius.control, borderWidth: 1,
              borderColor: cv('var(--border-str)', '#3B4652') as any,
              backgroundColor: 'rgba(0,0,0,0.4)',
              alignItems: 'center', justifyContent: 'center',
            }}
          >
            <Text style={{ fontFamily: MONO_LABEL, fontSize: 16, fontWeight: '600', color: cv('var(--fg)', FG) as any }}>✕</Text>
          </Pressable>
          {!!lightboxUrl && (
            <View style={{ width: '90%', height: '90%' }}>
              <Image
                source={{ uri: lightboxUrl }}
                style={{ width: '100%', height: '100%' }}
                resizeMode="contain"
              />
            </View>
          )}
        </View>
      </MotionModal>

    </View>
  )
}

