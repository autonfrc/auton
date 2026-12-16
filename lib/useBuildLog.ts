import { useState, useCallback, useEffect, useRef } from 'react'
import { usePageState } from './pageState'
import { fillFormerAuthors } from './memberNames'
import { supabase } from './supabase'

export type BuildLogEntry = {
  id: string
  team_number: number
  author_id: string | null
  title: string
  body: string | null
  subsystem_tags: string[]
  media: string[]
  mod_status: 'pending' | 'approved' | 'removed'
  like_count: number
  comment_count: number
  // Migration 122 — replaces the old single `project_id` FK. meeting_id/
  // sub_team_id are real FKs (ON DELETE SET NULL); project_ids has no FK
  // (an array element can't carry one) so a deleted project instead gets its
  // id replaced with null in place, in every tagged entry's array, by a
  // trigger on projects — see that migration for the full mechanism. Every
  // *_snapshot field is the name at tagging time, frozen once its id goes
  // null, never a live mirror of the current name.
  meeting_id: string | null
  meeting_name_snapshot: string | null
  sub_team_id: string | null
  sub_team_name_snapshot: string | null
  project_ids: (string | null)[] | null
  project_name_snapshots: (string | null)[] | null
  created_at: string
  teams: { name: string } | null
  profiles: { display_name: string; first_name: string | null; last_name: string | null; avatar_url: string | null } | null
}

const TAG_COLS = 'meeting_id, meeting_name_snapshot, sub_team_id, sub_team_name_snapshot, project_ids, project_name_snapshots'

export const SUBSYSTEM_TAGS = [
  'Drive', 'Intake', 'Shooter', 'Climber',
  'Electronics', 'Software', 'CAD', 'Design',
  'Strategy', 'Other',
]

