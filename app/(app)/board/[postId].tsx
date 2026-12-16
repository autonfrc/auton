import { useCallback, useMemo, useState } from 'react'
import { ActivityIndicator, Alert, Image, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { ChatIcon } from '../../../components/ui'
import { Redirect, router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { SOCIAL_ENABLED } from '../../../lib/flags'
import { supabase } from '../../../lib/supabase'
import { useBoardPost, submitReport, type BoardComment } from '../../../lib/useBoard'
import { theme } from '../../../lib/theme'
import { useThemeColors } from '../../../lib/ThemeContext'
import { Avatar, Button, Screen } from '../../../components/ui'

type ProfileInfo = { display_name: string; first_name: string | null; last_name: string | null; avatar_url: string | null }

function authorLabel(p: ProfileInfo | null): string {
  if (!p) return '[deleted]'
  return p.display_name ?? '[deleted]'
}

function BoardPostDetail() {
  const { postId } = useLocalSearchParams<{ postId: string }>()
  const { post, comments, loading, error, reload, voteOnPost, voteOnComment } = useBoardPost(postId ?? null)
  const [commentText, setCommentText] = useState('')
  const [submittingComment, setSubmittingComment] = useState(false)
  const [commentError, setCommentError] = useState<string | null>(null)
  const [replyingTo, setReplyingTo] = useState<{ parentId: string; authorName: string } | null>(null)
  const [reportTarget, setReportTarget] = useState<{ type: string; id: string } | null>(null)
  const [reportReason, setReportReason] = useState('')
  const [reporting, setReporting] = useState(false)
  const [reportSent, setReportSent] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [deleteModal, setDeleteModal] = useState(false)
  const [userId, setUserId] = useState<string | null>(null)

  const colors = useThemeColors()
  const s = useMemo(() => makeStyles(colors), [colors])

  useFocusEffect(useCallback(() => {
    reload()
    supabase.auth.getUser().then(({ data }) => setUserId(data.user?.id ?? null))
  }, [reload]))

  async function submitComment() {
    const body = commentText.trim()
    if (!body) return
    setSubmittingComment(true)
    setCommentError(null)
    const payload: Record<string, unknown> = { type: 'board_comment', post_id: postId, body }
    if (replyingTo) payload.parent_id = replyingTo.parentId

    const { data, error: fnError } = await supabase.functions.invoke('submit-content', { body: payload })
    setSubmittingComment(false)
    if (fnError || !data || data.mod_status === 'removed') {
      setCommentError(data?.error ?? data?.message ?? fnError?.message ?? 'Failed to post.')
      return
    }
    setCommentText('')
    setReplyingTo(null)
    reload()
  }

  async function sendReport() {
    if (!reportTarget || !reportReason.trim()) return
    setReporting(true)
    await submitReport({
      contentType: reportTarget.type as 'board_post' | 'board_comment',
      contentId: reportTarget.id,
      reason: reportReason.trim(),
    })
    setReporting(false)
    setReportSent(true)
    setReportTarget(null)
    setReportReason('')
  }

  function confirmBlockAuthor() {
    if (!post?.author_id || !userId) return
    Alert.alert(
      'Block this user?',
      'Their content will be hidden from your feed. You can unblock in Settings.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Block', style: 'destructive',
          onPress: async () => {
            await supabase.from('blocks_mutes').upsert({
              user_id: userId,
              target_user_id: post.author_id,
              kind: 'block',
            }, { onConflict: 'user_id,target_user_id,kind' })
          },
        },
      ],
    )
  }

  if (!loading && (error || !post)) {
    return (
      <Screen>
        <View style={s.centered}>
          <Text style={s.errorText}>{error ?? 'Post not found.'}</Text>
          <Button label="Go Back" variant="ghost" onPress={() => router.back()} style={s.backBtn} />
        </View>
      </Screen>
    )
  }

  const p = post ? (post.profiles as ProfileInfo | null) : null
  const postAuthorName = authorLabel(p)

  // Build comment tree
  const topLevel = comments.filter((c: BoardComment) => c.parent_id === null)
  const repliesByParent: Record<string, BoardComment[]> = {}
  for (const c of comments) {
    if (c.parent_id) {
      if (!repliesByParent[c.parent_id]) repliesByParent[c.parent_id] = []
      repliesByParent[c.parent_id].push(c)
    }
  }

  return (
    <Screen keyboard>
      <ScrollView contentContainerStyle={s.container} showsVerticalScrollIndicator={false}>
        <Pressable onPress={() => router.back()} style={s.backPressable}>
          <Text style={s.backLabel}>‹ Back</Text>
        </Pressable>

        {!post ? (
          <View style={s.centered}>
            <ActivityIndicator size="large" color={colors.enabled} />
          </View>
        ) : (<>

        {/* Post card */}
        <View style={s.post}>
          {post.tags.length > 0 && (
            <View style={s.tagRow}>
              {post.tags.map((t) => (
                <View key={t} style={s.tag}>
                  <Text style={s.tagLabel}>{t}</Text>
                </View>
              ))}
            </View>
          )}
          <Text style={s.postTitle}>{post.deleted ? '[deleted]' : post.title}</Text>
          {post.body && !post.deleted && (
            <Text style={s.postBody}>{post.body}</Text>
          )}
          {post.media && post.media.length > 0 && !post.deleted && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.mediaScroll}>
              {post.media.map((url, i) => (
                <Image key={i} source={{ uri: url }} style={s.mediaImg} resizeMode="cover" />
              ))}
            </ScrollView>
          )}

          {p && !!post.author_id && (
            <View style={s.authorRow}>
              <Avatar userId={post.author_id} displayName={postAuthorName} size={18} />
              <Text style={s.metaText}>{post.deleted ? '' : postAuthorName}</Text>
              <Text style={s.metaText}>· {new Date(post.created_at).toLocaleDateString()}</Text>
            </View>
          )}

          {/* Vote + comment count row */}
          <View style={s.interactionBar}>
            <Pressable
              style={[s.interactionBtn, post.my_vote === 1 && { borderColor: colors.enabled }]}
              onPress={() => voteOnPost(1)}
            >
              <Text style={[s.interactionLabel, post.my_vote === 1 && { color: colors.enabled }]}>
                ▲ {post.upvote_count}
              </Text>
            </Pressable>
            <Pressable
              style={[s.interactionBtn, post.my_vote === -1 && { borderColor: colors.danger }]}
              onPress={() => voteOnPost(-1)}
            >
              <Text style={[s.interactionLabel, post.my_vote === -1 && { color: colors.danger }]}>
                ▼ {post.downvote_count}
              </Text>
            </Pressable>
            <View style={s.interactionBtn}>
              <ChatIcon size={13} color={colors.textLow} />
              <Text style={s.interactionLabel}>{post.comment_count}</Text>
            </View>
          </View>

          {/* Post actions */}
          <View style={s.postActions}>
            {post.author_id === userId ? (
              <Pressable
                style={[s.actionBtn, s.actionBtnDanger]}
                onPress={() => { setDeleteError(null); setDeleteModal(true) }}
              >
                <Text style={s.actionBtnLabel}>
                  {deleting ? 'Deleting…' : 'Delete'}
                </Text>
              </Pressable>
            ) : (
              <>
                <Pressable
                  style={s.actionBtn}
                  onPress={() => { setReportTarget({ type: 'board_post', id: post.id }); setReportSent(false) }}
                >
                  <Text style={s.actionBtnLabel}>Report</Text>
                </Pressable>
                <Pressable style={s.actionBtn} onPress={confirmBlockAuthor}>
                  <Text style={s.actionBtnLabel}>Block author</Text>
                </Pressable>
              </>
            )}
          </View>
          {deleteError && <Text style={s.errorText}>{deleteError}</Text>}
          {reportSent && <Text style={s.reportSent}>Report received — thank you.</Text>}
        </View>

        {/* ── Comments ─────────────────────────────────────────── */}
        <Text style={s.commentsHeader}>
          {post.comment_count} {post.comment_count === 1 ? 'Comment' : 'Comments'}
        </Text>

        {topLevel.map((c: BoardComment) => {
          const cp = c.profiles as ProfileInfo | null
          const cName = c.deleted ? '[deleted]' : c.mod_status === 'removed' ? '[removed]' : authorLabel(cp)
          const isHidden = c.deleted || c.mod_status === 'removed'
          const isPending = c.mod_status === 'pending'
          const replies = repliesByParent[c.id] ?? []

          return (
            <View key={c.id}>
              <View style={s.comment}>
                <View style={s.commentHeader}>
                  {cp && !isHidden && !!c.author_id && (
                    <Avatar userId={c.author_id} displayName={cName} size={18} />
                  )}
                  <Text style={s.commentAuthor}>{cName}</Text>
                  {isPending && <Text style={s.pendingBadge}>pending review</Text>}
                  {!isHidden && (
                    <Pressable
                      style={[s.miniBtn, s.miniBtnRight]}
                      onPress={() => setReportTarget({ type: 'board_comment', id: c.id })}
                    >
                      <Text style={s.miniBtnLabel}>Report</Text>
                    </Pressable>
                  )}
                </View>
                <Text style={s.commentBody}>{isHidden ? cName : (c.body ?? '')}</Text>
                {!isHidden && (
                  <View style={s.commentActions}>
                    <Pressable
                      style={[s.miniBtn, c.my_vote === 1 && { borderColor: colors.enabled }]}
                      onPress={() => voteOnComment(c.id, 1)}
                    >
                      <Text style={[s.miniBtnLabel, c.my_vote === 1 && { color: colors.enabled }]}>
                        ▲ {c.upvote_count}
                      </Text>
                    </Pressable>
                    <Pressable
                      style={[s.miniBtn, c.my_vote === -1 && { borderColor: colors.danger }]}
                      onPress={() => voteOnComment(c.id, -1)}
                    >
                      <Text style={[s.miniBtnLabel, c.my_vote === -1 && { color: colors.danger }]}>
                        ▼ {c.downvote_count}
                      </Text>
                    </Pressable>
                    <Pressable
                      style={s.miniBtn}
                      onPress={() => setReplyingTo({ parentId: c.id, authorName: cName })}
                    >
                      <Text style={s.miniBtnLabel}>Reply</Text>
                    </Pressable>
                  </View>
                )}
              </View>

              {/* Replies — indented */}
              {replies.map((r: BoardComment) => {
                const rp = r.profiles as ProfileInfo | null
                const rName = r.deleted ? '[deleted]' : r.mod_status === 'removed' ? '[removed]' : authorLabel(rp)
                const rHidden = r.deleted || r.mod_status === 'removed'
                const rPending = r.mod_status === 'pending'
                return (
                  <View key={r.id} style={s.replyContainer}>
                    <View style={s.comment}>
                      <View style={s.commentHeader}>
                        {rp && !rHidden && !!r.author_id && (
                          <Avatar userId={r.author_id} displayName={rName} size={16} />
                        )}
                        <Text style={s.commentAuthor}>{rName}</Text>
                        {rPending && <Text style={s.pendingBadge}>pending review</Text>}
                        {!rHidden && (
                          <Pressable
                            style={[s.miniBtn, s.miniBtnRight]}
                            onPress={() => setReportTarget({ type: 'board_comment', id: r.id })}
                          >
                            <Text style={s.miniBtnLabel}>Report</Text>
                          </Pressable>
                        )}
                      </View>
                      <Text style={s.commentBody}>{rHidden ? rName : (r.body ?? '')}</Text>
                      {!rHidden && (
                        <View style={s.commentActions}>
                          <Pressable
                            style={[s.miniBtn, r.my_vote === 1 && { borderColor: colors.enabled }]}
                            onPress={() => voteOnComment(r.id, 1)}
                          >
                            <Text style={[s.miniBtnLabel, r.my_vote === 1 && { color: colors.enabled }]}>
                              ▲ {r.upvote_count}
                            </Text>
                          </Pressable>
                          <Pressable
                            style={[s.miniBtn, r.my_vote === -1 && { borderColor: colors.danger }]}
                            onPress={() => voteOnComment(r.id, -1)}
                          >
                            <Text style={[s.miniBtnLabel, r.my_vote === -1 && { color: colors.danger }]}>
                              ▼ {r.downvote_count}
                            </Text>
                          </Pressable>
                          <Pressable
                            style={s.miniBtn}
                            onPress={() => setReplyingTo({ parentId: c.id, authorName: rName })}
                          >
                            <Text style={s.miniBtnLabel}>Reply</Text>
                          </Pressable>
                        </View>
                      )}
                    </View>
                  </View>
                )
              })}
            </View>
          )
        })}

        {comments.length === 0 && (
          <Text style={s.noComments}>No comments yet. Add the first one!</Text>
        )}

        {/* Comment input */}
        <View style={s.commentInput}>
          {replyingTo && (
            <View style={s.replyingToBanner}>
              <Text style={s.replyingToText}>Replying to {replyingTo.authorName}</Text>
              <Pressable onPress={() => setReplyingTo(null)} style={s.cancelReplyBtn}>
                <Text style={s.cancelReplyLabel}>✕</Text>
              </Pressable>
            </View>
          )}
          <TextInput
            style={s.commentTextInput}
            placeholder={replyingTo ? `Reply to ${replyingTo.authorName}...` : 'Add a comment...'}
            placeholderTextColor={colors.textLow}
            value={commentText}
            onChangeText={setCommentText}
            multiline
            maxLength={2000}
          />
          {commentError && <Text style={s.errorText}>{commentError}</Text>}
          <Button
            label={submittingComment ? 'Posting...' : (replyingTo ? 'Reply' : 'Comment')}
            onPress={submitComment}
            style={s.commentSubmit}
          />
        </View>
        </>)}
      </ScrollView>

      {post && (<>
      {/* Delete confirmation modal */}
      <Modal visible={deleteModal} transparent animationType="fade" onRequestClose={() => setDeleteModal(false)}>
        <Pressable style={s.modalOverlay} onPress={() => setDeleteModal(false)}>
          <Pressable style={s.modalSheet} onPress={(e) => e.stopPropagation()}>
            <Text style={s.modalTitle}>Delete this post?</Text>
            <Text style={s.modalBody}>It will be removed from the board. This cannot be undone.</Text>
            {deleteError && <Text style={[s.modalBody, { color: colors.danger }]}>{deleteError}</Text>}
            <View style={s.modalActions}>
              <Button label="Cancel" variant="ghost" onPress={() => setDeleteModal(false)} style={s.modalBtn} />
              <Button
                label={deleting ? 'Deleting…' : 'Delete'}
                onPress={async () => {
                  setDeleting(true)
                  setDeleteError(null)
                  const { data: updated, error: delErr } = await supabase
                    .from('board_posts')
                    .update({ deleted: true })
                    .eq('id', post.id)
                    .select('id')
                  setDeleting(false)
                  if (delErr) { setDeleteError(delErr.message); return }
                  if (!updated || updated.length === 0) { setDeleteError('Delete failed — check your connection and try again.'); return }
                  setDeleteModal(false)
                  router.back()
                }}
                style={s.modalBtn}
              />
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Report modal */}
      <Modal
        visible={reportTarget !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setReportTarget(null)}
      >
        <Pressable style={s.modalOverlay} onPress={() => setReportTarget(null)}>
          <Pressable style={s.modalSheet} onPress={(e) => e.stopPropagation()}>
            <Text style={s.modalTitle}>Report Content</Text>
            <Text style={s.modalBody}>
              What's wrong with this content? Reports are reviewed by moderators.
            </Text>
            <TextInput
              style={s.reportInput}
              placeholder="Describe the issue..."
              placeholderTextColor={colors.textLow}
              value={reportReason}
              onChangeText={setReportReason}
              multiline
              numberOfLines={3}
            />
            <View style={s.modalActions}>
              <Button label="Cancel" variant="ghost" onPress={() => setReportTarget(null)} style={s.modalBtn} />
              <Button label={reporting ? 'Sending...' : 'Send Report'} onPress={sendReport} style={s.modalBtn} />
            </View>
          </Pressable>
        </Pressable>
      </Modal>
      </>)}
    </Screen>
  )
}

