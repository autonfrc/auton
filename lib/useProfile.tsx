import { afterFirstPaint } from './afterPaint'
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { supabase } from './supabase'

export type Profile = {
  id: string
  display_name: string
  /** ISO timestamp recording that the 13+ confirmation checkbox was checked
   *  at signup. Not selected by this provider; no screen reads it. */
  age_verified_at?: string
  avatar_url: string | null
  timezone_override: string | null
}

type ProfileContextValue = {
  profile: Profile | null
  loading: boolean
  /** Re-fetch the signed-in user's profile. Call after any write to `profiles`
   *  (display name, avatar) so persistent consumers such as BottomNav's
   *  sidebar update without a page reload. Does not flip `loading` back on. */
  reload: () => Promise<void>
}

const defaultValue: ProfileContextValue = {
  profile: null,
  loading: true,
  reload: async () => {},
}

const ProfileContext = createContext<ProfileContextValue>(defaultValue)

// Was a bare hook — every call site ran its own copy of the fetch with no way
// to invalidate it, so a display-name change made on Settings left the
// persistent sidebar (BottomNav, mounted once and never remounted by
// navigation) showing the old name until a full reload. Same problem, same fix
// as lib/useTeam.tsx: one shared instance in a Context, mounted inside
// app/(app)/_layout.tsx so its lifetime is one authenticated (app) session
// (it unmounts on sign-out, so no profile can leak into another user's
// session). The public shape — profile / loading — is unchanged, so
// existing consumers need no edits; `reload` is new.
export function ProfileProvider({ children }: { children: React.ReactNode }) {
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const load = useCallback(async () => {
    // getSession() resolves from the locally persisted JWT — no network round-trip
    // to the Auth server, unlike getUser(). See lib/useTeam.tsx's load() for the
    // same swap and reasoning.
    const { data: { session } } = await supabase.auth.getSession()
    const user = session?.user
    if (!user) { if (mounted.current) setLoading(false); return }
    const { data } = await supabase
      .from('profiles')
      .select('id, display_name, avatar_url, timezone_override')
      .eq('id', user.id)
      .single()
    if (!mounted.current) return
    setProfile(data as Profile | null)
    setLoading(false)
  }, [])

  useEffect(() => afterFirstPaint(() => { load() }), [load])

  const value: ProfileContextValue = {
    profile,
    loading,
    reload: load,
  }

  return <ProfileContext.Provider value={value}>{children}</ProfileContext.Provider>
}

export function useProfile(): ProfileContextValue {
  return useContext(ProfileContext)
}
