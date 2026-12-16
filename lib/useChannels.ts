import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { supabase } from './supabase'
import { hasLiveSession } from './liveSession'
import { chatTopic, useTopic } from './realtimeTopics'

export type ChannelType = 'team' | 'mentors' | 'leads' | 'standard' | 'announcements'

export type Channel = {
  id: string
  team_number: number
  name: string
  auto_join: boolean
  channel_type: ChannelType
  created_at: string
}

export type MessageAttachment = {
  filename: string
  size_bytes: number
  mime_type: string
}

// Lightweight preview of the replied-to message, joined via reply_to_id FK.
// Rendered as a quoted block above the message body.
// No nested profiles join here — PostgREST confuses two profiles!author_id joins
// at different levels of a self-referential join, silently nulling the outer one.
// Reply author names are resolved client-side via profileCache in the channel screen.
export type ReplyRef = {
  id: string
  author_id: string | null
  body: string | null
  deleted: boolean
} | null

export type Message = {
  id: string
  channel_id: string
  author_id: string | null
  body: string | null
  deleted: boolean
  edited: boolean
  mod_flagged: boolean
  created_at: string
  attachment_id: string | null
  reply_to_id: string | null
  profiles: {
    display_name: string
    first_name: string | null
    last_name: string | null
    avatar_url: string | null
  } | null
  team_files: MessageAttachment | null
}

// No profiles join in MSG_SELECT — PostgREST resolution is unreliable here due to
// multiple paths from messages→profiles and the self-referential reply_to_id FK.
// Profiles fetched separately via loadProfiles; reply refs via replyRefMap in the screen.
// IMPORTANT: only add columns here that exist in the DB (pushed migration).
const MSG_SELECT =
  'id, channel_id, author_id, body, deleted, edited, mod_flagged, created_at, attachment_id, reply_to_id,' +
  ' team_files!attachment_id(filename, size_bytes, mime_type)'

type ProfileRow = {
  id: string
  display_name: string
  first_name: string | null
  last_name: string | null
  avatar_url: string | null
}

export type ProfileEntry = NonNullable<Message['profiles']>

// Three-state result:
//   found[id]   = ProfileEntry  → account exists, use the data
//   missing[id] = true          → query succeeded, zero rows → account is gone
//   (absent)                    → query errored → don't mark deleted, retry later
type LoadResult = {
  found: Record<string, ProfileEntry>
  missing: string[]
  errored: boolean
}

async function loadProfiles(ids: string[]): Promise<LoadResult> {
  const unique = [...new Set(ids.filter(Boolean))]
  if (!unique.length) return { found: {}, missing: [], errored: false }
  const { data, error } = await supabase
    .from('profiles')
    .select('id, display_name, first_name, last_name, avatar_url')
    .in('id', unique)
  if (error) {
    console.error('[loadProfiles] error for ids:', unique, error)
    return { found: {}, missing: [], errored: true }
  }
  const rows = (data ?? []) as ProfileRow[]
  const found = Object.fromEntries(
    rows.map(({ id, display_name, first_name, last_name, avatar_url }) => [
      id, { display_name, first_name, last_name, avatar_url },
    ]),
  )
  const missing = unique.filter(id => !found[id])
  return { found, missing, errored: false }
}

// Maps author_id → ProfileEntry (found) | null (confirmed gone) | absent (not yet queried).
// Exported so the channel screen can drive author-header logic without touching message.profiles.
export type ProfilesMap = Record<string, ProfileEntry | null>

export function useTeamChannels(teamNumber: number | null) {
  const [channels, setChannels] = useState<Channel[]>([])
  const [loading, setLoading]   = useState(false)
  const [error, setError]       = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!teamNumber) return
    setLoading(true)
    setError(null)
    const { data, error: err } = await supabase
      .from('channels')
      .select('id, team_number, name, auto_join, channel_type, created_at')
      .eq('team_number', teamNumber)
      .order('created_at', { ascending: true })
    if (err) setError(err.message)
    else setChannels(data ?? [])
    setLoading(false)
  }, [teamNumber])

  useEffect(() => { load() }, [load])

  return { channels, loading, error, reload: load }
}

