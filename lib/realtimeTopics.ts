import { useEffect, useRef } from 'react'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { supabase } from './supabase'

// Team-scoped realtime (migration 168, owner 2026-11-10). Live updates arrive
// as Broadcast messages on PRIVATE topics, sent by database triggers:
//   team:<team_number>  meetings, announcements
//   chat:<channel_id>   messages, message_reactions, polls, poll_votes
//   user:<user_id>      notifications
// A client can join a topic only when RLS on realtime.messages allows it
// (public.realtime_topic_allowed): a current member of that team, a reader of
// that channel, that user. A payload is the table, the change type and ids,
// never content, so every screen re-fetches through its normal RLS-protected
// query, as it did with Postgres Changes. Keep each screen's focus/refresh
// fallback: a socket can drop.
//
// One channel per topic, shared by every screen that listens to it: a private
// topic's name is exact (no random suffix), and realtime-js hands back the
// existing channel for a topic, which cannot take new callbacks once joined.

export type ChangeEvent = {
  table: string
  op: 'INSERT' | 'UPDATE' | 'DELETE'
  id: string
  channel_id?: string
  author_id?: string | null
  message_id?: string
  poll_id?: string
  user_id?: string | null
}
type Listener = (e: ChangeEvent) => void
type Entry = { ch: RealtimeChannel; listeners: Set<Listener>; closeTimer: ReturnType<typeof setTimeout> | null }

const entries = new Map<string, Entry>()
// A topic whose channel is still leaving; a new subscriber waits for it.
const closing = new Map<string, Promise<unknown>>()
const GRACE_MS = 4000

export const teamTopic = (team: number) => `team:${team}`
export const chatTopic = (channelId: string) => `chat:${channelId}`
export const userTopic = (userId: string) => `user:${userId}`

function open(topic: string): Entry {
  const listeners = new Set<Listener>()
  const ch = supabase
    .channel(topic, { config: { private: true } })
    .on('broadcast', { event: 'change' }, (msg) => {
      const p = msg.payload as ChangeEvent | undefined
      if (!p || typeof p.id !== 'string' || typeof p.table !== 'string') return
      for (const l of Array.from(listeners)) {
        try { l(p) } catch { /* one screen's handler must not stop the others */ }
      }
    })
  ch.subscribe()
  const e: Entry = { ch, listeners, closeTimer: null }
  entries.set(topic, e)
  return e
}

/** Listen to a private topic; returns the unsubscribe function. */
export function subscribeTopic(topic: string, fn: Listener): () => void {
  let cancelled = false
  let entry: Entry | null = null
  const attach = () => {
    if (cancelled) return
    entry = entries.get(topic) ?? open(topic)
    if (entry.closeTimer) { clearTimeout(entry.closeTimer); entry.closeTimer = null }
    entry.listeners.add(fn)
  }
  const pending = closing.get(topic)
  if (pending) pending.finally(attach)
  else attach()
  return () => {
    cancelled = true
    const e = entry
    if (!e) return
    e.listeners.delete(fn)
    if (e.listeners.size > 0 || e.closeTimer) return
    // A short grace period: moving between screens re-subscribes at once.
    e.closeTimer = setTimeout(() => {
      e.closeTimer = null
      if (e.listeners.size > 0 || entries.get(topic) !== e) return
      entries.delete(topic)
      const p = supabase.removeChannel(e.ch).catch(() => undefined).finally(() => { closing.delete(topic) })
      closing.set(topic, p)
    }, GRACE_MS)
  }
}

/** React hook: listen to one topic (null = none). The handler may change freely. */
export function useTopic(topic: string | null | undefined, fn: Listener) {
  const ref = useRef(fn)
  ref.current = fn
  useEffect(() => {
    if (!topic) return
    return subscribeTopic(topic, (e) => ref.current(e))
  }, [topic])
}

/** React hook: listen to several topics at once (e.g. every chat channel shown). */
export function useTopics(topics: string[], fn: Listener) {
  const ref = useRef(fn)
  ref.current = fn
  const key = Array.from(new Set(topics)).sort().join('|')
  useEffect(() => {
    if (!key) return
    const offs = key.split('|').map(t => subscribeTopic(t, (e) => ref.current(e)))
    return () => { for (const off of offs) off() }
  }, [key])
}
