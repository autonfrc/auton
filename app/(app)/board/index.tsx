import { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, FlatList, Image, Pressable, StyleSheet, Text, View } from 'react-native'
import { ChatIcon } from '../../../components/ui'
import { Redirect, router, useFocusEffect } from 'expo-router'
import { SOCIAL_ENABLED } from '../../../lib/flags'
import { useBoardFeed, type BoardPost } from '../../../lib/useBoard'
import { Avatar } from '../../../components/ui'
import { supabase } from '../../../lib/supabase'
import { theme } from '../../../lib/theme'
import { useThemeColors } from '../../../lib/ThemeContext'
import { metalGrad } from '../../../lib/metallic'
import { Screen } from '../../../components/ui'

type BoardChip = 'Question' | 'Discussion' | 'Resource' | 'Showcase' | 'Strategy' | 'Off-Topic' | null

function timeAgo(iso: string): string {
  const diff = (Date.now() - new Date(iso).getTime()) / 1000
  if (diff < 60) return 'just now'
  if (diff < 3600) return `${Math.floor(diff / 60)}m`
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`
  return `${Math.floor(diff / 86400)}d`
}

const CHIPS: { key: BoardChip; label: string }[] = [
  { key: 'Question',   label: 'Questions' },
  { key: 'Discussion', label: 'Discussion' },
  { key: 'Resource',   label: 'Resources' },
  { key: 'Showcase',   label: 'Showcase' },
  { key: 'Strategy',   label: 'Strategy' },
  { key: 'Off-Topic',  label: 'Off-Topic' },
]

function BoardIndex() {
  const [chip, setChip] = useState<BoardChip>(null)
  const [blockedIds, setBlockedIds] = useState<string[]>([])
  const colors = useThemeColors()
  const votesLoaded = useRef(false)

  const { posts, loading, error, reload, loadMore, updatePost } = useBoardFeed(blockedIds)
  useFocusEffect(useCallback(() => { reload() }, [reload]))

  useEffect(() => {
    supabase.auth.getUser().then(async ({ data }) => {
      if (!data.user) return
      const { data: blocks } = await supabase
        .from('blocks_mutes')
        .select('target_user_id')
        .eq('user_id', data.user.id)
        .eq('kind', 'block')
      setBlockedIds((blocks ?? []).map((b) => b.target_user_id))
    })
  }, [])

  // Load user's existing votes into post objects — same pattern as likedIds in feed
  useEffect(() => {
    if (posts.length === 0 || votesLoaded.current) return
    votesLoaded.current = true
    supabase.auth.getUser().then(async ({ data }) => {
      if (!data.user) return
      const { data: rows } = await supabase.from('votes').select('post_id, value')
      for (const r of rows ?? []) {
        updatePost(r.post_id, { my_vote: r.value as 1 | -1 })
      }
    })
  }, [posts])

  async function handleVote(postId: string, value: 1 | -1) {
    const post = posts.find(p => p.id === postId)
    if (!post) return
    const current = post.my_vote ?? null

    if (current === value) {
      // Toggle off — same button pressed again
      updatePost(postId, {
        upvote_count:   value ===  1 ? post.upvote_count   - 1 : post.upvote_count,
        downvote_count: value === -1 ? post.downvote_count - 1 : post.downvote_count,
        my_vote: null,
      })
      await supabase.from('votes').delete().eq('post_id', postId)
    } else {
      // New vote or switch — remove old counter, add new
      updatePost(postId, {
        upvote_count:   value ===  1 ? post.upvote_count   + 1 : (current ===  1 ? post.upvote_count   - 1 : post.upvote_count),
        downvote_count: value === -1 ? post.downvote_count + 1 : (current === -1 ? post.downvote_count - 1 : post.downvote_count),
        my_vote: value,
      })
      await supabase.from('votes').upsert({ post_id: postId, value }, { onConflict: 'user_id,post_id' })
    }
  }

  const filtered = chip === null
    ? posts
    : posts.filter((p) => p.tags.includes(chip as string))

  return (
    <Screen>
      <View style={styles.container}>

        <View style={[styles.header, { backgroundColor: colors.panel, borderBottomColor: colors.chromeLine }]}>
          <Text style={[styles.pageTitle, { color: colors.textHi }]}>BOARD</Text>
          <Pressable
            style={({ pressed }) => [
              styles.newBtn,
              { backgroundColor: colors.enabled, borderTopColor: 'rgba(255,255,255,0.10)' },
              pressed && styles.pressed,
            ]}
            onPress={() => router.push('/(app)/board/new')}
          >
            <Text style={[styles.newBtnLabel, { color: colors.enabledText }]}>+ POST</Text>
          </Pressable>
        </View>

        <View style={[styles.chips, { borderBottomColor: colors.border }]}>
          {CHIPS.map(({ key, label }) => {
            const isActive = chip === key
            return (
              <Pressable
                key={key}
                style={[
                  styles.chip,
                  { backgroundColor: isActive ? colors.enabledDim : colors.surface, borderColor: isActive ? colors.enabled : colors.border },
                ]}
                onPress={() => setChip(isActive ? null : key)}
              >
                <Text style={[styles.chipLabel, { color: isActive ? colors.enabled : colors.textLow }]}>
                  {label}
                </Text>
              </Pressable>
            )
          })}
        </View>

        {loading && filtered.length === 0 ? (
          <View style={styles.centered}>
            <ActivityIndicator size="large" color={colors.enabled} />
          </View>
        ) : error ? (
          <View style={styles.centered}>
            <Text style={[styles.errorText, { color: colors.danger }]}>{error}</Text>
          </View>
        ) : (
          <FlatList
            data={filtered}
            keyExtractor={(p) => p.id}
            renderItem={({ item }) => (
              <BoardCard
                item={item}
                colors={colors}
                onVote={(v) => handleVote(item.id, v)}
              />
            )}
            ListEmptyComponent={() => (
              <View style={styles.centered}>
                <Text style={[styles.emptyText, { color: colors.textMid }]}>
                  {chip ? `No ${chip} posts yet. Tap the filter to clear.` : 'No posts yet. Start the conversation.'}
                </Text>
              </View>
            )}
            onEndReached={loadMore}
            onEndReachedThreshold={0.3}
            contentContainerStyle={styles.list}
            showsVerticalScrollIndicator={false}
          />
        )}
      </View>
    </Screen>
  )
}

function BoardCard({
  item, colors, onVote,
}: {
  item: BoardPost
  colors: ReturnType<typeof useThemeColors>
  onVote: (v: 1 | -1) => void
}) {
  const p = item.profiles
  const authorLabel = p?.display_name ?? null
  const thumbUrl = item.media && item.media.length > 0 ? item.media[0] : null

  const cardColors = {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderTopColor: colors.borderHighlight,
    borderLeftColor: colors.enabled,
    ...metalGrad(colors.surfaceRaised, colors.surface),
  }

  return (
    <View style={[styles.card, cardColors]}>

      {/* Content area — navigates to detail */}
      <Pressable
        style={({ pressed }) => [styles.cardContent, pressed && styles.pressed]}
        onPress={() => router.push({ pathname: '/(app)/board/[postId]', params: { postId: item.id } })}
      >
        <Text style={[styles.cardTitle, { color: colors.textHi }]} numberOfLines={2}>{item.title}</Text>

        {item.body ? (
          <Text style={[styles.cardBody, { color: colors.textMid }]} numberOfLines={3}>{item.body}</Text>
        ) : null}

        {thumbUrl && (
          <Image source={{ uri: thumbUrl }} style={styles.thumb} resizeMode="cover" />
        )}

        {item.tags.length > 0 && (
          <View style={styles.tagRow}>
            {item.tags.slice(0, 3).map((t: string) => (
              <View key={t} style={[styles.tag, { backgroundColor: colors.surfaceAlt, borderColor: colors.chromeLine }]}>
                <Text style={[styles.tagLabel, { color: colors.textMid }]}>{t}</Text>
              </View>
            ))}
          </View>
        )}

        {p && !!item.author_id && (
          <View style={styles.authorRow}>
            <Avatar userId={item.author_id} displayName={authorLabel ?? p.display_name} size={18} />
            <Text style={[styles.authorName, { color: colors.textLow }]}>{authorLabel}</Text>
            <Text style={[styles.time, { color: colors.textLow }]}>· {timeAgo(item.created_at)}</Text>
          </View>
        )}
      </Pressable>

      {/* Interaction bar — outside Pressable, no propagation issues */}
      <View style={[styles.interactionBar, { borderTopColor: colors.border }]}>
        <Pressable
          style={[styles.interactionBtn, { borderColor: item.my_vote === 1 ? colors.enabled : colors.border }]}
          onPress={() => onVote(1)}
        >
          <Text style={[styles.interactionLabel, { color: item.my_vote === 1 ? colors.enabled : colors.textLow }]}>
            ▲ {item.upvote_count}
          </Text>
        </Pressable>
        <Pressable
          style={[styles.interactionBtn, { borderColor: item.my_vote === -1 ? colors.danger : colors.border }]}
          onPress={() => onVote(-1)}
        >
          <Text style={[styles.interactionLabel, { color: item.my_vote === -1 ? colors.danger : colors.textLow }]}>
            ▼ {item.downvote_count}
          </Text>
        </Pressable>
        <Pressable
          style={[styles.interactionBtn, { borderColor: colors.border }]}
          onPress={() => router.push({ pathname: '/(app)/board/[postId]', params: { postId: item.id } })}
        >
          <ChatIcon size={13} color={colors.textLow} />
          <Text style={[styles.interactionLabel, { color: colors.textLow }]}>{item.comment_count}</Text>
        </Pressable>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1 },

  header: {
    height: 60,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: theme.space.s24,
    borderBottomWidth: 1,
  },
  pageTitle: {
    ...theme.type.screenTitle,
    textTransform: 'uppercase',
  },
  newBtn: {
    borderRadius: theme.radius.lg,
    borderTopWidth: 1,
    paddingVertical: theme.space.s8,
    paddingHorizontal: theme.space.s16,
  },
  newBtnLabel: { ...theme.type.caption, fontWeight: '700' },

  chips: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: theme.space.s16,
    paddingTop: 8,
    paddingBottom: 6,
    flexWrap: 'wrap',
  },
  chip: {
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: theme.radius.md,
    borderWidth: 1,
  },
  chipLabel: { ...theme.type.caption, fontWeight: '500' },

  list: { paddingTop: theme.space.s8, paddingBottom: theme.space.s48 },

  card: {
    borderWidth: 1,
    borderLeftWidth: 3,
    borderRadius: theme.radius.md,
    marginHorizontal: theme.space.s16,
    marginBottom: theme.space.s8,
    overflow: 'hidden',
  },
  cardContent: {
    paddingHorizontal: theme.space.s16,
    paddingTop: theme.space.s12,
    paddingBottom: theme.space.s8,
  },
  cardTitle: { ...theme.type.bodyBold, marginBottom: 4 },
  cardBody:  { ...theme.type.body, lineHeight: 20, marginBottom: theme.space.s8 },

  thumb: {
    width: '100%',
    height: 160,
    borderRadius: theme.radius.sm,
    marginBottom: theme.space.s8,
  },

  tagRow: { flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginBottom: theme.space.s8 },
  tag: {
    paddingVertical: 3, paddingHorizontal: 8,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
  },
  tagLabel: { ...theme.type.caption, fontWeight: '500' },

  authorRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  authorName: { ...theme.type.caption },
  time: { ...theme.type.caption },

  interactionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.s8,
    paddingHorizontal: theme.space.s16,
    paddingVertical: theme.space.s8,
    borderTopWidth: 1,
  },
  interactionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: theme.space.s4,
    paddingHorizontal: theme.space.s8,
    borderRadius: theme.radius.sm,
    borderWidth: 1,
  },
  interactionLabel: { ...theme.type.caption },

  centered:  { flex: 1, justifyContent: 'center', alignItems: 'center', padding: theme.space.s24, minHeight: 200 },
  errorText: { ...theme.type.body },
  emptyText: { ...theme.type.body, textAlign: 'center' },
  pressed:   { opacity: 0.7 },
})

export default !SOCIAL_ENABLED
  ? function BoardIndexDisabled() { return <Redirect href="/home" /> }
  : BoardIndex
