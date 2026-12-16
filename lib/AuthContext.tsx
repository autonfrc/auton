import React, { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { router, usePathname } from 'expo-router'
import { supabase } from './supabase'
import { purgeForeignCache } from './cacheHygiene'
import { cancelPrepare, prepareOffline } from './offline/prepare'
import { finishOwedWipe, lateAfterSignOut, onDeviceSignOut } from './deviceSignOut'
import { readStoredSessionRaw } from './authStorage'
import { kv } from './kv'
import { clearOnlineAuthNote, expiredWhileOffline, noteOnlineAuth, offlineScoutUserId, setOfflineUser } from './offline/session'
import { whenNetworkKnown } from './offline/network'

type AuthContextValue = {
  session: Session | null
  loading: boolean
  /**
   * Signed in for offline scouting only (lib/offline/session.ts): no network,
   * the token expired, and the server confirmed this person within 72 hours.
   * session stays null; the app allows only the scouting pages.
   */
  offlineUserId: string | null
}

const AuthContext = createContext<AuthContextValue>({ session: null, loading: true, offlineUserId: null })

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)
  const [offlineUserId, setOfflineUserId] = useState<string | null>(null)
  const applyOffline = (id: string | null) => { setOfflineUser(id); setOfflineUserId(id) }

  // The onAuthStateChange subscription is registered once, so a plain
  // `pathname` would be frozen at whatever it was on first render. A ref
  // updated every render keeps the callback reading the live value.
  const pathname = usePathname()
  const pathnameRef = useRef(pathname)
  pathnameRef.current = pathname

  useEffect(() => {
    void finishOwedWipe()
    // The retired "This is a shared computer" choice (owner, 2026-12-02): drop its old key.
    kv.remove('autonSharedComputer')
    // Offline with an expired token, supabase-js spends up to 30 s retrying the
    // refresh before getSession() answers: decide from storage at once (on
    // native once NetInfo has said whether there is a connection).
    let answered = false
    void whenNetworkKnown().then(() => {
      if (answered || !expiredWhileOffline()) return
      const id = offlineScoutUserId()
      applyOffline(id)
      purgeForeignCache(id)
      setLoading(false)
    })
    supabase.auth.getSession().then(({ data }) => {
      answered = true
      if (data.session) { noteOnlineAuth(data.session); applyOffline(null) }
      else applyOffline(offlineScoutUserId())
      setSession(data.session)
      setLoading(false)
    })

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, s) => {
      // Late news: of a sign-out when someone is signed in again, or of a session this
      // page has signed out of since.
      if (event === 'SIGNED_OUT' && readStoredSessionRaw() !== null) return
      if (s && lateAfterSignOut(s)) return
      // Keep only this session's cached data (shared computers; lib/cacheHygiene.ts).
      // INITIAL_SESSION arrives after supabase-js has refreshed or dropped a
      // stored session, so a lapsed one counts as nobody signed in.
      // With no network and an expired token, supabase-js reports no session but
      // keeps it stored: within 72 hours that is the offline scouting sign-in,
      // and this person's kept data stays. A real sign-out ends it.
      let offlineId: string | null = null
      if (event === 'SIGNED_OUT') { clearOnlineAuthNote() }
      else if (!s) { offlineId = offlineScoutUserId() }
      applyOffline(offlineId)
      purgeForeignCache(s?.user?.id ?? offlineId)
      // After the purge, never before it: on a fresh sign-in the purge drops every
      // entry not keyed by a user, and the 72-hour note is one of them.
      if (s) {
        noteOnlineAuth(s)
        // What scouting needs offline (lib/offline/prepare.ts): at once on a sign-in,
        // after the page's own loads otherwise.
        const id = s.user.id
        if (event === 'SIGNED_IN') setTimeout(() => { void prepareOffline(id) }, 0)
        else if (event === 'INITIAL_SESSION') setTimeout(() => { void prepareOffline(id) }, 3000)
      } else cancelPrepare()
      setSession(s)
      // Catches the tab that's still sitting on "Check Your Email" (register.tsx)
      // when confirmation completes in another tab — Supabase syncs the new
      // session across same-origin tabs, which fires SIGNED_IN here without the
      // user ever tapping that screen's manual CONTINUE button.
      if (event === 'SIGNED_IN' && s) {
        supabase
          .from('team_members')
          .select('team_number', { count: 'exact', head: true })
          .eq('user_id', s.user.id)
          .then(({ count }) => {
            if (count) return
            // Already inside the join/claim flow: redirecting would replace
            // the route with itself, remounting the screen and destroying
            // in-progress form state. supabase-js emits SIGNED_IN on every
            // tab-focus session recovery, not only on a real sign-in, so
            // without this a tab switch resets the claim form to step 1.
            // usePathname() has no route group in it — /entry, not
            // /(app)/entry.
            const p = pathnameRef.current
            if (p === '/entry' || p.startsWith('/claim') || p.startsWith('/join')) return
            router.replace('/(app)/entry' as any)
          })
      }
    })

    // Signed out on this device (lib/deviceSignOut.ts): at once, whatever supabase-js is
    // still waiting for. Another tab removing the session counts too.
    const gone = () => { cancelPrepare(); applyOffline(null); setSession(null); setLoading(false) }
    const off = onDeviceSignOut(gone)
    const onStorage = (e: StorageEvent) => {
      if (!e.key || !/^sb-.*-auth-token$/.test(e.key) || e.newValue !== null || readStoredSessionRaw() !== null) return
      purgeForeignCache(null)
      gone()
    }
    if (typeof window !== 'undefined') window.addEventListener?.('storage', onStorage)
    return () => {
      subscription.unsubscribe()
      off()
      if (typeof window !== 'undefined') window.removeEventListener?.('storage', onStorage)
    }
  }, [])

  return (
    <AuthContext.Provider value={{ session, loading, offlineUserId }}>
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => useContext(AuthContext)
