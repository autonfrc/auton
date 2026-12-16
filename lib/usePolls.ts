import { useCallback, useEffect, useRef, useState } from 'react'
import { fillFormerAuthors } from './memberNames'
import { supabase } from './supabase'
import { chatTopic, useTopic } from './realtimeTopics'

// Polls attached to announcements (migration 088). Scoped by channel_id
// rather than by announcement id: the announcements channel loads at most 100
// announcements, so one channel-wide query covers every poll on screen and
// needs no re-fetch as the list grows.
//
// Voting goes straight to Supabase with no Edge Function — poll_votes_write
// is `user_id = auth.uid()` plus a team-membership test, both enforced against
// the caller's JWT, so there is nothing for a server function to add.
//
// NOTE: polls are not secret ballots. poll_votes_select lets any team member
// read every vote row including voter identity, and the UI shows names to
// match. See migration 088's header — this is deliberate, not an oversight.

export type PollTypeValue = 'single' | 'multiple'

export type PollRow = {
  id: string
  channel_id: string
  announcement_id: string | null
  /** Set for a poll on a chat message (migration 141); null for announcement polls. */
  message_id: string | null
  question: string
  options: string[]
  poll_type: PollTypeValue
  closes_at: string | null
  closed_by: string | null
  created_by: string | null
  created_at: string
}

export type PollVoteRow = {
  /** Primary key since migration 159. */
  id?: string
  poll_id: string
  /** null: the voter deleted their account; the vote still counts ("Former member"). */
  user_id: string | null
  selected_options: number[]
  profiles: { display_name: string } | null
}

const POLL_SELECT =
  'id, channel_id, announcement_id, message_id, question, options, poll_type, closes_at, closed_by, created_by, created_at'
// poll_votes has exactly one FK to profiles (user_id), but the hint is
// explicit anyway to match every other select in the codebase.
const VOTE_SELECT = 'id, poll_id, user_id, selected_options, profiles!user_id(display_name)'

/**
 * A poll is closed once `closes_at` is in the past. Closing manually writes
 * `closes_at = now()`, so one predicate covers both the scheduled deadline and
 * the CLOSE POLL button — `closed_by` records *who* closed it, never *whether*.
 */
export function isPollClosed(p: Pick<PollRow, 'closes_at'>): boolean {
  return !!p.closes_at && new Date(p.closes_at).getTime() <= Date.now()
}

