import { afterFirstPaint } from './afterPaint'
import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react'
import { AppState, Platform } from 'react-native'
import { kv } from './kv'
import { supabase } from './supabase'
import { offlineKey, rememberQuery } from './offline/store'
import { fetchOwnMemberships } from './offline/queries'
import { deviceUserId } from './offline/session'
import { accessOf } from './access'
import { getMemOwner, liveCheckPassed, noteLiveCheckFailed, noteLiveMemberships } from './pageStateStore'

const IS_WEB = Platform.OS === 'web'

const STORAGE_KEY = 'auton:currentTeamNumber'

// Migration 148. team_admin: one per team. mentor: an adult approved by the team
// admin. student. pending_mentor: waiting for the team admin's approval.
// What each can do comes from lib/access.ts, never from comparing these names
// in a screen.
export type TeamRole = 'team_admin' | 'mentor' | 'student' | 'pending_mentor'

export type TeamInfo = {
  team_number: number
  name: string
  city: string | null
  state_prov: string | null
  country: string | null
  status: string
  /** Set while the team is orphaned (no adult; read-only, migration 156). */
  orphaned_at?: string | null
}

export type TeamMembership = {
  user_id: string
  team_number: number
  role: TeamRole
  /** Permissions the team admin grants per member (migration 148). The team
   *  admin holds all five implicitly. Writable only through set-role. */
  perm_manage_schedule: boolean
  perm_manage_projects_scouting: boolean
  perm_manage_roster: boolean
  perm_budget: boolean
  perm_message_parents: boolean
  /** At most one per team, a mentor: becomes team admin if the admin leaves. */
  is_backup_admin: boolean
  joined_at: string
  teams: TeamInfo
}

type TeamContextValue = {
  memberships: TeamMembership[]
  currentTeamNumber: number | null
  currentMembership: TeamMembership | null
  currentTeam: TeamInfo | null
  loading: boolean
  /** Showing the membership kept on this device: the network is down (lib/offline/store.ts). */
  offline: boolean
  /** The last load failed outright (no network and nothing kept): memberships are unknown, not empty. */
  loadFailed: boolean
  reload: () => Promise<void>
  /** Quiet live membership check: true only when the server confirmed it. Sensitive
   *  lists are purged on a change, a removal or a failure (lib/pageStateStore.ts). */
  recheck: () => Promise<boolean>
}

const defaultValue: TeamContextValue = {
  memberships: [],
  currentTeamNumber: null,
  currentMembership: null,
  currentTeam: null,
  loading: true,
  offline: false,
  loadFailed: false,
  reload: async () => {},
  recheck: async () => false,
}

/** A check with no answer by then counts as failed. */
const RECHECK_PATIENCE_MS = 8000

/** What the sensitive lists depend on, for lib/pageStateStore.ts. */
function liveAccess(rows: TeamMembership[]) {
  return rows.map((m) => {
    const a = accessOf(m)
    return { team: m.team_number, sig: `${m.role}|${m.is_backup_admin ? 1 : 0}`, member: m.role !== 'pending_mentor', adult: a.isAdult, admin: a.isTeamAdmin }
  })
}

const TeamContext = createContext<TeamContextValue>(defaultValue)

