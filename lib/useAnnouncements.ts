import { useCallback, useEffect, useState } from 'react'
import { fillFormerAuthors } from './memberNames'
import { supabase } from './supabase'
import { teamTopic, useTopic } from './realtimeTopics'
import { usePageLoading, usePageState } from './pageState'

export type AnnouncementItem = {
  id: string
  team_number: number
  author_id: string | null
  body: string
  created_at: string
  profiles: {
    display_name: string
    first_name: string | null
    last_name: string | null
  } | null
}

const SELECT = 'id, team_number, author_id, body, created_at, profiles!author_id(display_name, first_name, last_name)'

export function useAnnouncements(teamNumber: number | null) {
  // Remembered in memory per user and team (lib/pageState.ts): reopening the
  // channel paints the last list at once; the load refreshes it (owner, 2026-11-27).
  const [items, setItems] = usePageState<AnnouncementItem[]>('announcements:items', [])
  const [loading, setLoading] = usePageLoading('announcements')
  const [userId, setUserId] = useState<string | null>(null)
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(new Set())

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setUserId(data.user?.id ?? null))
  }, [])

  const load = useCallback(async () => {
    if (!teamNumber) return
    setLoading(true)
    const [annRes, dismissRes] = await Promise.all([
      supabase
        .from('announcements')
        .select(SELECT)
        .eq('team_number', teamNumber)
        .order('created_at', { ascending: true })
        .limit(100),
      // Gracefully handles the case where userId hasn't resolved yet: empty Set
      userId
        ? supabase.from('announcement_dismissals').select('announcement_id').eq('user_id', userId)
        : Promise.resolve({ data: [] as { announcement_id: string }[] }),
    ])
    // A former member's name comes from member_display_names (migration 159).
    setItems(await fillFormerAuthors((annRes.data ?? []) as unknown as AnnouncementItem[], 'author_id', 'profiles'))
    setDismissedIds(new Set((dismissRes.data ?? []).map((r) => r.announcement_id)))
    setLoading(false)
  }, [teamNumber, userId])

  useEffect(() => { load() }, [load])

  const dismiss = useCallback((id: string) => {
    // Optimistic — this hides the PINNED chip/dismiss row immediately.
    setDismissedIds(prev => new Set([...prev, id]))
    if (userId) {
      supabase.from('announcement_dismissals').insert({ announcement_id: id, user_id: userId }).then()
    }
  }, [userId])

  // Live changes (migration 168): the team's private topic carries each
  // announcement's id and change type; the row itself is read back through
  // announcements_team_read, so nothing arrives that RLS would not show.
  useTopic(teamNumber ? teamTopic(teamNumber) : null, async (e) => {
    if (e.table !== 'announcements') return
    if (e.op === 'DELETE') { setItems(prev => prev.filter(item => item.id !== e.id)); return }
    const { data } = await supabase.from('announcements').select(SELECT).eq('id', e.id).maybeSingle()
    if (!data) return
    const [row] = await fillFormerAuthors([data as unknown as AnnouncementItem], 'author_id', 'profiles')
    setItems(prev => prev.some(item => item.id === row.id)
      ? prev.map(item => item.id === row.id ? row : item)
      : [...prev, row])
  })

  // Returns the new announcement's id so a caller can attach a poll to it
  // (polls.announcement_id, migration 088). The insert is followed by
  // .select('id').single() rather than a bare insert for that reason —
  // announcements_team_read already permits reading the row back.
  async function sendAnnouncement(body: string): Promise<string | null> {
    if (!teamNumber) return null
    // getSession reads the signed-in user from the local session. getUser makes
    // a network round trip on every send, before the insert can start.
    // RLS still checks author_id on the insert itself.
    const { data: { session } } = await supabase.auth.getSession()
    const user = session?.user
    if (!user) throw new Error('Not authenticated')
    const { data, error } = await supabase
      .from('announcements')
      .insert({ team_number: teamNumber, author_id: user.id, body })
      .select('id')
      .single()
    if (error) throw new Error(error.message)
    const id = (data as { id: string } | null)?.id ?? null

    // Email opted-in parent/guardian contacts. Deliberately not awaited and
    // deliberately silent: the announcement is already committed and cannot be
    // rolled back, so a mail failure must not read to the author as "your post
    // didn't send". The function re-reads the row server-side and re-checks
    // the author, so only the ID crosses the wire. .catch keeps a rejected
    // promise from surfacing as an unhandled rejection.
    if (id) {
      supabase.functions
        .invoke('send-announcement-emails', { body: { announcement_id: id } })
        .catch(() => {})
    }

    return id
  }

  async function updateAnnouncement(id: string, body: string) {
    const { error } = await supabase
      .from('announcements')
      .update({ body })
      .eq('id', id)
    if (error) throw new Error(error.message)
    // Optimistic update
    setItems(prev => prev.map(item => item.id === id ? { ...item, body } : item))
  }

  async function deleteAnnouncement(id: string) {
    const { error } = await supabase
      .from('announcements')
      .delete()
      .eq('id', id)
    if (error) throw new Error(error.message)
    // Optimistic remove
    setItems(prev => prev.filter(item => item.id !== id))
  }

  return { items, loading, dismissedIds, dismiss, sendAnnouncement, updateAnnouncement, deleteAnnouncement }
}