function makeStyles(colors: ReturnType<typeof useThemeColors>) {
  return StyleSheet.create({
    centered: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: theme.space.s24 },
    container: { padding: theme.space.s24, paddingBottom: theme.space.s48 },
    backPressable: { marginBottom: theme.space.s16 },
    backLabel: { ...theme.type.body, color: colors.enabled },
    backBtn: { marginTop: theme.space.s12 },
    errorText: { ...theme.type.body, color: colors.danger },
    // Post
    post: {
      backgroundColor: colors.surface,
      borderRadius: theme.radius.md,
      borderWidth: 1,
      borderLeftWidth: 3,
      borderColor: colors.border,
      borderLeftColor: colors.enabled,
      padding: theme.space.s16,
      marginBottom: theme.space.s24,
    },
    tagRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: theme.space.s8 },
    tag: { paddingVertical: 3, paddingHorizontal: 8, borderRadius: theme.radius.pill, backgroundColor: colors.surfaceAlt, borderWidth: 1, borderColor: colors.chromeLine },
    tagLabel: { fontSize: 11, color: colors.textMid, fontWeight: '500' },
    postTitle: { ...theme.type.title, color: colors.textHi, marginBottom: theme.space.s8 },
    postBody: { ...theme.type.body, color: colors.textMid, lineHeight: 22, marginBottom: theme.space.s12 },
    mediaScroll: { marginBottom: theme.space.s12 },
    mediaImg: { width: 200, height: 150, borderRadius: theme.radius.sm, marginRight: theme.space.s8 },
    authorRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: theme.space.s12 },
    metaText: { ...theme.type.caption, color: colors.textLow },
    interactionBar: {
      flexDirection: 'row', gap: theme.space.s8, marginBottom: theme.space.s12,
    },
    interactionBtn: {
      flexDirection: 'row', alignItems: 'center', gap: 4,
      paddingVertical: theme.space.s4, paddingHorizontal: theme.space.s8,
      borderRadius: theme.radius.sm, borderWidth: 1, borderColor: colors.border,
    },
    interactionLabel: { ...theme.type.caption, color: colors.textLow },
    postActions: { flexDirection: 'row', gap: theme.space.s8, flexWrap: 'wrap' },
    actionBtn: {
      paddingVertical: theme.space.s4, paddingHorizontal: theme.space.s8,
      borderWidth: 1, borderColor: colors.border, borderRadius: theme.radius.sm,
    },
    actionBtnDanger: { borderColor: colors.danger },
    actionBtnLabel: { ...theme.type.caption, color: colors.textLow },
    reportSent: { ...theme.type.caption, color: colors.enabled, marginTop: theme.space.s8 },
    // Comments
    commentsHeader: {
      ...theme.type.caption, color: colors.textLow,
      fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.8,
      marginBottom: theme.space.s12,
    },
    comment: { borderTopWidth: 1, borderColor: colors.border, paddingVertical: theme.space.s12 },
    commentHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 },
    commentAuthor: { ...theme.type.caption, color: colors.enabled, fontWeight: '600', flex: 1 },
    pendingBadge: { fontSize: 10, color: colors.textLow, fontStyle: 'italic', marginLeft: 6 },
    commentBody: { ...theme.type.body, color: colors.textMid, lineHeight: 20, marginBottom: theme.space.s8 },
    commentActions: { flexDirection: 'row', gap: theme.space.s8 },
    miniBtn: {
      flexDirection: 'row', alignItems: 'center', gap: 3,
      paddingVertical: 3, paddingHorizontal: 7,
      borderWidth: 1, borderColor: colors.border, borderRadius: theme.radius.sm,
    },
    miniBtnRight: { marginLeft: 'auto' as any },
    miniBtnLabel: { fontSize: 11, color: colors.textLow },
    replyContainer: {
      marginLeft: theme.space.s16,
      borderLeftWidth: 2,
      borderLeftColor: colors.border,
      paddingLeft: theme.space.s12,
    },
    noComments: { ...theme.type.body, color: colors.textLow, marginBottom: theme.space.s24 },
    commentInput: { marginTop: theme.space.s24 },
    replyingToBanner: {
      flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
      backgroundColor: colors.surfaceAlt,
      borderWidth: 1, borderColor: colors.chromeLine, borderRadius: theme.radius.sm,
      paddingHorizontal: theme.space.s12, paddingVertical: theme.space.s4,
      marginBottom: theme.space.s8,
    },
    replyingToText: { ...theme.type.caption, color: colors.textMid },
    cancelReplyBtn: {
      paddingHorizontal: 6, paddingVertical: 2,
      borderWidth: 1, borderColor: colors.border, borderRadius: theme.radius.sm,
    },
    cancelReplyLabel: { fontSize: 12, color: colors.textLow },
    commentTextInput: {
      backgroundColor: colors.surface,
      borderWidth: 1, borderColor: colors.border, borderRadius: theme.radius.sm,
      color: colors.textHi, padding: theme.space.s12,
      minHeight: 80, textAlignVertical: 'top',
      ...theme.type.body, marginBottom: theme.space.s8,
    },
    commentSubmit: { alignSelf: 'flex-end' },
    // Modals
    modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' },
    modalSheet: {
      backgroundColor: colors.surface,
      borderTopLeftRadius: theme.radius.lg, borderTopRightRadius: theme.radius.lg,
      padding: theme.space.s24, paddingBottom: theme.space.s32,
    },
    modalTitle: { ...theme.type.title, color: colors.textHi, marginBottom: theme.space.s8 },
    modalBody: { ...theme.type.body, color: colors.textMid, marginBottom: theme.space.s12 },
    reportInput: {
      backgroundColor: colors.surfaceAlt,
      borderWidth: 1, borderColor: colors.border, borderRadius: theme.radius.sm,
      color: colors.textHi, padding: theme.space.s12,
      minHeight: 80, textAlignVertical: 'top',
      marginBottom: theme.space.s16, ...theme.type.body,
    },
    modalActions: { flexDirection: 'row', gap: theme.space.s12 },
    modalBtn: { flex: 1 },
  })
}

export default !SOCIAL_ENABLED
  ? function BoardPostDetailDisabled() { return <Redirect href="/home" /> }
  : BoardPostDetail