// Was a bare hook — every one of ~47 call sites (app/(app)/_layout.tsx's
// teamless-lockdown guard and BottomNav.tsx included) ran its own independent
// copy of load(), with no shared state and nothing to invalidate one when
// another changed. Symptom: after join.tsx's join-team call succeeded and
// its own local useTeam() knew about the new membership, _layout.tsx's guard
// — mounted once at the app shell and never remounted by a route change —
// still held its own stale `memberships: []` and actively redirected the new
// member back to /entry right after router.replace('/home') fired, since its
// teamless-lockdown effect re-runs on every pathname change regardless of
// whether ITS OWN copy of team state is current. A Context, mirroring
// AuthContext's existing pattern in this codebase, makes every consumer read
// the one shared instance instead — join.tsx's reload() (awaited before the
// redirect) is now visible to the guard and BottomNav immediately, no remount
// required. Every existing call site keeps working unchanged: the public
// shape (memberships/currentTeamNumber/currentMembership/currentTeam/loading/
// reload) is identical to the old hook's return value. (switchTeam was removed
// 2026-10-13: an account belongs to exactly one team, enforced by migration
// 144's unique index on team_members.user_id.)
export function TeamProvider({ children }: { children: React.ReactNode }) {
  const [memberships, setMemberships] = useState<TeamMembership[]>([])
  const [currentTeamNumber, setCurrentTeamNumber] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [offline, setOffline] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)

  // Answers can arrive out of order (a load and a recheck together). For the
  // sensitive lists the newest answer wins, failures included; for the memberships
  // only a newer LIVE answer may discard one (a failure never does).
  const seq = useRef(0)
  const applied = useRef(0)
  const rowsApplied = useRef(0)
  const newest = (n: number) => { if (n < applied.current) return false; applied.current = n; return true }

  const load = useCallback(async () => {
    const n = ++seq.current
    setLoading(true)

    // getSession() resolves from the locally persisted JWT — no network round-trip
    // to the Auth server. getUser() re-validates server-side on every call, which
    // this load() doesn't need: the session is already trusted (AuthContext, which
    // mounts above this provider, is what actually reacts to sign-out/expiry).
    // The live session's user, or the offline scouting sign-in (lib/offline/session.ts).
    const uid = await deviceUserId()
    const user = uid ? { id: uid } : null
    if (!user) {
      const owner = getMemOwner()
      if (owner && newest(n)) noteLiveCheckFailed(owner)
      setLoading(false)
      return
    }

    // With no network, the row kept from the last online load (offline
    // scouting, lib/offline/store.ts); the server still checks every request.
    const r = await rememberQuery(offlineKey(user.id, null, 'memberships'), () => fetchOwnMemberships(user.id))
    const data = r.data

    if (r.error || !data) {
      if (newest(n)) noteLiveCheckFailed(user.id)
      if (n >= rowsApplied.current) setLoadFailed(true)
      setLoading(false)
      return
    }
    const rows = data as unknown as TeamMembership[]
    // Sensitive lists: only a live answer counts; the device's copy is not one.
    if (newest(n)) { if (r.fromDevice) noteLiveCheckFailed(user.id); else noteLiveMemberships(user.id, liveAccess(rows)) }
    if (n < rowsApplied.current) { setLoading(false); return }
    if (!r.fromDevice) rowsApplied.current = n
    setOffline(r.fromDevice)
    setLoadFailed(false)
    setMemberships(rows)

    const stored = kv.get(STORAGE_KEY)
    const storedNum = stored ? parseInt(stored, 10) : null

    // Prefer stored team if still a member; fall back to first non-pending, then first of any
    const active = rows.filter((m) => m.role !== 'pending_mentor')
    const current =
      storedNum && rows.find((m) => m.team_number === storedNum)
        ? storedNum
        : (active[0]?.team_number ?? rows[0]?.team_number ?? null)

    setCurrentTeamNumber(current)
    if (current !== null && current !== storedNum) {
      kv.set(STORAGE_KEY, String(current))
    }

    setLoading(false)
  }, [])

  const membershipsRef = useRef(memberships)
  membershipsRef.current = memberships

  // Quiet: no loading flag, and state changes only when the membership did.
  const running = useRef<Promise<boolean> | null>(null)
  const recheck = useCallback((): Promise<boolean> => {
    if (running.current) return running.current
    const n = ++seq.current
    const owner = getMemOwner()
    // The account's memberships as the server has them now; null when it could not say.
    const ask = async (): Promise<TeamMembership[] | null> => {
      const uid = await deviceUserId()
      if (!uid || (owner && uid !== owner)) return null
      const { data, error } = await fetchOwnMemberships(uid)
      if (error || !data || (await deviceUserId()) !== uid) return null
      // "No memberships" counts only from a live session (an expired one reads as nobody).
      if (data.length === 0 && (await supabase.auth.getSession()).data.session?.user.id !== uid) return null
      return data as unknown as TeamMembership[]
    }
    const run = (async () => {
      let timer: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<null>((r) => { timer = setTimeout(() => r(null), RECHECK_PATIENCE_MS) })
      // Every way of not getting an answer counts as a failed check.
      const rows = await Promise.race([ask(), late]).catch(() => null)
      clearTimeout(timer)
      const fresh = newest(n)
      if (!rows) {
        if (fresh && owner) noteLiveCheckFailed(owner)
        return !fresh && !!owner && liveCheckPassed(owner)
      }
      if (fresh && owner) noteLiveMemberships(owner, liveAccess(rows))
      if (n >= rowsApplied.current && getMemOwner() === owner) {
        rowsApplied.current = n
        if (JSON.stringify(rows) !== JSON.stringify(membershipsRef.current)) {
          setMemberships(rows)
          setCurrentTeamNumber((cur) => (cur !== null && rows.some((m) => m.team_number === cur) ? cur : rows[0]?.team_number ?? null))
        }
      }
      return !!owner && liveCheckPassed(owner)
    })()
    running.current = run
    void run.then(() => { running.current = null })
    return run
  }, [])

  // After the first paint (lib/afterPaint.ts), so no screen's paint waits on it.
  useEffect(() => afterFirstPaint(() => { load() }), [load])

  // A claim approved (or invite completed) somewhere else — the reviewer's
  // email link, a different device — never reaches an already-open tab:
  // there's no realtime push on team_members, so a teamless account just
  // sits on /entry showing stale data until the page is hard-refreshed
  // (which works only because it remounts TeamProvider from scratch, not
  // because anything is actually fixed). Re-checking on tab refocus / app
  // foreground picks up that out-of-band change without one. An account
  // that already has a team gets the quiet recheck instead (owner, 2026-11-27): a
  // role change or removal must drop the sensitive lists.
  useEffect(() => {
    if (IS_WEB) {
      if (typeof document === 'undefined') return
      const onVisible = () => {
        if (document.visibilityState !== 'visible') return
        if (membershipsRef.current.length === 0) load(); else void recheck()
      }
      document.addEventListener('visibilitychange', onVisible)
      return () => document.removeEventListener('visibilitychange', onVisible)
    }
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return
      if (membershipsRef.current.length === 0) load(); else void recheck()
    })
    return () => sub.remove()
  }, [load, recheck])

  const currentMembership = memberships.find((m) => m.team_number === currentTeamNumber) ?? null

  const value: TeamContextValue = {
    memberships,
    currentTeamNumber,
    currentMembership,
    currentTeam: currentMembership?.teams ?? null,
    loading,
    offline,
    loadFailed,
    reload: load,
    recheck,
  }

  return <TeamContext.Provider value={value}>{children}</TeamContext.Provider>
}

export function useTeam(): TeamContextValue {
  return useContext(TeamContext)
}
