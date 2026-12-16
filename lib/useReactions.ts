import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from './supabase'
import { chatTopic, useTopic } from './realtimeTopics'

export type ReactionGroup = {
  emoji: string
  count: number
  by_me: boolean
}

// messageId → sorted array of ReactionGroups
export type ReactionsMap = Record<string, ReactionGroup[]>

// id is the primary key since migration 159; user_id is null for a reaction
// whose author deleted their account (kept as "Former member").
type ReactionRow = { id?: string; message_id: string; user_id: string | null; emoji: string }

function sameRow(a: ReactionRow, b: ReactionRow): boolean {
  if (a.id && b.id) return a.id === b.id
  return a.message_id === b.message_id && a.user_id === b.user_id && a.emoji === b.emoji
}

// Pure: groups raw rows into per-message emoji counts. `by_me` is derived
// here, live, from `currentUserId` — never baked into stored state — so it's
// always correct the instant currentUserId resolves, regardless of whether
// rows were fetched before or after auth finished loading. Previously by_me
// was computed once at fetch time from a ref that could still be null if
// reactions loaded before supabase.auth.getUser() resolved, and nothing ever
// recomputed it afterward — own reactions rendered as someone else's until a
// click forced a resync. Keeping raw rows + deriving via useMemo eliminates
// that whole class of race, for every emoji and every message, permanently.
function groupRows(rows: ReactionRow[], currentUserId: string | null): ReactionsMap {
  const grouped: ReactionsMap = {}
  for (const r of rows) {
    if (!grouped[r.message_id]) grouped[r.message_id] = []
    const g = grouped[r.message_id]
    const existing = g.find(x => x.emoji === r.emoji)
    if (existing) {
      existing.count++
      if (r.user_id === currentUserId) existing.by_me = true
    } else {
      g.push({ emoji: r.emoji, count: 1, by_me: r.user_id === currentUserId })
    }
  }
  return grouped
}

// ── Hook ───────────────────────────────────────────────────────────────────────

export function useReactions(channelId: string | null, currentUserId: string | null) {
  const [rows, setRows] = useState<ReactionRow[]>([])

  // Ref so Realtime callbacks and fetchAll always see the current tracked-ID
  // set without needing it in a dependency array.
  const msgIdSetRef = useRef<Set<string>>(new Set())

  // Stable: load reactions for all tracked message IDs.
  // Called by the channel screen after messages load and after channel change.
  const fetchAll = useCallback(async () => {
    const ids = [...msgIdSetRef.current]
    if (!ids.length) { setRows([]); return }
    const { data } = await supabase
      .from('message_reactions')
      .select('id, message_id, user_id, emoji')
      .in('message_id', ids)
    if (!data) return
    setRows(data as ReactionRow[])
  }, [])

  // Stable: called by channel screen when its message list changes.
  // Updates the set of known IDs so Realtime events for new messages are applied.
  const trackMessages = useCallback((ids: string[]) => {
    msgIdSetRef.current = new Set(ids)
  }, [])

  // Live changes (migration 168): reactions arrive on the channel's private
  // topic as an id, the message id and the change type; an added reaction is
  // read back through reactions_channel_read. msgIdSetRef ignores reactions on
  // messages that are not in the current view.
  useEffect(() => { if (!channelId) setRows([]) }, [channelId])
  useTopic(channelId ? chatTopic(channelId) : null, async (e) => {
    if (e.table !== 'message_reactions') return
    if (e.op === 'DELETE') { setRows(prev => prev.filter(x => x.id !== e.id)); return }
    if (e.op !== 'INSERT' || !e.message_id || !msgIdSetRef.current.has(e.message_id)) return
    const { data } = await supabase.from('message_reactions').select('id, message_id, user_id, emoji').eq('id', e.id).maybeSingle()
    if (!data) return
    const r = data as ReactionRow
    // Content-based dedupe: this client's own optimistic add is already there.
    setRows(prev => prev.some(x => (x.id && x.id === r.id) || sameRow(x, r)) ? prev : [...prev, r])
  })

  // Live-derived — recomputes whenever rows OR currentUserId change, so a
  // currentUserId that resolves after rows have already loaded still ends up
  // with correct by_me flags on the very next render, no refetch needed.
  const byMessage = useMemo(() => groupRows(rows, currentUserId), [rows, currentUserId])

  // Toggle a reaction on/off. Optimistic update first; rollback to DB state on
  // error. Only the current user's own reactions can be toggled (RLS enforces).
  const toggleReaction = useCallback(async (messageId: string, emoji: string): Promise<void> => {
    const uid = currentUserId
    if (!uid) return

    const fake = { message_id: messageId, user_id: uid, emoji }
    const alreadyMine = rows.some(r => sameRow(r, fake))

    // Optimistic update
    setRows(prev =>
      alreadyMine
        ? prev.filter(r => !sameRow(r, fake))
        : (prev.some(r => sameRow(r, fake)) ? prev : [...prev, fake]),
    )

    if (alreadyMine) {
      const { error } = await supabase
        .from('message_reactions')
        .delete()
        .eq('message_id', messageId)
        .eq('user_id', uid)
        .eq('emoji', emoji)
      if (error) await fetchAll()
    } else {
      const { error } = await supabase
        .from('message_reactions')
        .insert({ message_id: messageId, user_id: uid, emoji })
      if (error) await fetchAll()
    }
  }, [rows, currentUserId, fetchAll])

  return { byMessage, fetchAll, trackMessages, toggleReaction }
}
