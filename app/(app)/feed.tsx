import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Animated, ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native'
import { SearchIcon, BellIcon, ChatIcon } from '../../components/ui'
import { Redirect, router, useFocusEffect } from 'expo-router'
import { SOCIAL_ENABLED } from '../../lib/flags'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { supabase } from '../../lib/supabase'
import { useTeam } from '../../lib/useTeam'
import { accessOf } from '../../lib/access'
import { useBuildLogFeed, SUBSYSTEM_TAGS } from '../../lib/useBuildLog'
import { theme } from '../../lib/theme'
import { useThemeColors } from '../../lib/ThemeContext'
import { Avatar, Screen } from '../../components/ui'

const CALLOUT_KEY = 'auton:teamCalloutDismissed'

function timeAgo(iso: string): string {
  const diff = (Date.now() - new Date(iso).getTime()) / 1000
  if (diff < 60) return 'just now'
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`
  return `${Math.floor(diff / 86400)}d ago`
}

function useMyLikedEntryIds() {
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set())
  const loaded = useRef(false)

  useEffect(() => {
    if (loaded.current) return
    loaded.current = true
    supabase.auth.getUser().then(async ({ data }) => {
      if (!data.user) return
      const { data: rows } = await supabase
        .from('build_log_likes')
        .select('entry_id')
        .eq('user_id', data.user.id)
      setLikedIds(new Set((rows ?? []).map((r) => r.entry_id)))
    })
  }, [])

  return { likedIds, setLikedIds }
}

function useUnreadCount() {
  const [count, setCount] = useState(0)
  const load = useCallback(async () => {
    const { count: c } = await supabase
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .is('read_at', null)
    setCount(c ?? 0)
  }, [])
  useFocusEffect(useCallback(() => { load() }, [load]))
  return count
}

function ShakingBell({ hasNotif }: { hasNotif: boolean }) {
  const rot = useRef(new Animated.Value(0)).current

  useEffect(() => {
    if (!hasNotif) { rot.setValue(0); return }
    const shake = Animated.loop(
      Animated.sequence([
        Animated.timing(rot, { toValue:  1, duration: 80, useNativeDriver: true }),
        Animated.timing(rot, { toValue: -1, duration: 80, useNativeDriver: true }),
        Animated.timing(rot, { toValue:  1, duration: 80, useNativeDriver: true }),
        Animated.timing(rot, { toValue: -1, duration: 80, useNativeDriver: true }),
        Animated.timing(rot, { toValue:  0, duration: 80, useNativeDriver: true }),
        Animated.delay(2400),
      ]),
    )
    shake.start()
    return () => shake.stop()
  }, [hasNotif])

  const rotate = rot.interpolate({ inputRange: [-1, 1], outputRange: ['-18deg', '18deg'] })
  return (
    <Animated.View style={{ transform: [{ rotate }] }}>
      <BellIcon size={22} color="#ffffff" />
    </Animated.View>
  )
}

function Feed() {
  const [tagFilter, setTagFilter] = useState<string | null>(null)
  const { memberships, loading: teamLoading, currentMembership } = useTeam()
  const [blockedIds, setBlockedIds] = useState<string[]>([])
  const [calloutDismissed, setCalloutDismissed] = useState(true)
  const [currentUserId, setCurrentUserId] = useState<string | null>(null)
  const unreadCount = useUnreadCount()
  const { likedIds, setLikedIds } = useMyLikedEntryIds()
  const colors = useThemeColors()
  const s = useMemo(() => makeStyles(colors), [colors])

  const canPost =
    accessOf(currentMembership).manageProjectsScouting

  useEffect(() => {
    supabase.auth.getUser().then(async ({ data }) => {
      if (!data.user) return
      setCurrentUserId(data.user.id)
      const { data: blocks } = await supabase
        .from('blocks_mutes')
        .select('target_user_id')
        .eq('user_id', data.user.id)
        .eq('kind', 'block')
      setBlockedIds((blocks ?? []).map((b) => b.target_user_id))
    })
    AsyncStorage.getItem(CALLOUT_KEY).then((v) => setCalloutDismissed(v === 'true'))
  }, [])

  const { entries, loading, error, reload, loadMore, updateEntry } = useBuildLogFeed(undefined, blockedIds)

  async function toggleLike(entryId: string) {
    if (!currentUserId) return
    const isLiked = likedIds.has(entryId)
    const entry = entries.find(e => e.id === entryId)
    setLikedIds(prev => {
      const next = new Set(prev)
      isLiked ? next.delete(entryId) : next.add(entryId)
      return next
    })
    if (entry) updateEntry(entryId, { like_count: entry.like_count + (isLiked ? -1 : 1) })
    if (isLiked) {
      await supabase.from('build_log_likes').delete().eq('entry_id', entryId).eq('user_id', currentUserId)
    } else {
      await supabase.from('build_log_likes').insert({ entry_id: entryId, user_id: currentUserId })
    }
  }
  useFocusEffect(useCallback(() => { reload() }, [reload]))

  const filtered = tagFilter
    ? entries.filter((e) => e.subsystem_tags.includes(tagFilter))
    : entries

  const showCallout = !teamLoading && memberships.length === 0 && !calloutDismissed

  function dismissCallout() {
    setCalloutDismissed(true)
    AsyncStorage.setItem(CALLOUT_KEY, 'true')
  }

  return (
    <Screen>
      <View style={styles.container}>

        {/* ── Header — height=60 to align with sidebar divider ──── */}
        <View style={s.header}>
          <Text style={[s.pageTitle, { color: colors.textHi }]}>FEED</Text>
          <View style={styles.headerActions}>
            <Pressable
              style={({ pressed }) => [pressed && styles.pressed]}
              onPress={() => router.push('/(app)/discover' as any)}
            >
              <SearchIcon size={22} color="#ffffff" />
            </Pressable>
            <Pressable
              style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
              onPress={() => router.push('/(app)/notifications')}
            >
              <ShakingBell hasNotif={unreadCount > 0} />
              {unreadCount > 0 && (
                <View style={[styles.notifDot, { backgroundColor: colors.enabled }]}>
                  <Text style={[styles.notifDotLabel, { color: colors.enabledText }]}>
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </Text>
                </View>
              )}
            </Pressable>
          </View>
        </View>

        {/* ── Team join callout ────────────────────────────────── */}
        {showCallout && (
          <View style={[s.callout, { backgroundColor: colors.enabledDim, borderColor: colors.enabled }]}>
            <View style={styles.calloutLeft}>
              <Text style={[s.calloutEyebrow, { color: colors.enabled }]}>JOIN A TEAM</Text>
              <Text style={[styles.calloutBody, { color: colors.textMid }]}>
                Unlock meetings, hours tracking, and scouting for your FRC team.
              </Text>
              <Pressable onPress={() => router.push('/entry')}>
                <Text style={[styles.calloutCta, { color: colors.enabled }]}>Join or Claim a Team →</Text>
              </Pressable>
            </View>
            <Pressable onPress={dismissCallout} style={styles.calloutClose}>
              <Text style={[styles.calloutCloseLabel, { color: colors.textLow }]}>×</Text>
            </Pressable>
          </View>
        )}

        {/* ── Subsystem filter chips — no ALL, tag = toggle ──── */}
        <View style={styles.chips}>
          {SUBSYSTEM_TAGS.map((tag) => {
            const isActive = tagFilter === tag
            return (
              <Pressable
                key={tag}
                style={[
                  s.chip,
                  { backgroundColor: isActive ? colors.enabledDim : colors.surface, borderColor: isActive ? colors.enabled : colors.border },
                ]}
                onPress={() => setTagFilter(isActive ? null : tag)}
              >
                <Text style={[s.chipLabel, { color: isActive ? colors.enabled : colors.textLow }]}>
                  {tag}
                </Text>
              </Pressable>
            )
          })}
        </View>

        {/* ── Feed ─────────────────────────────────────────────── */}
        {loading && filtered.length === 0 ? (
          <View style={styles.centered}>
            <ActivityIndicator size="large" color={colors.enabled} />
          </View>
        ) : error ? (
          <View style={styles.centered}>
            <Text style={{ ...theme.type.body, color: colors.danger }}>{error}</Text>
          </View>
        ) : (
          <FlatList
            data={filtered}
            keyExtractor={(e) => e.id}
            extraData={likedIds}
            renderItem={({ item }) => (
              <BuildLogCard
                item={item}
                colors={colors}
                liked={likedIds.has(item.id)}
                onLike={() => toggleLike(item.id)}
              />
            )}
            ListEmptyComponent={() => (
              <View style={styles.centered}>
                <Text style={{ ...theme.type.body, color: colors.textMid, textAlign: 'center' }}>
                  {tagFilter ? `No ${tagFilter} entries yet. Tap the tag again to clear.` : 'No build log entries yet.'}
                </Text>
              </View>
            )}
            onEndReached={loadMore}
            onEndReachedThreshold={0.3}
            contentContainerStyle={styles.list}
            showsVerticalScrollIndicator={false}
          />
        )}

        {/* ── FAB — leads/admins only ──────────────────────────── */}
        {canPost && (
          <Pressable
            style={({ pressed }) => [s.fab, { backgroundColor: colors.enabled }, pressed && styles.pressed]}
            onPress={() => router.push('/build-log/new')}
          >
            <Text style={styles.fabLabel}>+ BUILD LOG</Text>
          </Pressable>
        )}
      </View>
    </Screen>
  )
}

type BuildLogItem = {
  id: string; author_id: string | null; title: string; body: string | null
  subsystem_tags: string[]; media: string[]
  like_count: number; comment_count: number
  created_at: string; teams: unknown; profiles: unknown
}

type ProfileInfo = { display_name: string; first_name: string | null; last_name: string | null; avatar_url: string | null }

function BuildLogCard({
  item, colors, liked, onLike,
}: {
  item: BuildLogItem
  colors: ReturnType<typeof useThemeColors>
  liked: boolean
  onLike: () => void
}) {
  const teamName = (item.teams as { name: string } | null)?.name ?? null
  const p        = item.profiles as ProfileInfo | null
  const author   = p?.display_name ?? null

  return (
    <Pressable
      style={({ pressed }) => [
        styles.card,
        { backgroundColor: colors.surface, borderColor: colors.border, borderLeftColor: colors.enabled },
        pressed && styles.pressed,
      ]}
      onPress={() => router.push({ pathname: '/build-log/[id]', params: { id: item.id } })}
    >
      {/* Header zone — slightly darker bg for visual depth */}
      <View style={[styles.cardHeader, { backgroundColor: colors.panelHi, borderBottomColor: colors.border }]}>
        {teamName && (
          <Text style={[styles.teamLabel, { color: colors.enabled }]} numberOfLines={1}>{teamName}</Text>
        )}
        <Text style={[styles.cardTime, { color: colors.textLow }]}>{timeAgo(item.created_at)}</Text>
      </View>

      {/* Body zone */}
      <View style={styles.cardBody}>
        <Text style={[styles.cardTitle, { color: colors.textHi }]} numberOfLines={2}>{item.title}</Text>
        {item.body ? (
          <Text style={[styles.cardExcerpt, { color: colors.textMid }]} numberOfLines={2}>{item.body}</Text>
        ) : null}

        {(item.subsystem_tags.length > 0 || item.media.length > 0) && (
          <View style={styles.tagRow}>
            {item.subsystem_tags.slice(0, 4).map((t) => (
              <View key={t} style={[styles.tag, { backgroundColor: colors.surfaceAlt, borderColor: colors.chromeLine }]}>
                <Text style={[styles.tagLabel, { color: colors.textMid }]}>{t}</Text>
              </View>
            ))}
            {item.media.length > 0 && (
              <View style={[styles.photoTag, { borderColor: colors.border }]}>
                <Text style={[styles.photoTagLabel, { color: colors.textLow }]}>
                  📷 {item.media.length}
                </Text>
              </View>
            )}
          </View>
        )}

        {!!author && !!item.author_id && (
          <View style={styles.authorRow}>
            <Avatar userId={item.author_id} displayName={author} size={20} />
            <Text style={[styles.authorName, { color: colors.textLow }]}>{author}</Text>
          </View>
        )}

        {/* Interaction row */}
        <View style={styles.interactionRow}>
          <Pressable
            style={[styles.interactionBtn, { borderColor: liked ? colors.enabled : colors.border }]}
            onPress={(e) => { e.stopPropagation(); onLike() }}
          >
            <Text style={[styles.interactionLabel, { color: liked ? colors.enabled : colors.textLow }]}>
              {liked ? '♥' : '♡'} {item.like_count}
            </Text>
          </Pressable>
          <Pressable
            style={[styles.interactionBtn, { borderColor: colors.border }]}
            onPress={() => router.push({ pathname: '/build-log/[id]', params: { id: item.id } })}
          >
            <ChatIcon size={13} color={colors.textLow} />
            <Text style={[styles.interactionLabel, { color: colors.textLow }]}>{item.comment_count}</Text>
          </Pressable>
        </View>
      </View>
    </Pressable>
  )
}

// ── Dynamic styles (color-dependent) ─────────────────────────────────────────

function makeStyles(colors: ReturnType<typeof useThemeColors>) {
  return {
    // Header — fixed height 60px to align with sidebar divider
    header: {
      height: 60,
      flexDirection: 'row' as const,
      justifyContent: 'space-between' as const,
      alignItems: 'center' as const,
      paddingHorizontal: theme.space.s24,
      borderBottomWidth: 1,
      backgroundColor: colors.panel,
      borderBottomColor: colors.chromeLine,
    },
    pageTitle: {
      ...theme.type.screenTitle,
      textTransform: 'uppercase' as const,
    },
    iconBtnText: { fontSize: 20 },
    callout: {
      flexDirection: 'row' as const,
      borderWidth: 1,
      borderRadius: theme.radius.md,
      margin: theme.space.s16,
      marginBottom: theme.space.s4,
      padding: theme.space.s16,
    },
    calloutEyebrow: {
      ...theme.type.label,
      letterSpacing: 1.2,
      textTransform: 'uppercase' as const,
      marginBottom: theme.space.s4,
    },
    chip: {
      paddingVertical: 3,
      paddingHorizontal: 8,
      borderRadius: theme.radius.md,
      borderWidth: 1,
    },
    chipLabel: {
      ...theme.type.caption,
      fontWeight: '500' as const,
    },
    fab: {
      position: 'absolute' as const,
      bottom: theme.space.s24,
      right: theme.space.s24,
      borderRadius: theme.radius.lg,
      paddingVertical: theme.space.s12,
      paddingHorizontal: theme.space.s16,
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.4,
      shadowRadius: 4,
      elevation: 6,
    },
  }
}

// ── Static styles (layout-only, no colors) ────────────────────────────────────

const styles = StyleSheet.create({
  container: { flex: 1 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: theme.space.s16 },
  iconBtn: { position: 'relative' },
  notifDot: {
    position: 'absolute', top: -4, right: -6,
    borderRadius: theme.radius.pill,
    minWidth: 16, height: 16,
    alignItems: 'center', justifyContent: 'center',
    paddingHorizontal: 3,
  },
  notifDotLabel: {
    fontFamily: theme.fonts.mono,
    fontSize: 9, fontWeight: '700',
    lineHeight: 11,
  },
  calloutLeft: { flex: 1 },
  calloutBody: { ...theme.type.body, lineHeight: 20, marginBottom: theme.space.s12 },
  calloutCta: { ...theme.type.bodyBold },
  calloutClose: { paddingLeft: theme.space.s12, paddingTop: 2 },
  calloutCloseLabel: { fontSize: 18, lineHeight: 20 },

  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    gap: 6,
    paddingHorizontal: theme.space.s16,
    paddingVertical: 8,
  },

  list: { paddingHorizontal: theme.space.s16, paddingBottom: theme.space.s48 },

  // Card
  card: {
    borderWidth: 1,
    borderRadius: theme.radius.md,
    borderLeftWidth: 3,
    marginBottom: theme.space.s8,
    overflow: 'hidden',
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: theme.space.s12,
    paddingVertical: theme.space.s8,
    borderBottomWidth: 1,
  },
  teamLabel: {
    fontFamily: theme.fonts.mono,
    ...theme.type.label,
    letterSpacing: 1.2,
    textTransform: 'uppercase', flex: 1,
  },
  cardTime: {
    fontFamily: theme.fonts.mono,
    ...theme.type.caption,
    letterSpacing: 0.4,
  },
  cardBody: { padding: theme.space.s12 },
  cardTitle: { ...theme.type.bodyBold, marginBottom: 4 },
  cardExcerpt: { ...theme.type.body, marginBottom: theme.space.s8 },
  tagRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: theme.space.s8 },
  tag: {
    paddingVertical: 3, paddingHorizontal: 8,
    borderRadius: theme.radius.md,
    borderWidth: 1,
  },
  tagLabel: { ...theme.type.caption, fontWeight: '500' },
  photoTag: { paddingVertical: 3, paddingHorizontal: 8, borderRadius: theme.radius.md, borderWidth: 1 },
  photoTagLabel: { ...theme.type.caption },
  authorRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: theme.space.s4 },
  authorName: { ...theme.type.caption },

  interactionRow: { flexDirection: 'row', gap: theme.space.s8, marginTop: theme.space.s8 },
  interactionBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    paddingVertical: theme.space.s4, paddingHorizontal: theme.space.s8,
    borderRadius: theme.radius.sm, borderWidth: 1,
  },
  interactionLabel: { ...theme.type.caption },

  centered: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: theme.space.s24, minHeight: 200 },
  pressed: { opacity: 0.72 },

  fabLabel: {
    fontFamily: theme.fonts.mono,
    ...theme.type.caption,
    fontWeight: '700',
    letterSpacing: 1.5,
    color: '#fff',
    textTransform: 'uppercase',
  },
})

export default !SOCIAL_ENABLED
  ? function FeedDisabled() { return <Redirect href="/home" /> }
  : Feed