export function useChannelMessages(channelId: string | null) {
  const [messages, setMessages]       = useState<Message[]>([])
  const [profilesMap, setProfilesMap] = useState<ProfilesMap>({})
  const [loading, setLoading]         = useState(false)
  const [error, setError]             = useState<string | null>(null)
  const heartbeatRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const appStateRef  = useRef<string>(AppState.currentState ?? 'active')

  // Merge a LoadResult into profilesMap.
  // Only marks IDs as null (deleted) when the query succeeded with 0 rows —
  // errors leave the key absent so the UI doesn't falsely show "[deleted user]".
  const applyProfiles = useCallback((result: LoadResult) => {
    if (result.errored) return
    setProfilesMap(prev => {
      const next = { ...prev }
      for (const [id, entry] of Object.entries(result.found)) next[id] = entry
      for (const id of result.missing) if (!(id in next)) next[id] = null
      return next
    })
  }, [])

  const fetchAll = useCallback(async () => {
    if (!channelId) return
    const { data, error: err } = await supabase
      .from('messages')
      .select(MSG_SELECT)
      .eq('channel_id', channelId)
      .order('created_at', { ascending: true })
      .limit(100)
    if (err) { setError(err.message); return }
    const msgs = (data ?? []) as unknown as Message[]
    setMessages(msgs)
    const authorIds = msgs.map(m => m.author_id).filter((id): id is string => id !== null)
    const result = await loadProfiles(authorIds)
    applyProfiles(result)
    setError(null)
  }, [channelId, applyProfiles])

  // Called by Realtime INSERT events and explicitly after sendMessage.
  // Retries only if the message row itself isn't visible yet.
  // Profile state flows through profilesMap — never embedded on the message.
  const fetchOne = useCallback(async (messageId: string, attempt = 0) => {
    const { data } = await supabase
      .from('messages')
      .select(MSG_SELECT)
      .eq('id', messageId)
      .single()
    if (!data) {
      if (attempt < 5) setTimeout(() => fetchOne(messageId, attempt + 1), 700)
      return
    }
    const msg = data as unknown as Message
    setMessages(prev => {
      if (prev.findIndex(m => m.id === messageId) >= 0) return prev
      return [...prev, msg]
    })
    if (msg.author_id) {
      const result = await loadProfiles([msg.author_id])
      applyProfiles(result)
    }
  }, [applyProfiles])

  // Live changes (migration 168): chat:<channel_id> is a private topic only
  // this channel's readers can join; it carries the message id and change
  // type, never the text. Both an insert and an edit or unsend re-read the
  // row through messages_channel_read.
  useTopic(channelId ? chatTopic(channelId) : null, async (e) => {
    if (e.table !== 'messages') return
    if (e.op === 'INSERT') { fetchOne(e.id); return }
    if (e.op === 'UPDATE') {
      const { data } = await supabase.from('messages').select('id, deleted, edited, body').eq('id', e.id).maybeSingle()
      if (!data) return
      const row = data as { id: string; deleted: boolean; edited: boolean; body: string | null }
      setMessages(prev => prev.map(m => m.id === row.id ? { ...m, deleted: row.deleted, edited: row.edited, body: row.body } : m))
    }
  })

  useEffect(() => {
    if (!channelId) return

    setLoading(true)
    fetchAll().finally(() => setLoading(false))

    // Live changes arrive on this channel's private topic (chatTopic, see the
    // useTopic call below); this effect keeps the heartbeat and app-state refresh.

    // 30s heartbeat: catches missed events if the Realtime socket drops/reconnects.
    // Skipped while the tab is hidden (2026-11-16 log review: an open channel in a
    // background tab refetched every message twice a minute); a tab that comes
    // back refetches at once.
    const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden'
    // Never without a live session (lib/liveSession.ts).
    const poll = () => { if (!hidden()) hasLiveSession().then((ok) => { if (ok) fetchAll() }) }
    heartbeatRef.current = setInterval(poll, 30_000)
    const onVisible = poll
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible)

    const appSub = AppState.addEventListener('change', (nextState) => {
      if (appStateRef.current.match(/inactive|background/) && nextState === 'active') {
        fetchAll()
      }
      appStateRef.current = nextState
    })

    return () => {
      if (heartbeatRef.current) clearInterval(heartbeatRef.current)
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible)
      appSub.remove()
    }
  }, [channelId, fetchAll, fetchOne])

  // Optimistic sends: a local placeholder shows at once, and is swapped for the
  // real row by fetchOne when the server confirms it.
  const appendOptimistic = useCallback((msg: Message) => {
    setMessages(prev => [...prev, msg])
  }, [])
  const removeMessage = useCallback((id: string) => {
    setMessages(prev => prev.filter(m => m.id !== id))
  }, [])

  return { messages, profilesMap, loading, error, reload: fetchAll, fetchOneById: fetchOne, appendOptimistic, removeMessage }
}

export type SendResult = {
  id: string
  resources?: { message: string; line: string; chat: string } | null
}

export async function sendMessage(
  channelId: string,
  body: string,
  attachmentId?: string | null,
  replyToId?: string | null,
): Promise<SendResult> {
  const { data, error } = await supabase.functions.invoke('submit-message', {
    body: {
      channel_id: channelId,
      body,
      attachment_id: attachmentId ?? null,
      reply_to_id: replyToId ?? null,
    },
  })
  if (error) throw new Error(error.message ?? 'Failed to send message')
  if (data?.error) throw new Error(data.error)
  return data as SendResult
}

export async function deleteMessage(messageId: string): Promise<void> {
  const { error } = await supabase
    .from('messages')
    .update({ deleted: true })
    .eq('id', messageId)
  if (error) throw new Error(error.message)
}

export async function editMessage(messageId: string, body: string): Promise<void> {
  const { data, error } = await supabase
    .from('messages')
    .update({ body, edited: true })
    .eq('id', messageId)
    .select('id')
  if (error) throw new Error(error.message)
  if (!data || data.length === 0) throw new Error('Update did not apply — you may not have permission to edit this message.')
}

export async function createChannel(teamNumber: number, name: string): Promise<Channel> {
  const { data, error } = await supabase
    .from('channels')
    .insert({ team_number: teamNumber, name })
    .select('id, team_number, name, auto_join, created_at')
    .single()
  if (error) throw new Error(error.message)
  return data as Channel
}

// Call after createChannel when the creator is NOT a mentor_admin.
// mentor_admins are implicit channel members and must NOT be inserted into
// channel_members (the block_mentor_in_channel_members trigger would reject it).
export async function enrollCreator(channelId: string, userId: string): Promise<void> {
  const { error } = await supabase
    .from('channel_members')
    .insert({ channel_id: channelId, user_id: userId })  // default permission = messaging
  if (error) throw new Error(error.message)
}

// mentor_admin only (RLS: channels_mentor_delete, migration 054). Cascades to
// channel_members and messages via their own ON DELETE CASCADE FKs.
export async function deleteChannel(channelId: string): Promise<void> {
  const { error } = await supabase.from('channels').delete().eq('id', channelId).select('id')
  if (error) throw new Error(error.message)
}