export function usePolls(channelId: string | null, userId: string | null) {
  const [polls, setPolls] = useState<PollRow[]>([])
  const [votes, setVotes] = useState<PollVoteRow[]>([])
  const [loading, setLoading] = useState(true)

  // Known poll ids, for filtering Realtime events down to what is on screen.
  // A ref, not state, so the subscription effect never re-runs on a new poll.
  const pollIdsRef = useRef<Set<string>>(new Set())
  // The viewer's own display name, so an optimistic vote row can carry a name
  // instead of flashing "Unknown" until the refetch lands.
  const myNameRef = useRef<string | null>(null)

  useEffect(() => {
    if (!userId) { myNameRef.current = null; return }
    supabase
      .from('profiles')
      .select('display_name')
      .eq('id', userId)
      .maybeSingle()
      .then(({ data }) => { myNameRef.current = (data as { display_name: string } | null)?.display_name ?? null })
  }, [userId])

  const load = useCallback(async () => {
    if (!channelId) { setPolls([]); setVotes([]); setLoading(false); return }
    setLoading(true)

    const { data: pollData } = await supabase
      .from('polls')
      .select(POLL_SELECT)
      .eq('channel_id', channelId)
    const rows = (pollData as unknown as PollRow[]) ?? []
    setPolls(rows)
    pollIdsRef.current = new Set(rows.map(p => p.id))

    if (rows.length === 0) { setVotes([]); setLoading(false); return }

    const { data: voteData } = await supabase
      .from('poll_votes')
      .select(VOTE_SELECT)
      .in('poll_id', rows.map(p => p.id))
    // Voters who have left keep their name (member_display_names, migration 159).
    setVotes(await fillFormerAuthors((voteData as unknown as PollVoteRow[]) ?? [], 'user_id', 'profiles'))
    setLoading(false)
  }, [channelId])

  useEffect(() => { load() }, [load])

  // Live changes (migration 168): polls and votes arrive on the channel's
  // private topic (chat:<channel_id>) as ids and the change type; rows are read
  // back through polls_select / poll_votes_select. pollIdsRef ignores votes on
  // polls that are not on this screen.
  async function applyRow(pollId: string, voterId: string) {
    const { data } = await supabase
      .from('poll_votes')
      .select(VOTE_SELECT)
      .eq('poll_id', pollId)
      .eq('user_id', voterId)
      .maybeSingle()
    // Gone by the time we read it (a vote taken back, migration 172): drop it.
    if (!data) { setVotes(rows => rows.filter(v => !(v.poll_id === pollId && v.user_id === voterId))); return }
    const row = data as unknown as PollVoteRow
    setVotes(rows => [
      ...rows.filter(v => !(v.poll_id === row.poll_id && v.user_id === row.user_id)),
      row,
    ])
  }
  useTopic(channelId ? chatTopic(channelId) : null, async (e) => {
    if (e.table === 'polls') {
      if (e.op === 'DELETE') { setPolls(rows => rows.filter(p => p.id !== e.id)); return }
      const { data } = await supabase.from('polls').select(POLL_SELECT).eq('id', e.id).maybeSingle()
      if (!data) return
      const row = data as unknown as PollRow
      // pollIdsRef gates the vote handlers below.
      pollIdsRef.current.add(row.id)
      // Deduped: the author's own client already inserted this row and reloaded.
      setPolls(rows => rows.some(p => p.id === row.id) ? rows.map(p => p.id === row.id ? row : p) : [...rows, row])
      return
    }
    if (e.table !== 'poll_votes') return
    if (e.op === 'DELETE') { setVotes(rows => rows.filter(v => v.id !== e.id)); return }
    if (!e.poll_id || !e.user_id || !pollIdsRef.current.has(e.poll_id)) return
    applyRow(e.poll_id, e.user_id)
  })

  /**
   * Casts or changes the viewer's vote. Single-choice replaces the selection
   * (tapping the chosen option clears it); multiple-choice toggles the tapped
   * option in or out. Optimistic, with a
   * rollback to the exact prior rows on failure. Returns an error message or
   * null.
   */
  const vote = useCallback(async (poll: PollRow, optionIndex: number): Promise<string | null> => {
    if (!userId) return 'Not signed in.'
    if (isPollClosed(poll)) return null

    const mine = votes.find(v => v.poll_id === poll.id && v.user_id === userId)
    const current = mine?.selected_options ?? []
    // Tapping the chosen option again clears it (owner, 2026-11-13); in a
    // single-choice poll another option replaces it.
    const next = poll.poll_type === 'single'
      ? (current.includes(optionIndex) ? [] : [optionIndex])
      : current.includes(optionIndex)
        ? current.filter(i => i !== optionIndex)
        : [...current, optionIndex].sort((a, b) => a - b)

    const prevRows = votes
    const others = (rows: PollVoteRow[]) => rows.filter(v => !(v.poll_id === poll.id && v.user_id === userId))

    // A vote taken back is deleted, never saved empty (owner, 2026-11-14;
    // migration 172 enforces the same rule in the database).
    if (next.length === 0) {
      setVotes(rows => others(rows))
      const { error } = await supabase
        .from('poll_votes')
        .delete()
        .eq('poll_id', poll.id)
        .eq('user_id', userId)
        .select('id')
      if (error) { setVotes(prevRows); return error.message }
      return null
    }

    setVotes(rows => [
      ...others(rows),
      {
        poll_id: poll.id,
        user_id: userId,
        selected_options: next,
        profiles: mine?.profiles ?? (myNameRef.current ? { display_name: myNameRef.current } : null),
      },
    ])

    const { error } = await supabase.from('poll_votes').upsert(
      { poll_id: poll.id, user_id: userId, selected_options: next, updated_at: new Date().toISOString() },
      { onConflict: 'poll_id,user_id' },
    )
    if (error) { setVotes(prevRows); return error.message }
    return null
  }, [userId, votes])

  /**
   * Closing writes both columns at once — `closes_at = now()` is what every
   * reader tests, `closed_by` is the record of who did it. RLS allows this for
   * a mentor_admin on any poll, or a lead on their own (migration 088).
   */
  const closePoll = useCallback(async (pollId: string): Promise<string | null> => {
    if (!userId) return 'Not signed in.'
    const closedAt = new Date().toISOString()
    const prevRows = polls
    setPolls(rows => rows.map(p => p.id === pollId ? { ...p, closes_at: closedAt, closed_by: userId } : p))
    const { error } = await supabase
      .from('polls')
      .update({ closes_at: closedAt, closed_by: userId })
      .eq('id', pollId)
    if (error) { setPolls(prevRows); return error.message }
    return null
  }, [userId, polls])

  return { polls, votes, loading, vote, closePoll, reload: load }
}
