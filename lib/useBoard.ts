import { useState, useCallback } from 'react'
import { supabase } from './supabase'

export type BoardPost = {
  id: string
  author_id: string | null
  title: string
  body: string | null
  tags: string[]
  media: string[]
  deleted: boolean
  mod_status: 'pending' | 'approved' | 'removed'
  vote_count: number
  upvote_count: number
  downvote_count: number
  comment_count: number
  created_at: string
  profiles: { display_name: string; first_name: string | null; last_name: string | null; avatar_url: string | null } | null
  my_vote?: 1 | -1 | null
}

export type BoardComment = {
  id: string
  post_id: string
  author_id: string | null
  parent_id: string | null
  body: string | null
  deleted: boolean
  mod_status: 'pending' | 'approved' | 'removed'
  reply_count: number
  upvote_count: number
  downvote_count: number
  created_at: string
  profiles: { display_name: string; first_name: string | null; last_name: string | null; avatar_url: string | null } | null
  my_vote?: 1 | -1 | null
}

const POST_SELECT = 'id, author_id, title, body, tags, media, deleted, mod_status, vote_count, upvote_count, downvote_count, comment_count, created_at, profiles!author_id(display_name, first_name, last_name, avatar_url)'
const COMMENT_SELECT = 'id, post_id, author_id, parent_id, body, deleted, mod_status, reply_count, upvote_count, downvote_count, created_at, profiles!author_id(display_name, first_name, last_name, avatar_url)'

export function useBoardFeed(blockedUserIds?: string[]) {
  const [posts, setPosts] = useState<BoardPost[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [hasMore, setHasMore] = useState(true)
  const PAGE = 20

  const load = useCallback(async (offset = 0) => {
    setLoading(true)
    setError(null)
    let q = supabase
      .from('board_posts')
      .select(POST_SELECT)
      .eq('mod_status', 'approved')
      .eq('deleted', false)
      .order('created_at', { ascending: false })
      .range(offset, offset + PAGE - 1)

    if (blockedUserIds && blockedUserIds.length > 0) {
      q = q.not('author_id', 'in', `(${blockedUserIds.join(',')})`)
    }

    const { data, error: err } = await q
    if (err) { setError(err.message); setLoading(false); return }
    const rows = (data ?? []) as unknown as BoardPost[]
    setPosts(offset === 0 ? rows : (prev) => [...prev, ...rows])
    setHasMore(rows.length === PAGE)
    setLoading(false)
  }, [blockedUserIds?.join(',')])

  const reload = useCallback(() => load(0), [load])
  const loadMore = useCallback(() => { if (hasMore && !loading) load(posts.length) }, [load, posts.length, hasMore, loading])
  const updatePost = useCallback((id: string, patch: Partial<BoardPost>) => {
    setPosts(prev => prev.map(p => p.id === id ? { ...p, ...patch } : p))
  }, [])

  return { posts, loading, error, hasMore, reload, loadMore, updatePost }
}

export function useBoardPost(postId: string | null) {
  const [post, setPost] = useState<BoardPost | null>(null)
  const [comments, setComments] = useState<BoardComment[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const reload = useCallback(async () => {
    if (!postId) return
    setLoading(true)
    setError(null)

    const [postRes, commentsRes, voteRes] = await Promise.all([
      supabase.from('board_posts').select(POST_SELECT).eq('id', postId).single(),
      supabase
        .from('board_comments')
        .select(COMMENT_SELECT)
        .eq('post_id', postId)
        .order('created_at', { ascending: true }),
      supabase.from('votes').select('value').eq('post_id', postId).maybeSingle(),
    ])

    if (postRes.error) { setError(postRes.error.message); setLoading(false); return }

    const loadedPost = {
      ...(postRes.data as unknown as BoardPost),
      my_vote: (voteRes.data?.value as 1 | -1 | null) ?? null,
    }
    setPost(loadedPost)

    const rawComments = (commentsRes.data ?? []) as unknown as BoardComment[]
    const commentIds = rawComments.map(c => c.id)

    let commentVoteMap: Record<string, 1 | -1> = {}
    if (commentIds.length > 0) {
      const { data: cvData } = await supabase
        .from('board_comment_votes')
        .select('comment_id, value')
        .in('comment_id', commentIds)
      for (const v of cvData ?? []) commentVoteMap[v.comment_id] = v.value as 1 | -1
    }

    setComments(rawComments.map(c => ({ ...c, my_vote: commentVoteMap[c.id] ?? null })))
    setLoading(false)
  }, [postId])

  const updateComment = useCallback((id: string, patch: Partial<BoardComment>) => {
    setComments(prev => prev.map(c => c.id === id ? { ...c, ...patch } : c))
  }, [])

  async function voteOnPost(value: 1 | -1) {
    if (!post || !postId) return
    const current = post.my_vote ?? null
    if (current === value) {
      setPost(p => p ? {
        ...p,
        upvote_count:   value ===  1 ? p.upvote_count   - 1 : p.upvote_count,
        downvote_count: value === -1 ? p.downvote_count - 1 : p.downvote_count,
        my_vote: null,
      } : p)
      await supabase.from('votes').delete().eq('post_id', postId)
    } else {
      setPost(p => p ? {
        ...p,
        upvote_count:   value ===  1 ? p.upvote_count   + 1 : (current ===  1 ? p.upvote_count   - 1 : p.upvote_count),
        downvote_count: value === -1 ? p.downvote_count + 1 : (current === -1 ? p.downvote_count - 1 : p.downvote_count),
        my_vote: value,
      } : p)
      await supabase.from('votes').upsert({ post_id: postId, value }, { onConflict: 'user_id,post_id' })
    }
  }

  async function voteOnComment(commentId: string, value: 1 | -1) {
    const comment = comments.find(c => c.id === commentId)
    if (!comment) return
    const current = comment.my_vote ?? null
    if (current === value) {
      updateComment(commentId, {
        upvote_count:   value ===  1 ? comment.upvote_count   - 1 : comment.upvote_count,
        downvote_count: value === -1 ? comment.downvote_count - 1 : comment.downvote_count,
        my_vote: null,
      })
      await supabase.from('board_comment_votes').delete().eq('comment_id', commentId)
    } else {
      updateComment(commentId, {
        upvote_count:   value ===  1 ? comment.upvote_count   + 1 : (current ===  1 ? comment.upvote_count   - 1 : comment.upvote_count),
        downvote_count: value === -1 ? comment.downvote_count + 1 : (current === -1 ? comment.downvote_count - 1 : comment.downvote_count),
        my_vote: value,
      })
      await supabase.from('board_comment_votes').upsert({ comment_id: commentId, value }, { onConflict: 'comment_id,user_id' })
    }
  }

  return { post, comments, loading, error, reload, voteOnPost, voteOnComment, updateComment }
}

export async function submitReport(params: {
  contentType: 'board_post' | 'board_comment' | 'build_log' | 'profile'
  contentId: string
  reason: string
}): Promise<{ error: string | null }> {
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not signed in' }
  const { error } = await supabase.from('reports').insert({
    reporter_id: user.id,
    content_type: params.contentType,
    content_id: params.contentId,
    reason: params.reason,
  })
  return { error: error?.message ?? null }
}