export function useBuildLogFeed(teamNumber?: number, blockedUserIds?: string[]) {
  const [entries, setEntries] = useState<BuildLogEntry[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [hasMore, setHasMore] = useState(true)
  const PAGE = 20

  const load = useCallback(async (offset = 0) => {
    setLoading(true)
    setError(null)
    let q = supabase
      .from('build_log_entries')
      // Frozen (SOCIAL_ENABLED=false, feed.tsx only) — project_id dropped by
      // migration 122 with no replacement here; this hook never rendered it.
      .select('id, team_number, author_id, title, body, subsystem_tags, media, mod_status, created_at, teams(name), like_count, comment_count, profiles!author_id(display_name, first_name, last_name, avatar_url)')
      .eq('mod_status', 'approved')
      .order('created_at', { ascending: false })
      .range(offset, offset + PAGE - 1)

    if (teamNumber) q = q.eq('team_number', teamNumber)
    if (blockedUserIds && blockedUserIds.length > 0) {
      q = q.not('author_id', 'in', `(${blockedUserIds.join(',')})`)
    }

    const { data, error: err } = await q
    if (err) { setError(err.message); setLoading(false); return }
    const rows = await fillFormerAuthors((data ?? []) as unknown as BuildLogEntry[], 'author_id', 'profiles')
    setEntries(offset === 0 ? rows : (prev) => [...prev, ...rows])
    setHasMore(rows.length === PAGE)
    setLoading(false)
  }, [teamNumber, blockedUserIds?.join(',')])

  const reload = useCallback(() => load(0), [load])
  const loadMore = useCallback(() => { if (hasMore && !loading) load(entries.length) }, [load, entries.length, hasMore, loading])
  const updateEntry = useCallback((id: string, patch: Partial<BuildLogEntry>) => {
    setEntries(prev => prev.map(e => e.id === id ? { ...e, ...patch } : e))
  }, [])

  return { entries, loading, error, hasMore, reload, loadMore, updateEntry }
}

// ── useMyTeamBuildLog ─────────────────────────────────────────────────────────
// Used by: Team page's Build Log tab (app/(app)/(team)/build-log/index.tsx).
// Deliberately separate from useBuildLogFeed (approved-only; now used only by
// the frozen feed.tsx — never change its filtering behavior). The build log is
// team-private (migration 113): build_log_team_read lets a member read only
// their OWN team's entries, in every mod_status, so useBuildLogFeed can no
// longer return another team's entries at all. This hook shows every
// mod_status (pending, approved, removed) for the viewer's own team — the bug
// it fixed was purely client-side (no team scoping, plus a hardcoded
// approved-only filter that hid a team's own pending/removed entries).
export function useMyTeamBuildLog(teamNumber: number | null) {
  // Remembered in memory per user and team (lib/pageState.ts); reload()
  // refreshes the first page in the background.
  const [entries, setEntries] = usePageState<BuildLogEntry[]>('buildlog:entries', [])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [hasMore, setHasMore] = usePageState('buildlog:hasMore', true)
  const PAGE = 20

  const load = useCallback(async (offset = 0) => {
    if (!teamNumber) { setEntries([]); setHasMore(false); setLoading(false); return }
    setLoading(true)
    setError(null)

    const { data, error: err } = await supabase
      .from('build_log_entries')
      .select(`id, team_number, author_id, title, body, subsystem_tags, media, mod_status, created_at, ${TAG_COLS}, teams(name), like_count, comment_count, profiles!author_id(display_name, first_name, last_name, avatar_url)`)
      // Server-side scope — the actual WHERE clause sent to Postgres. RLS
      // (build_log_team_read, migration 113) independently limits reads to the
      // viewer's own team, so this is a narrowing filter, not the security gate.
      .eq('team_number', teamNumber)
      .order('created_at', { ascending: false })
      .range(offset, offset + PAGE - 1)

    if (err) { setError(err.message); setLoading(false); return }
    // Defensive client-side re-scope — belt-and-suspenders so a future query
    // edit that accidentally drops the .eq above can't leak another team's
    // entries onto this screen.
    const rows = await fillFormerAuthors(((data ?? []) as unknown as BuildLogEntry[]).filter(e => e.team_number === teamNumber), 'author_id', 'profiles')
    setEntries(offset === 0 ? rows : (prev) => [...prev, ...rows])
    setHasMore(rows.length === PAGE)
    setLoading(false)
  }, [teamNumber])

  const reload = useCallback(() => load(0), [load])
  const loadMore = useCallback(() => { if (hasMore && !loading) load(entries.length) }, [load, entries.length, hasMore, loading])
  const updateEntry = useCallback((id: string, patch: Partial<BuildLogEntry>) => {
    setEntries(prev => prev.map(e => e.id === id ? { ...e, ...patch } : e))
  }, [])

  return { entries, loading, error, hasMore, reload, loadMore, updateEntry }
}

const DETAIL_SELECT = `id, team_number, author_id, title, body, subsystem_tags, media, mod_status, like_count, comment_count, created_at, ${TAG_COLS}, teams(name), profiles!author_id(display_name, first_name, last_name, avatar_url)`

export function useBuildLogPost(id: string | null) {
  const [entry, setEntry] = useState<BuildLogEntry | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [userId, setUserId] = useState<string | null>(null)
  const reloadIdRef = useRef(0)

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setUserId(data.user?.id ?? null))
  }, [])

  const reload = useCallback(async () => {
    if (!id) return
    const myReloadId = ++reloadIdRef.current
    setLoading(true)
    setError(null)

    const { data: user } = await supabase.auth.getUser()
    const uid = user.user?.id ?? null

    // maybeSingle, not single — a deleted/nonexistent entry is 0 rows, a
    // normal outcome here (the not-found guard below handles it), not an
    // error. single() 406s/leaks a raw "Cannot coerce..." Postgres error.
    const entryRes = await supabase.from('build_log_entries').select(DETAIL_SELECT).eq('id', id).maybeSingle()

    if (myReloadId !== reloadIdRef.current) return // a newer reload superseded this one

    if (entryRes.error) { setError(entryRes.error.message); setLoading(false); return }
    const [filled] = entryRes.data ? await fillFormerAuthors([entryRes.data as unknown as BuildLogEntry], 'author_id', 'profiles') : [null]
    if (myReloadId !== reloadIdRef.current) return
    setEntry(filled as BuildLogEntry | null)
    setUserId(uid)
    setLoading(false)
  }, [id])

  return { entry, loading, error, reload, userId }
}

export function useMyBuildLogEntries(teamNumber: number | null) {
  const [entries, setEntries] = useState<BuildLogEntry[]>([])
  const [loading, setLoading] = useState(false)

  const reload = useCallback(async () => {
    if (!teamNumber) return
    setLoading(true)
    // Frozen (SOCIAL_ENABLED=false, feed.tsx only) — project_id dropped by
    // migration 122 with no replacement here; this hook never rendered it.
    const { data } = await supabase
      .from('build_log_entries')
      .select('id, team_number, author_id, title, body, subsystem_tags, media, mod_status, created_at, teams(name), like_count, comment_count, profiles!author_id(display_name, first_name, last_name, avatar_url)')
      .eq('team_number', teamNumber)
      .order('created_at', { ascending: false })
      .limit(50)
    setEntries((data ?? []) as unknown as BuildLogEntry[])
    setLoading(false)
  }, [teamNumber])

  return { entries, loading, reload }
}
